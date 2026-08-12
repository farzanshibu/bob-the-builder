import { prisma } from "./db";
import { getFile, putFile } from "./storage";
import { sheetOutline } from "./xlsx";
import { buildDocxDefinition } from "./docx";
import { readDocxText, writeDocxTags, decodeXml } from "./docx-edit";
import { parseConditions, reconcileConditions, repeatBlockNames } from "./conditions";
import { parseJson, syncTemplateVariables } from "./variables";
import { humanizeName, isValidFieldName, slugifyFieldName } from "./field-names";
import { generateJson, geminiModel, describeGeminiError, type ResponseSchema } from "./vertex";
import {
  VARIABLE_TYPES,
  readAnalysis,
  type AnalyzedField,
  type TemplateAnalysis,
  type TemplateDefinition,
  type VariableProperties,
  type VariableType
} from "./types";

/**
 * Reading an uploaded document with a model.
 *
 * The parser already knows what a `{{placeholder}}` is; what it cannot know is
 * whether the file was templated *well*. A consent letter arrives with half its
 * blanks ruled in underscores and no tags at all, a spreadsheet calls the same
 * thing `emp_nm` on one sheet and `employee` on another, and `joining` is typed
 * as text when every value it will ever hold is a date. Those are judgements
 * about prose, which is what the model is for.
 *
 * Nothing downstream depends on the result. It is shown to an admin in the setup
 * wizard, checked, and applied a field at a time — so a wrong reading costs a
 * click, never a broken document.
 */

/** Prompts stay well inside the model's window and its bill. */
const MAX_EXCERPT_CHARS = 20_000;

// ---------------------------------------------------------------------------
// Turning a stored template back into something readable
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&nbsp;": " "
};

function decodeEntities(input: string): string {
  return input.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (match) => ENTITIES[match] ?? match);
}

