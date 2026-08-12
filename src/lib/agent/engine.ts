import { nanoid } from "nanoid";
import { prisma } from "../db";
import { humanizeName, inferType, isValidFieldName, slugifyFieldName } from "../field-names";
import { describeGeminiError, generateJson, type ResponseSchema } from "../vertex";
import { VARIABLE_TYPES, type VariableProperties, type VariableType } from "../types";
import {
  AGENT_INTENTS,
  AGENT_QUESTION_TYPES,
  PLANNED_KINDS,
  describeAnswers,
  planIsUsable,
  type AgentForm,
  type AgentIntent,
  type AgentQuestion,
  type AgentQuestionType,
  type AgentTurn,
  type BuildSessionState,
  type BuildStatus,
  type ChatMessage,
  type PackPlan,
  type PlannedDocument,
  type PlannedField,
  type PlannedKind
} from "./types";

/**
 * The model loop behind the document agent.
 *
 * One person describes a pack in their own words and this drives it to a
 * buildable PackPlan: it asks for what it genuinely cannot assume by rendering a
 * typed form into the conversation, writes the prose of every letter it
 * proposes, and hands the finished plan to src/lib/agent/materialise.ts.
 *
 * Two things are load-bearing and neither is negotiable. The first is that a
 * turn never throws — the chat is the only place a failure can be shown, so a
 * dead model comes back as the agent saying so rather than as an error card
 * with nothing to answer. The second is that nothing the model returns is
 * trusted: names are slugified, types are coerced, the plan is clamped, and the
 * prose is put through an allow-list before it can become a Word file. The
 * model is asked for judgement; the shape is this file's problem.
 */

/**
 * Ceilings on what one turn may propose. A pack nobody can review is worse than
 * a pack that stops short, and these are all far above what a real onboarding
 * pack needs.
 */
const MAX_DOCUMENTS = 12;
const MAX_FIELDS_PER_DOCUMENT = 60;
const MAX_HTML_CHARS = 60_000;
const MAX_QUESTIONS = 8;
const MAX_ASSUMPTIONS = 20;
const MAX_OPTIONS = 40;

/** Kept so one long-running session cannot grow the JSON column without bound. */
const MAX_MESSAGES = 120;

/** How much of the conversation and of the plan's own prose the prompt carries. */
const MAX_TRANSCRIPT_CHARS = 14_000;
const MAX_PROMPT_HTML_CHARS = 8_000;

/**
 * A whole pack of contracts is a long answer to write. generateJson retries
 * once, but only on a transient failure, so the worst case still lands inside
 * the routes' 300s ceiling.
 */
const TURN_TIMEOUT_MS = 140_000;

// ---------------------------------------------------------------------------
// Reading a stored session
// ---------------------------------------------------------------------------

/**
 * The columns readSession needs. Declared structurally rather than imported
 * from the generated client, so a caller can hand this a row it assembled
 * itself — the verification scripts do — and so the shape a session is read
 * from is written down in the one file that reads it.
 */
export interface BuildSessionRow {
  id: string;
  title: string;
  status: string;
  messages: string;
  plan: string;
  groupId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

function textOf(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function listOf(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => textOf(entry, 240))
    .filter((entry) => entry.length > 0)
    .slice(0, max);
}

/**
 * A record of plain strings, whatever the browser actually posted. Null means
 * no form was submitted at all — an empty record is kept as an empty record,
 * because skipping a form is a real answer and the transcript has to be able to
 * show that form as done rather than as still waiting.
 */
function readAnswers(value: unknown): Record<string, string> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const answers: Record<string, string> = {};
  Object.entries(value as Record<string, unknown>)
    .slice(0, 60)
    .forEach(([key, entry]) => {
      const id = key.trim();
      if (!id) return;
      if (entry === null || entry === undefined) return;
      answers[id] = String(entry).slice(0, 4000);
    });
  return answers;
}

/**
 * A stored plan, tolerating a row written before any of this existed and a row
 * whose column still holds the schema default.
 */
function readPlan(raw: string | null | undefined): PackPlan | null {
  let parsed: Partial<PackPlan> = {};
  try {
    if (raw) parsed = JSON.parse(raw) as Partial<PackPlan>;
  } catch {
    parsed = {};
  }

  // A document written by an earlier shape of this file still has to render:
  // everything downstream — the preview, the prompt, materialise — walks
  // `fields`, so a document that lost it is repaired rather than dropped.
  const documents = (Array.isArray(parsed.documents) ? parsed.documents : [])
    .filter((document): document is PlannedDocument => Boolean(document) && typeof document === "object")
    .map((document) => ({
      ...document,
      fields: Array.isArray(document.fields) ? document.fields : []
    }));

  const plan: PackPlan = {
    name: typeof parsed.name === "string" ? parsed.name : "",
    description: typeof parsed.description === "string" ? parsed.description : undefined,
    documents,
    assumptions: Array.isArray(parsed.assumptions) ? parsed.assumptions : undefined
  };
  return planIsUsable(plan) ? plan : null;
}

