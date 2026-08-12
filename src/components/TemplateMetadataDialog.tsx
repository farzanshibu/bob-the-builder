"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import MetadataFields from "@/components/MetadataFields";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import {
  EMPTY_METADATA,
  METADATA_KEYS,
  METADATA_LABELS,
  type Metadata,
  type MetadataKey
} from "@/lib/taxonomy";

/**
 * One document's overrides. Every field starts on "inherit", which is what the
 * overwhelming majority of documents stay on — this exists for the annexure
 * that belongs to a different sub business unit than the pack it ships in.
 */
export default function TemplateMetadataDialog({
  templateId,
  templateName,
  initial,
  inherited,
  open,
  onOpenChange
}: {
  templateId: string;
  templateName: string;
  initial: Metadata;
  inherited: Metadata;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Metadata>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dropped, setDropped] = useState<MetadataKey[]>([]);

  const overrides = METADATA_KEYS.filter((key) => draft[key] !== null);

  async function save() {
    setBusy(true);
    setError(null);
    setDropped([]);

    const response = await fetch(`/api/templates/${templateId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ metadata: draft })
    });
    const data = await response.json().catch(() => ({}));
    setBusy(false);

    if (!response.ok) {
      setError(data.error ?? "The overrides could not be saved.");
      return;
    }
    if (data.dropped?.length) {
      setDropped(data.dropped as MetadataKey[]);
      return;
    }
    onOpenChange(false);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Classification — {templateName}</DialogTitle>
          <DialogDescription>
            This document inherits the pack&rsquo;s classification. Change a field here only when
            this one document belongs somewhere else.
          </DialogDescription>
        </DialogHeader>

        <MetadataFields
          value={draft}
          onChange={setDraft}
          inherited={inherited}
          disabled={busy}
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
              {dropped.length === 1 ? "does" : "do"} not belong under what this document inherits.
            </AlertDescription>
          </Alert>
        ) : null}

        <DialogFooter className="sm:justify-between">
          <Button
            variant="ghost"
            size="sm"
            disabled={busy || !overrides.length}
            onClick={() => setDraft({ ...EMPTY_METADATA })}
          >
            Inherit everything
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button size="sm" onClick={save} disabled={busy}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {busy ? "Saving…" : "Save"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