/** Opening tag of a conditional region in the stored preview HTML. */
const BLOCK_OPEN =
  /^<(div|span) class="df-block[^"]*"[^>]*data-block="([^"]+)"[^>]*data-inverted="(true|false)"[^>]*>$/;

/**
 * The preview HTML back to plain text, with the markers the parser left behind
 * written the way an author would have typed them.
 *
 * The model has to see `{{full_name}}` sitting in its sentence to judge whether
 * the name and type fit it, and has to see the region wrappers to know a clause
 * is conditional — so both go back in before the tags come out.
 *
 * Regions are matched by walking the tags rather than by a pair of replacements,
 * because the closing `{{/name}}` has to be emitted at the right `</div>` and
 * nothing in that closing tag says which region it ends. Getting this wrong is
 * not cosmetic: an excerpt that opens three regions and closes none reads as a
 * broken document, and the model dutifully reports the corruption we invented.
 */
export function docxExcerpt(html: string): string {
  const withTokens = html.replace(
    /<span class="df-slot"[^>]*data-variable="([^"]+)"[^>]*><\/span>/g,
    (_full, name: string) => `{{${name}}}`
  );

  // One entry per open div/span, carrying the region name where it opened one.
  const stack: { tag: string; block: string | null }[] = [];
  const out: string[] = [];

  for (const piece of withTokens.split(/(<[^>]+>)/)) {
    if (!piece.startsWith("<")) {
      out.push(piece);
      continue;
    }

    const open = BLOCK_OPEN.exec(piece);
    if (open) {
      const [, tag, name, inverted] = open;
      stack.push({ tag, block: name });
      out.push(`\n{{${inverted === "true" ? "^" : "#"}${name}}}\n`);
      continue;
    }

    const plainOpen = /^<(div|span)\b[^>]*>$/.exec(piece);
    if (plainOpen) {
      stack.push({ tag: plainOpen[1], block: null });
      continue;
    }

    const close = /^<\/(div|span)>$/.exec(piece);
    if (close) {
      // An unbalanced document would pop somebody else's entry, so only a
      // matching tag closes one; anything stranger is left as plain text.
      const last = stack[stack.length - 1];
      if (last && last.tag === close[1]) {
        stack.pop();
        if (last.block) out.push(`\n{{/${last.block}}}\n`);
        else if (close[1] === "div") out.push("\n");
        continue;
      }
    }

    if (/^<\/(p|h[1-6]|li|tr)>$/.test(piece)) out.push("\n");
    else if (/^<\/t[dh]>$/.test(piece)) out.push("\t");
    else if (/^<br\s*\/?>$/.test(piece)) out.push("\n");
  }

  return decodeEntities(out.join(""))
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * The document as text the model can read, whichever kind it is.
 *
 * A spreadsheet is re-read from its original binary rather than from the parsed
 * definition, because the definition holds only cells that already contain a
 * placeholder — and a question nobody tagged is precisely what wants finding.
 */
export async function documentExcerpt(template: {
  fileType: string;
  storageKey: string;
  definition: string;
}): Promise<string> {
  const definition = parseJson<TemplateDefinition>(template.definition, {
    kind: "docx",
    html: "",
    tokens: [],
    warnings: []
  } as TemplateDefinition);

  let text = "";
  if (definition.kind === "docx") {
    text = docxExcerpt(definition.html);
  } else if (definition.kind === "xlsx") {
    try {
      text = await sheetOutline(await getFile(template.storageKey));
    } catch {
      // Unreadable binary: fall back to the cells the parser did record, so the
      // analysis is thinner rather than absent.
      text = definition.cells
        .map((cell) => `${cell.sheet}!${cell.cell}\t${cell.nearbyLabel ?? ""}\t${cell.raw}`)
        .join("\n");
    }
  } else {
    text = definition.fields.map((name) => `{{${name}}}`).join("\n");
  }

  return text.length > MAX_EXCERPT_CHARS
    ? `${text.slice(0, MAX_EXCERPT_CHARS)}\n… (truncated)`
    : text;
}

// ---------------------------------------------------------------------------
// The prompt
// ---------------------------------------------------------------------------

const ANALYSIS_SCHEMA: ResponseSchema = {
  type: "object",
  properties: {
    documentType: {
      type: "string",
      description: "What kind of document this is, two or three words. e.g. 'Offer letter'."
    },
    summary: { type: "string", description: "One sentence on what the document does." },
    fields: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: {
            type: "string",
            description: "lower_snake_case placeholder name, [a-z0-9_] only."
          },
          label: { type: "string", description: "What to call it on a form, in sentence case." },
          type: { type: "string", enum: [...VARIABLE_TYPES] },
          required: { type: "boolean" },
          origin: {
            type: "string",
            enum: ["existing", "suggested"],
            description:
              "'existing' if the document already contains {{name}}; 'suggested' if this is a blank with no placeholder."
          },
          evidence: {
            type: "string",
            description: "The sentence or cell this was found in, quoted from the document."
          },
          location: { type: "string", description: "Sheet!Cell for a spreadsheet, else empty." },
          sampleValue: { type: "string", description: "A plausible filled value." },
          confidence: { type: "number", description: "0 to 1." },
          note: { type: "string", description: "Why this type or label, one short clause." }
        },
        required: ["name", "label", "type", "required", "origin"]
      }
    },
    checks: {
      type: "array",
      items: {
        type: "object",
        properties: {
          severity: { type: "string", enum: ["error", "warning", "info"] },
          message: { type: "string" },
          field: { type: "string" }
        },
        required: ["severity", "message"]
      }
    }
  },
  required: ["documentType", "summary", "fields", "checks"]
};

