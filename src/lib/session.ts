import { cookies } from "next/headers";
import { EncryptJWT, jwtDecrypt } from "jose";
import type { Role } from "./roles";
import {
  displayName,
  emailFromClaims,
  mapRole,
  refreshTokens,
  rolesFromClaims,
  verifyToken
} from "./keycloak";

/**
 * The browser session: an encrypted JWE cookie holding the Keycloak tokens and
 * the few claims the app reads on every request.
 *
 * It is encrypted rather than merely signed because it carries the access and
 * refresh tokens, and it is chunked because those tokens are routinely larger
 * than a cookie is allowed to be. Nothing outside this file needs to know
 * either detail — callers see one session object.
 */

export const SESSION_COOKIE = "df_session";
/** Under the 4096-byte per-cookie limit once the name and attributes are added. */
const CHUNK_SIZE = 3500;
const MAX_CHUNKS = 8;

export interface SessionData {
  /** Keycloak's `sub`. */
  sub: string;
  email: string;
  name: string;
  role: Role;
  accessToken: string;
  refreshToken?: string;
  /** Epoch milliseconds at which the access token stops being valid. */
  expiresAt: number;
}

export interface CookieWrite {
  name: string;
  value: string;
  options: {
    httpOnly: boolean;
    secure: boolean;
    sameSite: "lax";
    path: string;
    maxAge?: number;
    expires?: Date;
  };
}

function secureCookies() {
  return process.env.NODE_ENV === "production" || (process.env.APP_URL ?? "").startsWith("https://");
}

const baseOptions = () => ({
  httpOnly: true,
  secure: secureCookies(),
  sameSite: "lax" as const,
  path: "/"
});

/* -------------------------------------------------------------------------- */
/* Encryption                                                                 */
/* -------------------------------------------------------------------------- */

let cachedKey: Uint8Array | null = null;

async function encryptionKey(): Promise<Uint8Array> {
  if (cachedKey) return cachedKey;

  const secret = process.env.SESSION_SECRET?.trim();
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "SESSION_SECRET is not set. Generate one with `openssl rand -base64 32` before running in production."
      );
    }
    // A single-machine dev run should not need ceremony, but the sessions it
    // signs must not be portable to anyone else's machine either.
    console.warn("[auth] SESSION_SECRET is not set — using an insecure development key.");
  }

  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(secret || "document-filler-development-secret")
  );
  cachedKey = new Uint8Array(digest);
  return cachedKey;
}

async function encryptSession(data: SessionData): Promise<string> {
  return new EncryptJWT({ ...data })
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setIssuedAt()
    .setExpirationTime(sessionLifetime())
    .encrypt(await encryptionKey());
}

async function decryptSession(value: string): Promise<SessionData | null> {
  try {
    const { payload } = await jwtDecrypt(value, await encryptionKey());
    if (typeof payload.sub !== "string" || typeof payload.accessToken !== "string") return null;
    return {
      sub: payload.sub,
      email: String(payload.email ?? ""),
      name: String(payload.name ?? ""),
      role: payload.role as Role,
      accessToken: payload.accessToken,
      refreshToken: typeof payload.refreshToken === "string" ? payload.refreshToken : undefined,
      expiresAt: Number(payload.expiresAt ?? 0)
    };
  } catch {
    // Tampered, expired at the JWE layer, or signed with a secret we no longer
    // hold. All three mean the same thing to a caller: no session.
    return null;
  }
}

/**
 * How long the cookie itself survives. It outlives the access token on purpose —
 * the refresh token inside it is what keeps a returning user signed in, and
 * Keycloak has the final say on whether that refresh is still honoured.
 */
function sessionLifetime(): string {
  const hours = Number(process.env.SESSION_MAX_AGE_HOURS ?? 10);
  return `${Number.isFinite(hours) && hours > 0 ? hours : 10}h`;
}

function lifetimeSeconds(): number {
  const hours = Number(process.env.SESSION_MAX_AGE_HOURS ?? 10);
  return Math.round((Number.isFinite(hours) && hours > 0 ? hours : 10) * 3600);
}

/* -------------------------------------------------------------------------- */
/* Chunking                                                                   */
/* -------------------------------------------------------------------------- */

function chunkName(index: number) {
  return `${SESSION_COOKIE}.${index}`;
}

/**
 * Rebuilds the cookie value from however many chunks were written. Reading stops
 * at the first gap, so a partially-cleared session decrypts to nothing rather
 * than to a truncated payload.
 */
