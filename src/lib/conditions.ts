import { humanizeName } from "./field-names";
import type { FieldModel, TemplateDefinition } from "./types";

/**
 * Regions.
 *
 * A DOCX marks a region with docxtemplater's own section syntax:
 *
 *     {{#has_bonus}}  …paragraphs…  {{/has_bonus}}
 *     {{^has_bonus}}  …shown when the flag is off…  {{/has_bonus}}
 *
 * The block name resolves to a boolean at render time. By default that boolean
 * is a checkbox the candidate ticks, which is exactly docxtemplater's meaning.
 * An admin can replace that with a rule reading any other field, so a clause can
 * appear because the salary crossed a number rather than because someone ticked
 * a box. Either way the answer is one boolean per block, and the same boolean
 * drives the live preview, the candidate's document and the generated file.
 *
 * A repeat is the same syntax pointed at a collection rather than a flag —
 * docxtemplater prints the region once per entry when the value is an array.
 * Because the tag is identical, nothing in the file distinguishes the two: the
 * intent is recorded here, on the rule, and travels with the template.
 */

export const CONDITION_OPERATORS = [
  "is_checked",
  "is_not_checked",
  "is",
  "is_not",
  "contains",
  "is_empty",
  "is_not_empty",
  "gt",
  "gte",
  "lt",
  "lte"
] as const;

export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];

export const OPERATOR_LABELS: Record<ConditionOperator, string> = {
  is_checked: "is ticked",
  is_not_checked: "is not ticked",
  is: "is",
  is_not: "is not",
  contains: "contains",
  is_empty: "is empty",
  is_not_empty: "has any value",
  gt: "is greater than",
  gte: "is at least",
  lt: "is less than",
  lte: "is at most"
};

/** Operators that read no second value, so the UI hides the value box. */
export const UNARY_OPERATORS: ConditionOperator[] = [
  "is_checked",
  "is_not_checked",
  "is_empty",
  "is_not_empty"
];

export interface ConditionClause {
  /** Global variable name the clause reads. */
  variable: string;
  operator: ConditionOperator;
  value?: string;
}

export type ConditionMode = "always" | "never" | "rules";

/**
 * What a region is for. `{{#name}}` is written the same way either way, so this
 * is the only place the difference is recorded.
 */
export type RegionKind = "condition" | "repeat";

export interface ConditionRule {
  id: string;
  /** The `{{#name}}` tag this rule resolves. */
  block: string;
  /** True for `{{^name}}` regions, which show when the result is false. */
  inverted: boolean;
  /** Absent on rules written before repeats existed, which are all conditions. */
  kind?: RegionKind;
  mode: ConditionMode;
  /** Whether every clause must pass, or any one of them. */
  join: "all" | "any";
  clauses: ConditionClause[];
  /** Shown in the margin next to the region. */
  label?: string;
  /** Repeats only: what one entry of the collection is called, e.g. "employer". */
  itemLabel?: string;
}

export function regionKind(rule: ConditionRule): RegionKind {
  return rule.kind === "repeat" ? "repeat" : "condition";
}

/** The regions an admin marked as repeats, for callers that only need names. */
export function repeatBlockNames(rules: ConditionRule[]): string[] {
  return rules.filter((rule) => regionKind(rule) === "repeat").map((rule) => rule.block);
}

/** "employer", derived from the tag when nobody has named one. */
export function repeatItemLabel(rule: ConditionRule): string {
  return rule.itemLabel?.trim() || humanizeName(rule.block).toLowerCase();
}

export function parseConditions(raw: string | null | undefined): ConditionRule[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ConditionRule[]) : [];
  } catch {
    return [];
  }
}

const TRUTHY = new Set(["true", "yes", "on", "1", "checked"]);

function isTruthy(value: string | undefined): boolean {
  const trimmed = (value ?? "").trim().toLowerCase();
  if (!trimmed) return false;
  if (TRUTHY.has(trimmed)) return true;
  return !["false", "no", "off", "0", "unchecked"].includes(trimmed);
}