function buildPrompt(input: {
  name: string;
  fileType: string;
  existing: { name: string; label: string; type: string }[];
  /** Everything the rest of the pack already asks for, so names can be reused. */
  pool: { name: string; label: string; type: string }[];
  excerpt: string;
}): string {
  const existingList = input.existing.length
    ? input.existing.map((v) => `- {{${v.name}}} — label "${v.label}", type ${v.type}`).join("\n")
    : "(none — this document has no placeholders yet)";

  const poolList = input.pool.length
    ? input.pool.map((v) => `- {{${v.name}}} — "${v.label}", type ${v.type}`).join("\n")
    : "(nothing yet — this is the first document in the pack)";

  return `You are reviewing a document that has been turned into a fillable template.

A template is an ordinary ${input.fileType === "xlsx" ? "Excel workbook" : "Word document"} in which
the parts a person must fill in are written as {{placeholder}} tags. A conditional
clause is wrapped as {{#tag}} … {{/tag}}, and {{^tag}} … {{/tag}} prints when the
tag is false. An image or a signature is written {{%tag}}.

DOCUMENT NAME: ${input.name}

PLACEHOLDERS THE PARSER ALREADY FOUND IN THIS DOCUMENT:
${existingList}

FIELDS THE REST OF THE PACK ALREADY ASKS FOR:
${poolList}

DOCUMENT CONTENT:
"""
${input.excerpt}
"""

Do three things.

1. Say what this document is (documentType) and what it does (summary, one sentence).

2. List its fields.
   - For every placeholder above, emit one entry with origin "existing", keeping
     its name EXACTLY as written. Give it the label and type it should have,
     judged from the sentence it sits in — not from its name alone. Use type DATE
     for anything that will hold a date, NUMBER only for values that are
     arithmetic (amounts, counts — never account numbers or PINs, which keep
     leading zeros and must stay TEXT or ID), EMAIL for addresses, SIGNATURE for
     a place someone signs, IMAGE for a photograph, FILE for a document to be
     attached, LONGCONTENT for a paragraph the reader must read back,
     TEXTAREA for a few lines like an address, CHECKBOX for a yes/no, and
     DROPDOWN only where the document itself lists the choices.
   - Then find every blank the document rules or names but that has NO
     placeholder: runs of underscores or dots, "( )" gaps, a labelled cell left
     empty, a line like "Name: ____". Emit each with origin "suggested".
   - evidence must be text quoted from the document, so a person can find it.
   - required is false for anything a document can legitimately print without.

   NAMING IS THE IMPORTANT PART. One name is one question a candidate is asked,
   and every blank carrying that name prints the same answer. So:
   - **One answer, one name — even across several blanks.** This document asks
     for the same person's name at the top, on the shipping line and under the
     signature. That is ONE field. Emit one entry PER BLANK, all four fields
     identical except \`evidence\`, all sharing the SAME name. Do not invent
     \`employee_name_2\`, and do not emit a single entry and leave the other
     blanks out — every blank that answer fills needs its own entry so it can be
     written into the page.
   - **Reuse a name the pack already has.** If a blank asks for something listed
     under "FIELDS THE REST OF THE PACK ALREADY ASKS FOR", use that exact name.
     A gap certificate's deponent and an undertaking's prospective employee are
     the same person; giving them different names asks the candidate to type
     their name twice for no reason. Match on meaning, not spelling.
   - Only give a genuinely new answer a new name.
   - Two blanks are the same answer only if they are ALWAYS the same. A joining
     date and an execution date usually differ; a shipping address and a
     residential address may differ. When in doubt, keep them apart and raise it
     as a check instead.

3. List the checks a careful reviewer would raise (checks). Use severity
   "error" for something that will produce a broken or wrong document, "warning"
   for something likely mis-templated, and "info" for a remark. Real examples:
   a placeholder whose name means nothing in context; two placeholders that ask
   for the same thing under different names; a type that will print wrongly; a
   date with no format shown; a signature block with no signature placeholder; a
   conditional region that can never be false; a blank that is ruled but untagged.
   If nothing is wrong, return an empty list rather than inventing a remark.

Return only fields that are genuinely in the document. Do not invent.`;
}

// ---------------------------------------------------------------------------
// Running it
// ---------------------------------------------------------------------------

