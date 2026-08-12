import { prisma } from "./db";
import { parseJson, saveFieldValues } from "./variables";
import { generateJson, geminiModel, describeGeminiError, type ResponseSchema } from "./vertex";
import { parseCurl, toCurl, CurlParseError, type ParsedCurl } from "./curl";
import {
  EMAIL_TOKEN,
  EMPTY_PREFILL_SCHEMA,
  type PrefillConfig,
  type PrefillField,
  type PrefillSchemaDoc,
  type VariableProperties,
  type VariableType
} from "./types";

/**
 * Answers a pack already knows.
 *
 * Almost everything a candidate is asked for on the first page — their name,
 * their email, the role, the joining date — is sitting in the ATS that raised
 * the pack. This points the pack at one endpoint addressed by email, learns its
 * shape once with a model's help, and from then on fills every invite from it
 * before the candidate opens the link.
 *
 * Two jobs, deliberately split:
 *   - *learning* the API (probe → schema → mapping) happens once, with an admin
 *     watching, and is where the model is used;
 *   - *using* it happens on every invite, is pure path lookup, and never calls a
 *     model, so an invite costs one HTTP request and cannot be surprised.
 */

const DEFAULT_TIMEOUT_MS = 10_000;
/** Deep or enormous payloads are cut down before anything reads them. */
const MAX_DEPTH = 6;
const MAX_FIELDS = 200;

