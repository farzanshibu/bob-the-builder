"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  FilePlus2,
  LayoutList,
  Loader2,
  Plus,
  Rocket,
  Save,
  Settings2,
  Trash2
} from "lucide-react";
import FormFieldRow, { type FormFieldModel } from "./FormFieldRow";
import VariableInspector from "@/components/editor/VariableInspector";
import FieldInput from "@/components/FieldInput";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CheckField } from "@/components/ui/misc";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  VARIABLE_TYPES,
  VARIABLE_TYPE_LABELS,
  type FieldModel,
  type FormSchema,
  type FormSection,
  type InstanceOverrides,
  type VariableProperties,
  type VariableType
} from "@/lib/types";

interface Props {
  templateId: string;
  groupId: string;
  groupName: string;
  name: string;
  isPublished: boolean;
  schema: FormSchema;
  fields: FormFieldModel[];
  /** Every field in the pack — for aliasing and for "same as" rules. */
  groupVariables: { id: string; name: string; label: string }[];
}

function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/**
 * The builder for a form that came from no file.
 *
 * There is no document to edit, so the questions themselves are the document.
 * Everything a field needs lives on the pack variable behind it, which is why
 * a field added here is indistinguishable from one parsed out of a Word file —
 * it can be shared, aliased, conditioned and reviewed the same way.
 */