/** Names the model returns are cleaned the same way a person's typing would be. */
function normalizeField(raw: AnalyzedField, existing: Set<string>): AnalyzedField | null {
  const name = slugifyFieldName(String(raw.name ?? ""));
  if (!name || !isValidFieldName(name)) return null;

  // The model was told to keep existing names exactly; if it renamed one anyway,
  // whether the name is in the pool is the only thing that decides the origin.
  const origin = existing.has(name) ? "existing" : "suggested";
  const type = (VARIABLE_TYPES as readonly string[]).includes(raw.type)
    ? (raw.type as VariableType)
    : "TEXT";

  return {
    name,
    label: String(raw.label ?? "").trim() || humanizeName(name),
    type,
    required: raw.required === true,
    origin,
    evidence: raw.evidence ? String(raw.evidence).slice(0, 400) : undefined,
    location: raw.location ? String(raw.location).slice(0, 60) : undefined,
    sampleValue: raw.sampleValue ? String(raw.sampleValue).slice(0, 120) : undefined,
    confidence: typeof raw.confidence === "number" ? Math.max(0, Math.min(1, raw.confidence)) : undefined,
    note: raw.note ? String(raw.note).slice(0, 240) : undefined
  };
}

/**
 * Reads one document and stores the result on its row.
 *
 * Never throws: a failed reading is written as a FAILED analysis carrying the
 * reason, because the wizard shows one card per document and a rejected promise
 * would take the other cards down with it.
 */
export async function analyzeTemplate(templateId: string): Promise<TemplateAnalysis> {
  const template = await prisma.documentTemplate.findUnique({
    where: { id: templateId },
    include: {
      instances: { include: { variable: true } }
    }
  });
  if (!template) throw new Error("Template not found");

  await prisma.documentTemplate.update({
    where: { id: templateId },
    data: { analysisStatus: "PENDING" }
  });

  const existing = new Map<string, { name: string; label: string; type: string }>();
  template.instances.forEach(({ variable }) => {
    if (!existing.has(variable.name)) {
      existing.set(variable.name, {
        name: variable.name,
        label: variable.label,
        type: variable.type
      });
    }
  });

  /**
   * What the rest of the pack already asks for.
   *
   * Without this each document is read in isolation, and the second one invents
   * `deponent_name` for what the first already calls `prospective_employee` —
   * so the candidate types their name once per document. Naming is the only
   * mechanism this product has for sharing an answer, which makes handing the
   * model the pool the difference between a pack that shares and one that does
   * not.
   */
  const pool = (
    await prisma.globalVariable.findMany({
      where: { groupId: template.groupId },
      orderBy: { createdAt: "asc" }
    })
  )
    .filter((variable) => !existing.has(variable.name))
    .map((variable) => ({ name: variable.name, label: variable.label, type: variable.type }));

  let analysis: TemplateAnalysis;
  try {
    const excerpt = await documentExcerpt(template);
    if (!excerpt.trim()) throw new Error("There is no readable text in this document.");

    const answer = await generateJson<{
      documentType?: string;
      summary?: string;
      fields?: AnalyzedField[];
      checks?: TemplateAnalysis["checks"];
    }>({
      prompt: buildPrompt({
        name: template.name,
        fileType: template.fileType,
        existing: Array.from(existing.values()),
        pool,
        excerpt
      }),
      schema: ANALYSIS_SCHEMA,
      // Judging whether a blank is a date or a name is the whole task, and it is
      // read once per upload — worth the extra thinking.
      thinkingLevel: "high"
    });

    const names = new Set(existing.keys());
    const fields = (answer.fields ?? [])
      .map((field) => normalizeField(field, names))
      .filter((field): field is AnalyzedField => field !== null);

    /**
     * One entry per placeholder for an existing field, but one entry per *blank*
     * for a suggested one.
     *
     * A document asks for the same person's name at the top, on the shipping
     * line and under the signature. That is one question and one variable — and
     * three places on the page that have to be written into. Collapsing them by
     * name would leave two blanks empty; keeping them apart by name would ask
     * the candidate three times. So the name is shared and the evidence is what
     * distinguishes the entries.
     */
    const deduped = new Map<string, AnalyzedField>();
    fields.forEach((field) => {
      const key =
        field.origin === "suggested" ? `${field.name} ${field.evidence ?? ""}` : field.name;
      if (!deduped.has(key)) deduped.set(key, field);
    });

    analysis = {
      status: "READY",
      model: geminiModel(),
      ranAt: new Date().toISOString(),
      documentType: answer.documentType?.slice(0, 80),
      summary: answer.summary?.slice(0, 400),
      fields: Array.from(deduped.values()),
      checks: (answer.checks ?? []).slice(0, 40)
    };
  } catch (error) {
    analysis = {
      status: "FAILED",
      model: geminiModel(),
      ranAt: new Date().toISOString(),
      fields: [],
      checks: [],
      error: describeGeminiError(error)
    };
  }

  await prisma.documentTemplate.update({
    where: { id: templateId },
    data: { analysis: JSON.stringify(analysis), analysisStatus: analysis.status }
  });

  return analysis;
}

