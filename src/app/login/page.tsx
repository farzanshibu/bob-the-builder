import Link from "next/link";
import { redirect } from "next/navigation";
import { FileText, ShieldCheck } from "lucide-react";
import { isKeycloakEnabled, keycloakConfig } from "@/lib/keycloak";
import { safeNext } from "@/lib/oauth-state";
import { currentUser } from "@/lib/auth";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const dynamic = "force-dynamic";

/** What each `?error=` from the callback means to someone standing in front of it. */
const REASONS: Record<string, string> = {
  no_role:
    "Your account signed in, but it holds none of this application's roles. Ask an administrator to grant you one in Keycloak.",
  state_mismatch: "That sign-in could not be verified. Please start again.",
  expired: "The sign-in took too long and expired. Please start again.",
  exchange_failed: "Keycloak refused to complete the sign-in. Please try again.",
  access_denied: "The sign-in was cancelled."
};

export default async function LoginPage(props: {
  searchParams: Promise<{ next?: string; error?: string; signed_out?: string }>;
}) {
  const searchParams = await props.searchParams;
  const next = safeNext(searchParams.next);
  const enabled = isKeycloakEnabled();

  // Already signed in and just landed here — nothing to ask for.
  if (enabled && !searchParams.error && !searchParams.signed_out) {
    const user = await currentUser();
    if (user) redirect(next);
  }

  const error = searchParams.error
    ? (REASONS[searchParams.error] ?? "Sign-in failed. Please try again.")
    : null;

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 px-4 py-10">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <FileText className="size-4.5" />
          </span>
          <span className="leading-tight">
            <span className="block text-sm font-semibold tracking-tight">Document Filler</span>
          </span>
        </div>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Sign in</CardTitle>
            <CardDescription>
              {enabled
                ? "This console is protected by your organisation's Keycloak realm."
                : "No Keycloak realm is configured, so the console is open with a development identity."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {searchParams.signed_out ? (
              <Alert>
                <AlertDescription>You have been signed out.</AlertDescription>
              </Alert>
            ) : null}
            {error ? (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}

            {enabled ? (
              <>
                <Button className="w-full gap-2" asChild>
                  <a href={`/api/auth/login?next=${encodeURIComponent(next)}`}>
                    <ShieldCheck className="size-4" />
                    Continue with Keycloak
                  </a>
                </Button>
                <p className="text-2xs leading-relaxed text-muted-foreground">
                  You will be returned here once the realm at{" "}
                  <span className="mono">{new URL(keycloakConfig()!.issuer).host}</span> has
                  confirmed who you are.
                </p>
              </>
            ) : (
              <>
                <Button className="w-full" asChild>
                  <Link href={next}>Open the console</Link>
                </Button>
                <p className="text-2xs leading-relaxed text-muted-foreground">
                  Set <span className="mono">KEYCLOAK_ISSUER</span> and{" "}
                  <span className="mono">KEYCLOAK_CLIENT_ID</span> in{" "}
                  <span className="mono">.env</span> to put this behind a real realm.
                </p>
              </>
            )}
          </CardContent>
        </Card>

        <p className="text-center text-2xs text-muted-foreground">
          Filling a document from a link you were sent? You do not need to sign in — open the link
          itself.
        </p>
      </div>
    </main>
  );
}
