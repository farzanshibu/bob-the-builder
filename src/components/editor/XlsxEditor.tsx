"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, Hash, LayoutList, Pencil, Send, Table2 } from "lucide-react";
import FieldInput from "@/components/FieldInput";
import FormBuilder from "@/components/FormBuilder";
import TemplateVersions, { type TemplateVersion } from "@/components/TemplateVersions";
import VariableInspector from "./VariableInspector";
import type { EditorVariable } from "./types";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Label } from "@/components/ui/label";
import { SectionTitle } from "@/components/ui/misc";
import type { FieldModel, FormSchema, InstanceOverrides, XlsxDefinition } from "@/lib/types";

interface Props {
  templateId: string;
  groupId: string;
  templateName: string;
  isPublished: boolean;
  version: number;
  definition: XlsxDefinition;
  formSchema: FormSchema;
  variables: EditorVariable[];
  groupVariables: { id: string; name: string; label: string }[];
  cells: { variableId: string; position: { sheet?: string; cell?: string } }[];
  versions: TemplateVersion[];
}

function toFieldModel(variable: EditorVariable, value: string): FieldModel {
  return {
    variableId: variable.id,
    name: variable.name,
    label: variable.overrides.label ?? variable.label,
    type: variable.type,
    properties: variable.properties,
    readOnly: variable.overrides.readOnly ?? variable.properties.readOnly ?? false,
    hidden: variable.overrides.hidden ?? variable.properties.hidden ?? variable.type === "HIDDEN",
    required: variable.overrides.required ?? variable.properties.required ?? false,
    value,
    status: "PENDING",
    comments: []
  };
}