/**
 * Reads several documents at once.
 *
 * Each is an independent call taking tens of seconds, so a pack of five read in
 * sequence is a wait nobody sits through. `allSettled` rather than `all` because
 * one unreadable file must not lose the other four readings — and
 * `analyzeTemplate` already records its own failures, so a rejection here can
 * only be something truly unexpected.
 */
export async function analyzeTemplates(templateIds: string[]) {
  const settled = await Promise.allSettled(templateIds.map((id) => analyzeTemplate(id)));
  return templateIds.map((id, index) => {
    const outcome = settled[index];
    return {
      templateId: id,
      analysis:
        outcome.status === "fulfilled"
          ? outcome.value
          : ({
              status: "FAILED",
              fields: [],
              checks: [],
              error: describeGeminiError(outcome.reason)
            } satisfies TemplateAnalysis)
    };
  });
}

// ---------------------------------------------------------------------------
// Writing a suggested field into the document
// ---------------------------------------------------------------------------

/**
 * A run of characters a printed form rules a blank with: underscores, dots, or
 * the long dashes Word substitutes for them. Three is the shortest run that is
 * unambiguously a blank rather than punctuation.
 */
const BLANK_RUN = /[_—–.]{3,}/g;

/** Text as it compares: case folded, runs of space collapsed, blanks removed. */
function compareKey(text: string): string {
  return text
    .replace(BLANK_RUN, " ")
    .replace(/[^a-z0-9]+/gi, " ")
    .trim()
    .toLowerCase();
}

export interface BlankSite {
  /** Index into the HTML where the run starts. */
  start: number;
  end: number;
  /** Plain text before and after, for recognising which blank the model meant. */
  before: string;
  after: string;
  /** Both sides together, used only when the quote carries no blank of its own. */
  context: string;
}

/**
 * Every blank in the document, with the words around it.
 *
 * Found in the HTML rather than in an excerpt, because the offset has to be one
 * we can actually write to. The context is taken from the surrounding text with
 * tags stripped, which is what makes it comparable with a sentence the model
 * quoted out of its own reading of the page.
 */
export function findBlankSites(source: string): BlankSite[] {
  // HTML is still accepted, because the checks exercise this against a page of
  // markup; a docx's flattened text has no tags and passes through unchanged.
  const isHtml = /<[a-z/!]/i.test(source);
  const clean = (text: string) =>
    (isHtml ? decodeEntities(text.replace(/<[^>]+>/g, " ")) : decodeXml(text)).replace(/\s+/g, " ");

  const spans: { start: number; end: number }[] = [];
  BLANK_RUN.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = BLANK_RUN.exec(source)) !== null) {
    // A run inside a tag is markup — a data URI, a class name — never a blank.
    if (isHtml) {
      const openTag = source.lastIndexOf("<", match.index);
      const closeTag = source.lastIndexOf(">", match.index);
      if (openTag > closeTag) continue;
    }

    /**
     * A rule drawn as `______ ______` is one blank a person writes one answer
     * on, not two. Word breaks these apart all the time — a space, a tab, a run
     * boundary — and counting them separately leaves a spare site that steals
     * the next field and shifts every placement after it down the page.
     *
     * A line break does separate them, though: two rules on consecutive lines
     * are two questions.
     */
    const previous = spans[spans.length - 1];
    const between = source.slice(previous?.end ?? 0, match.index);
    if (previous && !clean(between).trim() && !between.includes("\n")) {
      previous.end = match.index + match[0].length;
      continue;
    }

    spans.push({ start: match.index, end: match.index + match[0].length });
  }

  return spans.map(({ start, end }) => {
    const before = clean(source.slice(Math.max(0, start - 300), start));
    const after = clean(source.slice(end, end + 300));
    return { start, end, before, after, context: `${before} ${after}` };
  });
}

