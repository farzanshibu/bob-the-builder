"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2 } from "lucide-react";
import MetadataFields from "@/components/MetadataFields";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { METADATA_LABELS, type Metadata, type MetadataKey } from "@/lib/taxonomy";

/**
 * The pack's classification. Everything set here is what each document in the
 * pack inherits and what its `{{region}}`-style placeholders print.
 */
export default function GroupMetadata({
  groupId,
  initial,
  readOnly
}: {
  groupId: string;
  initial: Metadata;
  readOnly?: boolean;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Metadata>(initial);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dropped, setDropped] = useState<MetadataKey[]>([]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);
    setDropped([]);

    const response = await fetch(`/api/groups/${groupId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ metadata: draft })
    });
    const data = await response.json().catch(() => ({}));
    setBusy(false);

    if (!response.ok) {
      setError(data.error ?? "The classification could not be saved.");
      return;
    }
    setDropped((data.dropped ?? []) as MetadataKey[]);
    setSaved(true);
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <MetadataFields
        value={draft}
        onChange={(next) => {
          setDraft(next);
          setSaved(false);
        }}
        disabled={readOnly || busy}
      />

      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {dropped.length ? (
        <Alert variant="destructive">
          <AlertDescription>
            {dropped.map((key) => METADATA_LABELS[key]).join(", ")}{" "}
            {dropped.length === 1 ? "was" : "were"} not saved — no longer in the organisation
            taxonomy.
          </AlertDescription>
        </Alert>
      ) : null}

      {readOnly ? null : (
        <div className="flex items-center gap-3">
          <Button onClick={save} disabled={busy || !dirty} size="sm">
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {busy ? "Saving…" : "Save classification"}
          </Button>
          {saved && !dirty && !dropped.length ? (
            <span className="flex items-center gap-1 text-xs text-positive">
              <Check className="size-3.5" />
              Saved
            </span>
          ) : null}
        </div>
      )}
    </div>
  );
}
