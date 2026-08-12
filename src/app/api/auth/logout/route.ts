import { NextResponse } from "next/server";
import { endSessionUrl, isKeycloakEnabled } from "@/lib/keycloak";
import { clearedSession } from "@/lib/session";

/**
 * Ends both sessions — this one by clearing the cookies, Keycloak's by handing
 * the browser to the realm's end-session endpoint. Clearing only ours would
 * leave the realm happy to sign the user straight back in without a password.
 */
async function signOut(request: Request) {
  const origin = new URL(request.url).origin;
  const returnTo = new URL("/login", origin);
  returnTo.searchParams.set("signed_out", "1");

  const destination = isKeycloakEnabled() ? endSessionUrl(returnTo.toString()) : returnTo.toString();
  const response = NextResponse.redirect(destination);
  for (const write of clearedSession()) {
    response.cookies.set(write.name, write.value, write.options);
  }
  // The development identity switcher, if it was ever used.
  response.cookies.set("df_user", "", { path: "/", maxAge: 0 });
  return response;
}

export async function GET(request: Request) {
  return signOut(request);
}

export async function POST(request: Request) {
  return signOut(request);
}