function timeoutMs(): number {
  const raw = Number(process.env.PREFILL_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_TIMEOUT_MS;
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

export { CurlParseError } from "./curl";

/**
 * Turns a pasted curl command into the request template a source stores.
 *
 * The address has to be findable in the command before it can be substituted
 * on every invite. Somebody who wrote `{email}` has said where it goes; far
 * more often they pasted the line that worked for one real candidate, so the
 * sample address they gave is looked for literally — url-encoded as well as
 * plain, because a copied URL usually reads `asha%40example.com`.
 */
export function requestFromCurl(command: string, sampleEmail: string): ParsedCurl {
  const parsed = parseCurl(command);
  const address = sampleEmail.trim();

  const mark = (text: string): string => {
    if (!text) return text;
    if (text.includes(EMAIL_TOKEN)) return text;
    if (!address) return text;
    return text
      .split(encodeURIComponent(address))
      .join(EMAIL_TOKEN)
      .split(address)
      .join(EMAIL_TOKEN);
  };

  const url = mark(parsed.url);
  const body = parsed.body === undefined ? undefined : mark(parsed.body);

  if (!url.includes(EMAIL_TOKEN) && !(body ?? "").includes(EMAIL_TOKEN)) {
    throw new CurlParseError(
      address
        ? `The command does not mention ${address}. Put ${EMAIL_TOKEN} where the candidate's address goes, or paste a command that uses the sample address.`
        : `Put ${EMAIL_TOKEN} where the candidate's address goes, or give a sample email that appears in the command.`
    );
  }

  return { ...parsed, url, ...(body === undefined ? {} : { body }) };
}

type SourceRow = Awaited<ReturnType<typeof prisma.prefillSource.findFirst>>;

/**
 * A source saved before curl input existed still has to resolve, so its four
 * columns are folded into the one request template everything now reads.
 */
function legacyRequest(source: NonNullable<SourceRow>): { url: string; command: string } {
  const base = source.baseUrl.replace(/\/+$/, "");
  if (!base) return { url: "", command: "" };

  let url: string;
  if (source.mode === "query") {
    const parsed = new URL(base);
    parsed.searchParams.set(source.paramName || "email", EMAIL_TOKEN);
    // URL encodes the braces; the token has to survive as written.
    url = parsed.toString().replace(encodeURIComponent(EMAIL_TOKEN), EMAIL_TOKEN);
  } else {
    url = `${base}/${EMAIL_TOKEN}`;
  }
  return { url, command: "" };
}

function toConfig(source: NonNullable<SourceRow>): PrefillConfig {
  const headers = parseJson<Record<string, string>>(source.headers, {});
  const legacy = source.urlTemplate ? null : legacyRequest(source);
  const urlTemplate = source.urlTemplate || legacy?.url || "";
  const method = source.method || "GET";

  return {
    templateId: source.templateId,
    curlCommand:
      source.curlCommand ||
      (urlTemplate ? toCurl({ method, url: urlTemplate, headers }) : ""),
    method,
    urlTemplate,
    bodyTemplate: source.bodyTemplate || undefined,
    headers,
    sampleEmail: source.sampleEmail,
    status: source.status as PrefillConfig["status"],
    lastError: source.lastError,
    probedAt: source.probedAt ? source.probedAt.toISOString() : null,
    schema: parseJson<PrefillSchemaDoc>(source.schema, EMPTY_PREFILL_SCHEMA)
  };
}

/**
 * One source. `templateId` null asks for the pack's own — the default every
 * document inherits — and a template id asks for that document's override,
 * which is null unless somebody set one.
 */
export async function readPrefillConfig(
  groupId: string,
  templateId: string | null = null
): Promise<PrefillConfig | null> {
  const source = templateId
    ? await prisma.prefillSource.findUnique({ where: { templateId } })
    : await prisma.prefillSource.findFirst({ where: { groupId, templateId: null } });
  return source ? toConfig(source) : null;
}

/** Every source in a pack: its own, and one per document that overrides it. */
export async function readPrefillConfigs(groupId: string): Promise<PrefillConfig[]> {
  const sources = await prisma.prefillSource.findMany({
    where: { groupId },
    orderBy: { createdAt: "asc" }
  });
  return sources.map(toConfig);
}

/**
 * Which source answers for a document: its own if it has one, otherwise the
 * pack's. This is the single rule the whole feature rests on, so it lives in
 * one function rather than being re-derived at each call site.
 */
export async function sourceForTemplate(
  groupId: string,
  templateId: string
): Promise<PrefillConfig | null> {
  return (await readPrefillConfig(groupId, templateId)) ?? (await readPrefillConfig(groupId));
}

export type RequestTemplate = Pick<
  PrefillConfig,
  "method" | "urlTemplate" | "bodyTemplate" | "headers"
>;

/**
 * The request for one candidate.
 *
 * A URL is encoded and a body is not: `{email}` in a path segment has to become
 * `asha%40example.com`, while the same token inside a JSON body has to stay the
 * plain address or the API is handed a string nobody sent.
 */
export function buildPrefillRequest(
  template: RequestTemplate,
  email: string
): { url: string; method: string; headers: Record<string, string>; body?: string } {
  const url = template.urlTemplate.split(EMAIL_TOKEN).join(encodeURIComponent(email));
  const body = template.bodyTemplate
    ? template.bodyTemplate.split(EMAIL_TOKEN).join(email)
    : undefined;

  return {
    url,
    method: template.method || "GET",
    headers: template.headers,
    ...(body ? { body } : {})
  };
}

/** The URL alone, for showing an admin what will be called. */
export function buildPrefillUrl(template: RequestTemplate, email: string): string {
  return buildPrefillRequest(template, email).url;
}

// ---------------------------------------------------------------------------
// Reading the API
// ---------------------------------------------------------------------------

export class PrefillError extends Error {}

/** Header names are case-insensitive, and a pasted command may write it any way. */
function hasContentType(headers: Record<string, string>): boolean {
  return Object.keys(headers).some((name) => name.toLowerCase() === "content-type");
}

/**
 * One call against the source, as the pasted curl command described it.
 *
 * The command is written by an admin and only ever run from the server, which
 * is how an internal ATS on a private address stays reachable — the trade is
 * deliberate and documented; treat the config as the privileged thing it is.
 */
export async function probePrefill(
  template: RequestTemplate,
  email: string
): Promise<{ url: string; payload: unknown }> {
  if (!template.urlTemplate) throw new PrefillError("This source has no request saved.");

  const request = buildPrefillRequest(template, email);
  let url: string;
  try {
    url = new URL(request.url).toString();
    if (!/^https?:$/.test(new URL(request.url).protocol)) {
      throw new PrefillError("The URL must be http or https.");
    }
  } catch (error) {
    if (error instanceof PrefillError) throw error;
    throw new PrefillError(`That is not a valid URL: ${request.url}`);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs());

  let response: Response;
  try {
    response = await fetch(url, {
      method: request.method,
      // A body needs a content type, and a command that carried one already
      // said which; anything else is the JSON these APIs almost always want.
      headers: {
        Accept: "application/json",
        ...(request.body && !hasContentType(request.headers)
          ? { "Content-Type": "application/json" }
          : {}),
        ...request.headers
      },
      ...(request.body ? { body: request.body } : {}),
      signal: controller.signal,
      cache: "no-store"
    });
  } catch (error) {
    const aborted = (error as Error).name === "AbortError";
    throw new PrefillError(
      aborted
        ? `The API did not answer within ${Math.round(timeoutMs() / 1000)}s.`
        : `Could not reach the API: ${(error as Error).message}`
    );
  } finally {
    clearTimeout(timer);
  }

  const text = await response.text();
  if (!response.ok) {
    throw new PrefillError(
      `The API answered ${response.status} ${response.statusText}. ${text.slice(0, 200)}`.trim()
    );
  }

  try {
    return { url, payload: JSON.parse(text) };
  } catch {
    throw new PrefillError("The API answered with something that is not JSON.");
  }
}

function jsonType(value: unknown): PrefillField["type"] {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "object") return "object";
  const text = String(value);
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text)) return "email";
  if (/^\d{4}-\d{2}-\d{2}([T ]|$)/.test(text)) return "date";
  return "string";
}

