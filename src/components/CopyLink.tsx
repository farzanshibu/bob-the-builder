"use client";

import { useEffect, useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";

/**
 * Shows the candidate fill link with a copy button. `base` comes from APP_URL on
 * the server; when it is missing we fall back to the origin the admin is on so
 * the copied link always points somewhere reachable.
 */
export default function CopyLink({
  path,
  base,
  compact = false,
  label = "Candidate fill link"
}: {
  path: string;
  base?: string;
  compact?: boolean;
  label?: string;
}) {
  const [url, setUrl] = useState(base ? `${base}${path}` : path);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!base) setUrl(`${window.location.origin}${path}`);
  }, [base, path]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    const absolute = url.startsWith("http") ? url : `${window.location.origin}${path}`;
    try {
      await navigator.clipboard.writeText(absolute);
    } catch {
      // Clipboard API needs a secure context; fall back to a hidden textarea.
      const scratch = document.createElement("textarea");
      scratch.value = absolute;
      scratch.style.position = "fixed";
      scratch.style.opacity = "0";
      document.body.appendChild(scratch);
      scratch.select();
      document.execCommand("copy");
      document.body.removeChild(scratch);
    }
    setCopied(true);
  }

  if (compact) {
    return (
      <Button variant="outline" size="sm" onClick={copy} title={url}>
        {copied ? <Check className="size-3.5 text-positive" /> : <Copy className="size-3.5" />}
        {copied ? "Copied" : "Copy link"}
      </Button>
    );
  }

  return (
    <div className="rounded-lg border bg-muted/40 p-3">
      <Label className="text-muted-foreground">{label}</Label>
      <p className="mono mt-1.5 break-all text-xs">{url}</p>
      <div className="mt-3 flex gap-2">
        <Button size="sm" onClick={copy}>
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          {copied ? "Copied" : "Copy link"}
        </Button>
        <Button variant="outline" size="sm" asChild>
          <a href={url} target="_blank" rel="noreferrer">
            <ExternalLink className="size-3.5" />
            Open
          </a>
        </Button>
      </div>
    </div>
  );
}
