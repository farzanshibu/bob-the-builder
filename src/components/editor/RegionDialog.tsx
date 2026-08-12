"use client";

import { useEffect, useState } from "react";
import { GitBranch, Repeat } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { humanizeName, isValidFieldName, slugifyFieldName } from "@/lib/field-names";
import type { RegionKind } from "@/lib/conditions";

/**
 * Naming a region.
 *
 * Both kinds are written `{{#name}} … {{/name}}` in the Word file, so the name
 * is the only thing that has to be decided here — everything else about how the
 * region behaves is edited afterwards, in the Logic panel, against live values.
 */
export default function RegionDialog({
  open,
  kind,
  takenNames,
  paragraphCount,
  onOpenChange,
  onSubmit
}: {
  open: boolean;
  kind: RegionKind;
  /** Regions already in this document, which a new one may not shadow. */
  takenNames: string[];
  /** How many paragraphs the selection covers, so the dialog can say so. */
  paragraphCount: number;
  onOpenChange: (open: boolean) => void;
  onSubmit: (value: { name: string; itemLabel?: string }) => void;
}) {
  const repeat = kind === "repeat";
  const [name, setName] = useState("");
  const [itemLabel, setItemLabel] = useState("");
  const [itemTouched, setItemTouched] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(repeat ? "items" : "show_clause");
    setItemLabel(repeat ? "item" : "");
    setItemTouched(false);
  }, [open, repeat]);

  const cleanName = slugifyFieldName(name);
  const taken = takenNames.includes(cleanName);
  // Nothing to wrap is not an error to report after the fact — the dialog says
  // so up front and refuses to proceed.
  const valid = isValidFieldName(cleanName) && !taken && paragraphCount > 0;

  function rename(next: string) {
    const core = slugifyFieldName(next);
    const live = core && /[^a-zA-Z0-9]$/.test(next) ? `${core}_` : core;
    setName(live);
    if (repeat && !itemTouched && core) setItemLabel(humanizeName(core).toLowerCase());
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-md"
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {repeat ? <Repeat className="size-4" /> : <GitBranch className="size-4" />}
            {repeat ? "Repeat this part" : "Make this part conditional"}
          </DialogTitle>
          <DialogDescription>
            {paragraphCount > 0
              ? `Wraps ${paragraphCount} ${paragraphCount === 1 ? "paragraph" : "paragraphs"} in a region.`
              : "Put the cursor in the paragraph you want to wrap first."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3.5">
          <div className="space-y-1.5">
            <Label htmlFor="region-name">Region name</Label>
            <div className="flex items-center gap-1.5">
              <span className="mono text-sm text-muted-foreground">{"{{#"}</span>
              <Input
                id="region-name"
                autoFocus
                className="mono h-9 flex-1 text-sm"
                value={name}
                onChange={(event) => rename(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && valid) {
                    event.preventDefault();
                    onSubmit({ name: cleanName, itemLabel: repeat ? itemLabel.trim() : undefined });
                  }
                }}
                placeholder={repeat ? "previous_employers" : "has_relocation"}
              />
              <span className="mono text-sm text-muted-foreground">{"}}"}</span>
            </div>
            <p className="text-2xs text-muted-foreground">
              {repeat
                ? "Name the collection, not one entry — this becomes the tag in the Word file."
                : "This becomes the tag in the Word file, and the tick box that switches it on."}
            </p>
          </div>

          {repeat ? (
            <div className="space-y-1.5">
              <Label htmlFor="region-item">One entry is called</Label>
              <Input
                id="region-item"
                className="h-9 text-sm"
                value={itemLabel}
                onChange={(event) => {
                  setItemTouched(true);
                  setItemLabel(event.target.value);
                }}
                placeholder="employer"
              />
              <p className="text-2xs text-muted-foreground">
                Used in the margin: “repeats for each {itemLabel.trim() || "entry"}”.
              </p>
            </div>
          ) : null}

          {taken ? (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">
                This document already has a region called{" "}
                <span className="mono">{cleanName}</span>. Pick another name.
              </AlertDescription>
            </Alert>
          ) : null}

          {repeat ? (
            <Alert>
              <AlertDescription className="text-xs">
                The region is written as a repeat and survives every save, so the Word file keeps
                its <span className="mono">{"{{#tag}}"}</span> loop. Candidates still fill one set
                of values for now — row-by-row entry is not built yet.
              </AlertDescription>
            </Alert>
          ) : null}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={!valid}
            onClick={() =>
              onSubmit({ name: cleanName, itemLabel: repeat ? itemLabel.trim() : undefined })
            }
          >
            {repeat ? "Add repeat" : "Add condition"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