/**
 * Every leaf in a sample response, as a path and the value found there.
 *
 * Arrays are descended through their first entry and written `jobs[].title`,
 * because a prefill fills one value per field: the first entry is the one a
 * candidate's record has, and a list of five is a repeat, which this product
 * does not yet fill row by row.
 */
export function flattenPayload(payload: unknown): PrefillField[] {
  const fields: PrefillField[] = [];

  const walk = (value: unknown, path: string, depth: number) => {
    if (fields.length >= MAX_FIELDS || depth > MAX_DEPTH) return;

    if (Array.isArray(value)) {
      if (!value.length) {
        fields.push({ path, label: path, type: "array", sample: "[]" });
        return;
      }
      walk(value[0], `${path}[]`, depth + 1);
      return;
    }

    if (value !== null && typeof value === "object") {
      Object.entries(value as Record<string, unknown>).forEach(([key, child]) => {
        walk(child, path ? `${path}.${key}` : key, depth + 1);
      });
      return;
    }

    fields.push({
      path,
      label: path.split(/[.[]/).filter(Boolean).pop() ?? path,
      type: jsonType(value),
      sample: value === null || value === undefined ? "" : String(value).slice(0, 120)
    });
  };

  walk(payload, "", 0);
  return fields;
}

const SCHEMA_RESPONSE: ResponseSchema = {
  type: "object",
  properties: {
    fields: {
      type: "array",
      items: {
        type: "object",
        properties: {
          path: { type: "string", description: "Copied exactly from the list given." },
          label: { type: "string", description: "What a person would call this value." },
          type: {
            type: "string",
            enum: ["string", "number", "boolean", "date", "email", "null", "object", "array"]
          },
          description: { type: "string", description: "What it holds, one short clause." }
        },
        required: ["path", "label", "type"]
      }
    },
    suggestions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          path: { type: "string" },
          variable: { type: "string", description: "The pack field name it fills." },
          confidence: { type: "number", description: "0 to 1." },
          why: { type: "string", description: "One short clause." }
        },
        required: ["path", "variable", "confidence"]
      }
    }
  },
  required: ["fields", "suggestions"]
};