function words(text: string): string[] {
  return compareKey(text).split(" ").filter(Boolean);
}

/** Share of `wanted` that appears in `found`, ignoring order. */
function overlap(wanted: string[], found: string[]): number {
  if (!wanted.length) return 1;
  const pool = new Set(found);
  return wanted.filter((word) => pool.has(word)).length / wanted.length;
}

/**
 * How well a blank in the document matches the one the model quoted.
 *
 * Scored on the words *immediately* either side rather than on the whole
 * sentence, because a contract says the same things repeatedly and two blanks
 * three lines apart share most of their vocabulary. The quoted sentence
 * contains its own blank, so it splits into a left phrase and a right phrase,
 * and each is compared with the same side of the candidate — which is what
 * tells "On this day ____, I have executed" apart from the address rule that
 * sits just above it.
 */
export function matchScore(evidence: string, site: BlankSite): number {
  const parts = evidence.split(BLANK_RUN);
  BLANK_RUN.lastIndex = 0;

  /**
   * A quote with no blank in it — "Address:" — says what the field is for but
   * not where it goes. There is nothing to anchor a write to, and a phrase that
   * short matches half the page, so it is left for a person to place. Reporting
   * it is the honest outcome; guessing shifts every field after it.
   */
  if (parts.length < 2) return 0;

  const NEAR = 6;
  const wantedBefore = words(parts[0]).slice(-NEAR);
  const wantedAfter = words(parts.slice(1).join(" ")).slice(0, NEAR);
  const foundBefore = words(site.before).slice(-NEAR);
  const foundAfter = words(site.after).slice(0, NEAR);

  // A blank at the very end of a line quotes nothing after it. That side is
  // unknown rather than perfect, so the score rests on the side that does carry
  // words — scoring an absent side as a match would hand every such field a
  // free half mark and let the wrong blank win on the strength of it.
  if (!wantedBefore.length && !wantedAfter.length) return 0;
  if (!wantedBefore.length) return overlap(wantedAfter, foundAfter);
  if (!wantedAfter.length) return overlap(wantedBefore, foundBefore);

  const before = overlap(wantedBefore, foundBefore);
  const after = overlap(wantedAfter, foundAfter);

  // Both sides must be recognisable. Averaging would let a blank score well on
  // a familiar lead-in alone, which is exactly how the wrong one gets chosen.
  return Math.min(before, after) * 0.5 + ((before + after) / 2) * 0.5;
}

/**
 * How far apart two fractional positions are, as a penalty on the match.
 *
 * The model reads a document from the top and lists what it finds as it goes,
 * so the Nth suggestion is very probably the Nth blank. That is a weak signal
 * and never overrules the words — a contract repeats "(Name)" and "(address)"
 * enough that two blanks can genuinely tie on text alone, and this is what
 * separates them when they do.
 */
const ORDER_WEIGHT = 0.35;

function orderPenalty(expected: number, actual: number): number {
  return 1 - ORDER_WEIGHT * Math.abs(expected - actual);
}

/**
 * Enough of the sentence has to line up before a blank is written into a
 * contract. Two thirds is deliberately strict: the cost of getting this wrong
 * is a placeholder in the wrong sentence of a document somebody signs, and the
 * cost of being too cautious is one field somebody adds by hand.
 */
const MATCH_THRESHOLD = 0.6;

export interface SuggestionOutcome {
  name: string;
  applied: boolean;
  /** Which blank this outcome is about, when one name covers several. */
  evidence?: string;
  reason?: string;
}

/** The minimum a field needs to know about itself to be placed. */
export interface PlaceableField {
  name: string;
  evidence?: string;
}