function joinChunks(read: (name: string) => string | undefined): string | null {
  const single = read(SESSION_COOKIE);
  if (single) return single;

  const parts: string[] = [];
  for (let index = 0; index < MAX_CHUNKS; index += 1) {
    const part = read(chunkName(index));
    if (!part) break;
    parts.push(part);
  }
  return parts.length ? parts.join("") : null;
}

/**
 * The cookies to send for a session, and the deletions that clear whichever
 * chunks a previous, longer session left behind.
 */
export async function serializeSession(data: SessionData): Promise<CookieWrite[]> {
  const value = await encryptSession(data);
  const options = { ...baseOptions(), maxAge: lifetimeSeconds() };

  if (value.length <= CHUNK_SIZE) {
    return [
      { name: SESSION_COOKIE, value, options },
      ...expiredChunks(0)
    ];
  }

  const writes: CookieWrite[] = [
    { name: SESSION_COOKIE, value: "", options: { ...baseOptions(), maxAge: 0 } }
  ];
  let index = 0;
  for (let offset = 0; offset < value.length; offset += CHUNK_SIZE) {
    writes.push({
      name: chunkName(index),
      value: value.slice(offset, offset + CHUNK_SIZE),
      options
    });
    index += 1;
  }
  if (index > MAX_CHUNKS) {
    throw new Error(`Session is too large for ${MAX_CHUNKS} cookies (${value.length} bytes).`);
  }
  return [...writes, ...expiredChunks(index)];
}

function expiredChunks(from: number): CookieWrite[] {
  const writes: CookieWrite[] = [];
  for (let index = from; index < MAX_CHUNKS; index += 1) {
    writes.push({ name: chunkName(index), value: "", options: { ...baseOptions(), maxAge: 0 } });
  }
  return writes;
}

export function clearedSession(): CookieWrite[] {
  return [
    { name: SESSION_COOKIE, value: "", options: { ...baseOptions(), maxAge: 0 } },
    ...expiredChunks(0)
  ];
}

/* -------------------------------------------------------------------------- */
/* next/headers access                                                        */
/* -------------------------------------------------------------------------- */

export async function readSession(): Promise<SessionData | null> {
  const store = await cookies();
  const value = joinChunks((name) => store.get(name)?.value);
  return value ? decryptSession(value) : null;
}

/** Reads a session out of any request-like cookie bag — used by proxy.ts. */
export async function readSessionFrom(
  jar: { get(name: string): { value: string } | undefined }
): Promise<SessionData | null> {
  const value = joinChunks((name) => jar.get(name)?.value);
  return value ? decryptSession(value) : null;
}

/** True when a session cookie is present, without paying to decrypt it. */
export function hasSessionCookie(jar: {
  get(name: string): { value: string } | undefined;
}): boolean {
  return Boolean(jar.get(SESSION_COOKIE)?.value || jar.get(chunkName(0))?.value);
}

/**
 * Writes the session cookies through next/headers. Route handlers and server
 * actions can do this; a Server Component cannot, and calling it from one is a
 * no-op rather than an error — the caller has already refreshed the token in
 * memory and proxy.ts will persist the next one.
 */
export async function persistSession(data: SessionData): Promise<boolean> {
  try {
    const store = await cookies();
    for (const write of await serializeSession(data)) {
      store.set(write.name, write.value, write.options);
    }
    return true;
  } catch {
    return false;
  }
}

export async function clearSession(): Promise<void> {
  try {
    const store = await cookies();
    for (const write of clearedSession()) {
      store.set(write.name, write.value, write.options);
    }
  } catch {
    // Same reason as persistSession: nothing to do from a render pass.
  }
}

/** Access tokens are short-lived; treat one about to expire as already expired. */
export function isExpired(session: SessionData, skewMs = 15_000): boolean {
  return !session.expiresAt || session.expiresAt - skewMs <= Date.now();
}

/**
 * Trades the refresh token for a new access token and re-reads the claims, so a
 * role revoked in Keycloak takes effect at the next refresh rather than at the
 * next sign-in. Null when the realm refuses — the session is over.
 */
export async function refreshSession(session: SessionData): Promise<SessionData | null> {
  if (!session.refreshToken) return null;
  try {
    const tokens = await refreshTokens(session.refreshToken);
    const claims = await verifyToken(tokens.accessToken);
    return {
      sub: claims.sub,
      email: emailFromClaims(claims),
      name: displayName(claims),
      role: mapRole(rolesFromClaims(claims)) ?? session.role,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken ?? session.refreshToken,
      expiresAt: tokens.expiresAt
    };
  } catch {
    return null;
  }
}