function asNumber(value: string | undefined): number | null {
  if (value === undefined) return null;
  // Tolerate the way people actually type money: "12,00,000" or "₹ 950000".
  const cleaned = value.replace(/[^0-9.\-]/g, "");
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export function evaluateClause(
  clause: ConditionClause,
  values: Record<string, string>
): boolean {
  const actual = values[clause.variable] ?? "";
  const expected = clause.value ?? "";

  switch (clause.operator) {
    case "is_checked":
      return isTruthy(actual);
    case "is_not_checked":
      return !isTruthy(actual);
    case "is_empty":
      return !actual.trim();
    case "is_not_empty":
      return Boolean(actual.trim());
    case "is":
      return actual.trim().toLowerCase() === expected.trim().toLowerCase();
    case "is_not":
      return actual.trim().toLowerCase() !== expected.trim().toLowerCase();
    case "contains":
      return actual.toLowerCase().includes(expected.trim().toLowerCase());
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      const left = asNumber(actual);
      const right = asNumber(expected);
      if (left === null || right === null) return false;
      if (clause.operator === "gt") return left > right;
      if (clause.operator === "gte") return left >= right;
      if (clause.operator === "lt") return left < right;
      return left <= right;
    }
    default:
      return false;
  }
}

/** Resolves one region to the single boolean that decides whether it renders. */
export function evaluateRule(rule: ConditionRule, values: Record<string, string>): boolean {
  let result: boolean;
  if (rule.mode === "always") {
    result = true;
  } else if (rule.mode === "never") {
    result = false;
  } else if (!rule.clauses.length) {
    result = true;
  } else if (rule.join === "any") {
    result = rule.clauses.some((clause) => evaluateClause(clause, values));
  } else {
    result = rule.clauses.every((clause) => evaluateClause(clause, values));
  }
  return rule.inverted ? !result : result;
}

/** block name -> whether its region is currently part of the document. */
export function evaluateConditions(
  rules: ConditionRule[],
  values: Record<string, string>
): Record<string, boolean> {
  const state: Record<string, boolean> = {};
  rules.forEach((rule) => {
    state[rule.block] = evaluateRule(rule, values);
  });
  return state;
}

/**
 * docxtemplater resolves `{{#name}}` on the raw truthiness of `name`, and
 * `{{^name}}` on its negation. `evaluateRule` has already applied the inversion
 * for display, so undo it here to hand the templater the underlying flag.
 */
export function conditionFlags(
  rules: ConditionRule[],
  values: Record<string, string>
): Record<string, boolean> {
  const flags: Record<string, boolean> = {};
  rules.forEach((rule) => {
    const shown = evaluateRule(rule, values);
    flags[rule.block] = rule.inverted ? !shown : shown;
  });
  return flags;
}

/**
 * Fields that nobody needs to answer right now.
 *
 * A field only drops out when *every* place it appears is inside a switched-off
 * region. `start_date` shows up in the relocation clause and in the probation
 * clause, but also in the opening paragraph — turning both clauses off must not
 * stop us asking for it, or the letter prints with a blank date.
 */
export function suppressedFields(
  tokens: { name: string; block?: string }[],
  state: Record<string, boolean>
): Set<string> {
  const occurrences = new Map<string, { total: number; live: number }>();

  tokens.forEach((token) => {
    const entry = occurrences.get(token.name) ?? { total: 0, live: 0 };
    entry.total += 1;
    // An occurrence is live when it sits outside every region, or inside one
    // that is currently switched on.
    if (!token.block || state[token.block] !== false) entry.live += 1;
    occurrences.set(token.name, entry);
  });

  const suppressed = new Set<string>();
  occurrences.forEach((entry, name) => {
    if (entry.total > 0 && entry.live === 0) suppressed.add(name);
  });
  return suppressed;
}

/** One document of a pack, as far as suppression is concerned. */
export interface SuppressionDocument {
  definition: TemplateDefinition;
  /** Raw ConditionRule[] JSON, straight off DocumentTemplate.conditions. */
  conditions?: string | null;
  /** What an xlsx questionnaire asks for. Spreadsheets carry no regions. */
  fieldNames?: string[];
}

/**
 * The suppressed set across a whole pack.
 *
 * A field stops being asked only when every document that mentions it has every
 * mention switched off. A spreadsheet has no regions at all, so anything it asks
 * for keeps that field alive for the pack regardless of what the letter does.
 *
 * The candidate's browser, the submit route and the review route all run this
 * one function, so what the form asks for can never drift from what the server
 * demands — a field nobody can see must never be one the server waits for.
 */