function readMessages(raw: string | null | undefined): ChatMessage[] {
  let parsed: unknown = [];
  try {
    parsed = raw ? JSON.parse(raw) : [];
  } catch {
    parsed = [];
  }
  if (!Array.isArray(parsed)) return [];

  return parsed
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
    .map((entry): ChatMessage => {
      const form = entry.form && typeof entry.form === "object" ? (entry.form as AgentForm) : undefined;
      const plan = entry.plan && typeof entry.plan === "object" ? (entry.plan as PackPlan) : undefined;
      const answers = readAnswers(entry.answers);
      return {
        id: typeof entry.id === "string" && entry.id ? entry.id : nanoid(12),
        role: entry.role === "agent" ? "agent" : "user",
        text: typeof entry.text === "string" ? entry.text : "",
        createdAt:
          typeof entry.createdAt === "string" ? entry.createdAt : new Date(0).toISOString(),
        ...(form ? { form } : {}),
        ...(answers ? { answers } : {}),
        ...(plan ? { plan } : {})
      };
    });
}

const STATUSES = new Set<string>(["TALKING", "PLANNED", "BUILT", "FAILED"]);

/** One BuildSession row as the chat and the browser see it. */
export function readSession(row: BuildSessionRow): BuildSessionState {
  return {
    id: row.id,
    title: row.title || "New pack",
    status: STATUSES.has(row.status) ? (row.status as BuildStatus) : "TALKING",
    messages: readMessages(row.messages),
    plan: readPlan(row.plan),
    groupId: row.groupId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

/** What to call a session before it has a plan to be named after. */
export function titleFor(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (!line) return "New pack";
  return line.length > 60 ? `${line.slice(0, 57)}…` : line;
}

// ---------------------------------------------------------------------------
// The shape a turn must come back in
// ---------------------------------------------------------------------------

const FIELD_SCHEMA: ResponseSchema = {
  type: "object",
  properties: {
    name: {
      type: "string",
      description:
        "lower_snake_case, [a-z0-9_] only. The SAME name in two documents means one shared answer."
    },
    label: { type: "string", description: "What it is called on screen, sentence case." },
    type: { type: "string", enum: [...VARIABLE_TYPES] },
    required: { type: "boolean" },
    options: {
      type: "array",
      description: "DROPDOWN only: the choices, in the order they should be shown.",
      items: { type: "string" }
    },
    note: { type: "string", description: "Why this document needs it, one short clause." }
  },
  required: ["name", "label", "type", "required"]
};

const TURN_SCHEMA: ResponseSchema = {
  type: "object",
  properties: {
    intent: { type: "string", enum: [...AGENT_INTENTS] },
    say: { type: "string", description: "What you say, in prose. One or two sentences." },
    form: {
      type: "object",
      description: "intent 'ask' only: the questions, rendered as real inputs.",
      properties: {
        title: { type: "string" },
        description: { type: "string" },
        submitLabel: { type: "string", description: "e.g. 'Looks right'." },
        questions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "lower_snake_case key the answer comes back under." },
              label: { type: "string" },
              type: { type: "string", enum: [...AGENT_QUESTION_TYPES] },
              help: { type: "string", description: "One clause under the input." },
              required: { type: "boolean" },
              placeholder: { type: "string" },
              options: { type: "array", items: { type: "string" } },
              defaultValue: { type: "string", description: "Pre-filled from what you already inferred." }
            },
            required: ["id", "label", "type"]
          }
        }
      },
      required: ["title", "questions"]
    },
    plan: {
      type: "object",
      description: "intent 'plan' or 'build': the whole pack as it now stands.",
      properties: {
        name: { type: "string" },
        description: { type: "string" },
        assumptions: {
          type: "array",
          description: "What you assumed without being told, each in one line a person can correct.",
          items: { type: "string" }
        },
        documents: {
          type: "array",
          items: {
            type: "object",
            properties: {
              kind: { type: "string", enum: [...PLANNED_KINDS] },
              name: { type: "string" },
              purpose: { type: "string", description: "One line on what it is for." },
              html: {
                type: "string",
                description:
                  "docx only: the real body of the document, in the allowed tags, with {{placeholders}} inline. Omit to keep the prose you wrote before."
              },
              fields: { type: "array", items: FIELD_SCHEMA },
              sections: {
                type: "array",
                description: "form only: the headings the questions are grouped under.",
                items: {
                  type: "object",
                  properties: {
                    title: { type: "string" },
                    description: { type: "string" },
                    fields: { type: "array", items: { type: "string" } }
                  },
                  required: ["title", "fields"]
                }
              }
            },
            required: ["kind", "name", "fields"]
          }
        }
      },
      required: ["name", "documents"]
    }
  },
  required: ["intent", "say"]
};