/**
 * Turns one sample response into a described schema and a proposed mapping.
 *
 * The flattening above already knows the paths and the JSON types; what it
 * cannot do is tell that `data.emp.dt_join` is the joining date and belongs to
 * `{{start_date}}`. That reading is the whole reason a model is here.
 */
export async function describeApi(
  payload: unknown,
  variables: { name: string; label: string; type: string }[],
  probedUrl?: string
): Promise<PrefillSchemaDoc> {
  const flat = flattenPayload(payload);
  if (!flat.length) throw new PrefillError("The API returned an empty response.");

  const pathList = flat
    .map((field) => `- ${field.path}  (${field.type})  e.g. ${JSON.stringify(field.sample ?? "")}`)
    .join("\n");

  const poolList = variables.length
    ? variables.map((v) => `- ${v.name} — "${v.label}", type ${v.type}`).join("\n")
    : "(the pack has no fields yet)";

  const answer = await generateJson<PrefillSchemaDoc>({
    prompt: `An HR system answers a request for one candidate with the JSON below, flattened to
one line per value: the path, its JSON type, and the sample value found there.

PATHS IN THE RESPONSE:
${pathList}

FIELDS THIS DOCUMENT PACK ASKS A CANDIDATE FOR:
${poolList}

Do two things.

1. For every path above, give a human label and one short clause saying what it
   holds. Copy each path EXACTLY as written — it is used verbatim to read the
   value out of a live response, so a changed path silently fills nothing. Keep
   the JSON type given unless the sample plainly shows otherwise (a string
   holding "1990-04-12" is a date; a string holding an address is a string).

2. Propose which path fills which pack field. Match on meaning, not on spelling:
   \`emp_nm\` fills \`full_name\`, \`dt_join\` fills \`joining_date\`,
   \`contact.email_id\` fills \`candidate_email\`. Give a confidence between 0
   and 1 and one clause of reasoning. Rules:
   - At most one path per pack field, and at most one pack field per path.
   - Only pair values a person would agree are the same thing. A field with no
     good match is left out entirely — a wrong prefill is worse than a blank
     box, because the candidate signs what it printed.
   - Never map into a field that holds a signature, an image or an uploaded
     document, and never into an id the pack generates for itself.
   - Below 0.5 confidence, leave it out.

Return only paths from the list above.`,
    schema: SCHEMA_RESPONSE,
    thinkingLevel: "high",
    fallback: { fields: flat, suggestions: [] }
  });

  const known = new Map(flat.map((field) => [field.path, field]));
  const poolNames = new Set(variables.map((v) => v.name));

  // The model is told to copy paths and field names verbatim; anything it
  // invented anyway is dropped rather than saved as a mapping that reads
  // nothing.
  const fields: PrefillField[] = flat.map((field) => {
    const described = (answer.fields ?? []).find((entry) => entry.path === field.path);
    return {
      ...field,
      label: described?.label?.trim() || field.label,
      description: described?.description?.slice(0, 200)
    };
  });

  const takenPaths = new Set<string>();
  const takenVariables = new Set<string>();
  const suggestions = (answer.suggestions ?? [])
    .filter((entry) => known.has(entry.path) && poolNames.has(entry.variable))
    .filter((entry) => (entry.confidence ?? 0) >= 0.5)
    .filter((entry) => {
      if (takenPaths.has(entry.path) || takenVariables.has(entry.variable)) return false;
      takenPaths.add(entry.path);
      takenVariables.add(entry.variable);
      return true;
    })
    .map((entry) => ({
      path: entry.path,
      variable: entry.variable,
      confidence: Math.max(0, Math.min(1, entry.confidence ?? 0)),
      why: entry.why?.slice(0, 200)
    }));

  return { fields, suggestions, model: geminiModel(), ranAt: new Date().toISOString(), probedUrl };
}

// ---------------------------------------------------------------------------
// Using it
// ---------------------------------------------------------------------------

