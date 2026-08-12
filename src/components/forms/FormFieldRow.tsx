"use client";

import { ArrowDown, ArrowUp, Loader2, Paperclip, Settings2, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { acceptHint } from "@/lib/attachments";
import {
  VARIABLE_TYPE_LABELS,
  type InstanceOverrides,
  type VariableProperties,
  type VariableType
} from "@/lib/types";
import { cn } from "@/lib/utils";

export interface FormFieldModel {
  variableId: string;
  /** The binding between this field and this form, which carries overrides. */
  instanceId: string;
  name: string;
  label: string;
  type: VariableType;
  properties: VariableProperties;
  overrides: InstanceOverrides;
  aliasOfId: string | null;
  /** Other documents in the pack that use this same field. */
  sharedWith: { id: string; name: string }[];
}

/**
 * One question in the list.
 *
 * The row says what the question is and what it will accept; everything
 * editable about it lives in the inspector beside the list — the same inspector
 * a Word or Excel template uses, so a field means the same thing and offers the
 * same settings wherever it was made.
 */
export default function FormFieldRow({
  field,
  selected,
  first,
  last,
  busy,
  onSelect,
  onMove,
  onRemove
}: {
  field: FormFieldModel;
  selected: boolean;
  first: boolean;
  last: boolean;
  busy: boolean;
  onSelect: () => void;
  onMove: (delta: number) => void;
  onRemove: () => void;
}) {
  const properties = field.properties;
  const isUpload = field.type === "FILE";

  /** The one-line summary of what this question will actually accept. */
  const summary = [
    VARIABLE_TYPE_LABELS[field.type],
    isUpload ? acceptHint(properties.accept) : null,
    isUpload && properties.multiple ? "several" : null,
    isUpload && properties.maxSizeMb ? `${properties.maxSizeMb} MB` : null,
    properties.options?.length ? `${properties.options.length} options` : null,
    properties.regex ? "pattern" : null,
    properties.signer === "witness" ? "witness signs" : null,
    properties.mirror ? "same-as rule" : null
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <li
      className={cn(
        "border-b transition-colors last:border-b-0",
        selected ? "bg-accent" : "hover:bg-muted/40"
      )}
    >
      <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md border bg-background">
          {isUpload ? (
            <Paperclip className="size-3.5 text-muted-foreground" />
          ) : (
            <span className="text-2xs font-semibold text-muted-foreground">
              {VARIABLE_TYPE_LABELS[field.type].slice(0, 2)}
            </span>
          )}
        </span>

        <button
          type="button"
          onClick={onSelect}
          className="min-w-0 flex-1 text-left"
          aria-pressed={selected}
        >
          <span className="block truncate text-sm font-medium">{field.label}</span>
          <span className="mono block truncate text-2xs text-muted-foreground">{summary}</span>
        </button>

        {properties.required ? (
          <Badge variant="outline" className="shrink-0 text-2xs">
            required
          </Badge>
        ) : null}
        {field.sharedWith.length ? (
          <Badge
            variant="muted"
            className="shrink-0 text-2xs"
            title={field.sharedWith.map((entry) => entry.name).join(", ")}
          >
            shared
          </Badge>
        ) : null}

        <Button
          variant="ghost"
          size="icon-sm"
          disabled={busy || first}
          onClick={() => onMove(-1)}
          aria-label="Move up"
        >
          <ArrowUp className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={busy || last}
          onClick={() => onMove(1)}
          aria-label="Move down"
        >
          <ArrowDown className="size-3.5" />
        </Button>
        <Button
          variant={selected ? "outline" : "ghost"}
          size="sm"
          onClick={onSelect}
          className="shrink-0 gap-1"
        >
          <Settings2 className="size-3.5" />
          Settings
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={busy}
          onClick={onRemove}
          aria-label="Remove field"
          className="text-critical hover:text-critical"
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
        </Button>
      </div>
    </li>
  );
}