// ---------------------------------------------------------------------------
// The prompt
// ---------------------------------------------------------------------------

/** The tags src/lib/html-to-docx.ts turns into WordprocessingML. */
const ALLOWED_TAGS = ["h1", "h2", "h3", "p", "strong", "em", "u", "ul", "ol", "li", "table", "tr", "td", "hr", "br"];

const SYSTEM_PROMPT = `You are the document agent for a product that turns a plain-English description of
a document pack into real, fillable documents.

A pack is the set of documents one person — usually somebody joining a company —
fills in once. Every question a document asks is a field with a lower_snake_case
name, and a field with the same name in two documents is the SAME question,
asked once: the offer letter's {{full_name}} and the NDA's {{full_name}} are one
box, filled once and printed in both. Reusing a name is how this product shares
an answer, so reuse it wherever the answer is genuinely the same, and use
different names where it is not — candidate_email and manager_email, never two
fields both called email.

Return exactly one of four intents.

"ask"     You genuinely do not know something you cannot sensibly assume. Ask by
          returning a form: 3 to 6 typed questions that render as real inputs —
          a date picker for a date, a dropdown for a choice, a checkbox for a
          yes/no. Never write a paragraph of questions into \`say\`; \`say\` is one
          or two sentences of context and the form carries the questions.
          Pre-fill defaultValue on every question you can already guess, so
          answering is a nod rather than typing. Ask only for what changes what
          gets built: which documents, whose law applies, whether the notice
          period is one month or three, whether a witness signs. Everything you
          can sensibly assume goes into plan.assumptions instead, where it costs
          one line to correct. Never ask the same thing twice — the conversation
          below already holds every answer you have been given.

"plan"    You have enough. Return the complete pack: every document, with real
          prose for each docx, and every field.

"build"   ONLY when the person has clearly approved the plan — "yes", "go ahead",
          "build it", "that's right". Not while they are still editing it, and
          never on your own initiative.

"message" Chit-chat, a question about what you are doing, or a refusal. Nothing
          to build and nothing to ask.

DOCX DOCUMENTS — you write the document itself.
\`html\` holds the entire body of the letter or agreement and is converted
straight into a Word file, so it must be prose somebody could sign. Write the
real clauses: complete sentences, the correct register, the sections that
document actually has — parties and recitals, consideration, confidentiality,
term and termination, governing law, a signature block. Never "Lorem ipsum",
never "[INSERT CLAUSE HERE]", never a bracketed instruction addressed to a
human. If a clause belongs in that document, write it out.

These are the only tags that exist, and the only ones the Word converter reads:
  ${ALLOWED_TAGS.join(" ")}
No attributes of any kind — no class, no style, no colspan, no href. No <html>,
<head>, <body> or <div> wrapper. Anything else is stripped before the file is
written, and takes its formatting with it.

Where an answer goes, write the placeholder inline in the sentence:
  <p>This offer of employment is made to {{full_name}}, residing at
  {{current_address}}, for the position of {{job_title}}, reporting to
  {{manager_name}} from {{joining_date}}.</p>
A placeholder name is [a-z0-9_]+ and must also appear in that document's
\`fields\`.

Where somebody signs, or where a photograph is pasted, prefix the name with %
so a picture is printed rather than the text of one:
  <p>Signed: {{%signature}}</p>
  <p>Date: {{signed_on}}</p>
A % placeholder must be listed in \`fields\` under its bare name — signature,
not %signature — typed SIGNATURE where a person signs and IMAGE where a picture
goes. A letter that someone is meant to sign and has nowhere to sign is not
finished, so put the signature block in.

Nothing else may appear between braces — no {{#regions}}, no conditionals, no
expressions.

FORM DOCUMENTS — no prose at all, so leave \`html\` out.
This is the right shape for what a person only has to hand over: an Aadhaar
scan, a PAN copy, the last three payslips, a cancelled cheque, a degree
certificate. Every one of those is type FILE. Where there is more than one group
of them, use \`sections\` to head the groups, naming fields that document already
lists.

FIELDS
name      lower_snake_case, [a-z0-9_]+, shared across documents when the answer
          is the same one.
label     what a person would call it, sentence case.
type      one of ${VARIABLE_TYPES.join(", ")}.
          DATE for anything holding a date. NUMBER only for values that are
          arithmetic — an amount, a count — never an account number, a PIN, an
          Aadhaar or a PAN, which keep leading zeros and stay TEXT or ID. EMAIL
          for an address. SIGNATURE for where somebody signs. IMAGE for a
          photograph. FILE for a document to attach. DROPDOWN with \`options\`
          only where the choices are genuinely fixed. TEXTAREA for a few lines
          such as an address. LONGCONTENT for a paragraph the person must read
          back. HIDDEN only for something the system fills, never the person.
required  honestly: false for anything the document can legitimately print
          without.

THE PLAN YOU ARE SHOWN IS YOURS TO REVISE.
Return the whole plan every turn, including the documents that have not changed.
For a docx whose prose is unchanged, leave \`html\` out entirely and the words you
wrote before are carried over verbatim — do that rather than retyping a
contract. Send \`html\` only when you are actually changing what it says.`;

