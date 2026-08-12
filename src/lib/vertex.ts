import { readFile } from "fs/promises";
import { SignJWT, importPKCS8 } from "jose";

/**
 * The one place this product talks to a model: Gemini on Vertex AI.
 *
 * Two features use it — reading an uploaded document (src/lib/analysis.ts) and
 * reading a prefill API's response (src/lib/prefill.ts) — and both want the same
 * thing: JSON of a known shape, or a readable error. Nothing here streams and
 * nothing here holds a conversation, so the whole surface is one function.
 *
 * Plain `fetch` and `jose` rather than @google-cloud/vertexai, because the only
 * call shape needed is this one and the SDK would pull a tree of dependencies to
 * build the same POST. `jose` is already here for the session cookie.
 */

const DEFAULT_MODEL = "gemini-3.1-pro-preview";
/**
 * Gemini 3.x is served from the global endpoint. A regional value is still
 * honoured — set GOOGLE_CLOUD_LOCATION when your project pins a region.
 */
const DEFAULT_LOCATION = "global";
const DEFAULT_TIMEOUT_MS = 90_000;
const SCOPE = "https://www.googleapis.com/auth/cloud-platform";

export function geminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
}

function projectId(): string {
  return (process.env.GOOGLE_CLOUD_PROJECT || process.env.VERTEX_PROJECT_ID || "").trim();
}

function location(): string {
  return (process.env.GOOGLE_CLOUD_LOCATION || process.env.VERTEX_LOCATION || DEFAULT_LOCATION).trim();
}

/**
 * `global` has no regional prefix; every other location does.
 *
 * VERTEX_BASE_URL replaces the host and version for a deployment that reaches
 * Vertex through a private endpoint or a proxy — and is what the offline check
 * in scripts/ points at, so the request this builds can be asserted on without
 * a Google project.
 */
function endpoint(): string {
  const loc = location();
  const override = process.env.VERTEX_BASE_URL?.trim();
  const base = override
    ? override.replace(/\/+$/, "")
    : `https://${loc === "global" ? "" : `${loc}-`}aiplatform.googleapis.com/v1`;
  return `${base}/projects/${projectId()}/locations/${loc}/publishers/google/models/${geminiModel()}:generateContent`;
}

/** An API key instead of a service account, for Vertex in express mode. */
function apiKey(): string {
  return (process.env.VERTEX_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
}

/**
 * Whether a call could succeed. Every caller degrades rather than fails when it
 * cannot: the wizard says the model is not configured and carries on.
 */
export function geminiConfigured(): boolean {
  if (apiKey()) return true;
  if (!projectId()) return false;
  return Boolean(
    process.env.GOOGLE_VERTEX_ACCESS_TOKEN?.trim() ||
      process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim() ||
      process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim()
  );
}

/** What an admin should be told to set, when nothing is. */
export function describeGeminiConfig(): string {
  if (geminiConfigured()) return `${geminiModel()} on Vertex AI (${location()})`;
  if (!projectId() && !apiKey()) return "Set GOOGLE_CLOUD_PROJECT and a credential.";
  return "Set GOOGLE_APPLICATION_CREDENTIALS, GOOGLE_VERTEX_ACCESS_TOKEN or VERTEX_API_KEY.";
}

export class GeminiError extends Error {
  /** HTTP status when Vertex answered, 0 when it never did. */
  readonly status: number;

  constructor(message: string, status = 0) {
    super(message);
    this.name = "GeminiError";
    this.status = status;
  }
}

// ---------------------------------------------------------------------------
// Credentials
// ---------------------------------------------------------------------------

interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

/** Minted tokens last an hour; re-minting per call would be one HTTP round trip wasted. */
let cachedToken: { value: string; expiresAt: number } | null = null;

async function readServiceAccount(): Promise<ServiceAccount> {
  const inline = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  const raw = inline || (await readFile(String(process.env.GOOGLE_APPLICATION_CREDENTIALS), "utf8"));
  const parsed = JSON.parse(raw) as ServiceAccount;
  if (!parsed.client_email || !parsed.private_key) {
    throw new GeminiError("The service account JSON has no client_email/private_key.");
  }
  return parsed;
}

/**
 * The two-legged OAuth flow a service account uses: sign a JWT asserting who we
 * are and what we want, hand it to Google, get an access token back. This is
 * what google-auth-library does, minus the library.
 */
async function mintToken(account: ServiceAccount): Promise<{ value: string; expiresAt: number }> {
  // Escaped newlines are what a private key looks like once it has been through
  // a .env file, so both forms have to load.
  const pem = account.private_key.includes("\\n")
    ? account.private_key.replace(/\\n/g, "\n")
    : account.private_key;

  const key = await importPKCS8(pem, "RS256");
  const tokenUri = account.token_uri || "https://oauth2.googleapis.com/token";
  const now = Math.floor(Date.now() / 1000);

  const assertion = await new SignJWT({ scope: SCOPE })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(account.client_email)
    .setSubject(account.client_email)
    .setAudience(tokenUri)
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(key);

  const response = await fetch(tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    })
  });

  const payload = (await response.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error_description?: string;
    error?: string;
  };
  if (!response.ok || !payload.access_token) {
    throw new GeminiError(
      `Google refused the service account: ${payload.error_description ?? payload.error ?? response.statusText}`,
      response.status
    );
  }

  return {
    value: payload.access_token,
    // A minute of headroom, so a token never expires mid-flight.
    expiresAt: Date.now() + (payload.expires_in ?? 3600) * 1000 - 60_000
  };
}

