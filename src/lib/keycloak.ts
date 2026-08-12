import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import type { Role } from "./roles";
import { ROLE_PRECEDENCE, DEFAULT_REALM_ROLES } from "./roles";

/**
 * Everything that talks to the Keycloak realm: the endpoint layout, signature
 * verification against the realm's JWKS, the authorization-code exchange, the
 * refresh, and the mapping from realm roles onto this product's four roles.
 *
 * Nothing here reads a cookie or touches the database — src/lib/session.ts owns
 * the cookie and src/lib/auth.ts owns the user row. Keeping the three apart is
 * what lets the app fall back to a development identity when no realm is
 * configured: only auth.ts has to know that the seam exists.
 */

export interface KeycloakConfig {
  /** Realm issuer, e.g. https://sso.example.com/realms/acme */
  issuer: string;
  clientId: string;
  /** Confidential clients only. A public client uses PKCE alone. */
  clientSecret?: string;
  /** Where Keycloak sends the browser back. Must match the client's valid redirect URIs. */
  redirectUri: string;
  scope: string;
  /**
   * Expected `aud` on the access token. Keycloak often issues `account` rather
   * than the client id, so this is only checked when explicitly configured.
   */
  audience?: string;
}

function trimSlash(value: string) {
  return value.replace(/\/+$/, "");
}

/** Null when the realm is not configured, which is what puts auth.ts in dev mode. */
export function keycloakConfig(): KeycloakConfig | null {
  const issuer = process.env.KEYCLOAK_ISSUER?.trim();
  const clientId = process.env.KEYCLOAK_CLIENT_ID?.trim();
  if (!issuer || !clientId) return null;

  const base = trimSlash(process.env.APP_URL?.trim() || "http://localhost:3000");
  return {
    issuer: trimSlash(issuer),
    clientId,
    clientSecret: process.env.KEYCLOAK_CLIENT_SECRET?.trim() || undefined,
    redirectUri:
      process.env.KEYCLOAK_REDIRECT_URI?.trim() || `${base}/api/auth/callback`,
    scope: process.env.KEYCLOAK_SCOPE?.trim() || "openid profile email",
    audience: process.env.KEYCLOAK_AUDIENCE?.trim() || undefined
  };
}

export function isKeycloakEnabled(): boolean {
  return keycloakConfig() !== null;
}

export function endpoints(config: KeycloakConfig) {
  const base = `${config.issuer}/protocol/openid-connect`;
  return {
    authorization: `${base}/auth`,
    token: `${base}/token`,
    endSession: `${base}/logout`,
    jwks: `${base}/certs`,
    userinfo: `${base}/userinfo`
  };
}

/* -------------------------------------------------------------------------- */
/* Signature verification                                                     */
/* -------------------------------------------------------------------------- */

/**
 * jose caches the realm's signing keys inside this object and refetches only
 * when it meets an unknown `kid`, so verifying on every request costs no network
 * call. It is memoised per issuer because a hot reload must not leak sets.
 */
const jwks = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function keySet(config: KeycloakConfig) {
  const url = endpoints(config).jwks;
  let existing = jwks.get(url);
  if (!existing) {
    existing = createRemoteJWKSet(new URL(url), {
      cooldownDuration: 30_000,
      cacheMaxAge: 10 * 60_000
    });
    jwks.set(url, existing);
  }
  return existing;
}

export interface KeycloakClaims extends JWTPayload {
  sub: string;
  email?: string;
  preferred_username?: string;
  name?: string;
  given_name?: string;
  family_name?: string;
  realm_access?: { roles?: string[] };
  resource_access?: Record<string, { roles?: string[] }>;
}

/**
 * Verifies an access token against the realm's published keys and checks the
 * issuer, expiry and — when configured — the audience. Throws on anything that
 * does not hold; callers treat a throw as "not signed in".
 */
export async function verifyToken(token: string): Promise<KeycloakClaims> {
  const config = keycloakConfig();
  if (!config) throw new Error("Keycloak is not configured");

  const { payload } = await jwtVerify(token, keySet(config), {
    issuer: config.issuer,
    audience: config.audience,
    clockTolerance: 5
  });

  if (!payload.sub) throw new Error("Token carries no subject");
  return payload as KeycloakClaims;
}

/* -------------------------------------------------------------------------- */
/* Token endpoint                                                             */
/* -------------------------------------------------------------------------- */

export interface TokenSet {
  accessToken: string;
  refreshToken?: string;
  idToken?: string;
  /** Absolute epoch milliseconds, computed from `expires_in` at the moment of issue. */
  expiresAt: number;
}

interface RawTokenResponse {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

async function postToken(config: KeycloakConfig, body: URLSearchParams): Promise<TokenSet> {
  body.set("client_id", config.clientId);
  if (config.clientSecret) body.set("client_secret", config.clientSecret);

  const response = await fetch(endpoints(config).token, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    cache: "no-store"
  });

