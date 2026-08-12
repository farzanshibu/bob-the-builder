"use client";

import { GitBranch, Plus, Repeat, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { NativeSelect } from "@/components/ui/misc";
import {
  CONDITION_OPERATORS,
  OPERATOR_LABELS,
  UNARY_OPERATORS,
  describeRule,
  regionKind,
  repeatItemLabel,
  type ConditionOperator,
  type ConditionRule,
  type RegionKind
} from "@/lib/conditions";
import { humanizeName } from "@/lib/field-names";
import { cn } from "@/lib/utils";

/**
 * Editing one region's rule.
 *
 * The region already exists in the document — this decides what makes it
 * appear. The live/hidden pill next to the heading is the whole point: an admin
 * types a threshold and immediately sees whether the sample values they are
 * looking at would print that clause.
 *
 * A repeat is the same region pointed at a collection. It reuses this panel
 * because the two are one tag in the file and an admin regularly finds they
 * picked the wrong one.
 */
export default function ConditionBuilder({
  rule,
  active,
  variables,
  onChange,
  onRemove,
  onFocusRegion
}: {
  rule: ConditionRule;
  active: boolean;
  variables: { name: string; label: string; type: string }[];
  onChange: (next: ConditionRule) => void;
  onRemove?: () => void;
  onFocusRegion?: () => void;
}) {
  const labelFor = (name: string) =>
    variables.find((variable) => variable.name === name)?.label ?? name;

  function patch(next: Partial<ConditionRule>) {
    onChange({ ...rule, ...next });
  }

  function patchClause(index: number, next: Partial<ConditionRule["clauses"][number]>) {
    patch({
      clauses: rule.clauses.map((clause, position) =>
        position === index ? { ...clause, ...next } : clause
      )
    });
  }

  const kind = regionKind(rule);
  const repeat = kind === "repeat";

  /**
   * Switching kind is a real edit an admin makes after the fact. A condition's
   * default rule reads the tick box named after the tag — and that tick box
   * stops being created once the region is a repeat — so a rule still pointing
   * at it would silently never be true. Anything hand-written is left alone.
   */
  function changeKind(next: RegionKind) {
    if (next === kind) return;
    const onlyDefaultClause =
      rule.mode === "rules" && rule.clauses.length === 1 && rule.clauses[0].variable === rule.block;

    if (next === "repeat") {
      patch({
        kind: "repeat",
        inverted: false,
        mode: onlyDefaultClause ? "always" : rule.mode,
        clauses: onlyDefaultClause ? [] : rule.clauses,
        itemLabel: rule.itemLabel ?? humanizeName(rule.block).toLowerCase()
      });
      return;
    }

    patch({
      kind: "condition",
      mode: rule.mode === "always" && !rule.clauses.length ? "rules" : rule.mode,
      clauses: rule.clauses.length
        ? rule.clauses
        : [{ variable: rule.block, operator: "is_checked" as ConditionOperator }]
    });
  }

  return (
    <div className="rounded-lg border bg-card">
      <div className="flex items-start gap-2 border-b p-3">
        {repeat ? (
          <Repeat className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        ) : (
          <GitBranch className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        )}
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={onFocusRegion}
            className="mono block truncate text-left text-xs font-semibold hover:underline"
          >
            {rule.inverted ? `{{^${rule.block}}}` : `{{#${rule.block}}}`}
          </button>
          <p className="mt-0.5 truncate text-2xs text-muted-foreground">
            {describeRule(rule, labelFor)}
          </p>
        </div>
        {/* Being left out is a normal outcome, not a fault, so it stays grey. */}
        <Badge variant={active ? ("positive" as never) : ("muted" as never)} className="shrink-0">
          {active ? "In the letter" : "Left out"}
        </Badge>
      </div>

      <div className="space-y-2.5 p-3">
        <div className="space-y-1.5">
          <Label htmlFor={`kind-${rule.block}`} className="text-2xs font-medium">
            This region
          </Label>
          <NativeSelect
            id={`kind-${rule.block}`}
            value={kind}
            onChange={(event) => changeKind(event.target.value as RegionKind)}
          >
            <option value="condition">appears only sometimes</option>
            <option value="repeat">repeats for every entry</option>
          </NativeSelect>
        </div>

        {repeat ? (
          <div className="space-y-1.5">
            <Label htmlFor={`item-${rule.block}`} className="text-2xs font-medium">
              One entry is called
            </Label>
            <Input
              id={`item-${rule.block}`}
              className="h-8 text-xs"
              value={rule.itemLabel ?? ""}
              placeholder={repeatItemLabel(rule)}
              onChange={(event) => patch({ itemLabel: event.target.value || undefined })}
            />
            <p className="text-2xs leading-snug text-muted-foreground">
              The Word file keeps its <span className="mono">{`{{#${rule.block}}}`}</span> loop
              through every save. Candidates fill one set of values for now — row-by-row entry is
              not built yet.
            </p>
          </div>
        ) : null}

        <div className="flex items-center gap-2">
          <NativeSelect
            className="flex-1"
            value={rule.mode}
            onChange={(event) => patch({ mode: event.target.value as ConditionRule["mode"] })}
            aria-label={repeat ? "When this region prints" : "When this region appears"}
          >
            <option value="rules">{repeat ? "Print when…" : "Show when…"}</option>
            <option value="always">{repeat ? "Always print" : "Always show"}</option>
            <option value="never">{repeat ? "Never print" : "Never show"}</option>
          </NativeSelect>
          {rule.mode === "rules" && rule.clauses.length > 1 ? (
            <NativeSelect
              className="w-24"
              value={rule.join}
              onChange={(event) => patch({ join: event.target.value as "all" | "any" })}
              aria-label="Match all or any"
            >
              <option value="all">match all</option>
              <option value="any">match any</option>
            </NativeSelect>
          ) : null}
        </div>

        {rule.mode === "rules" ? (
          <>
            <div className="space-y-2">
              {rule.clauses.map((clause, index) => {
                const unary = UNARY_OPERATORS.includes(clause.operator);
                return (
                  <div
                    key={index}
                    className={cn(
                      "grid gap-1.5 rounded-md border bg-muted/40 p-2",
                      unary ? "grid-cols-[1fr_1fr_auto]" : "grid-cols-[1fr_1fr_1fr_auto]"
                    )}
                  >
                    <NativeSelect
                      value={clause.variable}
                      onChange={(event) => patchClause(index, { variable: event.target.value })}
                      aria-label="Field"
                    >
                      {variables.map((variable) => (
                        <option key={variable.name} value={variable.name}>
                          {variable.label}
                        </option>
                      ))}
                    </NativeSelect>
                    <NativeSelect
                      value={clause.operator}
                      onChange={(event) =>
                        patchClause(index, { operator: event.target.value as ConditionOperator })
                      }
                      aria-label="Comparison"
                    >
                      {CONDITION_OPERATORS.map((operator) => (
                        <option key={operator} value={operator}>
                          {OPERATOR_LABELS[operator]}
                        </option>
                      ))}
                    </NativeSelect>
                    {unary ? null : (
                      <Input
                        className="h-8 text-xs"
                        value={clause.value ?? ""}
                        placeholder="value"
                        onChange={(event) => patchClause(index, { value: event.target.value })}
                        aria-label="Value"
                      />
                    )}
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Remove this test"
                      disabled={rule.clauses.length === 1}
                      onClick={() =>
                        patch({
                          clauses: rule.clauses.filter((_clause, position) => position !== index)
                        })
                      }
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                );
              })}
            </div>

            <Button
              variant="ghost"
              size="xs"
              className="gap-1"
              onClick={() =>
                patch({
                  clauses: [
                    ...rule.clauses,
                    {
                      variable: variables[0]?.name ?? rule.block,
                      operator: "is_not_empty" as ConditionOperator
                    }
                  ]
                })
              }
            >
              <Plus className="size-3" />
              Add another test
            </Button>
          </>
        ) : null}

        <div className="flex items-center gap-2 border-t pt-2.5">
          <Input
            className="h-8 flex-1 text-xs"
            value={rule.label ?? ""}
            placeholder="Margin label, e.g. senior offers only"
            onChange={(event) => patch({ label: event.target.value || undefined })}
            aria-label="Margin label"
          />
          {onRemove ? (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onRemove}
              aria-label="Remove this region"
            >
              <Trash2 className="size-3.5" />
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
