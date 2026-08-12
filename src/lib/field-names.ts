import type { VariableType } from "./types";

/**
 * Naming a field.
 *
 * These are the only parts of the variable model the browser needs. They live
 * apart from `variables.ts`, which reaches for Prisma the moment it is imported,
 * so the editor's "make this a field" dialog and the server's upload parser can
 * agree on what a name looks like without the client pulling the database in.
 * `variables.ts` re-exports them, so existing server imports keep working.
 */

/**
 * Acronyms a person would never write in sentence case. Without this an
 * `ifsc_code` placeholder becomes the label "Ifsc code", which looks like a
 * typo on a bank form.
 */
const ACRONYMS = new Set([
  "id",
  "ifsc",
  "pan",
  "gst",
  "gstin",
  "uan",
  "esi",
  "pf",
  "nda",
  "kyc",
  "url",
  "dob",
  "ctc",
  "hr",
  "iban",
  "swift",
  "vat",
  "ssn",
  "cv"
]);

export function humanizeName(name: string): string {
  return name
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((word, index) => {
      if (ACRONYMS.has(word.toLowerCase())) return word.toUpperCase();
      return index === 0 ? word.replace(/^./, (c) => c.toUpperCase()) : word;
    })
    .join(" ");
}

/** Best guess at a field type from the variable name, so uploads start useful. */
export function inferType(name: string): VariableType {
  const n = name.toLowerCase();
  // Whole words for the two that misfire on ordinary prose: "candidate" ends in
  // "date" and "design" starts with "sign". `_` counts as a word character, so a
  // regex boundary would not have separated `joining_date` either.
  const parts = n.split(/[^a-z0-9]+/).filter(Boolean);
  const hasWord = (...needles: string[]) => parts.some((part) => needles.includes(part));

  if (hasWord("sign", "signature", "signed", "esign", "esignature")) return "SIGNATURE";
  if (/photo|image|picture|logo/.test(n)) return "IMAGE";
  // Whole words again, and only unambiguous ones: `document_number` is a number
  // someone types, not a document they attach.
  if (
    hasWord("resume", "cv", "attachment", "attachments", "upload", "uploads", "certificate") ||
    /(_copy|_doc|_docs|_file|_upload|_attachment)$/.test(n)
  ) {
    return "FILE";
  }
  if (/mail/.test(n)) return "EMAIL";
  if (hasWord("date", "dates", "dob", "doj", "joining", "expiry", "dated")) return "DATE";
  if (/amount|salary|ctc|count|qty|number|age|pin|zip/.test(n)) return "NUMBER";
  if (/_id$|^id$|uuid|ref/.test(n)) return "ID";
  // A letter or a declaration is the message itself, not a line of the form, so
  // it starts as long content and is read back through the scrollable reader.
  if (hasWord("letter", "message", "content", "body", "statement", "declaration", "undertaking")) {
    return "LONGCONTENT";
  }
  if (/address|remarks|comments|notes|description/.test(n)) return "TEXTAREA";
  return "TEXT";
}

/** The accents NFKD decomposes out, so they vanish rather than becoming "_". */
const COMBINING_MARKS = new RegExp("[\\u0300-\\u036f]", "g");

/**
 * A placeholder name must match `[a-zA-Z0-9_]+` or the parser will not see it,
 * so anything a person types is folded down to that alphabet rather than
 * rejected. Lower case throughout, because `{{Full_Name}}` and `{{full_name}}`
 * would otherwise become two fields that look like one.
 */
export function slugifyFieldName(input: string): string {
  return input
    .normalize("NFKD")
    .replace(COMBINING_MARKS, "")
    .replace(/['’`]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .toLowerCase()
    .slice(0, 64)
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function isValidFieldName(name: string): boolean {
  return /^[a-z0-9_]+$/.test(name) && !/^_|_$/.test(name);
}

/**
 * Words that carry no meaning at the end of a phrase. "for the position of"
 * should suggest `position`, not `position_of`.
 */
const TRAILING_STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "of",
  "on",
  "at",
  "in",
  "to",
  "for",
  "from",
  "by",
  "as",
  "is",
  "are",
  "was",
  "were",
  "be",
  "and",
  "or",
  "with",
  "my",
  "our",
  "your",
  "their",
  "his",
  "her",
  "its",
  "this",
  "that",
  "i",
  "we",
  // Currency markers sit right against the blank they price: "Rs. ______".
  "rs",
  "inr",
  "usd",
  "eur",
  "gbp",
  "rupees"
]);

/** A leading run of the characters a printed form rules a blank with. */
const RULE_RUN = new RegExp("^[\\s_.\\u2010-\\u2015-]+");

/** True when a run of characters is a fill-in rule rather than real words. */
function isBlankRun(text: string): boolean {
  return !/[a-zA-Z0-9]/.test(text);
}

function words(text: string): string[] {
  return text.split(/[^a-zA-Z0-9]+/).filter(Boolean);
}

function isStopword(word: string): boolean {
  return TRAILING_STOPWORDS.has(word.toLowerCase());
}

/** Drops the connectives at either end, so "the candidate" becomes "candidate". */
function trimStopwords(list: string[]): string[] {
  const trimmed = [...list];
  while (trimmed.length && isStopword(trimmed[trimmed.length - 1])) trimmed.pop();
  while (trimmed.length && isStopword(trimmed[0])) trimmed.shift();
  return trimmed;
}

/**
 * The phrase immediately before a blank, with the connective words that trail
 * into it removed. Reads backwards and stops at the first stopword, so
 * "…having its office at ______" gives `office` rather than `having_its_office`.
 */
function tailPhrase(before: string): string {
  const list = trimStopwords(words(before));

  const kept: string[] = [];
  while (list.length && kept.length < 3) {
    const word = list.pop() as string;
    if (isStopword(word)) break;
    kept.unshift(word);
  }
  return kept.join("_");
}

export interface NameSuggestionContext {
  /** Text just before the selection, in reading order. */
  before: string;
  /** The selected text itself, which is often a rule of underscores. */
  selection: string;
  /** Text just after the selection. */
  after: string;
}

/**
 * Guesses what a blank is asking for.
 *
 * Contracts label their blanks in three ways, and this reads all of them:
 * a parenthetical straight after the rule — `______(Prospective Employee)` —
 * the words the blank replaces, or failing both, the phrase leading into it —
 * `for the position of ______`. The result is only ever a suggestion; the
 * dialog puts it in an editable box.
 */
export function suggestFieldName(context: NameSuggestionContext): string {
  // Step over whatever is left of the rule when only part of it was selected,
  // so `___(Prospective Employee)` still finds its label.
  const afterRule = context.after.replace(RULE_RUN, "");
  const parenthetical = /^\s*[（(]([^)）]{1,60})[)）]/.exec(afterRule);
  if (parenthetical) {
    const slug = slugifyFieldName(parenthetical[1]);
    if (slug) return slug;
  }

  if (!isBlankRun(context.selection)) {
    const slug = slugifyFieldName(trimStopwords(words(context.selection)).slice(0, 4).join("_"));
    if (slug) return slug;
  }

  const tail = slugifyFieldName(tailPhrase(context.before));
  return tail || "field";
}

/** `full_name`, `full_name_2`, `full_name_3` … so a suggestion never collides. */
export function uniqueFieldName(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let suffix = 2; suffix < 200; suffix += 1) {
    const candidate = `${base}_${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
  return base;
}