/**
 * Reads one value out of a payload. `a.b`, `a[0].b` and `a[].b` — where `[]`
 * means the first entry, matching how flattenPayload wrote the path.
 */
export function resolvePath(payload: unknown, path: string): unknown {
  if (!path) return undefined;
  let current: unknown = payload;

  for (const segment of path.split(".")) {
    const name = segment.replace(/\[\d*\]/g, "");
    if (name) {
      if (current === null || typeof current !== "object") return undefined;
      current = (current as Record<string, unknown>)[name];
    }
    // Every [] or [n] on this segment, applied in order.
    const indexes = segment.match(/\[(\d*)\]/g) ?? [];
    for (const token of indexes) {
      if (!Array.isArray(current)) return undefined;
      const inner = token.slice(1, -1);
      current = current[inner === "" ? 0 : Number(inner)];
    }
    if (current === undefined) return undefined;
  }
  return current;
}

/** A JSON value as the string a FieldValue stores for that kind of field. */
export function coerceValue(value: unknown, type: VariableType): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return type === "CHECKBOX" ? String(value) : value ? "Yes" : "No";
  if (Array.isArray(value)) return value.filter((entry) => entry !== null).join(", ");
  if (typeof value === "object") return "";

  const text = String(value).trim();
  if (!text) return "";

  if (type === "DATE") {
    // The date picker and the validator both speak YYYY-MM-DD, so an ISO
    // timestamp or an epoch has to be cut down to one before it is stored.
    const parsed = new Date(typeof value === "number" ? value : text);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
    return text;
  }
  if (type === "CHECKBOX") {
    return /^(true|yes|y|1)$/i.test(text) ? "true" : "false";
  }
  return text;
}

/** Fields nothing should ever prefill, whatever a mapping says. */
const NEVER_PREFILL = new Set<VariableType>(["SIGNATURE", "IMAGE", "FILE"]);

/**
 * Calls the APIs behind a pack for one email and returns the values they fill.
 *
 * A pack may be answered by more than one system — the offer letter from the
 * ATS, the bank mandate from payroll — so each document can carry its own
 * source and the pack's covers the rest. A field is claimed by the source of a
 * document it appears in; anything left over falls to the pack's. Each distinct
 * endpoint is called exactly once, and they are called together, because a pack
 * with three sources should not take three times as long to invite.
 *
 * Pure lookup — no model — so this is cheap enough to run on every invite and
 * predictable enough to be trusted with what a candidate will sign.
 */
