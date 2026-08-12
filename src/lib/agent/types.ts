import type { VariableProperties, VariableType } from "../types";

/**
 * The document agent's contract.
 *
 * A person says what they need in their own words — "onboarding for engineers
 * in Bengaluru, offer letter and NDA, and collect Aadhaar and PAN" — and the
 * agent takes it from there: it asks for what it still needs by *rendering a
 * form into the conversation* rather than by asking twenty questions in prose,
 * proposes a pack, and then builds it for real.
 *
 * This file is the seam between the three halves of that — the model loop
 * (agent/engine.ts), the chat interface (components/build/…) and the step that
 * turns an approved plan into real rows (agent/materialise.ts). Nothing here
 * imports Prisma, so the browser can hold the same types the server does.
 */

// ---------------------------------------------------------------------------
// What the agent says back
// ---------------------------------------------------------------------------

export const AGENT_INTENTS = ["ask", "plan", "build", "message"] as const;
export type AgentIntent = (typeof AGENT_INTENTS)[number];

/**
 * One question the agent renders as a real input in the chat.
 *
 * The whole point of the interface: an agent that needs a joining date shows a
 * date picker, and one that needs to know which documents are wanted shows a
 * checklist. Typing free prose back at a chatbot is what this replaces.
 */
export interface AgentQuestion {
  /** Stable key the answer comes back under. */
  id: string;
  label: string;
  /** Reuses the product's own field vocabulary, so the renderer already exists. */
  type: AgentQuestionType;
  help?: string;
  required?: boolean;
  placeholder?: string;
  /** DROPDOWN / MULTISELECT. */
  options?: string[];
  /** Pre-filled from what the agent already inferred, so most answers are a nod. */
  defaultValue?: string;
}

export const AGENT_QUESTION_TYPES = [
  "TEXT",
  "TEXTAREA",
  "NUMBER",
  "EMAIL",
  "DATE",
  "DROPDOWN",
  "MULTISELECT",
  "CHECKBOX"
] as const;
export type AgentQuestionType = (typeof AGENT_QUESTION_TYPES)[number];

/** A form the agent renders into the conversation. */
export interface AgentForm {
  title: string;
  description?: string;
  questions: AgentQuestion[];
  /** Label for the submit button — "Looks right", "Use these". */
  submitLabel?: string;
}

/** One field of a document the agent is proposing. */
export interface PlannedField {
  /** lower_snake_case; becomes the `{{placeholder}}` and the pack variable. */
  name: string;
  label: string;
  type: VariableType;
  required: boolean;
  properties?: VariableProperties;
  /** Why the agent thinks this document needs it. Shown in the preview. */
  note?: string;
}

export const PLANNED_KINDS = ["docx", "form"] as const;
export type PlannedKind = (typeof PLANNED_KINDS)[number];

/**
 * One document in a proposed pack.
 *
 * `docx` carries real prose: the agent writes the letter, with `{{placeholders}}`
 * where the answers go, and it is converted to a genuine Word file through
 * src/lib/html-to-docx.ts — the same path the editor's save takes, so what the
 * agent builds is indistinguishable from what a person uploads.
 *
 * `form` carries no document at all, only questions, which is the right shape
 * for the things a candidate merely has to attach.
 */
export interface PlannedDocument {
  kind: PlannedKind;
  name: string;
  /** One line on what it is for. */
  purpose?: string;
  /**
   * docx only. Body HTML using the tags src/lib/html-to-docx.ts understands —
   * h1/h2/h3, p, strong, em, u, ul/ol/li, table/tr/td, hr — with placeholders
   * written literally as `{{full_name}}` in the text.
   */
  html?: string;
  /** The fields this document asks for, in the order they appear. */
  fields: PlannedField[];
  /** form only: headings the questions are grouped under. */
  sections?: { title: string; description?: string; fields: string[] }[];
}

/** The whole pack the agent is proposing, before anything is written. */
export interface PackPlan {
  name: string;
  description?: string;
  documents: PlannedDocument[];
  /** What the agent assumed without being told, so it can be corrected. */
  assumptions?: string[];
}

/** One turn from the model. */
export interface AgentTurn {
  intent: AgentIntent;
  /** What the agent says, in prose. Always present. */
  say: string;
  /** intent "ask": the form to render into the conversation. */
  form?: AgentForm;
  /** intent "plan" or "build": the pack as it now stands. */
  plan?: PackPlan;
}

// ---------------------------------------------------------------------------
// The conversation
// ---------------------------------------------------------------------------

export type ChatRole = "user" | "agent";

export interface ChatMessage {
  id: string;
  role: ChatRole;
  /** Prose. For a user answering a form, a readable summary of what they chose. */
  text: string;
  createdAt: string;
  /** Set on an agent message that rendered a form. */
  form?: AgentForm;
  /** The answers given to `form`, once submitted. Frozen into the transcript. */
  answers?: Record<string, string>;
  /** Set on an agent message that proposed a pack. */
  plan?: PackPlan;
}

export interface BuildSessionState {
  id: string;
  title: string;
  status: BuildStatus;
  messages: ChatMessage[];
  /** The plan as it currently stands, carried between turns. */
  plan: PackPlan | null;
  /** Set once the pack exists. */
  groupId: string | null;
  createdAt: string;
  updatedAt: string;
}

export const BUILD_STATUSES = ["TALKING", "PLANNED", "BUILT", "FAILED"] as const;
export type BuildStatus = (typeof BUILD_STATUSES)[number];

/** What materialising a plan produced. */
export interface BuildResult {
  groupId: string;
  documents: { templateId: string; name: string; kind: PlannedKind; fields: number }[];
  warnings: string[];
}

// ---------------------------------------------------------------------------
// Shared helpers — used by both the model loop and the browser
// ---------------------------------------------------------------------------

export const EMPTY_PLAN: PackPlan = { name: "", documents: [] };

/** A plan is worth showing once it has a name and something in it. */
export function planIsUsable(plan: PackPlan | null | undefined): plan is PackPlan {
  return Boolean(plan?.name?.trim() && plan.documents?.length);
}

/** Total distinct fields across a plan, which is what the preview counts. */
export function planFieldCount(plan: PackPlan): number {
  const names = new Set<string>();
  plan.documents.forEach((document) =>
    document.fields.forEach((field) => names.add(field.name))
  );
  return names.size;
}

/** Turns a set of form answers into the one line that goes into the transcript. */
export function describeAnswers(form: AgentForm, answers: Record<string, string>): string {
  const parts = form.questions
    .map((question) => {
      const value = answers[question.id];
      if (!value) return null;
      return `${question.label}: ${value}`;
    })
    .filter(Boolean);
  return parts.length ? parts.join(" · ") : "(skipped)";
}