/**
 * Authorisation for one call, in the order a developer would reach for it:
 * an express-mode API key, a token they pasted in from
 * `gcloud auth print-access-token`, then a real service account.
 */
async function authHeaders(): Promise<Record<string, string>> {
  const key = apiKey();
  if (key) return { "x-goog-api-key": key };

  if (!projectId()) {
    throw new GeminiError("GOOGLE_CLOUD_PROJECT is not set.");
  }

  const pasted = process.env.GOOGLE_VERTEX_ACCESS_TOKEN?.trim();
  if (pasted) return { Authorization: `Bearer ${pasted}` };

  if (cachedToken && cachedToken.expiresAt > Date.now()) {
    return { Authorization: `Bearer ${cachedToken.value}` };
  }

  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS && !process.env.GOOGLE_SERVICE_ACCOUNT_JSON) {
    throw new GeminiError("No Vertex AI credential is configured.");
  }

  cachedToken = await mintToken(await readServiceAccount());
  return { Authorization: `Bearer ${cachedToken.value}` };
}

// ---------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------

/**
 * A JSON Schema subset Vertex accepts: object/array/string/number/boolean/
 * integer, with `enum`, `description`, `required` and `nullable`. Kept loose
 * because callers write these by hand and the API is the real validator.
 */
export interface ResponseSchema {
  type: string;
  description?: string;
  enum?: string[];
  items?: ResponseSchema;
  properties?: Record<string, ResponseSchema>;
  required?: string[];
  nullable?: boolean;
}

export interface GenerateJsonOptions<T> {
  /** The whole instruction. Callers build it; this module never edits it. */
  prompt: string;
  /** Shape the answer must take. Vertex enforces it, so no parsing guesswork. */
  schema: ResponseSchema;
  /**
   * How hard to think. "low" is right for mechanical extraction — reading a
   * JSON payload's shape — and "high" for judgement, like deciding whether a
   * blank on a contract is a date or a name.
   */
  thinkingLevel?: "minimal" | "low" | "medium" | "high";
  timeoutMs?: number;
  /** Fallback when the model answers with something that will not parse. */
  fallback?: T;
}

interface GeminiPart {
  text?: string;
  /** Reasoning parts come back alongside the answer and must not be parsed. */
  thought?: boolean;
}

interface GeminiResponse {
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  error?: { message?: string; status?: string };
}

/** Retried once: a rate limit or a bad gateway is usually gone a second later. */
function isTransient(status: number): boolean {
  return status === 429 || status === 408 || status >= 500;
}

async function postOnce(body: unknown, timeoutMs: number): Promise<GeminiResponse> {
  const headers = await authHeaders();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetch(endpoint(), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: controller.signal
    });
  } catch (error) {
    const aborted = (error as Error).name === "AbortError";
    throw new GeminiError(
      aborted
        ? `The model did not answer within ${Math.round(timeoutMs / 1000)}s.`
        : `Could not reach Vertex AI: ${(error as Error).message}`
    );
  } finally {
    clearTimeout(timer);
  }

  const payload = (await response.json().catch(() => ({}))) as GeminiResponse | GeminiResponse[];
  // Vertex answers some calls with a one-element array rather than an object.
  const single = Array.isArray(payload) ? (payload[0] ?? {}) : payload;

  if (!response.ok) {
    // A 401 usually means a stale pasted token; drop ours so the next call re-mints.
    if (response.status === 401) cachedToken = null;
    const detail = single.error?.message ?? response.statusText;
    throw new GeminiError(`${geminiModel()} answered ${response.status}: ${detail}`, response.status);
  }
  return single;
}

/** Everything the model said, minus its reasoning. */
function answerText(payload: GeminiResponse): string {
  const blocked = payload.promptFeedback?.blockReason;
  if (blocked) throw new GeminiError(`The model declined to answer (${blocked}).`);

  const parts = payload.candidates?.[0]?.content?.parts ?? [];
  const text = parts
    .filter((part) => part.thought !== true && typeof part.text === "string")
    .map((part) => part.text as string)
    .join("");

  if (!text.trim()) {
    const reason = payload.candidates?.[0]?.finishReason;
    throw new GeminiError(
      reason && reason !== "STOP"
        ? `The model stopped early (${reason}).`
        : "The model returned nothing."
    );
  }
  return text;
}

/**
 * Asks for JSON of a fixed shape and returns it parsed.
 *
 * `responseSchema` makes Vertex itself hold the model to the shape, so this only
 * has to cope with the rare case where the text still will not parse — a
 * truncated answer, usually — which is what `fallback` is for.
 */
export async function generateJson<T>(options: GenerateJsonOptions<T>): Promise<T> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const body = {
    contents: [{ role: "user", parts: [{ text: options.prompt }] }],
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: options.schema,
      thinkingConfig: { thinkingLevel: options.thinkingLevel ?? "low" }
    }
  };

  let payload: GeminiResponse;
  try {
    payload = await postOnce(body, timeoutMs);
  } catch (error) {
    if (error instanceof GeminiError && isTransient(error.status)) {
      payload = await postOnce(body, timeoutMs);
    } else {
      throw error;
    }
  }

  const text = answerText(payload);
  try {
    return JSON.parse(text) as T;
  } catch {
    if (options.fallback !== undefined) return options.fallback;
    throw new GeminiError("The model's answer was not valid JSON.");
  }
}

/** Turns any thrown value into the sentence an admin should read. */
export function describeGeminiError(error: unknown): string {
  if (error instanceof GeminiError) return error.message;
  return (error as Error)?.message || "Vertex AI could not be reached.";
}