export function suppressedAcrossDocuments(
  documents: SuppressionDocument[],
  values: Record<string, string>
): Set<string> {
  const seen = new Set<string>();
  const needed = new Set<string>();

  documents.forEach((doc) => {
    if (doc.definition.kind !== "docx") {
      (doc.fieldNames ?? []).forEach((name) => {
        seen.add(name);
        needed.add(name);
      });
      return;
    }
    const tokens = doc.definition.tokens ?? [];
    const state = evaluateConditions(parseConditions(doc.conditions), values);
    const off = suppressedFields(tokens, state);
    tokens.forEach((token) => {
      seen.add(token.name);
      if (!off.has(token.name)) needed.add(token.name);
    });
  });

  return new Set(Array.from(seen).filter((name) => !needed.has(name)));
}

/** The clause list as prose: "Annual salary is at least 2500000". */
function clauseSentence(
  rule: ConditionRule,
  labelFor: (variable: string) => string
): string {
  const parts = rule.clauses.map((clause) => {
    const label = labelFor(clause.variable);
    const operator = OPERATOR_LABELS[clause.operator];
    if (UNARY_OPERATORS.includes(clause.operator)) return `${label} ${operator}`;
    return `${label} ${operator} ${clause.value ?? ""}`.trim();
  });
  return parts.join(rule.join === "any" ? " or " : " and ");
}

/** A short sentence for the margin label and the rule list. */
export function describeRule(
  rule: ConditionRule,
  labelFor: (variable: string) => string = (name) => name
): string {
  if (rule.label) return rule.label;

  // A repeat says what it repeats over rather than whether it appears, because
  // "always shown" would be a misleading thing to print beside a list.
  if (regionKind(rule) === "repeat") {
    const base = `repeats for each ${repeatItemLabel(rule)}`;
    if (rule.mode === "never") return `${base} — off`;
    if (rule.mode === "rules" && rule.clauses.length) {
      return `${base} when ${clauseSentence(rule, labelFor)}`;
    }
    return base;
  }

  if (rule.mode === "always") return rule.inverted ? "never shown" : "always shown";
  if (rule.mode === "never") return rule.inverted ? "always shown" : "never shown";
  if (!rule.clauses.length) return "always shown";

  const joined = clauseSentence(rule, labelFor);
  return rule.inverted ? `hidden when ${joined}` : `when ${joined}`;
}

/**
 * Creates the rule a freshly detected region starts with.
 *
 * A condition starts pointing at the checkbox `syncTemplateVariables` makes for
 * its tag. A repeat has no such flag to tick — it prints, and the number of
 * copies is a property of the collection — so it starts unconditional.
 */
export function defaultRuleFor(
  block: string,
  inverted: boolean,
  kind: RegionKind = "condition"
): ConditionRule {
  if (kind === "repeat") {
    return {
      id: `cond_${block}`,
      block,
      inverted: false,
      kind: "repeat",
      mode: "always",
      join: "all",
      clauses: []
    };
  }
  return {
    id: `cond_${block}`,
    block,
    inverted,
    kind: "condition",
    mode: "rules",
    join: "all",
    clauses: [{ variable: block, operator: "is_checked" }]
  };
}

/**
 * Keeps stored rules and the regions actually present in the file in step:
 * regions that disappeared drop out, new ones arrive with the default rule, and
 * an edited rule survives a re-upload of the same document.
 */
export function reconcileConditions(
  existing: ConditionRule[],
  blocks: { name: string; inverted: boolean }[]
): ConditionRule[] {
  const byBlock = new Map(existing.map((rule) => [rule.block, rule]));
  return blocks.map((block) => {
    const found = byBlock.get(block.name);
    if (found) return { ...found, inverted: block.inverted };
    return defaultRuleFor(block.name, block.inverted);
  });
}

/** Fields that are not required right now because their region is switched off. */
export function activeFields(
  fields: FieldModel[],
  hiddenNames: Set<string>
): FieldModel[] {
  return fields.filter((field) => !hiddenNames.has(field.name));
}