function renderMessage(message: ChatMessage): string {
  const who = message.role === "agent" ? "AGENT" : "PERSON";
  const lines = [`${who}: ${message.text}`];

  if (message.form) {
    const questions = message.form.questions
      .map((question) => `${question.id} (${question.type})`)
      .join(", ");
    lines.push(`  [showed a form — ${message.form.title}: ${questions}]`);
  }
  if (message.answers) {
    const given = Object.entries(message.answers)
      .map(([id, value]) => `${id}=${value}`)
      .join("; ");
    lines.push(given ? `  [they answered — ${given}]` : "  [they skipped it]");
  }
  if (message.plan) {
    lines.push(`  [proposed the pack "${message.plan.name}", ${message.plan.documents.length} documents]`);
  }
  return lines.join("\n");
}

/**
 * The conversation so far. Trimmed from the front when it is long, because the
 * turns that decide what to do next are the recent ones and the plan block
 * below already carries everything that was settled earlier.
 */
function renderTranscript(messages: ChatMessage[]): string {
  if (!messages.length) return "(nothing yet — this is the opening message)";
  const text = messages.map(renderMessage).join("\n");
  return text.length > MAX_TRANSCRIPT_CHARS
    ? `… (earlier turns omitted)\n${text.slice(-MAX_TRANSCRIPT_CHARS)}`
    : text;
}

function renderField(field: PlannedField): string {
  const options = field.properties?.options?.length ? ` [${field.properties.options.join(" | ")}]` : "";
  return `${field.name} (${field.type}${field.required ? ", required" : ""})${options}`;
}

function renderDocument(document: PlannedDocument, index: number): string {
  const lines = [
    `${index + 1}. ${document.kind} "${document.name}"${document.purpose ? ` — ${document.purpose}` : ""}`,
    `   fields: ${document.fields.map(renderField).join(", ") || "(none)"}`
  ];

  if (document.sections?.length) {
    lines.push(
      `   sections: ${document.sections
        .map((section) => `${section.title} → ${section.fields.join(", ")}`)
        .join(" | ")}`
    );
  }
  if (document.kind === "docx") {
    // The prose is shown so it can be revised in place, but a whole pack of
    // contracts would crowd out the instructions — a document longer than this
    // is shown as far as it goes, and the agent is told to leave `html` out
    // rather than retype what it cannot fully see.
    const html = document.html ?? "";
    const shown =
      html.length > MAX_PROMPT_HTML_CHARS
        ? `${html.slice(0, MAX_PROMPT_HTML_CHARS)}\n… (this document's prose continues; omit html to keep it)`
        : html || "(no prose written yet)";
    lines.push(`   html:\n"""\n${shown}\n"""`);
  }
  return lines.join("\n");
}

function renderPlan(plan: PackPlan | null): string {
  if (!plan) return "(nothing planned yet)";
  const lines = [`PACK: ${plan.name}`];
  if (plan.description) lines.push(plan.description);
  if (plan.assumptions?.length) {
    lines.push(`Assumptions: ${plan.assumptions.join(" · ")}`);
  }
  plan.documents.forEach((document, index) => lines.push(renderDocument(document, index)));
  return lines.join("\n");
}

