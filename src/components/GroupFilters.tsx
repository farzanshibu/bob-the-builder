"use client";

import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@/components/ui/select";
import { businessUnitOptions, regionOptions } from "@/lib/taxonomy";

const ALL = "__all__";

/**
 * Narrows the pack list by region and business unit. The choice lives in the
 * query string rather than in component state, so a filtered list is a link
 * someone can send to the person who owns that unit.
 */
export default function GroupFilters({
  region,
  businessUnit
}: {
  region: string | null;
  businessUnit: string | null;
}) {
  const router = useRouter();

  function apply(next: { region?: string | null; businessUnit?: string | null }) {
    const params = new URLSearchParams();
    const nextRegion = next.region === undefined ? region : next.region;
    let nextUnit = next.businessUnit === undefined ? businessUnit : next.businessUnit;

    // A unit that does not run in the newly chosen region cannot stay selected.
    if (nextUnit && !businessUnitOptions(nextRegion).some((unit) => unit.id === nextUnit)) {
      nextUnit = null;
    }

    if (nextRegion) params.set("region", nextRegion);
    if (nextUnit) params.set("businessUnit", nextUnit);

    const query = params.toString();
    router.push(query ? `/admin/groups?${query}` : "/admin/groups");
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        value={region ?? ALL}
        onValueChange={(value) => apply({ region: value === ALL ? null : value })}
      >
        <SelectTrigger size="sm" className="w-[190px]">
          <SelectValue placeholder="Every region" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>Every region</SelectItem>
          {regionOptions().map((option) => (
            <SelectItem key={option.id} value={option.id}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select
        value={businessUnit ?? ALL}
        onValueChange={(value) => apply({ businessUnit: value === ALL ? null : value })}
      >
        <SelectTrigger size="sm" className="w-[210px]">
          <SelectValue placeholder="Every business unit" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>Every business unit</SelectItem>
          {businessUnitOptions(region).map((option) => (
            <SelectItem key={option.id} value={option.id}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {region || businessUnit ? (
        <Button
          variant="ghost"
          size="sm"
          className="gap-1"
          onClick={() => apply({ region: null, businessUnit: null })}
        >
          <X className="size-3.5" />
          Clear
        </Button>
      ) : null}
    </div>
  );
}
