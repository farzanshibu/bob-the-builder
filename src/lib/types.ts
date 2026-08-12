export const VARIABLE_TYPES = [
  "TEXT",
  "TEXTAREA",
  "LONGCONTENT",
  "NUMBER",
  "EMAIL",
  "DATE",
  "DROPDOWN",
  "CHECKBOX",
  "FILE",
  "ID",
  "IMAGE",
  "SIGNATURE",
  "HIDDEN"
] as const;

export type VariableType = (typeof VARIABLE_TYPES)[number];

/**
 * The two types whose answers run to paragraphs. "Long text" is a few lines —
 * an address, a remark. "Long content" is the message itself: a covering
 * letter, a declaration, terms someone has to read back later.
 *
 * Everything else about them is the same as TEXT, deliberately — the same
 * validation, the same aliasing, the same `linebreaks: true` docx render. What
 * they buy is the treatment in src/components/LongTextValue.tsx: a box that
 * keeps its height and scrolls instead of running off the card, with the whole
 * answer one click away in a dialog. Nothing here is ever truncated for good.
 */
export function isLongTextType(type: VariableType): boolean {
  return type === "TEXTAREA" || type === "LONGCONTENT";
}

export const VARIABLE_TYPE_LABELS: Record<VariableType, string> = {
  TEXT: "Text",
  TEXTAREA: "Long text",
  LONGCONTENT: "Long content",
  NUMBER: "Number",
  EMAIL: "Email",
  DATE: "Date",
  DROPDOWN: "Dropdown",
  CHECKBOX: "Checkbox",
  FILE: "Document upload",
  ID: "Reference ID",
  IMAGE: "Image",
  SIGNATURE: "E-signature",
  HIDDEN: "Hidden parameter"
};

export interface VariableProperties {
  placeholder?: string;
  tooltip?: string;
  required?: boolean;
  regex?: string;
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  options?: string[];
  defaultValue?: string;
  /** FILE/IMAGE: the input's `accept` list, e.g. "application/pdf,image/png". */
  accept?: string;
  /** FILE: the candidate may attach more than one document. */
  multiple?: boolean;
  /** FILE: per-document ceiling in megabytes. Falls back to MAX_UPLOAD_MB. */
  maxSizeMb?: number;
  /** Candidate cannot edit this field anywhere in the group. */
  readOnly?: boolean;
  /** Never rendered to the candidate. Filled from a system parameter or by an admin. */
  hidden?: boolean;
  /** Name of the system parameter used to resolve a hidden value, e.g. submission_id. */
  systemParam?: string;
  /**
   * Who answers this field. Anything left unset belongs to the candidate; a
   * field marked "witness" is the only kind a witness may fill, and the
   * candidate sees it as view-only. Usually an e-signature, sometimes the name
   * and date that go beside one.
   */
  signer?: Signer;
  /**
   * CHECKBOX only. Ticking it copies one block of answers onto another, pairing
   * fields whose names match after the prefix — `current_city` fills
   * `permanent_city`. See src/lib/mirror.ts.
   */
  mirror?: { fromPrefix: string; toPrefix: string };
  /**
   * Where this field's answer is read from in the pack's prefill API, as a path
   * into that API's response — `data.employee.date_of_joining`. Set once, from
   * the mapping screen; used on every invite. See src/lib/prefill.ts.
   */
  prefillPath?: string;
}

export const SIGNERS = ["candidate", "witness"] as const;
export type Signer = (typeof SIGNERS)[number];

export const SIGNER_LABELS: Record<Signer, string> = {
  candidate: "The candidate",
  witness: "A witness"
};

export interface InstanceOverrides {
  readOnly?: boolean;
  hidden?: boolean;
  label?: string;
  placeholder?: string;
  required?: boolean;
}

/** A `{{#region}}…{{/region}}` in a docx template. */
export interface DocxBlockRef {
  name: string;
  /** `{{^name}}` regions render when the flag is false. */
  inverted: boolean;
  /** Placeholder names that live inside the region. */
  fields: string[];
}

