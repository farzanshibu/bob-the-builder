import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import AppShell from "@/components/shell/AppShell";
import SetupWizard, { type SetupDocument } from "@/components/setup/SetupWizard";
import { readPrefillConfig } from "@/lib/prefill";
import { parseJson } from "@/lib/variables";
import { geminiConfigured, describeGeminiConfig } from "@/lib/vertex";
import { FORM_STARTERS } from "@/lib/forms";
import { readAnalysis, type VariableProperties } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * Setting a pack up, in the order the work actually happens.
 *
 * Re-entrable on purpose: the wizard is not a one-time onboarding screen but the
 * way this pack is edited whenever a document is replaced or the ATS moves, so
 * every step reads current state rather than anything remembered from the first
 * visit.
 */
export default async function SetupPage(props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;

  const group = await prisma.documentGroup.findUnique({
    where: { id: params.groupId },
    include: {
      templates: {
        orderBy: [{ sortOrder: "asc" }, { version: "desc" }],
        include: { _count: { select: { instances: true } }, prefill: { select: { id: true } } }
      },
      variables: {
        orderBy: { createdAt: "asc" },
        include: { instances: { select: { templateId: true } } }
      },
      _count: { select: { submissions: true } }
    }
  });

  if (!group) notFound();

  // One row per document — the live version when there is one, otherwise the
  // newest draft. Same rule the pack page uses.
  const families = new Map<string, (typeof group.templates)[number][]>();
  group.templates.forEach((template) => {
    const key = template.familyId || template.id;
    families.set(key, [...(families.get(key) ?? []), template]);
  });

  // Which fields more than one document uses. This is the pack's central idea —
  // a name used twice is asked once — so it is worth showing rather than leaving
  // somebody to notice.
  const usedIn = new Map<string, Set<string>>();
  group.variables.forEach((variable) => {
    const templates = new Set(variable.instances.map((instance) => instance.templateId));
    if (templates.size > 1) usedIn.set(variable.name, templates);
  });

  const documents: SetupDocument[] = Array.from(families.values()).map((versions) => {
    const shown = versions.find((version) => version.isPublished) ?? versions[0];
    return {
      id: shown.id,
      name: shown.name,
      fileType: shown.fileType,
      version: shown.version,
      isPublished: shown.isPublished,
      placeholders: shown._count.instances,
      analysis: readAnalysis(shown.analysis, shown.analysisStatus),
      hasOwnPrefill: Boolean(shown.prefill),
      sharedNames: Array.from(usedIn.entries())
        .filter(([, templates]) => templates.has(shown.id))
        .map(([name]) => name)
    };
  });

  const prefill = await readPrefillConfig(group.id);
  const mapping: Record<string, string> = {};
  group.variables.forEach((variable) => {
    const path = parseJson<VariableProperties>(variable.properties, {}).prefillPath;
    if (path) mapping[variable.name] = path;
  });

  return (
    <AppShell
      crumbs={[
        { label: "Packs", href: "/admin/groups" },
        { label: group.name, href: `/admin/groups/${group.id}` },
        { label: "Setup" }
      ]}
      title={`Set up ${group.name}`}
      description="Upload the documents, agree what each field is, then hand out the link."
    >
      <SetupWizard
        groupId={group.id}
        groupName={group.name}
        documents={documents}
        variables={group.variables.map((variable) => ({
          id: variable.id,
          name: variable.name,
          label: variable.label,
          type: variable.type,
          // Which documents use this field, so a document's own endpoint is
          // only ever paired against the fields that document actually prints.
          templateIds: Array.from(new Set(variable.instances.map((i) => i.templateId)))
        }))}
        starters={FORM_STARTERS.map((starter) => ({
          id: starter.id,
          label: starter.label,
          description: starter.description,
          fieldCount: starter.sections.reduce((total, section) => total + section.fields.length, 0)
        }))}
        prefill={prefill}
        mapping={mapping}
        modelReady={geminiConfigured()}
        modelHint={describeGeminiConfig()}
        hasSubmissions={group._count.submissions > 0}
      />
    </AppShell>
  );
}
