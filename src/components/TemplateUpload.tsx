"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { CheckCircle2, Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { cn } from "@/lib/utils";

export default function TemplateUpload({ groupId }: { groupId: string }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File | null | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    setMessage(null);

    const form = new FormData();
    form.append("file", file);
    form.append("name", file.name);

    const response = await fetch(`/api/groups/${groupId}/templates`, {
      method: "POST",
      body: form
    });
    const data = await response.json();
    setBusy(false);

    if (!response.ok) {
      setError(data.error ?? "The template could not be read.");
      return;
    }
    setMessage(
      `Found ${data.instanceCount} placeholder${data.instanceCount === 1 ? "" : "s"} across ${
        data.variableCount
      } field${data.variableCount === 1 ? "" : "s"}.`
    );
    router.refresh();
  }

  return (
    <div className="space-y-3">
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          void upload(event.dataTransfer.files?.[0]);
        }}
        className={cn(
          "flex flex-col items-center justify-center rounded-lg border border-dashed px-6 py-8 text-center transition-colors",
          dragging ? "border-foreground bg-muted" : "bg-muted/30"
        )}
      >
        <div className="mb-3 flex size-9 items-center justify-center rounded-full bg-background shadow-xs ring-1 ring-border">
          {busy ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Upload className="size-4 text-muted-foreground" />
          )}
        </div>
        <p className="text-sm font-medium">
          {busy ? "Reading template…" : "Drop a Word or Excel file here"}
        </p>
        <p className="mt-1 max-w-sm text-xs text-muted-foreground">
          Write placeholders as <code className="mono">{"{{full_name}}"}</code>. Use{" "}
          <code className="mono">{"{{%signature}}"}</code> for a picture, and{" "}
          <code className="mono">{"{{#clause}}…{{/clause}}"}</code> around anything that should only
          appear sometimes.
        </p>
        <Button
          variant="outline"
          size="sm"
          className="mt-4"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
        >
          Choose a file
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept=".docx,.xlsx"
          className="sr-only"
          disabled={busy}
          onChange={(event) => upload(event.target.files?.[0])}
        />
      </div>

      {message ? (
        <Alert className="border-positive-border bg-positive-subtle">
          <CheckCircle2 className="size-4 text-positive!" />
          <AlertDescription className="font-medium text-positive">{message}</AlertDescription>
        </Alert>
      ) : null}
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
