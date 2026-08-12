"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  AlertTriangle,
  Check,
  CircleAlert,
  Info,
  Loader2,
  PenLine,
  Sparkles,
  Wand2
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { cn } from "@/lib/utils";
import {
  VARIABLE_TYPE_LABELS,
  type AnalysisCheck,
  type AnalyzedField,
  type TemplateAnalysis,
  type VariableType
} from "@/lib/types";

export interface AnalysisTarget {
  id: string;
  name: string;
  fileType: string;
  groupId: string;
  analysis: TemplateAnalysis;
  /** Field names this document already shares with another in the pack. */
  sharedNames?: string[];
}

const SEVERITY: Record<AnalysisCheck["severity"], { icon: typeof Info; tone: string; label: string }> =
  {
    error: { icon: CircleAlert, tone: "text-critical", label: "Problem" },
    warning: { icon: AlertTriangle, tone: "text-attention", label: "Check" },
    info: { icon: Info, tone: "text-muted-foreground", label: "Note" }
  };

/**
 * One document's reading.
 *
 * The card is a verification surface, not a report: everything the model
 * proposes for a field the pack already has can be ticked and applied, and
 * everything it only *found* — a blank nothing fills — is listed separately
 * with the sentence it sits in, because acting on those means opening the
 * editor and pointing at the spot.
 */
