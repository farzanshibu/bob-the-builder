import { NextResponse } from "next/server";
import {
  displayName,
  emailFromClaims,
  exchangeCode,
  isKeycloakEnabled,
  mapRole,
  rolesFromClaims,
  verifyToken
} from "@/lib/keycloak";
import { serializeSession, type SessionData } from "@/lib/session";
import { OAUTH_COOKIE, decodeState } from "@/lib/oauth-state";

function failure(origin: string, reason: string) {
  const url = new URL("/login", origin);
  url.searchParams.set("error", reason);
  const response = NextResponse.redirect(url);
  response.cookies.set(OAUTH_COOKIE, "", { path: "/", maxAge: 0 });
  return response;
}

/**
 * Where Keycloak sends the browser back. Exchanges the code, verifies the
 * access token against the realm's keys, maps the realm roles onto one of the
 * four app roles, and writes the session.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = url.origin;

  if (!isKeycloakEnabled()) return NextResponse.redirect(new URL("/admin", origin));

  const error = url.searchParams.get("error");
  if (error) return failure(origin, error);

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const pending = decodeState(readCookie(request, OAUTH_COOKIE));

  if (!code || !state || !pending) return failure(origin, "expired");
  // Constant-time comparison is overkill for a value we generated a minute ago,
  // but the check itself is what stops a code being replayed from elsewhere.
  if (state !== pending.state) return failure(origin, "state_mismatch");

  let session: SessionData;
  try {
    const tokens = await exchangeCode(code, pending.verifier);
    const claims = await verifyToken(tokens.accessToken);
    const role = mapRole(rolesFromClaims(claims));
    if (!role) return failure(origin, "no_role");

    session = {
      sub: claims.sub,
      email: emailFromClaims(claims),
      name: displayName(claims),
      role,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt
    };
  } catch {
    return failure(origin, "exchange_failed");
  }

  const response = NextResponse.redirect(new URL(pending.next, origin));
  for (const write of await serializeSession(session)) {
    response.cookies.set(write.name, write.value, write.options);
  }
  response.cookies.set(OAUTH_COOKIE, "", { path: "/", maxAge: 0 });
  return response;
}

function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}