/** Stored on DocumentTemplate.definition for docx templates. */
export interface DocxDefinition {
  kind: "docx";
  /** Rendered HTML with every placeholder swapped for a <span data-variable="name"> marker. */
  html: string;
  /**
   * The running head and foot, rendered the same way as the body.
   *
   * Word keeps these in their own parts, so a converter pointed at
   * `word/document.xml` never sees them and a letterhead simply vanishes from
   * the preview while surviving perfectly in the printed file. They are read
   * separately and shown above and below the page — not editable, because they
   * repeat on every page and are not part of the body's flow.
   */
  headerHtml?: string;
  footerHtml?: string;
  /** Placeholder names in document order, with a per-name occurrence count. */
  tokens: { name: string; occurrence: number; block?: string }[];
  /** Conditional regions found in the file, in document order. */
  blocks?: DocxBlockRef[];
  warnings: string[];
}

export interface XlsxCellRef {
  sheet: string;
  cell: string;
  /** Text of the cell before substitution, e.g. "Name: {{full_name}}". */
  raw: string;
  /** Nearest label found to the left or above the placeholder cell. */
  nearbyLabel?: string;
}

/** Stored on DocumentTemplate.definition for xlsx templates. */
export interface XlsxDefinition {
  kind: "xlsx";
  sheets: string[];
  cells: XlsxCellRef[];
  warnings: string[];
}

/**
 * A form that came from no file at all — built in the app to collect answers
 * and, mostly, documents. There is nothing to parse and nothing to fill, so the
 * definition holds only the field order; everything else about a field lives on
 * its GlobalVariable exactly as it does for a parsed template. That is what
 * lets the pool, aliasing, validation, review, conditions and the witness split
 * work here without knowing this kind exists.
 */
export interface FormDefinition {
  kind: "form";
  /** Field names in the order they were added. Sections order what is shown. */
  fields: string[];
  warnings: string[];
}

export type TemplateDefinition = DocxDefinition | XlsxDefinition | FormDefinition;

export const FILE_TYPES = ["docx", "xlsx", "form"] as const;
export type FileType = (typeof FILE_TYPES)[number];

export const FILE_TYPE_LABELS: Record<FileType, string> = {
  docx: "Word document",
  xlsx: "Spreadsheet",
  form: "Form"
};

export interface FormSection {
  id: string;
  title: string;
  description?: string;
  fields: string[]; // global variable names, in display order
}

export interface FormSchema {
  sections: FormSection[];
  /**
   * Walks the candidate through one section at a time instead of printing the
   * whole questionnaire. Spreadsheets only — a docx is filled in place on its
   * own page, so it has no sections to step through.
   *
   * Unset means nobody has decided; see {@link usesWizard} for what happens then.
   */
  wizard?: boolean;
}

/**
 * Whether the candidate is walked through this form a section at a time.
 *
 * A workbook whose sheets already divide the questions is a questionnaire, and
 * printing every sheet as one scroll is what this default exists to avoid — so
 * an undecided multi-sheet spreadsheet steps. An admin's explicit choice, in
 * either direction, always wins.
 */
export function usesWizard(schema: FormSchema, fileType: FileType): boolean {
  if (schema.wizard !== undefined) return schema.wizard;
  return fileType === "xlsx" && schema.sections.length > 1;
}

export interface FieldModel {
  variableId: string;
  name: string;
  label: string;
  type: VariableType;
  properties: VariableProperties;
  /** Resolved from properties + per-instance overrides for the template being rendered. */
  readOnly: boolean;
  hidden: boolean;
  required: boolean;
  value: string;
  status: "PENDING" | "VERIFIED" | "REJECTED";
  comments: { id: string; comment: string; createdAt: string; resolved: boolean }[];
}

/**
 * What a model made of one uploaded document.
 *
 * This is a *reading*, not a source of truth: nothing downstream — filling,
 * validation, generation — consults it. It exists so an admin can check a
 * templated document without opening Word: here is what this file is, here is
 * every field in it and what each one should be, and here is what looks wrong.
 * See src/lib/analysis.ts.
 */
export interface TemplateAnalysis {
  status: AnalysisStatus;
  /** Model id that produced it, so a reading from an older model is recognisable. */
  model?: string;
  ranAt?: string;
  /** What kind of document this is — "Offer letter", "Bank mandate". */
  documentType?: string;
  /** One sentence on what it does. */
  summary?: string;
  fields: AnalyzedField[];
  checks: AnalysisCheck[];
  /** Set when the run failed. Everything else is then empty. */
  error?: string;
}

export type AnalysisStatus = "NONE" | "PENDING" | "READY" | "FAILED";

