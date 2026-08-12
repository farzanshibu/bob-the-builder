import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import AppShell from "@/components/shell/AppShell";
import DocxEditor from "@/components/editor/DocxEditor";
import XlsxEditor from "@/components/editor/XlsxEditor";
import FormEditor from "@/components/forms/FormEditor";
import type { FormFieldModel } from "@/components/forms/FormFieldRow";
import type { EditorVariable } from "@/components/editor/types";
import { parseJson } from "@/lib/variables";
import type {
  DocxDefinition,
  FormSchema,
  InstanceOverrides,
  TemplateDefinition,
  VariableProperties,
  VariableType,
  XlsxDefinition
} from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function TemplateEditorPage(
  props: {
    params: Promise<{ groupId: string; templateId: string }>;
  }
) {
  const params = await props.params;
  const template = await prisma.documentTemplate.findUnique({
    where: { id: params.templateId },
    include: {
      group: { select: { id: true, name: true } },
      instances: { include: { variable: true } }
    }
  });
  if (!template || template.groupId !== params.groupId) notFound();

  const definition = parseJson<TemplateDefinition>(template.definition, {
    kind: "docx",
    html: "",
    tokens: [],
    warnings: []
  } as TemplateDefinition);

  // Where else in the pack does each field appear?
  const siblingInstances = await prisma.templateVariableInstance.findMany({
    where: {
      templateId: { not: template.id },
      variable: { groupId: params.groupId }
    },
    include: { template: { select: { id: true, name: true } } }
  });

  const sharedBy = new Map<string, { id: string; name: string }[]>();
  siblingInstances.forEach((instance) => {
    const list = sharedBy.get(instance.globalVariableId) ?? [];
    if (!list.some((entry) => entry.id === instance.template.id)) list.push(instance.template);
    sharedBy.set(instance.globalVariableId, list);
  });

  const blockByField = new Map<string, string>();
  const blockNames = new Set<string>();
  if (definition.kind === "docx") {
    (definition.blocks ?? []).forEach((block) => {
      blockNames.add(block.name);
      block.fields.forEach((field) => blockByField.set(field, block.name));
    });
  }

  const seen = new Set<string>();
  const variables: EditorVariable[] = [];
  template.instances.forEach((instance) => {
    if (seen.has(instance.globalVariableId)) return;
    seen.add(instance.globalVariableId);
    variables.push({
      id: instance.variable.id,
      instanceId: instance.id,
      name: instance.variable.name,
      label: instance.variable.label,
      type: instance.variable.type as VariableType,
      properties: parseJson<VariableProperties>(instance.variable.properties, {}),
      overrides: parseJson<InstanceOverrides>(instance.overrides, {}),
      aliasOfId: instance.variable.aliasOfId,
      occurrences: template.instances.filter(
        (other) => other.globalVariableId === instance.globalVariableId
      ).length,
      sharedWith: sharedBy.get(instance.globalVariableId) ?? [],
      block: blockByField.get(instance.variable.name),
      isBlockFlag: blockNames.has(instance.variable.name)
    });
  });

  const versionRows = await prisma.documentTemplate.findMany({
    where: { familyId: template.familyId || template.id },
    orderBy: { version: "desc" },
    include: { _count: { select: { instances: true } } }
  });

  const groupVariables = await prisma.globalVariable.findMany({
    where: { groupId: params.groupId },
    select: { id: true, name: true, label: true },
    orderBy: { name: "asc" }
  });

  const crumbs = [
    { label: "Packs", href: "/admin/groups" },
    { label: template.group.name, href: `/admin/groups/${params.groupId}` },
    { label: template.name }
  ];

  // A standalone form has no file behind it, so there is nothing to render a
  // page or a sheet from — the questions are the document.
  if (template.fileType === "form") {
    const sharedByVariable = new Map<string, { id: string; name: string }[]>();
    siblingInstances.forEach((instance) => {
      const list = sharedByVariable.get(instance.globalVariableId) ?? [];
      if (!list.some((entry) => entry.id === instance.template.id)) list.push(instance.template);
      sharedByVariable.set(instance.globalVariableId, list);
    });

    const formFields: FormFieldModel[] = [];
    const seenNames = new Set<string>();
    template.instances.forEach((instance) => {
      if (seenNames.has(instance.variable.name)) return;
      seenNames.add(instance.variable.name);
      formFields.push({
        variableId: instance.variable.id,
        instanceId: instance.id,
        name: instance.variable.name,
        label: instance.variable.label,
        type: instance.variable.type as VariableType,
        properties: parseJson<VariableProperties>(instance.variable.properties, {}),
        overrides: parseJson<InstanceOverrides>(instance.overrides, {}),
        aliasOfId: instance.variable.aliasOfId,
        sharedWith: sharedByVariable.get(instance.globalVariableId) ?? []
      });
    });

    return (
      <AppShell
        crumbs={crumbs}
        title={template.name}
        description="A form with no document behind it — for collecting answers and, mostly, scans."
      >
        <FormEditor
          templateId={template.id}
          groupId={params.groupId}
          groupName={template.group.name}
          groupVariables={groupVariables}
          name={template.name}
          isPublished={template.isPublished}
          schema={parseJson<FormSchema>(template.formSchema, { sections: [] })}
          fields={formFields}
        />
      </AppShell>
    );
  }

  if (definition.kind === "docx") {
    return (
      <AppShell crumbs={crumbs} bleed>
        <DocxEditor
          templateId={template.id}
          groupId={params.groupId}
          templateName={template.name}
          isPublished={template.isPublished}
          version={template.version}
          definition={definition as DocxDefinition}
          conditions={template.conditions}
          variables={variables}
          groupVariables={groupVariables}
        />
      </AppShell>
    );
  }

  const cells = template.instances.map((instance) => ({
    variableId: instance.globalVariableId,
    position: parseJson<{ sheet?: string; cell?: string }>(instance.position, {})
  }));

  return (
    <AppShell crumbs={crumbs}>
      <XlsxEditor
        templateId={template.id}
        groupId={params.groupId}
        templateName={template.name}
        isPublished={template.isPublished}
        version={template.version}
        definition={definition as XlsxDefinition}
        formSchema={parseJson<FormSchema>(template.formSchema, { sections: [] })}
        versions={versionRows.map((row) => ({
          id: row.id,
          version: row.version,
          isPublished: row.isPublished,
          createdAt: row.createdAt.toISOString(),
          placeholders: row._count.instances
        }))}
        variables={variables}
        groupVariables={groupVariables}
        cells={cells}
      />
    </AppShell>
  );
}
