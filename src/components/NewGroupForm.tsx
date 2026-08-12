"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import MetadataFields, { emptyMetadata } from "@/components/MetadataFields";
import { describeMetadata, type Metadata } from "@/lib/taxonomy";

export default function NewGroupForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [metadata, setMetadata] = useState<Metadata>(emptyMetadata());
  // Classification is optional at creation and folded away by default, because
  // a pack is often raised before anyone knows the requisition it belongs to.
  const [showMetadata, setShowMetadata] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const chosen = describeMetadata(metadata);

  async function create() {
    setBusy(true);
    setError(null);
    const response = await fetch("/api/groups", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, description, metadata })
    });
    const data = await response.json();
    setBusy(false);
    if (!response.ok) {
      setError(data.error ?? "The pack could not be created.");
      return;
    }
    // Straight into the setup guide rather than the pack page: a pack that has
    // just been created is empty, and the empty pack page asks four things at
    // once without saying which comes first.
    router.push(`/admin/groups/${data.id}/setup`);
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="group-name" required>
          Pack name
        </Label>
        <Input
          id="group-name"
          value={name}
          placeholder="Onboarding pack"
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && name.trim()) void create();
          }}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="group-desc">Description</Label>
        <Input
          id="group-desc"
          value={description}
          placeholder="Offer letter, NDA, KYC form"
          onChange={(event) => setDescription(event.target.value)}
        />
      </div>
      <div className="rounded-lg border">
        <button
          type="button"
          onClick={() => setShowMetadata((open) => !open)}
          aria-expanded={showMetadata}
          className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-medium transition-colors hover:bg-muted/40"
        >
          <ChevronDown
            className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${
              showMetadata ? "" : "-rotate-90"
            }`}
          />
          <span className="flex-1">Classification</span>
          <span className="truncate text-2xs font-normal text-muted-foreground">
            {chosen.length ? chosen.map((chip) => chip.value).join(" · ") : "Optional"}
          </span>
        </button>
        {showMetadata ? (
          <div className="border-t p-3">
            <MetadataFields value={metadata} onChange={setMetadata} disabled={busy} />
          </div>
        ) : null}
      </div>

      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <Button className="w-full gap-1.5" onClick={create} disabled={busy || !name.trim()}>
        <Plus className="size-4" />
        {busy ? "Creating…" : "Create pack"}
      </Button>
    </div>
  );
}