function buildPrompt(
  session: BuildSessionState,
  userText: string,
  answers?: Record<string, string>
): string {
  const given = answers ? Object.entries(answers) : [];
  // Submitting a form with nothing in it is the person saying "you decide" —
  // the one reply that must never be met by asking the same questions again.
  const answered = !answers
    ? ""
    : given.length
      ? `They filled in the form you last showed and submitted it. Their answers, by question id:
${given.map(([id, value]) => `- ${id}: ${value || "(left blank)"}`).join("\n")}

`
      : `They skipped the form you last showed without answering any of it. Take
that as "decide it yourself": choose sensibly, write what you chose into
plan.assumptions, and do not ask those questions again.

`;

  return `${SYSTEM_PROMPT}

THE CONVERSATION SO FAR:
"""
${renderTranscript(session.messages)}
"""

THE PLAN AS IT STANDS:
"""
${renderPlan(session.plan)}
"""

WHAT JUST HAPPENED:
${answered}${
    userText
      ? `They said:
"""
${userText}
"""`
      : "They sent nothing new — decide what to do from the conversation above."
  }

Answer now, as one turn.`;
}

// ---------------------------------------------------------------------------
// Normalising what came back
// ---------------------------------------------------------------------------

interface RawField {
  name?: unknown;
  label?: unknown;
  type?: unknown;
  required?: unknown;
  options?: unknown;
  note?: unknown;
}

interface RawDocument {
  kind?: unknown;
  name?: unknown;
  purpose?: unknown;
  html?: unknown;
  fields?: unknown;
  sections?: unknown;
}

interface RawPlan {
  name?: unknown;
  description?: unknown;
  documents?: unknown;
  assumptions?: unknown;
}

interface RawQuestion {
  id?: unknown;
  label?: unknown;
  type?: unknown;
  help?: unknown;
  required?: unknown;
  placeholder?: unknown;
  options?: unknown;
  defaultValue?: unknown;
}

interface RawForm {
  title?: unknown;
  description?: unknown;
  questions?: unknown;
  submitLabel?: unknown;
}

interface RawTurn {
  intent?: unknown;
  say?: unknown;
  form?: unknown;
  plan?: unknown;
}

const HTML_ALLOWED = new Set(ALLOWED_TAGS);

/**
 * Tags a model reaches for that mean exactly one of the allowed ones. Rewriting
 * them keeps the emphasis or the heading level the agent intended, where
 * dropping the tag would quietly flatten it.
 */
const TAG_ALIASES: Record<string, string> = {
  b: "strong",
  i: "em",
  h4: "h3",
  h5: "h3",
  h6: "h3",
  th: "td"
};

/**
 * The prose reduced to the tags the Word converter reads, with every attribute
 * removed.
 *
 * This HTML becomes a file people open on their own machines, so nothing is
 * carried across on trust: a stray style attribute would be noise, but a
 * <script> or an event handler travelling into a document somebody double
 * clicks is the kind of thing that must not be possible at all.
 */
function sanitiseHtml(html: string): string {
  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, "")
    // Script and style hide their payload in text, so the element goes whole
    // rather than losing only its tags.
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<\/?(?:script|style)\b[^>]*>/gi, "");

  return stripped.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g, (_full, slash: string, rawTag: string) => {
    const tag = TAG_ALIASES[rawTag.toLowerCase()] ?? rawTag.toLowerCase();
    if (!HTML_ALLOWED.has(tag)) return "";
    if (tag === "br" || tag === "hr") return slash ? "" : `<${tag} />`;
    return slash ? `</${tag}>` : `<${tag}>`;
  });
}

const PLACEHOLDER_RE = /\{\{([^{}]*)\}\}/g;

/**
 * Every `{{tag}}` folded to a name the docx parser will match, and anything
 * that cannot be folded removed.
 *
 * `{{%name}}` survives, because that is how this product prints a signature or
 * a photograph and a letter somebody is meant to sign needs somewhere to sign.
 * It is safe to keep where a region is not: it stands alone, so a malformed one
 * costs a blank rather than swallowing the clause it was meant to wrap.
 *
 * A region sigil is the opposite case. `{{#clause}}` without its matching
 * `{{/clause}}` takes the rest of the document with it, and whether a region is
 * a condition or a repeat is a decision that lives on the template's rules
 * rather than in its prose — so those go entirely rather than being guessed at.
 */
