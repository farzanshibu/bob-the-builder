"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { SectionTitle } from "@/components/ui/misc";
import { cn, formatDate } from "@/lib/utils";


export interface TemplateVersion {
  id: string;
  version: number;
  isPublished: boolean;
  createdAt: string;
  placeholders: number;
}

export default function TemplateVersions({
  templateId,
  groupId,
  versions
}: {
  templateId: string;
  groupId: string;
  versions: TemplateVersion[];
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function publish(id: string) {
    setBusy(true);
    setError(null);
    const response = await fetch(`/api/templates/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isPublished: true })
    });
    setBusy(false);
    if (!response.ok) {
      setError("That version could not be published.");
      return;
    }
    router.refresh();
  }

  async function uploadVersion(file: File | null | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    const form = new FormData();
    form.append("file", file);

    const response = await fetch(`/api/templates/${templateId}/versions`, {
      method: "POST",
      body: form
    });
    const data = await response.json();
    setBusy(false);
    if (!response.ok) {
      setError(data.error ?? "The replacement file could not be read.");
      return;
    }
    router.push(`/admin/groups/${groupId}/templates/${data.template.id}`);
    router.refresh();
  }

  return (
    <div>
      <SectionTitle description={`${versions.length} in this family`}>Versions</SectionTitle>

      <ul className="divide-y overflow-hidden rounded-lg border">
        {versions.map((version) => (
          <li key={version.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
            <div className="min-w-0">
              <a
                className={cn(
                  "text-sm font-medium hover:underline",
                  version.id === templateId && "underline"
                )}
                href={`/admin/groups/${groupId}/templates/${version.id}`}
              >
                Version {version.version}
              </a>
              <p className="mono mt-0.5 text-2xs text-muted-foreground">
                {formatDate(version.createdAt)} · {version.placeholders} placeholders
              </p>
            </div>
            {version.isPublished ? (
              <Badge variant="positive">Live</Badge>
            ) : (
              <Button variant="outline" size="xs" disabled={busy} onClick={() => publish(version.id)}>
                Make live
              </Button>
            )}
          </li>
        ))}
      </ul>

      <Button
        variant="outline"
        className="mt-3 w-full"
        disabled={busy}
        onClick={() => inputRef.current?.click()}
      >
        <Upload className="size-4" />
        {busy ? "Working…" : "Upload new version"}
      </Button>
      <input
        ref={inputRef}
        type="file"
        accept=".docx,.xlsx"
        className="sr-only"
        disabled={busy}
        onChange={(event) => uploadVersion(event.target.files?.[0])}
      />
      <p className="mt-2 text-2xs leading-snug text-muted-foreground">
        A new version starts as a draft. The live version keeps serving candidates until you make the
        new one live.
      </p>
      {error ? (
        <Alert variant="destructive" className="mt-3">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