/**
 * Decides which blank each suggested entry belongs in.
 *
 * Pure, and separated from the writing on purpose: this is the judgement the
 * whole feature rests on, so it can be exercised against a real contract's
 * awkward passages without a database or a model in the way.
 *
 * Keyed by the entry's position in `fields` rather than by its name, because a
 * name is deliberately not unique here: one answer written into three blanks is
 * three entries sharing a name, which is exactly how the candidate comes to be
 * asked for it once and see it printed three times.
 *
 * Every entry is scored against every blank, all the pairings are ranked
 * together, and the best are taken until an entry or a blank is used up. Scoring
 * one entry at a time would let whichever was considered first take a blank a
 * later, stronger match needed.
 *
 * `order` is the model's own list, top to bottom, which is where the positional
 * prior comes from. It matters more than it looks: a contract says "(Name)" and
 * "(address)" in several places, and two blanks can tie on words alone.
 */
export function planPlacements(
  sites: BlankSite[],
  fields: PlaceableField[],
  order: PlaceableField[] = fields
): Map<number, number> {
  // Position in the model's list, found by identity so repeated names do not
  // all collapse onto the first one's expected place.
  const expected = new Map<PlaceableField, number>(
    order.map((field, index, all) => [field, all.length > 1 ? index / (all.length - 1) : 0])
  );

  const scored = fields
    .flatMap((field, fieldIndex) =>
      field.evidence
        ? sites.map((site, index) => ({
            fieldIndex,
            index,
            score:
              matchScore(field.evidence as string, site) *
              orderPenalty(
                expected.get(field) ?? 0,
                sites.length > 1 ? index / (sites.length - 1) : 0
              )
          }))
        : []
    )
    .sort((a, b) => b.score - a.score);

  const placement = new Map<number, number>();
  const taken = new Set<number>();
  scored.forEach(({ fieldIndex, index, score }) => {
    if (score < MATCH_THRESHOLD) return;
    if (placement.has(fieldIndex) || taken.has(index)) return;
    placement.set(fieldIndex, index);
    taken.add(index);
  });

  return placement;
}

/**
 * Turns suggested fields into real placeholders in the document.
 *
 * The model located each blank by quoting the sentence it sits in. That quote
 * is the whole basis for writing into the file: every blank in the page is
 * scored against it, the best is taken when it clears the threshold, and a
 * field whose sentence cannot be found unambiguously is left alone and reported
 * rather than guessed at. A contract is not the place to be approximately right.
 *
 * The write itself goes through the editor's own save: the HTML becomes a real
 * .docx through html-to-docx, and that binary is re-parsed by the same code an
 * upload takes — so a document the analysis touched is indistinguishable from
 * one somebody templated by hand.
 */