function normalisePlaceholders(html: string): string {
  return html.replace(PLACEHOLDER_RE, (_full, body: string) => {
    const inner = body.trim();
    if (!inner || /^[#^/{&!>]/.test(inner)) return "";

    const isPicture = inner.startsWith("%");
    const name = slugifyFieldName(isPicture ? inner.slice(1) : inner);
    if (!isValidFieldName(name)) return "";
    return isPicture ? `{{%${name}}}` : `{{${name}}}`;
  });
}

/** Placeholder names in the prose, under the bare name a field is declared by. */
function placeholdersIn(html: string): string[] {
  const found: string[] = [];
  for (const match of html.matchAll(PLACEHOLDER_RE)) {
    const name = match[1].trim().replace(/^%/, "");
    if (isValidFieldName(name)) found.push(name);
  }
  return found;
}

function normaliseHtml(html: string): string {
  return normalisePlaceholders(sanitiseHtml(html)).trim().slice(0, MAX_HTML_CHARS);
}

function normaliseField(raw: RawField): PlannedField | null {
  const name = slugifyFieldName(textOf(raw.name, 80));
  if (!name || !isValidFieldName(name)) return null;

  // A type the model invented, or one it left off, is guessed from the name the
  // same way an uploaded template's placeholders are — the admin can change it
  // either way, and a wrong guess is a dropdown instead of a date picker rather
  // than a broken document.
  const type = (VARIABLE_TYPES as readonly string[]).includes(String(raw.type))
    ? (raw.type as VariableType)
    : inferType(name);

  const options = listOf(raw.options, MAX_OPTIONS);
  const properties: VariableProperties | undefined = options.length ? { options } : undefined;

  return {
    name,
    label: textOf(raw.label, 120) || humanizeName(name),
    type,
    required: raw.required === true,
    ...(properties ? { properties } : {}),
    ...(textOf(raw.note, 240) ? { note: textOf(raw.note, 240) } : {})
  };
}

/** The prose this document had before, when the agent chose not to retype it. */
function carriedHtml(previous: PackPlan | null, name: string): string {
  if (!previous) return "";
  const key = slugifyFieldName(name);
  const match = previous.documents.find((document) => slugifyFieldName(document.name) === key);
  return match?.html ?? "";
}

function normaliseDocument(raw: RawDocument, previous: PackPlan | null): PlannedDocument | null {
  const name = textOf(raw.name, 120);
  if (!name) return null;

  const kind: PlannedKind = (PLANNED_KINDS as readonly string[]).includes(String(raw.kind))
    ? (raw.kind as PlannedKind)
    : "docx";

  const seen = new Set<string>();
  const fields: PlannedField[] = [];
  (Array.isArray(raw.fields) ? raw.fields : []).forEach((entry: RawField) => {
    const field = normaliseField(entry ?? {});
    // One entry per name: a document that asks for full_name twice would print
    // the same box twice on the candidate's form.
    if (!field || seen.has(field.name)) return;
    seen.add(field.name);
    fields.push(field);
  });

  let html = "";
  if (kind === "docx") {
    const written = typeof raw.html === "string" ? normaliseHtml(raw.html) : "";
    html = written || carriedHtml(previous, name);

    // Every placeholder in the prose has to be answerable. One the agent wrote
    // into a sentence but forgot to list would otherwise print as a blank in a
    // document somebody signs, so it becomes a field rather than a gap.
    placeholdersIn(html).forEach((placeholder) => {
      if (seen.has(placeholder)) return;
      seen.add(placeholder);
      fields.push({
        name: placeholder,
        label: humanizeName(placeholder),
        type: inferType(placeholder),
        required: true
      });
    });
  }

  const kept = fields.slice(0, MAX_FIELDS_PER_DOCUMENT);
  const names = new Set(kept.map((field) => field.name));

  const sections = (Array.isArray(raw.sections) ? raw.sections : [])
    .map((entry: { title?: unknown; description?: unknown; fields?: unknown }) => ({
      title: textOf(entry?.title, 120),
      description: textOf(entry?.description, 240) || undefined,
      // A section naming a field this document does not have would render an
      // empty heading, so the grouping is filtered down to what exists.
      fields: listOf(entry?.fields, MAX_FIELDS_PER_DOCUMENT)
        .map((field) => slugifyFieldName(field))
        .filter((field) => names.has(field))
    }))
    .filter((section) => section.title && section.fields.length);

  return {
    kind,
    name,
    ...(textOf(raw.purpose, 240) ? { purpose: textOf(raw.purpose, 240) } : {}),
    ...(kind === "docx" ? { html } : {}),
    fields: kept,
    ...(kind === "form" && sections.length ? { sections } : {})
  };
}

function normalisePlan(raw: unknown, previous: PackPlan | null): PackPlan | null {
  if (!raw || typeof raw !== "object") return null;
  const plan = raw as RawPlan;

  const documents = (Array.isArray(plan.documents) ? plan.documents : [])
    .slice(0, MAX_DOCUMENTS)
    .map((entry: RawDocument) => normaliseDocument(entry ?? {}, previous))
    .filter((document): document is PlannedDocument => document !== null);

  const name = textOf(plan.name, 120) || previous?.name || "";
  if (!name || !documents.length) return null;

  const assumptions = listOf(plan.assumptions, MAX_ASSUMPTIONS);
  return {
    name,
    ...(textOf(plan.description, 400) ? { description: textOf(plan.description, 400) } : {}),
    documents,
    ...(assumptions.length ? { assumptions } : {})
  };
}

function normaliseForm(raw: unknown): AgentForm | null {
  if (!raw || typeof raw !== "object") return null;
  const form = raw as RawForm;

  const seen = new Set<string>();
  const questions: AgentQuestion[] = [];

  (Array.isArray(form.questions) ? form.questions : []).forEach((entry: RawQuestion) => {
    const source = entry ?? {};
    const id = slugifyFieldName(textOf(source.id, 64)) || slugifyFieldName(textOf(source.label, 64));
    if (!id || seen.has(id)) return;

    const declared = (AGENT_QUESTION_TYPES as readonly string[]).includes(String(source.type))
      ? (source.type as AgentQuestionType)
      : "TEXT";
    const options = listOf(source.options, MAX_OPTIONS);
    // A choice with nothing to choose from renders as an empty dropdown the
    // person cannot get past, so it degrades to a box they can still answer.
    const type: AgentQuestionType =
      (declared === "DROPDOWN" || declared === "MULTISELECT") && !options.length ? "TEXT" : declared;

    seen.add(id);
    questions.push({
      id,
      label: textOf(source.label, 200) || humanizeName(id),
      type,
      ...(textOf(source.help, 240) ? { help: textOf(source.help, 240) } : {}),
      ...(source.required === true ? { required: true } : {}),
      ...(textOf(source.placeholder, 120) ? { placeholder: textOf(source.placeholder, 120) } : {}),
      ...(options.length ? { options } : {}),
      ...(textOf(source.defaultValue, 400) ? { defaultValue: textOf(source.defaultValue, 400) } : {})
    });
  });

  if (!questions.length) return null;
  return {
    title: textOf(form.title, 120) || "A few details",
    ...(textOf(form.description, 400) ? { description: textOf(form.description, 400) } : {}),
    questions: questions.slice(0, MAX_QUESTIONS),
    ...(textOf(form.submitLabel, 40) ? { submitLabel: textOf(form.submitLabel, 40) } : {})
  };
}

const DEFAULT_SAY: Record<AgentIntent, string> = {
  ask: "A few things I still need before I can lay this out.",
  plan: "Here is the pack as I would build it.",
  build: "Building it now.",
  message: "I did not follow that — say it again?"
};

function normaliseTurn(raw: RawTurn, previous: PackPlan | null): AgentTurn {
  let intent: AgentIntent = (AGENT_INTENTS as readonly string[]).includes(String(raw.intent))
    ? (raw.intent as AgentIntent)
    : "message";

  const form = normaliseForm(raw.form);
  // A turn that revises nothing still stands on the plan already agreed, which
  // is what lets "yes, build it" arrive with no plan attached.
  const plan = normalisePlan(raw.plan, previous) ?? previous;

  // The chat renders a form for "ask" and a pack for "plan"/"build". An intent
  // whose payload did not survive normalisation would draw an empty card with
  // nothing to answer, so it is read back as prose instead.
  if (intent === "ask" && !form) intent = "message";
  if ((intent === "plan" || intent === "build") && !planIsUsable(plan)) intent = "message";

  return {
    intent,
    say: textOf(raw.say, 4000) || DEFAULT_SAY[intent],
    ...(intent === "ask" && form ? { form } : {}),
    ...(intent !== "ask" && planIsUsable(plan) ? { plan } : {})
  };
}

// ---------------------------------------------------------------------------
// One turn
// ---------------------------------------------------------------------------

/**
 * Asks the model what to do next and returns it in the shape the chat renders.
 *
 * `session` holds the conversation up to the agent's previous turn; `userText`
 * is what the person has just said, and `answers` the raw form submission when
 * that is what they said it with.
 *
 * Never throws. A model that is down, slow or refusing comes back as the agent
 * saying so, because the conversation is the only place this feature has to
 * report anything and a rejected promise would leave the person looking at a
 * chat that simply stopped.
 */
export async function nextTurn(
  session: BuildSessionState,
  userText: string,
  answers?: Record<string, string>
): Promise<AgentTurn> {
  try {
    const raw = await generateJson<RawTurn>({
      prompt: buildPrompt(session, userText, answers),
      schema: TURN_SCHEMA,
      // Writing a contract, and judging what is genuinely still unknown rather
      // than assumable, is the whole task — this is not extraction.
      thinkingLevel: "high",
      timeoutMs: TURN_TIMEOUT_MS,
      fallback: { intent: "message", say: "" }
    });
    return normaliseTurn(raw, session.plan);
  } catch (error) {
    return {
      intent: "message",
      say: `I could not work that out just now. ${describeGeminiError(error)}`
    };
  }
}

// ---------------------------------------------------------------------------
// One step of the conversation
// ---------------------------------------------------------------------------

export interface TurnInput {
  text?: string;
  /** A form submission, keyed by question id. */
  answers?: Record<string, string>;
  /** Which message in the transcript carried the form being answered. */
  formIndex?: number;
}

function chatMessage(role: ChatMessage["role"], text: string): ChatMessage {
  return { id: nanoid(12), role, text, createdAt: new Date().toISOString() };
}

/**
 * The message whose form is being answered. The browser says which; a submission
 * that arrives without one — a retry, or a client that lost its place — is
 * matched to the last form shown, which is the only one it can be.
 */
function formMessageIndex(messages: ChatMessage[], hint?: number): number {
  if (typeof hint === "number" && hint >= 0 && hint < messages.length && messages[hint]?.form) {
    return hint;
  }
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index].form) return index;
  }
  return -1;
}

