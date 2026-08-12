"use client";

import { useEffect, useMemo, useState } from "react";
import { Link2, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { CheckField } from "@/components/ui/misc";
import MirrorRuleEditor from "@/components/MirrorRuleEditor";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from "@/components/ui/select";
import { ACCEPT_PRESETS, MAX_UPLOAD_MB, acceptHint } from "@/lib/attachments";
import {
  FREE_TEXT_KEYS,
  METADATA_LABELS,
  METADATA_PLACEHOLDERS,
  METADATA_PLACEHOLDER_NAMES
} from "@/lib/taxonomy";
import {
  SIGNERS,
  SIGNER_LABELS,
  VARIABLE_TYPES,
  VARIABLE_TYPE_LABELS,
  isLongTextType,
  type InstanceOverrides,
  type Signer,
  type VariableProperties,
  type VariableType
} from "@/lib/types";
import type { EditorVariable } from "./types";

/** Radix reserves the empty string, so "no choice" needs a value of its own. */
const NONE = "__none__";
/** Accept lists that match no preset are edited as raw text. */
const CUSTOM_ACCEPT = "__custom__";

export default function VariableInspector({
  variable,
  groupVariables,
  onSave,
  onOverride,
  saving
}: {
  variable: EditorVariable;
  groupVariables: { id: string; name: string; label: string }[];
  onSave: (patch: Partial<EditorVariable>) => void;
  onOverride: (overrides: InstanceOverrides) => void;
  saving: boolean;
}) {
  const [draft, setDraft] = useState(variable);
  const [custom, setCustom] = useState(false);
  /** Every name in the pack — what a "same as" rule pairs across. */
  const packFieldNames = useMemo(
    () => groupVariables.map((entry) => entry.name),
    [groupVariables]
  );
  useEffect(() => {
    setDraft(variable);
    setCustom(false);
  }, [variable]);

  const dirty =
    draft.label !== variable.label ||
    draft.type !== variable.type ||
    draft.aliasOfId !== variable.aliasOfId ||
    JSON.stringify(draft.properties) !== JSON.stringify(variable.properties);

  function setProps(patch: Partial<VariableProperties>) {
    setDraft((current) => ({ ...current, properties: { ...current.properties, ...patch } }));
  }

  const accept = draft.properties.accept ?? "";
  const matchedPreset = ACCEPT_PRESETS.find((preset) => preset.value === accept);
  // "Custom list…" has to survive an empty box, so it is a mode rather than a
  // reading of the current value.
  const acceptPreset = custom || !matchedPreset ? CUSTOM_ACCEPT : matchedPreset.value || NONE;

  function chooseAccept(next: string) {
    if (next === CUSTOM_ACCEPT) {
      setCustom(true);
      return;
    }
    setCustom(false);
    setProps({ accept: next === NONE ? "" : next });
  }

  return (
    <div className="space-y-4 p-4">
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="mono text-xs font-semibold">{`{{${variable.name}}}`}</span>
          <Badge variant="muted">
            {variable.occurrences} place{variable.occurrences === 1 ? "" : "s"}
          </Badge>
        </div>
        {variable.block ? (
          <p className="mt-1.5 text-2xs text-muted-foreground">
            Inside the{" "}
            <span className="mono font-medium text-foreground">{variable.block}</span> region, so it
            is only asked for when that region appears.
          </p>
        ) : null}
      </div>

      {variable.sharedWith.length ? (
        <div className="rounded-md border bg-muted/50 p-2.5">
          <p className="flex items-center gap-1.5 text-xs font-medium">
            <Link2 className="size-3.5" /> Shared value
          </p>
          <p className="mt-1 text-2xs leading-snug text-muted-foreground">
            Also used in {variable.sharedWith.map((entry) => entry.name).join(", ")}. Filling it once
            populates every copy.
          </p>
        </div>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="var-label">Label</Label>
        <Input
          id="var-label"
          value={draft.label}
          onChange={(event) => setDraft({ ...draft, label: event.target.value })}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="var-type">Type</Label>
        <Select
          value={draft.type}
          onValueChange={(next) => setDraft({ ...draft, type: next as VariableType })}
        >
          <SelectTrigger id="var-type" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {VARIABLE_TYPES.map((type) => (
              <SelectItem key={type} value={type}>
                {VARIABLE_TYPE_LABELS[type]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="var-placeholder">Placeholder text</Label>
          <Input
            id="var-placeholder"
            value={draft.properties.placeholder ?? ""}
            onChange={(event) => setProps({ placeholder: event.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="var-default">Default value</Label>
          <Input
            id="var-default"
            value={draft.properties.defaultValue ?? ""}
            onChange={(event) => setProps({ defaultValue: event.target.value })}
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="var-hint">Hint shown to the candidate</Label>
        <Textarea
          id="var-hint"
          className="min-h-[52px] text-sm"
          value={draft.properties.tooltip ?? ""}
          placeholder="Explain what to enter, in one sentence."
          onChange={(event) => setProps({ tooltip: event.target.value })}
        />
      </div>

      {draft.type === "DROPDOWN" ? (
        <div className="space-y-1.5">
          <Label htmlFor="var-options">Options, one per line</Label>
          <Textarea
            id="var-options"
            rows={4}
            className="text-sm"
            value={(draft.properties.options ?? []).join("\n")}
            onChange={(event) =>
              setProps({ options: event.target.value.split("\n").filter(Boolean) })
            }
          />
        </div>
      ) : null}

      {isLongTextType(draft.type) ? (
        <fieldset className="space-y-3 rounded-lg border p-3">
          <legend className="px-1 text-xs font-medium">
            {VARIABLE_TYPE_LABELS[draft.type]}
          </legend>

          <p className="text-2xs leading-snug text-muted-foreground">
            {draft.type === "LONGCONTENT"
              ? "For the message itself — a covering letter, a declaration. The candidate writes it in a tall box or a full-size dialog, and everyone who reads it afterwards gets the same box, scrollable, with “View all” for the whole thing."
              : "A few lines, like an address or a remark. Anything long enough to need it is shown scrollable with “View all” wherever it is read back."}
          </p>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="var-minlength">Shortest, in characters</Label>
              <Input
                id="var-minlength"
                type="number"
                min={0}
                value={draft.properties.minLength ?? ""}
                onChange={(event) =>
                  setProps({
                    minLength: event.target.value === "" ? undefined : Number(event.target.value)
                  })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="var-maxlength">Longest, in characters</Label>
              <Input
                id="var-maxlength"
                type="number"
                min={1}
                value={draft.properties.maxLength ?? ""}
                onChange={(event) =>
                  setProps({
                    maxLength: event.target.value === "" ? undefined : Number(event.target.value)
                  })
                }
              />
            </div>
          </div>
          <p className="text-2xs text-muted-foreground">
            A limit is counted out for the candidate as they type. Leave both empty for no bound.
          </p>
        </fieldset>
      ) : null}

      {draft.type === "FILE" ? (
        <fieldset className="space-y-3 rounded-lg border p-3">
          <legend className="px-1 text-xs font-medium">Document upload</legend>

          <div className="space-y-1.5">
            <Label htmlFor="var-accept">Accepted file types</Label>
            <Select value={acceptPreset} onValueChange={chooseAccept}>
              <SelectTrigger id="var-accept" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ACCEPT_PRESETS.map((preset) => (
                  // Radix keeps the empty string for "no value", so "Any file"
                  // is carried by the sentinel and mapped back on save.
                  <SelectItem key={preset.label} value={preset.value || NONE}>
                    {preset.label}
                  </SelectItem>
                ))}
                <SelectItem value={CUSTOM_ACCEPT}>Custom list…</SelectItem>
              </SelectContent>
            </Select>
            {acceptPreset === CUSTOM_ACCEPT ? (
              <Input
                className="mono text-xs"
                placeholder=".pdf,image/png"
                value={draft.properties.accept ?? ""}
                onChange={(event) => setProps({ accept: event.target.value })}
              />
            ) : null}
            <p className="text-2xs text-muted-foreground">
              The candidate can attach {acceptHint(draft.properties.accept)} files.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="var-maxsize">Largest file, in MB</Label>
            <Input
              id="var-maxsize"
              type="number"
              min={1}
              placeholder={String(MAX_UPLOAD_MB)}
              value={draft.properties.maxSizeMb ?? ""}
              onChange={(event) =>
                setProps({
                  maxSizeMb: event.target.value === "" ? undefined : Number(event.target.value)
                })
              }
            />
          </div>

          <CheckField
            checked={draft.properties.multiple ?? false}
            onCheckedChange={(next) => setProps({ multiple: next })}
            label="Accept several documents"
            hint="Off means one file, and a new upload replaces the old one."
          />
        </fieldset>
      ) : null}

      {draft.type === "NUMBER" ? (
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="var-min">Minimum</Label>
            <Input
              id="var-min"
              type="number"
              value={draft.properties.min ?? ""}
              onChange={(event) =>
                setProps({ min: event.target.value === "" ? undefined : Number(event.target.value) })
              }
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="var-max">Maximum</Label>
            <Input
              id="var-max"
              type="number"
              value={draft.properties.max ?? ""}
              onChange={(event) =>
                setProps({ max: event.target.value === "" ? undefined : Number(event.target.value) })
              }
            />
          </div>
        </div>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="var-regex">Validation pattern</Label>
        <Input
          id="var-regex"
          className="mono text-xs"
          placeholder="^[A-Z]{5}[0-9]{4}[A-Z]$"
          value={draft.properties.regex ?? ""}
          onChange={(event) => setProps({ regex: event.target.value })}
        />
      </div>

      {draft.type === "HIDDEN" || draft.type === "ID" ? (
        <div className="space-y-1.5">
          <Label htmlFor="var-system">Fill from system parameter</Label>
          <Select
            value={draft.properties.systemParam ?? NONE}
            onValueChange={(next) => setProps({ systemParam: next === NONE ? undefined : next })}
          >
            <SelectTrigger id="var-system" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Set manually</SelectItem>
              <SelectGroup>
                <SelectLabel>Submission</SelectLabel>
                <SelectItem value="submission_id">Submission ID</SelectItem>
                <SelectItem value="issued_on">Date issued</SelectItem>
                <SelectItem value="candidate_email">Candidate email</SelectItem>
                <SelectItem value="candidate_name">Candidate name</SelectItem>
              </SelectGroup>
              <SelectGroup>
                <SelectLabel>Classification</SelectLabel>
                {METADATA_PLACEHOLDER_NAMES.map((name) => {
                  const source = METADATA_PLACEHOLDERS[name];
                  return (
                    <SelectItem key={name} value={name}>
                      {METADATA_LABELS[source.key]}
                      {source.kind === "id" && !FREE_TEXT_KEYS.includes(source.key) ? " (code)" : ""}
                    </SelectItem>
                  );
                })}
              </SelectGroup>
            </SelectContent>
          </Select>
          <p className="text-2xs text-muted-foreground">
            Filled automatically when the document is generated. The candidate never sees it.
            Classification values come from the pack, or from this document where it overrides it.
          </p>
        </div>
      ) : null}

      {draft.type === "CHECKBOX" ? (
        <>
          <Separator />
          <div className="space-y-1.5">
            <Label>Same as…</Label>
            <MirrorRuleEditor
              value={draft.properties.mirror}
              names={packFieldNames}
              onChange={(mirror) => setProps({ mirror })}
            />
          </div>
        </>
      ) : null}

      <Separator />

      <div className="space-y-1.5">
        <Label htmlFor="var-signer">Answered by</Label>
        <Select
          value={draft.properties.signer ?? "candidate"}
          onValueChange={(next) =>
            setProps({ signer: next === "candidate" ? undefined : (next as Signer) })
          }
        >
          <SelectTrigger id="var-signer" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SIGNERS.map((signer) => (
              <SelectItem key={signer} value={signer}>
                {SIGNER_LABELS[signer]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {draft.properties.signer === "witness" ? (
          <p className="text-2xs text-muted-foreground">
            The candidate sees this field but cannot fill it. A witness gets their own link, opens
            these documents read-only, and signs here — and nowhere else.
          </p>
        ) : null}
      </div>

      <fieldset className="space-y-0.5">
        <legend className="mb-1 text-xs font-medium">Applies everywhere in this pack</legend>
        <CheckField
          checked={draft.properties.required ?? false}
          onCheckedChange={(next) => setProps({ required: next })}
          label="Required"
          hint="Blocks submission until it has a value."
        />
        <CheckField
          checked={draft.properties.readOnly ?? false}
          onCheckedChange={(next) => setProps({ readOnly: next })}
          label="View only"
          hint="The candidate sees the value but cannot change it."
        />
        <CheckField
          checked={draft.properties.hidden ?? false}
          onCheckedChange={(next) => setProps({ hidden: next })}
          label="Hidden from the candidate"
          hint="Filled by an admin or a system parameter."
        />
      </fieldset>

      <div className="space-y-1.5">
        <Label htmlFor="var-alias">Share value with</Label>
        <Select
          value={draft.aliasOfId ?? NONE}
          onValueChange={(next) => setDraft({ ...draft, aliasOfId: next === NONE ? null : next })}
        >
          <SelectTrigger id="var-alias" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>Nothing — this field holds its own value</SelectItem>
            {groupVariables
              .filter((entry) => entry.id !== variable.id)
              .map((entry) => (
                <SelectItem key={entry.id} value={entry.id}>
                  {entry.label} ({entry.name})
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
        <p className="text-2xs text-muted-foreground">
          Use this when two documents call the same thing by different names.
        </p>
      </div>

      <Button className="w-full gap-1.5" disabled={!dirty || saving} onClick={() => onSave(draft)}>
        <Save className="size-3.5" />
        {saving ? "Saving…" : dirty ? "Save field" : "Saved"}
      </Button>

      <Separator />

      <fieldset className="space-y-0.5">
        <legend className="mb-1 text-xs font-medium">This document only</legend>
        <CheckField
          checked={variable.overrides.readOnly ?? false}
          onCheckedChange={(next) => onOverride({ readOnly: next })}
          label="View only here"
        />
        <CheckField
          checked={variable.overrides.hidden ?? false}
          onCheckedChange={(next) => onOverride({ hidden: next })}
          label="Hide here"
        />
      </fieldset>
    </div>
  );
}
