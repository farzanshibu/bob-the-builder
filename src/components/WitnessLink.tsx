"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, PenLine } from "lucide-react";
import CopyLink from "@/components/CopyLink";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * The reviewer's end of witness mode: mint the link, and see whether it has
 * been used. The witness themselves never signs in — the token in this link is
 * the whole of their access, and it opens the documents read-only with only
 * their own signature live.
 */
export default function WitnessLink({
  submissionId,
  base,
  witnessPath,
  witnessName,
  witnessEmail,
  signedAt,
  expectedFields
}: {
  submissionId: string;
  base?: string;
  witnessPath: string | null;
  witnessName: string | null;
  witnessEmail: string | null;
  signedAt: string | null;
  /** Field labels this pack expects a witness to fill. */
  expectedFields: string[];
}) {
  const router = useRouter();
  const [name, setName] = useState(witnessName ?? "");
  const [email, setEmail] = useState(witnessEmail ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!expectedFields.length) return null;

  async function create() {
    setBusy(true);
    setError(null);
    const response = await fetch(`/api/submissions/${submissionId}/witness`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ witnessName: name, witnessEmail: email })
    });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) {
      setError(data.error ?? "The witness link could not be created.");
      return;
    }
    router.refresh();
  }

  return (
    <div className="rounded-lg border bg-muted/40 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Label className="flex items-center gap-1.5 text-muted-foreground">
          <PenLine className="size-3.5" />
          Witness
        </Label>
        {signedAt ? (
          <Badge variant="positive" className="gap-1">
            <Check className="size-3" />
            Signed
          </Badge>
        ) : (
          <Badge variant="muted">Not signed</Badge>
        )}
      </div>

      <p className="mt-1.5 text-2xs text-muted-foreground">
        Signs {expectedFields.join(", ")}. Everything else on the page is read-only to them.
      </p>

      {witnessPath ? (
        <div className="mt-3 space-y-2">
          <CopyLink base={base} path={witnessPath} label="Witness link" />
          {witnessName || witnessEmail ? (
            <p className="text-2xs text-muted-foreground">
              Sent to {witnessName ?? "—"}
              {witnessEmail ? ` · ${witnessEmail}` : ""}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="witness-name">Name</Label>
              <Input
                id="witness-name"
                value={name}
                placeholder="Priya Raman"
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="witness-email">Email</Label>
              <Input
                id="witness-email"
                type="email"
                value={email}
                placeholder="priya@example.com"
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
          </div>
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <Button size="sm" onClick={create} disabled={busy}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {busy ? "Creating…" : "Create witness link"}
          </Button>
        </div>
      )}
    </div>
  );
}
