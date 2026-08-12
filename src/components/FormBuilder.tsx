"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, LayoutList, Plus, Save, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { CheckField, NativeSelect } from "@/components/ui/misc";
import { usesWizard } from "@/lib/types";
import type { FormSchema, FormSection } from "@/lib/types";

interface Props {
  templateId: string;
  schema: FormSchema;
  /** Every field the spreadsheet actually contains, name -> label. */
  fieldLabels: Record<string, string>;
  onSaved: (schema: FormSchema) => void;
}

function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/**
 * Arranges the fields detected in a spreadsheet into the form a candidate sees.
 * Cell positions never change — only the order and grouping of the questions.
 */
export default function FormBuilder({ templateId, schema, fieldLabels, onSaved }: Props) {
  const [sections, setSections] = useState<FormSection[]>(
    schema.sections.length
      ? schema.sections
      : [{ id: "section_1", title: "Details", fields: Object.keys(fieldLabels) }]
  );
  const [wizard, setWizard] = useState(usesWizard(schema, "xlsx"));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const placed = new Set(sections.flatMap((section) => section.fields));
  const unplaced = Object.keys(fieldLabels).filter((name) => !placed.has(name));

  function update(next: FormSection[]) {
    setSections(next);
    setSaved(false);
  }

  async function save() {
    setSaving(true);
    const payload: FormSchema = {
      sections: sections.filter((section) => section.fields.length > 0),
      wizard
    };
    const response = await fetch(`/api/templates/${templateId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ formSchema: payload })
    });
    setSaving(false);
    if (response.ok) {
      setSaved(true);
      onSaved(payload);
    }
  }

  function addSection() {
    update([
      ...sections,
      { id: `section_${Date.now()}`, title: `Section ${sections.length + 1}`, fields: [] }
    ]);
  }

  function patchSection(index: number, patch: Partial<FormSection>) {
    update(sections.map((section, i) => (i === index ? { ...section, ...patch } : section)));
  }

  function removeSection(index: number) {
    const removed = sections[index];
    const rest = sections.filter((_section, i) => i !== index);
    if (!rest.length) return;
    // Fields go back to the first section rather than disappearing from the form.
    rest[0] = { ...rest[0], fields: [...rest[0].fields, ...removed.fields] };
    update(rest);
  }

  function moveField(sectionIndex: number, fieldIndex: number, delta: number) {
    patchSection(sectionIndex, {
      fields: move(sections[sectionIndex].fields, fieldIndex, fieldIndex + delta)
    });
  }

  function reassign(name: string, toSectionId: string) {
    update(
      sections.map((section) => {
        const without = section.fields.filter((field) => field !== name);
        return section.id === toSectionId
          ? { ...section, fields: [...without, name] }
          : { ...section, fields: without };
      })
    );
  }

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-4 space-y-0 pb-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-sm">
            <LayoutList className="size-4" />
            Form layout
          </CardTitle>
          <CardDescription>
            Group the spreadsheet&apos;s fields into the order a candidate should answer them. The
            cells they map to stay exactly where they are.
          </CardDescription>
        </div>
        <span className="mono shrink-0 text-2xs text-muted-foreground">
          {saving ? "saving…" : saved ? "saved" : `${sections.length} sections`}
        </span>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="rounded-lg border bg-muted/30 p-1.5">
          <CheckField
            checked={wizard}
            onCheckedChange={(next) => {
              setWizard(next);
              setSaved(false);
            }}
            label="Ask one section at a time"
            hint={
              sections.length > 1
                ? `A ${sections.length}-step wizard: the candidate answers a section, it is checked, then the next one opens. Spreadsheets only.`
                : "Turns the form into a wizard. Add a second section to give it more than one step."
            }
          />
        </div>

        {sections.map((section, sectionIndex) => (
          <div key={section.id} className="rounded-lg border p-3">
            <div className="mb-2 flex items-center gap-1.5">
              <Input
                className="h-8 flex-1 text-sm font-medium"
                value={section.title}
                aria-label="Section heading"
                onChange={(event) => patchSection(sectionIndex, { title: event.target.value })}
              />
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => update(move(sections, sectionIndex, sectionIndex - 1))}
                disabled={sectionIndex === 0}
                aria-label="Move section up"
              >
                <ArrowUp className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => update(move(sections, sectionIndex, sectionIndex + 1))}
                disabled={sectionIndex === sections.length - 1}
                aria-label="Move section down"
              >
                <ArrowDown className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-critical hover:bg-critical-subtle hover:text-critical"
                onClick={() => removeSection(sectionIndex)}
                disabled={sections.length === 1}
                aria-label="Remove section"
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>

            <Input
              className="mb-2 h-8 text-xs"
              placeholder="Instructions shown under the heading (optional)"
              value={section.description ?? ""}
              onChange={(event) => patchSection(sectionIndex, { description: event.target.value })}
            />

            {section.fields.length === 0 ? (
              <p className="py-2 text-xs text-muted-foreground">No fields here yet.</p>
            ) : (
              <ul className="divide-y rounded-md border">
                {section.fields.map((name, fieldIndex) => (
                  <li key={name} className="flex items-center gap-2 px-2.5 py-1.5">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{fieldLabels[name] ?? name}</span>
                      <span className="mono block truncate text-2xs text-muted-foreground">
                        {`{{${name}}}`}
                      </span>
                    </span>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => moveField(sectionIndex, fieldIndex, -1)}
                      disabled={fieldIndex === 0}
                      aria-label={`Move ${name} up`}
                    >
                      <ArrowUp className="size-3" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => moveField(sectionIndex, fieldIndex, 1)}
                      disabled={fieldIndex === section.fields.length - 1}
                      aria-label={`Move ${name} down`}
                    >
                      <ArrowDown className="size-3" />
                    </Button>
                    <NativeSelect
                      className="max-w-[140px]"
                      value={section.id}
                      aria-label={`Section for ${name}`}
                      onChange={(event) => reassign(name, event.target.value)}
                    >
                      {sections.map((target) => (
                        <option key={target.id} value={target.id}>
                          {target.title}
                        </option>
                      ))}
                    </NativeSelect>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}

        {unplaced.length ? (
          <Alert className="border-attention-border bg-attention-subtle">
            <AlertTitle className="text-attention">Not in the form yet</AlertTitle>
            <AlertDescription>
              <ul className="mt-1.5 space-y-1.5">
                {unplaced.map((name) => (
                  <li key={name} className="flex items-center justify-between gap-2">
                    <span className="text-xs">{fieldLabels[name] ?? name}</span>
                    <NativeSelect
                      className="max-w-[140px]"
                      value=""
                      aria-label={`Add ${name} to a section`}
                      onChange={(event) => reassign(name, event.target.value)}
                    >
                      <option value="">Add to…</option>
                      {sections.map((target) => (
                        <option key={target.id} value={target.id}>
                          {target.title}
                        </option>
                      ))}
                    </NativeSelect>
                  </li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        ) : null}

        <div className="flex gap-2">
          <Button variant="outline" onClick={addSection}>
            <Plus className="size-4" />
            Add section
          </Button>
          <Button onClick={save} disabled={saving}>
            <Save className="size-4" />
            {saving ? "Saving…" : "Save layout"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