export default function XlsxEditor(props: Props) {
  const router = useRouter();
  const [variables, setVariables] = useState(props.variables);
  const [formSchema, setFormSchema] = useState(props.formSchema);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [panel, setPanel] = useState<"fields" | "layout">("fields");
  const [sample, setSample] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  // The preview follows the saved section order so it matches what a candidate
  // will actually walk through.
  const ordered = useMemo(() => {
    const order = formSchema.sections.flatMap((section) => section.fields);
    if (!order.length) return variables;
    const rank = new Map(order.map((name, index) => [name, index]));
    return [...variables].sort((a, b) => (rank.get(a.name) ?? 1e6) - (rank.get(b.name) ?? 1e6));
  }, [variables, formSchema]);

  const selected = variables.find((variable) => variable.id === selectedId) ?? null;

  async function saveVariable(variable: EditorVariable, patch: Partial<EditorVariable>) {
    const next = { ...variable, ...patch };
    setVariables((current) => current.map((entry) => (entry.id === variable.id ? next : entry)));
    setSaving(true);
    await fetch(`/api/variables/${variable.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        label: next.label,
        type: next.type,
        aliasOfId: next.aliasOfId,
        properties: next.properties
      })
    });
    setSaving(false);
    router.refresh();
  }

  async function saveOverrides(variable: EditorVariable, overrides: InstanceOverrides) {
    setVariables((current) =>
      current.map((entry) =>
        entry.id === variable.id
          ? { ...entry, overrides: { ...entry.overrides, ...overrides } }
          : entry
      )
    );
    await fetch(`/api/instances/${variable.instanceId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ overrides })
    });
    router.refresh();
  }

  async function togglePublish() {
    await fetch(`/api/templates/${props.templateId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isPublished: !props.isPublished })
    });
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{props.templateName}</h1>
            <Badge variant={props.isPublished ? ("positive" as never) : ("muted" as never)}>
              {props.isPublished ? "Live" : "Draft"}
            </Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Version {props.version} · {variables.length} fields ·{" "}
            {props.definition.sheets.length} sheet
            {props.definition.sheets.length === 1 ? "" : "s"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Tabs value={mode} onValueChange={(value) => setMode(value as "edit" | "preview")}>
            <TabsList className="h-8">
              <TabsTrigger value="edit" className="gap-1.5 text-xs">
                <Pencil className="size-3.5" /> Edit
              </TabsTrigger>
              <TabsTrigger value="preview" className="gap-1.5 text-xs">
                <Eye className="size-3.5" /> Preview
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <Button onClick={togglePublish} className="gap-1.5">
            <Send className="size-3.5" />
            {props.isPublished ? "Unpublish" : "Publish"}
          </Button>
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Table2 className="size-4" />
                {mode === "preview" ? "What the candidate sees" : "Detected cells"}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {ordered.map((variable) => {
                const placement = props.cells.find((cell) => cell.variableId === variable.id);
                const field = toFieldModel(variable, sample[variable.name] ?? "");
                return (
                  <div
                    key={variable.id}
                    className="rounded-lg border p-3 transition-colors hover:bg-muted/40"
                  >
                    <div className="flex items-baseline justify-between gap-3">
                      <button
                        type="button"
                        className="text-left text-sm font-medium hover:underline"
                        onClick={() => {
                          setSelectedId(variable.id);
                          setPanel("fields");
                        }}
                      >
                        {field.label}
                        {field.required ? (
                          <span className="ml-0.5 font-semibold text-critical">*</span>
                        ) : null}
                      </button>
                      <span className="mono shrink-0 text-2xs text-muted-foreground">
                        {placement?.position.sheet}!{placement?.position.cell}
                      </span>
                    </div>
                    {mode === "preview" && !field.hidden ? (
                      <div className="mt-2">
                        <FieldInput
                          field={field}
                          value={sample[variable.name] ?? ""}
                          onChange={(value) =>
                            setSample((current) => ({ ...current, [variable.name]: value }))
                          }
                        />
                      </div>
                    ) : (
                      <p className="mono mt-1 text-2xs text-muted-foreground">{`{{${variable.name}}}`}</p>
                    )}
                    {field.properties.tooltip ? (
                      <p className="mt-1.5 text-xs text-muted-foreground">
                        {field.properties.tooltip}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </CardContent>
          </Card>

          {mode === "edit" ? (
            <FormBuilder
              templateId={props.templateId}
              schema={formSchema}
              fieldLabels={Object.fromEntries(
                variables.map((variable) => [
                  variable.name,
                  variable.overrides.label ?? variable.label
                ])
              )}
              onSaved={setFormSchema}
            />
          ) : null}
        </div>

        <aside className="space-y-4">
          <Card className="overflow-hidden">
            <Tabs value={panel} onValueChange={(value) => setPanel(value as "fields" | "layout")}>
              <div className="border-b p-2">
                <TabsList className="grid h-8 w-full grid-cols-2">
                  <TabsTrigger value="fields" className="gap-1.5 text-xs">
                    <Hash className="size-3.5" /> Field
                  </TabsTrigger>
                  <TabsTrigger value="layout" className="gap-1.5 text-xs">
                    <LayoutList className="size-3.5" /> Versions
                  </TabsTrigger>
                </TabsList>
              </div>
              {/* The cap belongs on the viewport, not the frame: the field
                  settings run past a screen and the panel has to scroll rather
                  than clip at "Validation pattern". */}
              <ScrollArea viewportClassName="max-h-[70vh]">
                {panel === "fields" ? (
                  selected ? (
                    <VariableInspector
                      key={selected.id}
                      variable={selected}
                      groupVariables={props.groupVariables}
                      saving={saving}
                      onSave={(patch) => void saveVariable(selected, patch)}
                      onOverride={(overrides) => void saveOverrides(selected, overrides)}
                    />
                  ) : (
                    <div className="p-4">
                      <SectionTitle description="Pick a field on the left to configure it.">
                        Fields
                      </SectionTitle>
                      <ul className="divide-y rounded-lg border">
                        {variables.map((variable) => (
                          <li key={variable.id}>
                            <button
                              type="button"
                              className="w-full px-3 py-2 text-left transition-colors hover:bg-accent"
                              onClick={() => setSelectedId(variable.id)}
                            >
                              <Label className="pointer-events-none">
                                {variable.overrides.label ?? variable.label}
                              </Label>
                              <span className="mono mt-0.5 block truncate text-2xs text-muted-foreground">
                                {`{{${variable.name}}}`}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )
                ) : (
                  <div className="p-4">
                    <TemplateVersions
                      templateId={props.templateId}
                      groupId={props.groupId}
                      versions={props.versions}
                    />
                  </div>
                )}
              </ScrollArea>
            </Tabs>
          </Card>
        </aside>
      </div>
    </div>
  );
}
