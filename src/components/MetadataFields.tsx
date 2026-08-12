"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@/components/ui/select";
import {
  EMPTY_METADATA,
  METADATA_LABELS,
  businessUnitOptions,
  metadataLabel,
  regionOptions,
  statusOptions,
  subBusinessUnitOptions,
  subStatusOptions,
  type Metadata,
  type MetadataKey,
  type TaxonomyOption
} from "@/lib/taxonomy";
import { cn } from "@/lib/utils";

/**
 * The seven classification fields, as one block of inputs.
 *
 * Each list is narrowed by the one above it — business units by region, sub
 * units by business unit, sub statuses by status — and choosing a new parent
 * clears a child that no longer belongs to it, so the form can never hold a
 * combination the server would reject.
 *
 * On a document the same block gains an "Inherit from pack" choice in every
 * dropdown, which is what an empty value means there.
 */

/** Radix Select has no concept of an empty value, so the absent state needs a token. */
const NONE = "__none__";

export interface MetadataFieldsProps {
  value: Metadata;
  onChange: (next: Metadata) => void;
  /** The pack's values, when editing one document's overrides. */
  inherited?: Metadata | null;
  disabled?: boolean;
  className?: string;
}

export default function MetadataFields({
  value,
  onChange,
  inherited,
  disabled,
  className
}: MetadataFieldsProps) {
  const overriding = Boolean(inherited);

  /**
   * Applies one change and repairs whatever it invalidates. Clearing a region
   * does not clear the business unit — the unit is still a real unit, and the
   * server only objects when the two contradict each other.
   */
  function set(key: MetadataKey, next: string | null) {
    const draft: Metadata = { ...value, [key]: next };

    if (key === "region") {
      const allowed = businessUnitOptions(next ?? inherited?.region ?? null);
      const unit = draft.businessUnit ?? (overriding ? inherited?.businessUnit : null);
      if (unit && !allowed.some((option) => option.id === unit)) {
        draft.businessUnit = null;
        draft.subBusinessUnit = null;
      }
    }

    if (key === "businessUnit") {
      const allowed = subBusinessUnitOptions(next ?? inherited?.businessUnit ?? null);
      const sub = draft.subBusinessUnit;
      if (sub && !allowed.some((option) => option.id === sub)) draft.subBusinessUnit = null;
    }

    if (key === "atsStatus") {
      const allowed = subStatusOptions(next ?? inherited?.atsStatus ?? null);
      const sub = draft.atsSubStatus;
      if (sub && !allowed.some((option) => option.id === sub)) draft.atsSubStatus = null;
    }

    onChange(draft);
  }

  const effectiveRegion = value.region ?? inherited?.region ?? null;
  const effectiveUnit = value.businessUnit ?? inherited?.businessUnit ?? null;
  const effectiveStatus = value.atsStatus ?? inherited?.atsStatus ?? null;

  /** What the empty choice says, and what it looks like once chosen. */
  function placeholderFor(key: MetadataKey) {
    if (!inherited) return "Not set";
    const label = metadataLabel(inherited, key);
    return label ? `Inherit — ${label}` : "Inherit — not set";
  }

  function field(key: MetadataKey, options: TaxonomyOption[], hint?: string) {
    const id = `metadata-${key}`;
    return (
      <div className="space-y-1.5">
        <Label htmlFor={id}>{METADATA_LABELS[key]}</Label>
        <Select
          value={value[key] ?? NONE}
          onValueChange={(next) => set(key, next === NONE ? null : next)}
          disabled={disabled || options.length === 0}
        >
          <SelectTrigger id={id} className="w-full">
            <SelectValue placeholder={placeholderFor(key)} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>
              <span className="text-muted-foreground">{placeholderFor(key)}</span>
            </SelectItem>
            {options.map((option) => (
              <SelectItem key={option.id} value={option.id}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {options.length === 0 && hint ? (
          <p className="text-2xs text-muted-foreground">{hint}</p>
        ) : null}
      </div>
    );
  }

  function textField(key: MetadataKey, placeholder: string) {
    const id = `metadata-${key}`;
    return (
      <div className="space-y-1.5">
        <Label htmlFor={id}>{METADATA_LABELS[key]}</Label>
        <Input
          id={id}
          className="mono"
          disabled={disabled}
          value={value[key] ?? ""}
          placeholder={inherited ? placeholderFor(key) : placeholder}
          onChange={(event) => set(key, event.target.value.trim() ? event.target.value : null)}
        />
      </div>
    );
  }

  return (
    <div className={cn("space-y-5", className)}>
      <section className="space-y-3">
        <p className="text-2xs font-semibold uppercase tracking-widest text-muted-foreground">Where it sits</p>
        <div className="grid gap-4 sm:grid-cols-3">
          {field("region", regionOptions())}
          {field(
            "businessUnit",
            businessUnitOptions(effectiveRegion),
            "No business unit is configured for this region."
          )}
          {field(
            "subBusinessUnit",
            subBusinessUnitOptions(effectiveUnit),
            effectiveUnit ? "This business unit has no sub units." : "Choose a business unit first."
          )}
        </div>
      </section>

      <section className="space-y-3">
        <p className="text-2xs font-semibold uppercase tracking-widest text-muted-foreground">What it was raised against</p>
        <div className="grid gap-4 sm:grid-cols-2">
          {field("atsStatus", statusOptions())}
          {field(
            "atsSubStatus",
            subStatusOptions(effectiveStatus),
            effectiveStatus ? "This status has no sub statuses." : "Choose a status first."
          )}
          {textField("jobDataId", "REQ-100482")}
          {textField("atsId", "ATS-77310")}
        </div>
      </section>
    </div>
  );
}

/** A blank draft, for forms that start empty. */
export function emptyMetadata(): Metadata {
  return { ...EMPTY_METADATA };
}