export default function AnalysisCard({
  target,
  running,
  onRun,
  onWritten
}: {
  target: AnalysisTarget;
  running: boolean;
  onRun: () => void;
  /** Fired once fields have been written, so the pack can offer to re-read. */
  onWritten?: (written: number) => void;
}) {
  const router = useRouter();
  const analysis = target.analysis;
  const existing = analysis.fields.filter((field) => field.origin === "existing");
  const suggested = analysis.fields.filter((field) => field.origin === "suggested");

  /**
   * Suggestions grouped by name, because one name can cover several blanks —
   * the same person's name at the top of a page, on its shipping line and under
   * its signature is one question, not three. Listing it three times would
   * suggest the candidate gets asked three times, which is the opposite of what
   * sharing a name does.
   */
  const grouped = suggested.reduce<{ name: string; fields: AnalyzedField[] }[]>((all, field) => {
    const found = all.find((entry) => entry.name === field.name);
    if (found) found.fields.push(field);
    else all.push({ name: field.name, fields: [field] });
    return all;
  }, []);

  /** Names this document shares with another document in the pack. */
  const sharedNames = new Set(target.sharedNames ?? []);

  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Suggested fields are ticked separately from existing ones, because saying
  // yes to them rewrites the document rather than a variable's settings.
  const [pickedBlanks, setPickedBlanks] = useState<Set<string>>(
    new Set(suggested.map((field) => field.name))
  );
  const [writing, setWriting] = useState(false);
  const [outcomes, setOutcomes] = useState<{ name: string; applied: boolean; reason?: string }[]>(
    []
  );

  function toggle(name: string) {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  function toggleBlank(name: string) {
    setPickedBlanks((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  async function apply() {
    setApplying(true);
    setError(null);
    const response = await fetch(`/api/templates/${target.id}/analyze`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields: Array.from(picked) })
    });
    const data = await response.json().catch(() => ({}));
    setApplying(false);
    if (!response.ok) {
      setError(data.error ?? "Those changes could not be applied.");
      return;
    }
    setApplied((current) => [...current, ...(data.applied ?? [])]);
    setPicked(new Set());
    router.refresh();
  }

  /** Writes the ticked blanks into the document as real placeholders. */
  async function writeBlanks() {
    setWriting(true);
    setError(null);
    setOutcomes([]);
    const response = await fetch(`/api/templates/${target.id}/analyze`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "suggested", fields: Array.from(pickedBlanks) })
    });
    const data = await response.json().catch(() => ({}));
    setWriting(false);
    if (!response.ok) {
      setError(data.error ?? "Those blanks could not be written.");
      return;
    }
    setOutcomes(data.outcomes ?? []);
    onWritten?.(data.written ?? 0);
    router.refresh();
  }

  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex flex-wrap items-start gap-3 border-b bg-muted/30 px-5 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Link
              href={`/admin/groups/${target.groupId}/templates/${target.id}`}
              className="truncate text-sm font-semibold hover:underline"
            >
              {target.name}
            </Link>
            <Badge variant="muted" className="shrink-0 uppercase">
              {target.fileType}
            </Badge>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {running
              ? "Reading the document…"
              : analysis.status === "READY"
                ? [analysis.documentType, analysis.summary].filter(Boolean).join(" — ")
                : analysis.status === "FAILED"
                  ? "This document could not be read."
                  : "Not read yet."}
          </p>
        </div>
        <Button variant="outline" size="sm" disabled={running} onClick={onRun}>
          {running ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
          {analysis.status === "READY" ? "Read again" : "Read"}
        </Button>
      </div>

      {analysis.status === "FAILED" && analysis.error ? (
        <div className="px-5 py-4">
          <Alert variant="destructive">
            <AlertDescription>{analysis.error}</AlertDescription>
          </Alert>
        </div>
      ) : null}

      {running && analysis.status !== "READY" ? (
        <div className="flex items-center gap-2 px-5 py-6 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          Working through the document.
        </div>
      ) : null}

      {analysis.status === "READY" ? (
        <div className="divide-y">
          {analysis.checks.length ? (
            <ul className="divide-y">
              {analysis.checks.map((check, index) => {
                const { icon: Icon, tone, label } = SEVERITY[check.severity] ?? SEVERITY.info;
                return (
                  <li key={index} className="flex items-start gap-2.5 px-5 py-2.5">
                    <Icon className={cn("mt-0.5 size-3.5 shrink-0", tone)} />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs leading-snug">{check.message}</p>
                      <p className="mt-0.5 text-2xs text-muted-foreground">
                        {label}
                        {check.field ? (
                          <>
                            {" · "}
                            <span className="mono">{`{{${check.field}}}`}</span>
                          </>
                        ) : null}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="flex items-center gap-2 px-5 py-3 text-xs text-positive">
              <Check className="size-3.5" />
              Nothing looks wrong with how this document is templated.
            </p>
          )}

          {existing.length ? (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5">
                <p className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">
                  What each field should be — {existing.length} placeholder
                  {existing.length === 1 ? "" : "s"}
                </p>
                <Button size="sm" disabled={!picked.size || applying} onClick={apply}>
                  {applying ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Wand2 className="size-4" />
                  )}
                  Apply {picked.size || ""}
                </Button>
              </div>
              <ul className="divide-y border-t">
                {existing.map((field) => (
                  <FieldRow
                    key={field.name}
                    field={field}
                    checked={picked.has(field.name)}
                    applied={applied.includes(field.name)}
                    onToggle={() => toggle(field.name)}
                  />
                ))}
              </ul>
            </div>
          ) : null}

          {suggested.length ? (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5">
                <p className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Blanks with no placeholder — {suggested.length}
                </p>
                {target.fileType === "docx" ? (
                  <Button
                    size="sm"
                    disabled={!pickedBlanks.size || writing}
                    onClick={writeBlanks}
                  >
                    {writing ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <PenLine className="size-4" />
                    )}
                    {writing
                      ? "Writing into the document…"
                      : `Write ${pickedBlanks.size} into the document`}
                  </Button>
                ) : null}
              </div>
              <ul className="divide-y border-t">
                {grouped.map(({ name, fields }) => {
                  const field = fields[0];
                  const mine = outcomes.filter((entry) => entry.name === name);
                  const done = mine.filter((entry) => entry.applied).length;
                  return (
                    <li key={name} className="flex items-start gap-3 px-5 py-2.5">
                      {target.fileType === "docx" ? (
                        <Checkbox
                          className="mt-0.5"
                          checked={pickedBlanks.has(name)}
                          disabled={done === fields.length}
                          onCheckedChange={() => toggleBlank(name)}
                        />
                      ) : null}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <span className="text-xs font-medium">{field.label}</span>
                          <span className="mono text-2xs text-muted-foreground">
                            {`{{${name}}}`}
                          </span>
                          {/* The product's whole idea: one answer, many places. */}
                          {fields.length > 1 ? (
                            <Badge variant="muted" className="h-4 text-2xs">
                              asked once · fills {fields.length}
                            </Badge>
                          ) : null}
                          {sharedNames.has(name) ? (
                            <Badge variant="positive" className="h-4 text-2xs">
                              shared with another document
                            </Badge>
                          ) : null}
                          {done ? (
                            <Badge variant="positive" className="h-4 text-2xs">
                              written in{fields.length > 1 ? ` ${done}/${fields.length}` : ""}
                            </Badge>
                          ) : null}
                          {mine.length && !done ? (
                            <Badge variant="attention" className="h-4 text-2xs">
                              not located
                            </Badge>
                          ) : null}
                        </div>
                        {fields.map((entry, index) =>
                          entry.evidence ? (
                            <p
                              key={index}
                              className="mt-1 line-clamp-2 border-l-2 pl-2 text-2xs italic leading-snug text-muted-foreground"
                            >
                              {entry.evidence}
                            </p>
                          ) : null
                        )}
                        {mine
                          .filter((entry) => !entry.applied && entry.reason)
                          .map((entry, index) => (
                            <p key={index} className="mt-1 text-2xs leading-snug text-attention">
                              {entry.reason}
                            </p>
                          ))}
                      </div>
                      <p className="mono shrink-0 text-2xs text-muted-foreground">
                        {VARIABLE_TYPE_LABELS[field.type as VariableType] ?? field.type}
                      </p>
                    </li>
                  );
                })}
              </ul>
              <p className="px-5 py-2.5 text-2xs leading-snug text-muted-foreground">
                {target.fileType === "docx" ? (
                  <>
                    Writing these replaces each ruled blank with its placeholder and saves the
                    document, exactly as the editor's save does. A blank whose sentence cannot be
                    matched with confidence is left alone and said so — take those into{" "}
                    <Link
                      href={`/admin/groups/${target.groupId}/templates/${target.id}`}
                      className="font-medium text-foreground underline underline-offset-2"
                    >
                      the editor
                    </Link>{" "}
                    and press ⌘E on the spot.
                  </>
                ) : (
                  <>
                    A spreadsheet's fields are cells rather than blanks in prose, so these are
                    added in{" "}
                    <Link
                      href={`/admin/groups/${target.groupId}/templates/${target.id}`}
                      className="font-medium text-foreground underline underline-offset-2"
                    >
                      the form builder
                    </Link>
                    .
                  </>
                )}
              </p>
            </div>
          ) : null}

          {error ? (
            <div className="px-5 py-3">
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function FieldRow({
  field,
  checked,
  applied,
  onToggle
}: {
  field: AnalyzedField;
  checked: boolean;
  applied: boolean;
  onToggle: () => void;
}) {
  const unsure = (field.confidence ?? 1) < 0.5;

  return (
    <li className="flex items-start gap-3 px-5 py-2.5">
      <Checkbox className="mt-0.5" checked={checked} disabled={applied} onCheckedChange={onToggle} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-xs font-medium">{field.label}</span>
          <span className="mono text-2xs text-muted-foreground">{`{{${field.name}}}`}</span>
          {applied ? (
            <Badge variant="positive" className="h-4 text-2xs">
              applied
            </Badge>
          ) : null}
          {unsure ? (
            <Badge variant="muted" className="h-4 text-2xs">
              unsure
            </Badge>
          ) : null}
        </div>
        {field.evidence ? (
          <p className="mt-1 line-clamp-2 border-l-2 pl-2 text-2xs italic leading-snug text-muted-foreground">
            {field.evidence}
          </p>
        ) : null}
        {field.note ? (
          <p className="mt-1 text-2xs leading-snug text-muted-foreground">{field.note}</p>
        ) : null}
      </div>
      <div className="shrink-0 text-right">
        <p className="mono text-2xs font-medium">
          {VARIABLE_TYPE_LABELS[field.type as VariableType] ?? field.type}
        </p>
        <p className="text-2xs text-muted-foreground">{field.required ? "required" : "optional"}</p>
      </div>
    </li>
  );
}
