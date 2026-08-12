"use client";

import { useEffect, useMemo, useState } from "react";
import { Braces, Link2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { CheckField, NativeSelect } from "@/components/ui/misc";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  humanizeName,
  inferType,
  isValidFieldName,
  slugifyFieldName,
  suggestFieldName
} from "@/lib/field-names";
import { VARIABLE_TYPES, VARIABLE_TYPE_LABELS, type VariableType } from "@/lib/types";
import type { SelectionContext } from "./EditorCanvas";

export type FieldChoice =
  | { mode: "new"; name: string; label: string; type: VariableType; required: boolean }
  | { mode: "existing"; name: string };

export interface PackField {
  id: string;
  name: string;
  label: string;
}

/**
 * Slugs the name as it is typed without eating the separator the admin just
 * pressed. Stripping the trailing "_" on every keystroke would turn "full name"
 * into "fullname", because the space is gone before the next letter arrives.
 */
function slugWhileTyping(raw: string): string {
  const core = slugifyFieldName(raw);
  if (!core) return "";
  return /[^a-zA-Z0-9]$/.test(raw) ? `${core}_` : core;
}

/** A rule of underscores reads as nothing; say what was selected instead. */
function describeSelection(context: SelectionContext | null): string {
  if (!context || !context.inDocument) return "";
  const text = context.text.replace(/\s+/g, " ").trim();
  if (!text) return "";
  if (!/[a-zA-Z0-9]/.test(text)) return `a blank ${text.length} characters wide`;
  return `“${text.length > 60 ? `${text.slice(0, 60)}…` : text}”`;
}

/**
 * Turning part of the page into a field.
 *
 * Contracts arrive as prose with rules ruled across them, not as templates —
 * the placeholder has to be made from what is already on the page. So the
 * dialog opens on a selection, guesses what the blank is asking for from the
 * words around it, and offers the two things that can happen next: a new field,
 * or the pack's existing one, which is how two documents come to share a value.
 */