  const data = (await response.json().catch(() => ({}))) as RawTokenResponse;
  if (!response.ok || !data.access_token) {
    throw new Error(
      data.error_description || data.error || `Keycloak refused the token request (${response.status})`
    );
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    idToken: data.id_token,
    expiresAt: Date.now() + (data.expires_in ?? 300) * 1000
  };
}

export async function exchangeCode(code: string, codeVerifier: string): Promise<TokenSet> {
  const config = keycloakConfig();
  if (!config) throw new Error("Keycloak is not configured");
  return postToken(
    config,
    new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: config.redirectUri,
      code_verifier: codeVerifier
    })
  );
}

export async function refreshTokens(refreshToken: string): Promise<TokenSet> {
  const config = keycloakConfig();
  if (!config) throw new Error("Keycloak is not configured");
  return postToken(
    config,
    new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken })
  );
}

/* -------------------------------------------------------------------------- */
/* URLs the browser is sent to                                                */
/* -------------------------------------------------------------------------- */

export function authorizationUrl(options: { state: string; codeChallenge: string }): string {
  const config = keycloakConfig();
  if (!config) throw new Error("Keycloak is not configured");

  const url = new URL(endpoints(config).authorization);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", config.scope);
  url.searchParams.set("state", options.state);
  url.searchParams.set("code_challenge", options.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

/**
 * Ends the Keycloak session as well as this one. `client_id` plus
 * `post_logout_redirect_uri` is accepted from Keycloak 18 onward, which spares
 * us keeping the id token in the cookie purely to hand it back here.
 */
export function endSessionUrl(returnTo: string): string {
  const config = keycloakConfig();
  if (!config) return returnTo;

  const url = new URL(endpoints(config).endSession);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("post_logout_redirect_uri", returnTo);
  return url.toString();
}

/* -------------------------------------------------------------------------- */
/* PKCE                                                                       */
/* -------------------------------------------------------------------------- */

function base64url(bytes: Uint8Array): string {
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function randomToken(bytes = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/**
 * PKCE binds the callback to the browser that started the sign-in: the verifier
 * stays in a short-lived cookie here and only its hash travels to Keycloak, so a
 * stolen authorization code is useless on its own.
 */
export async function codeChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

/* -------------------------------------------------------------------------- */
/* Roles                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Realm roles and this client's roles, lowercased. Keycloak keeps them in two
 * places and a realm may use either, so both are read.
 */
export function rolesFromClaims(claims: KeycloakClaims): string[] {
  const config = keycloakConfig();
  const realm = claims.realm_access?.roles ?? [];
  const client = config ? (claims.resource_access?.[config.clientId]?.roles ?? []) : [];
  return [...realm, ...client].map((role) => role.trim().toLowerCase()).filter(Boolean);
}

/**
 * Which realm role names count as which app role. The defaults are the obvious
 * snake_case spellings; `KEYCLOAK_ROLE_SUPER_ADMIN="df-admin,platform-owner"`
 * and its three siblings replace them when a realm already has its own naming.
 */
function acceptedNames(role: Role): string[] {
  const override = process.env[`KEYCLOAK_ROLE_${role}`]?.trim();
  const names = override
    ? override.split(",")
    : [...DEFAULT_REALM_ROLES[role], role, role.replace(/_/g, "-")];
  return names.map((name) => name.trim().toLowerCase()).filter(Boolean);
}

/**
 * The single role this product will treat the user as. A realm hands out a set;
 * the most capable one wins, so an admin who also holds `reviewer` still
 * arrives as an admin. Null when the user holds none of them — they are
 * authenticated but have no business in the admin console.
 */
export function mapRole(realmRoles: string[]): Role | null {
  const held = new Set(realmRoles);
  for (const role of ROLE_PRECEDENCE) {
    if (acceptedNames(role).some((name) => held.has(name))) return role;
  }
  return null;
}

export function displayName(claims: KeycloakClaims): string {
  const composed = [claims.given_name, claims.family_name].filter(Boolean).join(" ").trim();
  return (
    claims.name?.trim() ||
    (composed || undefined) ||
    claims.preferred_username?.trim() ||
    claims.email?.trim() ||
    "Keycloak user"
  );
}

/**
 * Keycloak can be configured to leave email off the token. The account still
 * needs a unique address because User.email is unique, so fall back to
 * something derived from the subject rather than failing the sign-in.
 */
export function emailFromClaims(claims: KeycloakClaims): string {
  const email = claims.email?.trim().toLowerCase();
  if (email) return email;
  const username = claims.preferred_username?.trim().toLowerCase();
  if (username?.includes("@")) return username;
  return `${claims.sub}@keycloak.local`;
}
