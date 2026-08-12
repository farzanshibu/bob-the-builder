import { NextResponse } from "next/server";
import { authorizationUrl, codeChallenge, isKeycloakEnabled, randomToken } from "@/lib/keycloak";
import { OAUTH_COOKIE, OAUTH_MAX_AGE, encodeState, safeNext } from "@/lib/oauth-state";

/** Starts the authorization-code flow and parks the PKCE verifier in a cookie. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const next = safeNext(url.searchParams.get("next"));

  // Without a realm there is nothing to sign in to — the development identity in
  // src/lib/auth.ts is already whoever you are.
  if (!isKeycloakEnabled()) {
    return NextResponse.redirect(new URL(next, url.origin));
  }

  const state = randomToken(16);
  const verifier = randomToken(48);

  const response = NextResponse.redirect(
    authorizationUrl({ state, codeChallenge: await codeChallenge(verifier) })
  );
  response.cookies.set(OAUTH_COOKIE, encodeState({ state, verifier, next }), {
    httpOnly: true,
    secure: url.protocol === "https:",
    // Lax, not Strict: the browser arrives back from Keycloak on a top-level
    // navigation, and Strict would withhold the cookie exactly then.
    sameSite: "lax",
    path: "/",
    maxAge: OAUTH_MAX_AGE
  });
  return response;
}