export interface AnalyzedField {
  name: string;
  label: string;
  type: VariableType;
  required: boolean;
  /**
   * `existing` is a real `{{placeholder}}` already in the file, so its suggested
   * label and type can be applied straight to the pack's pool. `suggested` is a
   * blank on the page that nothing fills yet — reported so someone can go and
   * make it a field in the editor, never written automatically.
   */
  origin: "existing" | "suggested";
  /** The sentence it was found in, so the reading can be checked against the page. */
  evidence?: string;
  /** Where it sits — `Sheet1!B4` for a spreadsheet. */
  location?: string;
  /** What a filled value would look like. Illustrative only, never stored. */
  sampleValue?: string;
  /** 0–1. Anything under 0.5 is shown as a guess rather than a finding. */
  confidence?: number;
  /** Why this type or label, in the model's words. */
  note?: string;
}

export interface AnalysisCheck {
  severity: "error" | "warning" | "info";
  message: string;
  /** The placeholder this is about, when it is about one. */
  field?: string;
}

export const EMPTY_ANALYSIS: TemplateAnalysis = { status: "NONE", fields: [], checks: [] };

/** Reads a stored analysis, tolerating a row written before this existed. */
export function readAnalysis(raw: string | null | undefined, status?: string): TemplateAnalysis {
  let parsed: Partial<TemplateAnalysis> = {};
  try {
    if (raw) parsed = JSON.parse(raw) as Partial<TemplateAnalysis>;
  } catch {
    parsed = {};
  }
  return {
    status: (status as AnalysisStatus) ?? parsed.status ?? "NONE",
    model: parsed.model,
    ranAt: parsed.ranAt,
    documentType: parsed.documentType,
    summary: parsed.summary,
    fields: Array.isArray(parsed.fields) ? parsed.fields : [],
    checks: Array.isArray(parsed.checks) ? parsed.checks : [],
    error: parsed.error
  };
}

/**
 * One field of a prefill API's response, as the model read it out of a sample.
 * `path` is what src/lib/prefill.ts resolves against a live payload.
 */
export interface PrefillField {
  /** Dot path into the response. `[]` means "the first entry", e.g. `jobs[].title`. */
  path: string;
  label: string;
  /** The JSON shape found at that path. */
  type: "string" | "number" | "boolean" | "date" | "email" | "null" | "object" | "array";
  /** The value seen in the sample response, as text. */
  sample?: string;
  description?: string;
}

/** The model's proposed pairing of one response path with one pack variable. */
export interface PrefillSuggestion {
  path: string;
  /** GlobalVariable.name it should fill. */
  variable: string;
  confidence: number;
  why?: string;
}

export interface PrefillSchemaDoc {
  fields: PrefillField[];
  suggestions: PrefillSuggestion[];
  model?: string;
  ranAt?: string;
  /** The URL that was probed, so an admin can see what this was read from. */
  probedUrl?: string;
}

export const EMPTY_PREFILL_SCHEMA: PrefillSchemaDoc = { fields: [], suggestions: [] };

/**
 * Where the candidate's address goes in a pasted request. Somebody who wrote
 * their curl line against a real record has the address in it literally; this
 * is what it is rewritten to, and what is substituted on every invite.
 */
export const EMAIL_TOKEN = "{email}";

export interface PrefillConfig {
  /** Null for the pack's own source; set when one document overrides it. */
  templateId?: string | null;
  /** The curl command as it was pasted, for showing back. */
  curlCommand: string;
  method: string;
  /** URL with {email} where the address is substituted. */
  urlTemplate: string;
  /** Body with {email} substituted, for APIs that want a POST. */
  bodyTemplate?: string;
  headers: Record<string, string>;
  sampleEmail: string;
  status: "DRAFT" | "READY" | "FAILED";
  lastError?: string | null;
  probedAt?: string | null;
  schema: PrefillSchemaDoc;
}

export type SubmissionStatus = "DRAFT" | "SUBMITTED" | "REJECTED" | "RESUBMITTED" | "APPROVED";

export const SUBMISSION_STATUS_LABELS: Record<SubmissionStatus, string> = {
  DRAFT: "In progress",
  SUBMITTED: "Awaiting review",
  REJECTED: "Changes requested",
  RESUBMITTED: "Resubmitted",
  APPROVED: "Approved"
};
