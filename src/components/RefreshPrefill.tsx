"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";

/**
 * Pulls this candidate's answers from the pack's API again.
 *
 * An invite prefills itself when it is created, which is the point of the
 * feature — but records move afterwards: a joining date is agreed a week later,
 * a surname is corrected upstream. This fetches the current answer without
 * re-inviting anybody.
 *
 * It overwrites what is stored, including anything typed by hand, so it is a
 * button somebody presses rather than something that runs on its own.
 */
export default function RefreshPrefill({
  submissionId,
  email
}: {
  submissionId: string;
  email: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    setBusy(true);
    setError(null);
    setResult(null);
    const response = await fetch(`/api/submissions/${submissionId}/prefill`, { method: "POST" });
    const data = await response.json().catch(() => ({}));
    setBusy(false);

    if (!response.ok) {
      setError(data.error ?? "The API could not be reached.");
      return;
    }
    const filled: string[] = data.filled ?? [];
    setResult(
      filled.length
        ? `Refilled ${filled.length} field${filled.length === 1 ? "" : "s"}.`
        : "The API had nothing new for this candidate."
    );
    router.refresh();
  }

  return (
    <div className="rounded-lg border p-4">
      <Label>Prefill from the API</Label>
      <p className="mt-1 text-xs text-muted-foreground">
        {email ? (
          <>
            Reads <span className="mono">{email}</span> again and overwrites the mapped answers.
          </>
        ) : (
          "This invite carries no email, so there is nothing to look the candidate up by."
        )}
      </p>
      <Button
        variant="outline"
        size="sm"
        className="mt-3"
        disabled={busy || !email}
        onClick={refresh}
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
        {busy ? "Reading…" : "Fetch again"}
      </Button>
      {result ? (
        <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-positive">
          <Check className="size-3.5" />
          {result}
        </p>
      ) : null}
      {error ? <p className="mt-2 text-xs font-medium text-critical">{error}</p> : null}
    </div>
  );
}