export async function applySuggestions(
  templateId: string,
  names: string[]
): Promise<{ outcomes: SuggestionOutcome[]; written: number }> {
  const template = await prisma.documentTemplate.findUnique({ where: { id: templateId } });
  if (!template) throw new Error("Template not found");
  if (template.fileType !== "docx") {
    throw new Error("Only Word documents can have placeholders written into them.");
  }

  const analysis = readAnalysis(template.analysis, template.analysisStatus);
  const wanted = new Set(names);
  const chosen = analysis.fields.filter(
    (field) => wanted.has(field.name) && field.origin === "suggested"
  );

  const outcomes: SuggestionOutcome[] = [];

  /**
   * Matched against the *file*, not against its preview.
   *
   * The offsets found here are written straight back into the same text nodes,
   * which is what lets the logo, the footer, the justification and the fonts
   * survive. Working from mammoth's HTML and converting back would rebuild the
   * document from a reading of it, and a letter on a company's letterhead has
   * to still be on it afterwards.
   */
  const original = await getFile(template.storageKey);
  const source = readDocxText(original);
  const sites = findBlankSites(source.text);

  // `all` rather than `chosen`: the position a suggestion is expected at comes
  // from its place in the whole list the model wrote, not from whichever subset
  // somebody happened to tick.
  const placement = planPlacements(
    sites,
    chosen,
    analysis.fields.filter((field) => field.origin === "suggested")
  );

  chosen.forEach((field, index) => {
    if (placement.has(index)) return;
    // `test` on a /g regex advances lastIndex, which would make the next call
    // start mid-string and answer differently for the same input.
    BLANK_RUN.lastIndex = 0;
    outcomes.push({
      name: field.name,
      applied: false,
      evidence: field.evidence,
      reason: !field.evidence
        ? "It quoted no sentence, so there is nothing to locate it by."
        : !BLANK_RUN.test(field.evidence)
          ? "The sentence it quoted has no ruled blank in it, so there is no spot to write into."
          : "The sentence it quoted could not be matched to a blank in the document."
    });
  });

  if (!placement.size) return { outcomes, written: 0 };

  const edits = Array.from(placement.entries()).map(([fieldIndex, siteIndex]) => {
    const field = chosen[fieldIndex];
    const site = sites[siteIndex];
    // A signature or a photograph is printed as a picture, which the generator
    // only does for the `%` form of the tag.
    const sigil = field.type === "SIGNATURE" || field.type === "IMAGE" ? "%" : "";
    outcomes.push({ name: field.name, applied: true, evidence: field.evidence });
    return { field, start: site.start, end: site.end, tag: `{{${sigil}${field.name}}}` };
  });

  const buffer = writeDocxTags(original, edits);
  const rebuilt = await buildDocxDefinition(buffer);
  const conditions = reconcileConditions(parseConditions(template.conditions), rebuilt.blocks ?? []);
  const storageKey = await putFile(
    `uploads/${template.groupId}`,
    template.name.endsWith(".docx") ? template.name : `${template.name}.docx`,
    buffer
  );

  await prisma.documentTemplate.update({
    where: { id: templateId },
    data: {
      storageKey,
      definition: JSON.stringify(rebuilt),
      conditions: JSON.stringify(conditions)
    }
  });

  await syncTemplateVariables(templateId, template.groupId, rebuilt, {
    repeatBlocks: repeatBlockNames(conditions)
  });

  /**
   * The parser has just invented a variable per new placeholder, guessing its
   * type from the name alone — and guessing badly, because a name written for a
   * person reads nothing like one written for `inferType`: "shipping" contains
   * "pin", so a shipping name arrives as a number. The reading knows what each
   * blank is actually for, so its typing is written over that guess.
   */
  const typed = new Map(edits.map((edit) => [edit.field.name, edit.field]));
  await writeTyping(template.groupId, Array.from(typed.values()));

  return { outcomes, written: edits.length };
}

/**
 * Writes accepted suggestions onto the pack's pool.
 *
 * This is the half that only ever edits a variable somebody already has. Making
 * a *new* placeholder out of a blank on the page is applySuggestions above,
 * which has to write into the binary and is held to a much higher bar.
 */
export async function applyAnalysis(
  templateId: string,
  names: string[]
): Promise<{ applied: string[]; skipped: string[] }> {
  const template = await prisma.documentTemplate.findUnique({ where: { id: templateId } });
  if (!template) throw new Error("Template not found");

  const analysis = readAnalysis(template.analysis, template.analysisStatus);
  const wanted = new Set(names);
  const chosen = analysis.fields.filter(
    (field) => wanted.has(field.name) && field.origin === "existing"
  );

  const applied = await writeTyping(template.groupId, chosen);
  const skipped = names.filter((name) => !applied.includes(name));
  return { applied, skipped };
}

/**
 * Puts the reading's label, type and requiredness onto the pack's variables.
 *
 * Shared by both halves on purpose. A field that has just been written into the
 * document needs this every bit as much as one that was already a placeholder —
 * more, in fact, since it has no history and the parser's name-based guess is
 * all it would otherwise have.
 */
async function writeTyping(groupId: string, fields: AnalyzedField[]): Promise<string[]> {
  const applied: string[] = [];

  for (const field of fields) {
    const variable = await prisma.globalVariable.findUnique({
      where: { groupId_name: { groupId, name: field.name } }
    });
    if (!variable) continue;

    const properties = parseJson<VariableProperties>(variable.properties, {});
    await prisma.globalVariable.update({
      where: { id: variable.id },
      data: {
        label: field.label,
        type: field.type,
        properties: JSON.stringify({
          ...properties,
          required: field.required,
          // A type change that turns a field hidden or back is the admin's to
          // make in the inspector; the reading only ever sets required.
          hidden: properties.hidden ?? field.type === "HIDDEN"
        })
      }
    });
    applied.push(field.name);
  }

  return applied;
}