export default function FieldDialog({
  open,
  onOpenChange,
  context,
  packFields,
  documentFieldNames,
  busy,
  error,
  onSubmit
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  context: SelectionContext | null;
  packFields: PackField[];
  documentFieldNames: Set<string>;
  busy?: boolean;
  error?: string | null;
  onSubmit: (choice: FieldChoice) => void;
}) {
  const [tab, setTab] = useState<"new" | "existing">("new");
  const [name, setName] = useState("");
  const [label, setLabel] = useState("");
  const [type, setType] = useState<VariableType>("TEXT");
  const [required, setRequired] = useState(true);
  const [labelTouched, setLabelTouched] = useState(false);
  const [typeTouched, setTypeTouched] = useState(false);
  const [query, setQuery] = useState("");

  // Every opening starts from the selection, never from the last one's leftovers.
  useEffect(() => {
    if (!open) return;
    const suggestion = context?.inDocument
      ? suggestFieldName({
          before: context.before,
          selection: context.text,
          after: context.after
        })
      : "";
    setTab("new");
    setName(suggestion);
    setLabel(humanizeName(suggestion));
    setType(suggestion ? inferType(suggestion) : "TEXT");
    setRequired(true);
    setLabelTouched(false);
    setTypeTouched(false);
    setQuery("");
  }, [open, context]);

  const cleanName = slugifyFieldName(name);
  const collision = useMemo(
    () => packFields.find((field) => field.name === cleanName) ?? null,
    [packFields, cleanName]
  );

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return packFields;
    return packFields.filter(
      (field) =>
        field.name.toLowerCase().includes(needle) || field.label.toLowerCase().includes(needle)
    );
  }, [packFields, query]);

  const selectionLabel = describeSelection(context);
  const valid = isValidFieldName(cleanName);

  function rename(next: string) {
    const slug = slugWhileTyping(next);
    setName(slug);
    const settled = slugifyFieldName(slug);
    if (!labelTouched) setLabel(humanizeName(settled));
    if (!typeTouched && settled) setType(inferType(settled));
  }

  function submitNew() {
    if (!valid) return;
    // A name the pack already knows is the shared case, not a clash: bind to it
    // rather than trying to create a second field under one name.
    if (collision) {
      onSubmit({ mode: "existing", name: collision.name });
      return;
    }
    onSubmit({ mode: "new", name: cleanName, label: label.trim() || humanizeName(cleanName), type, required });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-lg"
        // We put the caret back ourselves, right before writing the chip.
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Make this a field</DialogTitle>
          <DialogDescription>
            {selectionLabel
              ? `Replaces ${selectionLabel} with a placeholder the candidate fills in.`
              : "Drops a placeholder in at the cursor."}
          </DialogDescription>
        </DialogHeader>

        <Tabs value={tab} onValueChange={(value) => setTab(value as "new" | "existing")}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="new" className="gap-1.5 text-xs">
              <Braces className="size-3.5" /> New field
            </TabsTrigger>
            <TabsTrigger value="existing" className="gap-1.5 text-xs">
              <Link2 className="size-3.5" /> Share an existing one
            </TabsTrigger>
          </TabsList>
        </Tabs>

        {tab === "new" ? (
          <div className="space-y-3.5">
            <div className="space-y-1.5">
              <Label htmlFor="field-name">Field name</Label>
              <div className="flex items-center gap-1.5">
                <span className="mono text-sm text-muted-foreground">{"{{"}</span>
                <Input
                  id="field-name"
                  autoFocus
                  className="mono h-9 flex-1 text-sm"
                  value={name}
                  onChange={(event) => rename(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      submitNew();
                    }
                  }}
                  placeholder="full_name"
                  aria-describedby="field-name-hint"
                />
                <span className="mono text-sm text-muted-foreground">{"}}"}</span>
              </div>
              <p id="field-name-hint" className="text-2xs text-muted-foreground">
                This is what goes into the Word file. Letters, numbers and underscores.
              </p>
            </div>

            {collision ? (
              <Alert>
                <Link2 className="size-4" />
                <AlertTitle>This pack already has {collision.label}</AlertTitle>
                <AlertDescription className="text-xs">
                  Inserting it here shares one value between both documents — fill it once and it
                  appears in each. Give it a different name if it should hold its own answer.
                </AlertDescription>
              </Alert>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="field-label">Label</Label>
                    <Input
                      id="field-label"
                      className="h-9 text-sm"
                      value={label}
                      onChange={(event) => {
                        setLabelTouched(true);
                        setLabel(event.target.value);
                      }}
                      placeholder="Full name"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="field-type">Type</Label>
                    <NativeSelect
                      id="field-type"
                      className="h-9 text-sm"
                      value={type}
                      onChange={(event) => {
                        setTypeTouched(true);
                        setType(event.target.value as VariableType);
                      }}
                    >
                      {VARIABLE_TYPES.map((entry) => (
                        <option key={entry} value={entry}>
                          {VARIABLE_TYPE_LABELS[entry]}
                        </option>
                      ))}
                    </NativeSelect>
                  </div>
                </div>

                <CheckField
                  checked={required}
                  onCheckedChange={setRequired}
                  label="Required"
                  hint="Blocks submission until it has a value."
                />
              </>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                autoFocus
                className="h-9 pl-8 text-sm"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search the pack's fields"
                aria-label="Search fields"
              />
            </div>

            {matches.length ? (
              <ul className="scroll-thin max-h-64 divide-y overflow-y-auto rounded-lg border">
                {matches.map((field) => {
                  const here = documentFieldNames.has(field.name);
                  return (
                    <li key={field.id}>
                      <button
                        type="button"
                        disabled={busy}
                        className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-accent disabled:opacity-50"
                        onClick={() => onSubmit({ mode: "existing", name: field.name })}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm">{field.label}</span>
                          <span className="mono block truncate text-2xs text-muted-foreground">
                            {`{{${field.name}}}`}
                          </span>
                        </span>
                        <Badge variant={here ? "muted" : "outline"} className="shrink-0 text-2xs">
                          {here ? "in this document" : "elsewhere in the pack"}
                        </Badge>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="rounded-lg border border-dashed px-3 py-8 text-center text-xs text-muted-foreground">
                {packFields.length
                  ? "Nothing in this pack matches that."
                  : "This pack has no fields yet. Make the first one on the other tab."}
              </p>
            )}
          </div>
        )}

        {error ? (
          <Alert variant="destructive">
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        ) : null}

        {tab === "new" ? (
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button disabled={!valid || busy} onClick={submitNew} className="gap-1.5">
              {busy ? "Adding…" : collision ? `Use ${collision.label}` : "Add field"}
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
