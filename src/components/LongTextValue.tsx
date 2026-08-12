"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Maximize2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/**
 * Reading a long answer back.
 *
 * A remark of a few words is a line of a form and is printed as one. A covering
 * letter is not: shown whole it pushes the reviewer's decision buttons off the
 * screen, and truncated to one line it cannot be read at all. Past this many
 * characters — or more than three lines, which a short poem-shaped answer hits
 * first — the value gets a reader instead: a box that keeps its own height and
 * scrolls, saying how much there is, with the whole thing one click away.
 */
export const LONG_VALUE_CHARS = 180;

export function isLongValue(value: string | null | undefined): boolean {
  const text = value ?? "";
  return text.length > LONG_VALUE_CHARS || text.split("\n").length > 3;
}

/**
 * `toLocaleString` would format differently on the server than in the browser
 * and desynchronise hydration, so the grouping is done by hand.
 */
function grouped(count: number): string {
  return String(count).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function describe(value: string): string {
  const words = value.trim() ? value.trim().split(/\s+/).length : 0;
  return `${grouped(value.length)} characters · ${grouped(words)} word${words === 1 ? "" : "s"}`;
}

/**
 * Whatever is scrolled or clamped must come back whole on paper — a printed
 * page showing three lines of a ten-line answer is a wrong document, not a
 * tidy one.
 */
const PRINT_WHOLE = "print:max-h-none print:overflow-visible";

/** The text as written: its own line breaks, its own long unbroken words. */
const AS_WRITTEN = "whitespace-pre-wrap wrap-break-word";

async function copyToClipboard(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Clipboard API needs a secure context; fall back to a hidden textarea.
    const scratch = document.createElement("textarea");
    scratch.value = text;
    scratch.style.position = "fixed";
    scratch.style.opacity = "0";
    document.body.appendChild(scratch);
    scratch.select();
    document.execCommand("copy");
    document.body.removeChild(scratch);
  }
}

/** The whole answer, at the size it deserves. */
function ReaderDialog({
  label,
  value,
  open,
  onOpenChange
}: {
  label: string;
  value: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>{describe(value)}</DialogDescription>
        </DialogHeader>
        {/* Focusable so the answer can be scrolled from the keyboard, which is
            the only way to reach the end of it without a pointer. */}
        <div
          tabIndex={0}
          aria-label={`${label}, full text`}
          className={cn(
            "scroll-thin max-h-[60vh] overflow-y-auto rounded-xl border bg-muted/40 p-4 text-sm leading-relaxed",
            AS_WRITTEN
          )}
        >
          {value || "—"}
        </div>
        <DialogFooter showCloseButton>
          <span className="mono self-center text-2xs text-muted-foreground sm:mr-auto">
            {describe(value)}
          </span>
          <Button variant="outline" onClick={() => void copyToClipboard(value).then(() => setCopied(true))}>
            {copied ? <Check className="size-3.5 text-positive" /> : <Copy className="size-3.5" />}
            {copied ? "Copied" : "Copy text"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The value clamped to a few lines, with nothing else around it — for the
 * places that are already a button, where a nested "View all" would be invalid
 * markup. Clicking the outer button is what opens the panel holding the reader.
 */
export function ClampedValue({
  value,
  lines = 3,
  className
}: {
  value: string;
  lines?: number;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "block overflow-hidden",
        // A class, not a style attribute: an inline max-height would outrank
        // `print:max-h-none` and the clamp would follow the value onto paper.
        // One line is 1.5em of the type it inherits.
        lines <= 2 ? "max-h-[3em]" : lines === 3 ? "max-h-[4.5em]" : "max-h-[6em]",
        AS_WRITTEN,
        PRINT_WHOLE,
        className
      )}
    >
      {value}
    </span>
  );
}

/**
 * A long answer on a card or in a panel: capped, scrollable, and openable.
 * Short values fall through to plain text, so a caller can hand this any value
 * without checking first — `isLongValue` is exported for the call sites that
 * want the plain rendering to keep its own styling.
 */
export function LongTextValue({
  label,
  value,
  dense = false,
  className
}: {
  label: string;
  value: string;
  /** For a note beside something else, rather than the answer itself. */
  dense?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const text = value ?? "";

  if (!isLongValue(text)) {
    return <span className={cn("block", AS_WRITTEN, className)}>{text || "—"}</span>;
  }

  return (
    <div className={cn("min-w-0", className)}>
      <div
        tabIndex={0}
        aria-label={`${label}, scrollable`}
        className={cn(
          "scroll-thin overflow-y-auto rounded-lg border bg-muted/40 leading-relaxed",
          AS_WRITTEN,
          PRINT_WHOLE,
          dense ? "max-h-24 px-2.5 py-2 text-xs" : "max-h-40 px-3 py-2.5 text-sm"
        )}
      >
        {text}
      </div>
      <div className="mt-1 flex items-center justify-between gap-2 print:hidden">
        <span className="mono text-2xs text-muted-foreground">{describe(text)}</span>
        <Button variant="ghost" size="xs" onClick={() => setOpen(true)}>
          <Maximize2 />
          View all
        </Button>
      </div>
      <ReaderDialog label={label} value={text} open={open} onOpenChange={setOpen} />
    </div>
  );
}

/**
 * The same reader for a value printed inside a sentence on the page. Everything
 * it draws is phrasing content: a placeholder can sit mid-paragraph or inside a
 * table cell, and a <div> there would break the line the document is made of.
 */
export function InlineLongTextValue({
  label,
  value,
  className
}: {
  label: string;
  value: string;
  /** The chrome the surrounding view uses for a filled value, e.g. `df-answer`. */
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const text = value ?? "";

  if (!isLongValue(text)) {
    return <span className={className}>{text || "—"}</span>;
  }

  return (
    <span className={cn("inline-block max-w-full align-top", className)}>
      {/* Clamped rather than scrolled: this sits mid-paragraph, where an inner
          scrollbar would fight the page's own and swallow the wheel. */}
      <ClampedValue value={text} />
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-0.5 inline-flex items-center gap-1 text-2xs font-medium text-muted-foreground underline decoration-dotted underline-offset-2 hover:text-foreground print:hidden"
      >
        <Maximize2 className="size-3" />
        View all {grouped(text.length)} characters
      </button>
      <ReaderDialog label={label} value={text} open={open} onOpenChange={setOpen} />
    </span>
  );
}