export default function FormEditor(props: Props) {
  const router = useRouter();
  const [sections, setSections] = useState<FormSection[]>(
    props.schema.sections.length
      ? props.schema.sections
      : [{ id: "section_1", title: "Documents", fields: [] }]
  );
  const [wizard, setWizard] = useState(props.schema.wizard ?? false);
  const [mode, setMode] = useState<"build" | "preview">("build");

  const [newLabel, setNewLabel] = useState("");
  const [newType, setNewType] = useState<VariableType>("FILE");
  const [busy, setBusy] = useState<string | null>(null);
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const byName = useMemo(
    () => new Map(props.fields.map((field) => [field.name, field])),
    [props.fields]
  );
  // A field the layout forgot is still a field the candidate would be asked,
  // so it is surfaced rather than quietly dropped.
  const placed = new Set(sections.flatMap((section) => section.fields));
  const unplaced = props.fields.filter((field) => !placed.has(field.name));

  async function saveLayout(next: FormSection[], nextWizard = wizard) {
    setBusy("layout");
    setError(null);
    const response = await fetch(`/api/templates/${props.templateId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        formSchema: { sections: next.filter((section) => section.fields.length), wizard: nextWizard }
      })
    });
    setBusy(null);
    if (!response.ok) {
      setError("The layout could not be saved.");
      return;
    }
    setSavedAt(Date.now());
    router.refresh();
  }

  async function addField() {
    const label = newLabel.trim();
    if (!label) return;
    setBusy("add");
    setError(null);

    const response = await fetch(`/api/templates/${props.templateId}/fields`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        label,
        type: newType,
        properties: {
          required: true,
          // A proof form asks for scans; PDF-or-photo is what people actually
          // have on a phone, and it is the setting they would pick anyway.
          ...(newType === "FILE"
            ? { accept: "application/pdf,image/png,image/jpeg", maxSizeMb: 5 }
            : {})
        }
      })
    });
    const data = await response.json().catch(() => ({}));
    setBusy(null);
    if (!response.ok) {
      setError(data.error ?? "The field could not be added.");
      return;
    }
    setNewLabel("");
    // Open the new question's settings rather than leaving the admin to hunt
    // for them — an upload field is useless until its accept list is set.
    if (data?.name) setSelectedName(data.name as string);
    router.refresh();
  }

  const selected = props.fields.find((field) => field.name === selectedName) ?? null;

  /** Per-document overrides live on the instance, not on the pack field. */
  async function overrideField(field: FormFieldModel, overrides: InstanceOverrides) {
    setBusy(field.name);
    await fetch(`/api/instances/${field.instanceId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ overrides })
    });
    setBusy(null);
    router.refresh();
  }

  async function patchField(
    field: FormFieldModel,
    patch: {
      label?: string;
      type?: VariableType;
      aliasOfId?: string | null;
      properties?: VariableProperties;
    }
  ) {
    setBusy(field.name);
    setError(null);
    const response = await fetch(`/api/variables/${field.variableId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch)
    });
    setBusy(null);
    if (!response.ok) {
      setError("That change could not be saved.");
      return;
    }
    router.refresh();
  }

  async function removeField(field: FormFieldModel) {
    const shared = field.sharedWith.length
      ? `\n\nIt is also used in ${field.sharedWith.map((e) => e.name).join(", ")}, so the answer stays there.`
      : "";
    if (!window.confirm(`Remove "${field.label}" from this form?${shared}`)) return;

    setBusy(field.name);
    const response = await fetch(
      `/api/templates/${props.templateId}/fields?name=${encodeURIComponent(field.name)}`,
      { method: "DELETE" }
    );
    setBusy(null);
    if (!response.ok) {
      setError("The field could not be removed.");
      return;
    }
    setSections((current) =>
      current.map((section) => ({
        ...section,
        fields: section.fields.filter((name) => name !== field.name)
      }))
    );
    router.refresh();
  }

  function moveWithin(sectionIndex: number, fieldIndex: number, delta: number) {
    const next = sections.map((section, index) =>
      index === sectionIndex
        ? { ...section, fields: move(section.fields, fieldIndex, fieldIndex + delta) }
        : section
    );
    setSections(next);
    void saveLayout(next);
  }

  function addSection() {
    setSections((current) => [
      ...current,
      { id: `section_${Date.now()}`, title: "New section", fields: [] }
    ]);
  }

  function patchSection(index: number, patch: Partial<FormSection>) {
    setSections((current) =>
      current.map((section, position) => (position === index ? { ...section, ...patch } : section))
    );
  }

  function removeSection(index: number) {
    const doomed = sections[index];
    if (doomed.fields.length && sections.length > 1) {
      // The questions outlive the heading they sat under.
      const next = sections
        .map((section, position) =>
          position === index - 1 || (index === 0 && position === 1)
            ? { ...section, fields: [...section.fields, ...doomed.fields] }
            : section
        )
        .filter((_, position) => position !== index);
      setSections(next);
      void saveLayout(next);
      return;
    }
    const next = sections.filter((_, position) => position !== index);
    setSections(next.length ? next : [{ id: "section_1", title: "Documents", fields: [] }]);
    void saveLayout(next);
  }

  function reassign(name: string, toSectionId: string) {
    const next = sections.map((section) => ({
      ...section,
      fields:
        section.id === toSectionId
          ? [...section.fields.filter((field) => field !== name), name]
          : section.fields.filter((field) => field !== name)
    }));
    setSections(next);
    void saveLayout(next);
  }

  async function publish() {
    setBusy("publish");
    await fetch(`/api/templates/${props.templateId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isPublished: !props.isPublished })
    });
    setBusy(null);
    router.refresh();
  }

  /** The form exactly as a candidate meets it, with nothing writable. */
  function preview() {
    const groups = sections
      .map((section) => ({
        section,
        fields: section.fields
          .map((name) => byName.get(name))
          .filter((field): field is FormFieldModel => Boolean(field))
      }))
      .filter((group) => group.fields.length);

    if (!groups.length) {
      return (
        <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          Add a field and it appears here as the candidate will see it.
        </p>
      );
    }

    return (
      <div className="mx-auto max-w-3xl space-y-4">
        {groups.map(({ section, fields }) => (
          <Card key={section.id}>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">{section.title}</CardTitle>
              {section.description ? (
                <p className="text-xs text-muted-foreground">{section.description}</p>
              ) : null}
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-2">
              {fields.map((field) => (
                <div key={field.name}>
                  <Label required={field.properties.required}>{field.label}</Label>
                  <div className="mt-1.5">
                    <FieldInput
                      field={
                        {
                          variableId: field.variableId,
                          name: field.name,
                          label: field.label,
                          type: field.type,
                          properties: field.properties,
                          readOnly: false,
                          hidden: false,
                          required: field.properties.required ?? false,
                          value: "",
                          status: "PENDING",
                          comments: []
                        } satisfies FieldModel
                      }
                      value=""
                      disabled
                      onChange={() => undefined}
                    />
                  </div>
                  {field.properties.tooltip ? (
                    <p className="mt-1 text-xs text-muted-foreground">{field.properties.tooltip}</p>
                  ) : null}
                </div>
              ))}
            </CardContent>
          </Card>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" asChild>
          <Link href={`/admin/groups/${props.groupId}`}>
            <ArrowLeft className="size-3.5" />
            {props.groupName}
          </Link>
        </Button>
        <Badge variant={props.isPublished ? ("positive" as never) : ("muted" as never)}>
          {props.isPublished ? "Live" : "Draft"}
        </Badge>
        <Tabs value={mode} onValueChange={(value) => setMode(value as "build" | "preview")}>
          <TabsList>
            <TabsTrigger value="build" className="gap-1.5">
              <LayoutList className="size-3.5" />
              Build
            </TabsTrigger>
            <TabsTrigger value="preview" className="gap-1.5">
              <FilePlus2 className="size-3.5" />
              Preview
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="ml-auto flex items-center gap-2">
          {savedAt ? (
            <span className="flex items-center gap-1 text-xs text-positive">
              <Check className="size-3.5" />
              Saved
            </span>
          ) : null}
          <Button size="sm" onClick={publish} disabled={busy === "publish"}>
            <Rocket className="size-3.5" />
            {props.isPublished ? "Take offline" : "Make live"}
          </Button>
        </div>
      </div>

      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {mode === "preview" ? (
        preview()
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1.7fr_1fr]">
          <div className="space-y-4">
            {sections.map((section, sectionIndex) => (
              <Card key={section.id}>
                <CardHeader className="gap-2 pb-3">
                  <div className="flex items-center gap-2">
                    <Input
                      value={section.title}
                      className="h-8 font-medium"
                      onChange={(event) => patchSection(sectionIndex, { title: event.target.value })}
                      onBlur={() => saveLayout(sections)}
                    />
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => removeSection(sectionIndex)}
                      aria-label="Remove section"
                      className="text-critical hover:text-critical"
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                  <Input
                    value={section.description ?? ""}
                    className="h-8 text-xs"
                    placeholder="Instructions for this section (optional)"
                    onChange={(event) =>
                      patchSection(sectionIndex, { description: event.target.value || undefined })
                    }
                    onBlur={() => saveLayout(sections)}
                  />
                </CardHeader>
                <CardContent className="p-0">
                  {section.fields.length ? (
                    <ul className="border-t">
                      {section.fields.map((name, fieldIndex) => {
                        const field = byName.get(name);
                        if (!field) return null;
                        return (
                          <FormFieldRow
                            key={name}
                            field={field}
                            selected={selectedName === name}
                            first={fieldIndex === 0}
                            last={fieldIndex === section.fields.length - 1}
                            busy={busy === name}
                            onSelect={() => setSelectedName(name)}
                            onMove={(delta) => moveWithin(sectionIndex, fieldIndex, delta)}
                            onRemove={() => removeField(field)}
                          />
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="border-t px-3 py-4 text-xs text-muted-foreground">
                      No questions in this section yet.
                    </p>
                  )}
                </CardContent>
              </Card>
            ))}

            <Button variant="outline" size="sm" onClick={addSection}>
              <Plus className="size-3.5" />
              Add section
            </Button>
          </div>

          <div className="space-y-6">
            {/* The same inspector a Word or Excel template uses. A field made
                here is an ordinary pack field, so it deserves the same settings
                rather than a smaller second copy of them that drifts. */}
            {selected ? (
              <Card>
                <CardHeader className="pb-0">
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <Settings2 className="size-4" />
                    {selected.label}
                  </CardTitle>
                  <CardDescription>
                    Every setting this field has, wherever it is used.
                  </CardDescription>
                </CardHeader>
                <CardContent className="p-0">
                  {/* Tall on purpose — the upload and validation settings run
                      past a screen, and the panel has to scroll rather than the
                      page jumping to the bottom of the list. */}
                  <div className="scroll-thin max-h-[70vh] overflow-y-auto">
                    <VariableInspector
                      key={selected.name}
                      variable={{
                        id: selected.variableId,
                        instanceId: selected.instanceId,
                        name: selected.name,
                        label: selected.label,
                        type: selected.type,
                        properties: selected.properties,
                        overrides: selected.overrides,
                        aliasOfId: selected.aliasOfId,
                        occurrences: 1,
                        sharedWith: selected.sharedWith
                      }}
                      groupVariables={props.groupVariables}
                      saving={busy === selected.name}
                      onSave={(patch) => patchField(selected, patch)}
                      onOverride={(overrides) => overrideField(selected, overrides)}
                    />
                  </div>
                </CardContent>
              </Card>
            ) : null}

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Plus className="size-4" />
                  Add a question
                </CardTitle>
                <CardDescription>
                  It joins the last section, and the pack&rsquo;s field pool with it.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="new-field-label" required>
                    Label
                  </Label>
                  <Input
                    id="new-field-label"
                    value={newLabel}
                    placeholder="Aadhaar — front"
                    onChange={(event) => setNewLabel(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && newLabel.trim()) void addField();
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="new-field-type">Type</Label>
                  <Select value={newType} onValueChange={(next) => setNewType(next as VariableType)}>
                    <SelectTrigger id="new-field-type" className="w-full">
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
                <Button
                  className="w-full"
                  onClick={addField}
                  disabled={busy === "add" || !newLabel.trim()}
                >
                  {busy === "add" ? <Loader2 className="size-3.5 animate-spin" /> : null}
                  {busy === "add" ? "Adding…" : "Add question"}
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">How it is asked</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <CheckField
                  checked={wizard}
                  onCheckedChange={(next) => {
                    setWizard(next);
                    void saveLayout(sections, next);
                  }}
                  label="One section at a time"
                  hint="The candidate answers a section, it is checked, and only then does the next open."
                />
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={() => saveLayout(sections)}
                  disabled={busy === "layout"}
                >
                  {busy === "layout" ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Save className="size-3.5" />
                  )}
                  Save layout
                </Button>
              </CardContent>
            </Card>

            {unplaced.length ? (
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm">Not in any section</CardTitle>
                  <CardDescription>
                    These are still asked, at the end. Give each one a home.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2">
                  {unplaced.map((field) => (
                    <div key={field.name} className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-xs">{field.label}</span>
                      <Select onValueChange={(value) => reassign(field.name, value)}>
                        <SelectTrigger size="sm" className="w-[140px]">
                          <SelectValue placeholder="Move to…" />
                        </SelectTrigger>
                        <SelectContent>
                          {sections.map((section) => (
                            <SelectItem key={section.id} value={section.id}>
                              {section.title}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  ))}
                </CardContent>
              </Card>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
