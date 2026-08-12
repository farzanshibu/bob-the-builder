"use client";

import { useMemo } from "react";
import { ArrowRight, Copy } from "lucide-react";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@/components/ui/select";
import { detectPrefixes, mirrorPairs, type MirrorRule } from "@/lib/mirror";

const NONE = "__none__";

/**
 * Configures a "same as above" tick box.
 *
 * The rule is two prefixes: tick the box, and every field named
 * `<to>something` takes the value of `<from>something`. Both lists are read
 * from the names the pack actually has, so an admin picks "current_" and
 * "permanent_" rather than typing them and finding out later that nothing
 * matched. What it resolves to is printed underneath, because a rule that
 * silently pairs nothing looks exactly like a rule that works.
 */
export default function MirrorRuleEditor({
  value,
  names,
  disabled,
  onChange
}: {
  value: MirrorRule | undefined;
  /** Every field name in the pack, which is what the rule pairs across. */
  names: string[];
  disabled?: boolean;
  onChange: (rule: MirrorRule | undefined) => void;
}) {
  const prefixes = useMemo(() => detectPrefixes(names), [names]);
  const pairs = useMemo(
    () => (value?.fromPrefix && value?.toPrefix ? mirrorPairs(value, names) : []),
    [value, names]
  );

  function set(patch: Partial<MirrorRule>) {
    const next = {
      fromPrefix: patch.fromPrefix ?? value?.fromPrefix ?? "",
      toPrefix: patch.toPrefix ?? value?.toPrefix ?? ""
    };
    onChange(next.fromPrefix && next.toPrefix ? next : undefined);
  }

  if (!prefixes.length) {
    return (
      <p className="text-2xs text-muted-foreground">
        No field names in this pack share a prefix, so there is no second block to copy onto.
        Name them <span className="mono">current_city</span> and{" "}
        <span className="mono">permanent_city</span> and this becomes available.
      </p>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="mirror-from">Copy from</Label>
          <Select
            value={value?.fromPrefix || NONE}
            disabled={disabled}
            onValueChange={(next) => set({ fromPrefix: next === NONE ? "" : next })}
          >
            <SelectTrigger id="mirror-from" className="w-full">
              <SelectValue placeholder="Choose a block" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>
                <span className="text-muted-foreground">Not set</span>
              </SelectItem>
              {prefixes.map((prefix) => (
                <SelectItem key={prefix} value={prefix} className="mono">
                  {prefix}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="mirror-to">Copy onto</Label>
          <Select
            value={value?.toPrefix || NONE}
            disabled={disabled}
            onValueChange={(next) => set({ toPrefix: next === NONE ? "" : next })}
          >
            <SelectTrigger id="mirror-to" className="w-full">
              <SelectValue placeholder="Choose a block" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>
                <span className="text-muted-foreground">Not set</span>
              </SelectItem>
              {prefixes
                .filter((prefix) => prefix !== value?.fromPrefix)
                .map((prefix) => (
                  <SelectItem key={prefix} value={prefix} className="mono">
                    {prefix}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {value?.fromPrefix && value?.toPrefix ? (
        pairs.length ? (
          <div className="rounded-lg border bg-muted/40 p-2.5">
            <p className="flex items-center gap-1.5 text-2xs font-semibold text-positive">
              <Copy className="size-3" />
              {pairs.length} field{pairs.length === 1 ? "" : "s"} will follow
            </p>
            <ul className="mono mt-1.5 max-h-32 space-y-0.5 overflow-y-auto text-2xs text-muted-foreground">
              {pairs.map((pair) => (
                <li key={pair.to} className="flex items-center gap-1">
                  <span className="truncate">{pair.from}</span>
                  <ArrowRight className="size-2.5 shrink-0" />
                  <span className="truncate">{pair.to}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-2xs font-medium text-critical">
            Nothing pairs. The two blocks have no field names that match after the prefix.
          </p>
        )
      ) : (
        <p className="text-2xs text-muted-foreground">
          When this box is ticked, every field in the second block takes the answer from the field
          with the same name in the first.
        </p>
      )}
    </div>
  );
}
