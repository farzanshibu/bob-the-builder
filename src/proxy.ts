import { NextResponse, type NextRequest } from "next/server";
import { isKeycloakEnabled } from "@/lib/keycloak";
import {
  clearedSession,
  hasSessionCookie,
  isExpired,
  readSessionFrom,
  refreshSession,
  serializeSession
} from "@/lib/session";

/**
 * Proxy — what Next called Middleware before 16. Two jobs, both cheap:
 *
 *  1. Turn anyone without a session away from the console before a page renders.
 *     This is an optimistic check on the cookie alone; the real authorisation
 *     happens in src/lib/auth.ts next to the data, because proxy runs on
 *     prefetches too and must not become the only thing standing in the way.
 *  2. Renew an access token that has run out, and write the new cookie. This is
 *     the one place in a navigation that is allowed to write cookies, which is
 *     why the durable refresh lives here rather than in currentUser().
 */

/** Reachable without a session, by design. */
const PUBLIC_PREFIXES = [
  "/login",
  "/api/auth",
  // Candidates and witnesses hold a signed link, not an account. Putting these
  // behind Keycloak would mean every candidate needing a realm user.
  "/fill",
  "/witness"
];

function isPublic(pathname: string) {
  return PUBLIC_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export async function proxy(request: NextRequest) {
  // No realm configured: the development identity in src/lib/auth.ts is in
  // charge and there is nothing to guard.
  if (!isKeycloakEnabled()) return NextResponse.next();

  const { pathname } = request.nextUrl;
  if (isPublic(pathname)) return NextResponse.next();

  if (!hasSessionCookie(request.cookies)) return challenge(request);

  const session = await readSessionFrom(request.cookies);
  if (!session) return challenge(request, { clear: true });
  if (!isExpired(session)) return NextResponse.next();

  const refreshed = await refreshSession(session);
  if (!refreshed) return challenge(request, { clear: true });

  const response = NextResponse.next();
  for (const write of await serializeSession(refreshed)) {
    response.cookies.set(write.name, write.value, write.options);
  }
  return response;
}

/**
 * A page navigation gets sent to the login screen and returned to where it was
 * going; an API call gets a 401 it can act on, because redirecting fetch() to an
 * HTML sign-in page only ever produces a confusing parse error.
 */
function challenge(request: NextRequest, options: { clear?: boolean } = {}) {
  const { pathname, search } = request.nextUrl;

  const response = pathname.startsWith("/api/")
    ? NextResponse.json({ error: "Sign in first." }, { status: 401 })
    : NextResponse.redirect(loginUrl(request, `${pathname}${search}`));

  if (options.clear) {
    for (const write of clearedSession()) {
      response.cookies.set(write.name, write.value, write.options);
    }
  }
  return response;
}

function loginUrl(request: NextRequest, next: string) {
  const url = new URL("/login", request.nextUrl.origin);
  if (next && next !== "/") url.searchParams.set("next", next);
  return url;
}

export const config = {
  /**
   * Everything except Next's own assets and files served straight from /public.
   * Auth is the one concern worth running on all of it.
   */
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|gif|ico|webp|woff2?)$).*)"]
};
