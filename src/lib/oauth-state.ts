/**
 * The in-flight sign-in: the PKCE verifier, the CSRF state and where the user
 * was heading before they were sent to Keycloak. It lives in one short-lived
 * httpOnly cookie between /api/auth/login and /api/auth/callback and is deleted
 * the moment the callback has read it.
 */

export const OAUTH_COOKIE = "df_oauth";
/** A sign-in that takes longer than this has been abandoned. */
export const OAUTH_MAX_AGE = 10 * 60;

export interface OAuthState {
  state: string;
  verifier: string;
  next: string;
}

/**
 * Only same-origin paths are ever redirected to after sign-in. Anything else —
 * an absolute URL, a protocol-relative `//evil.example`, a back-slashed variant
 * some browsers still normalise — is discarded for the console's front door.
 */
export function safeNext(value: string | null | undefined): string {
  if (!value) return "/admin";
  const candidate = value.trim();
  if (!candidate.startsWith("/")) return "/admin";
  if (candidate.startsWith("//") || candidate.startsWith("/\\")) return "/admin";
  return candidate;
}

export function encodeState(state: OAuthState): string {
  return JSON.stringify(state);
}

export function decodeState(value: string | undefined): OAuthState | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<OAuthState>;
    if (!parsed.state || !parsed.verifier) return null;
    return { state: parsed.state, verifier: parsed.verifier, next: safeNext(parsed.next) };
  } catch {
    return null;
  }
}
