import type { FieldModel, VariableProperties } from "./types";

/**
 * "Same as above."
 *
 * A form that asks for a current address and a permanent address asks the same
 * fifteen questions twice, and for most people the answer is the same fifteen
 * times. A tick box says so once, and the second block fills itself.
 *
 * The pairing is by name: a checkbox carrying
 * `mirror: { fromPrefix: "current_", toPrefix: "permanent_" }` copies
 * `current_door_no` into `permanent_door_no`, and every other pair whose names
 * agree after the prefix. Nothing has to be listed field by field, and a field
 * added to both blocks later is picked up with no further configuration.
 *
 * Both ends apply this: the browser so the second block visibly fills as the
 * first is typed, and assembleFields so review, generation and the witness view
 * see the same values no matter what was posted.
 */

export interface MirrorRule {
  /** Names starting with this are the source, e.g. "current_". */
  fromPrefix: string;
  /** Names starting with this are filled from it, e.g. "permanent_". */
  toPrefix: string;
}

export interface MirrorPair {
  from: string;
  to: string;
}

export function readMirror(properties: VariableProperties): MirrorRule | null {
  const rule = properties.mirror;
  const fromPrefix = rule?.fromPrefix?.trim();
  const toPrefix = rule?.toPrefix?.trim();
  if (!fromPrefix || !toPrefix || fromPrefix === toPrefix) return null;
  return { fromPrefix, toPrefix };
}

/**
 * The pairs a rule actually resolves to against a real set of field names.
 * A source with no counterpart, or a target with no source, is simply not a
 * pair — half a rule must never blank a field nobody meant to touch.
 */
export function mirrorPairs(rule: MirrorRule, names: Iterable<string>): MirrorPair[] {
  const all = new Set(names);
  const pairs: MirrorPair[] = [];
  all.forEach((name) => {
    if (!name.startsWith(rule.fromPrefix)) return;
    const suffix = name.slice(rule.fromPrefix.length);
    if (!suffix) return;
    const target = `${rule.toPrefix}${suffix}`;
    if (all.has(target)) pairs.push({ from: name, to: target });
  });
  return pairs.sort((a, b) => a.to.localeCompare(b.to));
}

/**
 * Prefixes worth offering as one side of a rule: any leading `word_` that at
 * least a few fields share. A pack that asks for a current and a permanent
 * address already tells us what the two blocks are called — the admin should be
 * choosing between them, not typing them and hoping for a match.
 */
export function detectPrefixes(names: Iterable<string>, minimum = 2): string[] {
  const counts = new Map<string, number>();
  for (const name of names) {
    // Every underscore boundary is a candidate, so `current_contact_person_name`
    // offers "current_" and "current_contact_" alike.
    let index = name.indexOf("_");
    while (index > 0) {
      const prefix = name.slice(0, index + 1);
      counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
      index = name.indexOf("_", index + 1);
    }
  }
  return [...counts.entries()]
    .filter(([, count]) => count >= minimum)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([prefix]) => prefix);
}

/** True when this checkbox's value means "yes, the same". */
function ticked(value: string | undefined): boolean {
  return (value ?? "").trim() === "true";
}

export interface MirrorState {
  /** Target name -> the source it currently copies. */
  sourceOf: Map<string, string>;
  /** Every rule found, ticked or not, for explaining the form. */
  rules: { field: FieldModel; rule: MirrorRule; pairs: MirrorPair[]; on: boolean }[];
}

/**
 * Reads every mirror checkbox in a set of fields and reports which targets are
 * currently following a source.
 */
export function mirrorState(
  fields: FieldModel[],
  values: Record<string, string>
): MirrorState {
  const names = fields.map((field) => field.name);
  const sourceOf = new Map<string, string>();
  const rules: MirrorState["rules"] = [];

  fields.forEach((field) => {
    const rule = readMirror(field.properties);
    if (!rule) return;
    const pairs = mirrorPairs(rule, names);
    const on = ticked(values[field.name] ?? field.value);
    rules.push({ field, rule, pairs, on });
    if (on) pairs.forEach((pair) => sourceOf.set(pair.to, pair.from));
  });

  return { sourceOf, rules };
}

/**
 * The values with every ticked mirror applied. Returns the same object when
 * nothing is mirrored, so callers can skip a re-render on the common case.
 */
export function applyMirrors(
  fields: FieldModel[],
  values: Record<string, string>
): Record<string, string> {
  const { sourceOf } = mirrorState(fields, values);
  if (!sourceOf.size) return values;

  const next = { ...values };
  let changed = false;
  sourceOf.forEach((from, to) => {
    const source = values[from] ?? "";
    if (next[to] !== source) {
      next[to] = source;
      changed = true;
    }
  });
  return changed ? next : values;
}