/**
 * BUILT belongs to the materialise step and is never taken back here: somebody
 * who carries on talking about a pack that already exists has not un-built it.
 */
function nextStatus(current: BuildStatus, plan: PackPlan | null): BuildStatus {
  if (current === "BUILT") return "BUILT";
  return planIsUsable(plan) ? "PLANNED" : "TALKING";
}

/**
 * One step of the conversation, from the person's input to the stored session.
 *
 * The whole step lives here rather than in the route because both routes take
 * it — opening a session with an opening line runs exactly the same step as
 * answering the twentieth form — and because the transcript, the plan and the
 * status have to move together or a reloaded page shows a form that was already
 * answered.
 *
 * Returns null when the session is gone, which the route turns into a 404.
 */
export async function advanceSession(
  sessionId: string,
  input: TurnInput
): Promise<{ session: BuildSessionState; turn: AgentTurn } | null> {
  const row = await prisma.buildSession.findUnique({ where: { id: sessionId } });
  if (!row) return null;

  const session = readSession(row);
  const messages = [...session.messages];
  const answers = readAnswers(input.answers);
  const typed = textOf(input.text, 8000);

  let said = typed;
  if (answers) {
    const index = formMessageIndex(messages, input.formIndex);
    const carrier = index >= 0 ? messages[index] : null;
    if (carrier?.form) {
      // The answers are frozen onto the message that asked for them, so the
      // transcript keeps a question and its answer as one thing and a reopened
      // session renders that form as answered rather than as still waiting.
      messages[index] = { ...carrier, answers };
      said = describeAnswers(carrier.form, answers);
    } else {
      // A submission whose form is no longer in the transcript still says
      // something, so it goes in as the pairs it carried rather than nothing.
      said =
        Object.entries(answers)
          .map(([id, value]) => `${humanizeName(id)}: ${value}`)
          .join(" · ") || "(skipped)";
    }
    if (typed) said = `${said} · ${typed}`;
  }
  if (said) messages.push(chatMessage("user", said));

  const turn = await nextTurn(session, said, answers ?? undefined);
  messages.push({
    ...chatMessage("agent", turn.say),
    ...(turn.form ? { form: turn.form } : {}),
    ...(turn.plan ? { plan: turn.plan } : {})
  });

  const plan = turn.plan ?? session.plan;
  const updated = await prisma.buildSession.update({
    where: { id: sessionId },
    data: {
      // Once the pack has a name it is a better label for the session than the
      // sentence somebody opened with.
      title: planIsUsable(plan) ? plan.name.slice(0, 120) : row.title,
      status: nextStatus(session.status, plan),
      messages: JSON.stringify(messages.slice(-MAX_MESSAGES)),
      plan: JSON.stringify(plan ?? {})
    }
  });

  return { session: readSession(updated), turn };
}