export async function prefillValues(
  groupId: string,
  email: string
): Promise<{ values: Record<string, string>; urls: string[]; errors: string[] }> {
  const [packConfig, overrides, variables] = await Promise.all([
    readPrefillConfig(groupId),
    prisma.prefillSource.findMany({ where: { groupId, templateId: { not: null } } }),
    prisma.globalVariable.findMany({ where: { groupId } })
  ]);

  if (!packConfig && !overrides.length) throw new PrefillError("This pack has no prefill source.");

  const mapped = variables
    .map((variable) => ({
      variable,
      path: parseJson<VariableProperties>(variable.properties, {}).prefillPath
    }))
    .filter((entry): entry is { variable: (typeof variables)[number]; path: string } =>
      Boolean(entry.path) && !NEVER_PREFILL.has(entry.variable.type as VariableType)
    );

  if (!mapped.length) return { values: {}, urls: [], errors: [] };

  /**
   * Which variables each overriding document claims. A field used by two
   * documents that both override goes to whichever was configured first —
   * arbitrary, but stable, and the alternative is asking an admin to rank
   * sources for a case that barely occurs.
   */
  const claimed = new Map<string, string>();
  if (overrides.length) {
    const instances = await prisma.templateVariableInstance.findMany({
      where: { templateId: { in: overrides.map((source) => source.templateId as string) } },
      select: { templateId: true, globalVariableId: true }
    });
    overrides.forEach((source) => {
      instances
        .filter((instance) => instance.templateId === source.templateId)
        .forEach((instance) => {
          if (!claimed.has(instance.globalVariableId)) claimed.set(instance.globalVariableId, source.id);
        });
    });
  }

  // One bucket per source that actually has something to fetch.
  const buckets = new Map<string, { config: PrefillConfig; entries: typeof mapped }>();
  mapped.forEach((entry) => {
    const overrideId = claimed.get(entry.variable.id);
    const source = overrideId ? overrides.find((row) => row.id === overrideId) : null;
    const config = source ? toConfig(source) : packConfig;
    if (!config?.urlTemplate) return;

    const key = source ? source.id : "pack";
    const bucket = buckets.get(key) ?? { config, entries: [] };
    bucket.entries.push(entry);
    buckets.set(key, bucket);
  });

  if (!buckets.size) return { values: {}, urls: [], errors: [] };

  const fetched = await Promise.all(
    Array.from(buckets.values()).map(async (bucket) => {
      try {
        const { url, payload } = await probePrefill(bucket.config, email);
        return { bucket, url, payload, error: null as string | null };
      } catch (error) {
        return { bucket, url: "", payload: null, error: (error as Error).message };
      }
    })
  );

  const values: Record<string, string> = {};
  const urls: string[] = [];
  const errors: string[] = [];

  fetched.forEach(({ bucket, url, payload, error }) => {
    if (error) {
      errors.push(error);
      return;
    }
    urls.push(url);
    bucket.entries.forEach(({ variable, path }) => {
      const resolved = coerceValue(resolvePath(payload, path), variable.type as VariableType);
      if (resolved) values[variable.name] = resolved;
    });
  });

  // Every source failing is a failure; one of three failing still fills the
  // other two, and the reason is carried back for the audit line.
  if (!urls.length && errors.length) throw new PrefillError(errors.join(" "));

  return { values, urls, errors };
}

/**
 * Fills one submission from the pack's API and records what happened.
 *
 * Never throws. An invite is a promise to a person; a nightly ATS outage must
 * not be able to stop one being sent, so a failure here is an audit line and an
 * empty form rather than an error on the admin's screen.
 */
export async function applyPrefill(
  submissionId: string,
  groupId: string,
  email: string
): Promise<{ filled: string[]; error?: string }> {
  if (!email) return { filled: [] };

  // Any source in the pack being ready is enough — a document's own endpoint
  // can be live before the pack has one of its own, and often is.
  const configs = await readPrefillConfigs(groupId);
  if (!configs.some((config) => config.status === "READY")) return { filled: [] };

  try {
    const { values, urls, errors } = await prefillValues(groupId, email);
    const names = Object.keys(values);
    if (names.length) await saveFieldValues(submissionId, groupId, values);

    await prisma.auditEvent.create({
      data: {
        submissionId,
        action: "PREFILL_APPLIED",
        detail: JSON.stringify({ urls, fields: names, errors })
      }
    });
    return { filled: names, error: errors.length ? errors.join(" ") : undefined };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await prisma.auditEvent.create({
      data: {
        submissionId,
        action: "PREFILL_FAILED",
        detail: JSON.stringify({ email, error: message })
      }
    });
    return { filled: [], error: message };
  }
}

/** Writes the variable → path pairing onto each variable's properties. */
export async function saveMapping(
  groupId: string,
  mapping: Record<string, string | null>
): Promise<number> {
  const variables = await prisma.globalVariable.findMany({ where: { groupId } });
  const byName = new Map(variables.map((variable) => [variable.name, variable]));
  let changed = 0;

  for (const [name, path] of Object.entries(mapping)) {
    const variable = byName.get(name);
    if (!variable) continue;
    const properties = parseJson<VariableProperties>(variable.properties, {});
    const next = path?.trim() || undefined;
    if (properties.prefillPath === next) continue;

    await prisma.globalVariable.update({
      where: { id: variable.id },
      data: { properties: JSON.stringify({ ...properties, prefillPath: next }) }
    });
    changed += 1;
  }

  return changed;
}
