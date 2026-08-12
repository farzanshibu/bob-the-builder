import Link from "next/link";
import { notFound } from "next/navigation";
import { FileStack, GitBranch, Link2, Send, Tags, Users, Wand2 } from "lucide-react";
import { prisma } from "@/lib/db";
import AppShell from "@/components/shell/AppShell";
import TemplateUpload from "@/components/TemplateUpload";
import TemplateRow from "@/components/TemplateRow";
import InviteCandidate from "@/components/InviteCandidate";
import GroupMetadata from "@/components/GroupMetadata";
import NewFormButton from "@/components/forms/NewFormButton";
import CopyLink from "@/components/CopyLink";
import { readMetadata } from "@/lib/taxonomy";
import { FORM_STARTERS } from "@/lib/forms";

/** The starter list, flattened for the client dialog. */
const FORM_STARTER_OPTIONS = FORM_STARTERS.map((starter) => ({
  id: starter.id,
  label: starter.label,
  description: starter.description,
  fieldCount: starter.sections.reduce((total, section) => total + section.fields.length, 0)
}));
import { GroupStatusBadge, SubmissionStatusBadge } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/misc";
import { appBase, fillPath } from "@/lib/urls";
import { parseJson } from "@/lib/variables";
import { parseConditions, describeRule } from "@/lib/conditions";
import { timeAgo } from "@/lib/utils";
import {
  VARIABLE_TYPE_LABELS,
  type DocxDefinition,
  type VariableProperties,
  type VariableType
} from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function GroupPage(props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const group = await prisma.documentGroup.findUnique({
    where: { id: params.groupId },
    include: {
      templates: {
        orderBy: [{ sortOrder: "asc" }, { version: "desc" }],
        include: { _count: { select: { instances: true } } }
      },
      variables: {
        orderBy: { createdAt: "asc" },
        include: { instances: { select: { templateId: true } }, aliasOf: { select: { name: true } } }
      },
      submissions: { orderBy: { updatedAt: "desc" }, take: 25 }
    }
  });

  if (!group) notFound();

  // One row per document: the live version if there is one, otherwise the newest draft.
  const families = new Map<string, (typeof group.templates)[number][]>();
  group.templates.forEach((template) => {
    const key = template.familyId || template.id;
    families.set(key, [...(families.get(key) ?? []), template]);
  });

  const documents = Array.from(families.values()).map((versions) => {
    const live = versions.find((version) => version.isPublished);
    const shown = live ?? versions[0];
    const definition = parseJson<DocxDefinition>(shown.definition, {
      kind: "docx",
      html: "",
      tokens: [],
      warnings: []
    });
    return {
      shown,
      versionCount: versions.length,
      hasDraft: Boolean(live) && versions.length > 1,
      regions: definition.kind === "docx" ? (definition.blocks ?? []).length : 0
    };
  });

  const publishedCount = documents.filter((entry) => entry.shown.isPublished).length;
  const packMetadata = readMetadata(group);

  // Every conditional region across the pack, so an admin can see the whole
  // branching story without opening each document.
  const allRegions = group.templates
    .filter((template) => template.isPublished && template.fileType === "docx")
    .flatMap((template) =>
      parseConditions(template.conditions).map((rule) => ({
        rule,
        templateId: template.id,
        templateName: template.name
      }))
    );

  const labelFor = (name: string) =>
    group.variables.find((variable) => variable.name === name)?.label ?? name;

  return (
    <AppShell
      crumbs={[{ label: "Packs", href: "/admin/groups" }, { label: group.name }]}
      title={group.name}
      description={group.description ?? undefined}
      actions={
        <div className="flex items-center gap-2">
          <GroupStatusBadge status={group.status} />
          <Link href={`/admin/groups/${group.id}/setup`}>
            <Button variant="outline" size="sm">
              <Wand2 className="size-4" />
              Setup guide
            </Button>
          </Link>
        </div>
      }
    >
      <div className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <FileStack className="size-4" />
                Documents
              </CardTitle>
              <CardDescription>
                <span
                  className={
                    publishedCount === 0 ? "font-semibold text-critical" : "font-semibold text-positive"
                  }
                >
                  {publishedCount} of {documents.length} live
                </span>
                {publishedCount === 0
                  ? " — candidates cannot start until at least one is published."
                  : " and being served to candidates."}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-col flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <TemplateUpload groupId={group.id} />
                </div>
                <NewFormButton groupId={group.id} starters={FORM_STARTER_OPTIONS} />
              </div>
              {documents.length ? (
                <ul className="divide-y overflow-hidden rounded-lg border">
                  {documents.map(({ shown, versionCount, hasDraft, regions }) => (
                    <TemplateRow
                      key={shown.id}
                      groupId={group.id}
                      inherited={packMetadata}
                      template={{
                        id: shown.id,
                        name: shown.name,
                        fileType: shown.fileType,
                        version: shown.version,
                        versionCount,
                        hasDraft,
                        isPublished: shown.isPublished,
                        placeholders: shown._count.instances,
                        regions,
                        metadata: readMetadata(shown)
                      }}
                    />
                  ))}
                </ul>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Tags className="size-4" />
                Classification
              </CardTitle>
              <CardDescription>
                Where this pack sits in the organisation and what it was raised against. Every
                document inherits these, and any of them can be printed with a placeholder —{" "}
                <span className="mono">{`{{business_unit}}`}</span> prints the name,{" "}
                <span className="mono">{`{{business_unit_id}}`}</span> the code.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <GroupMetadata groupId={group.id} initial={packMetadata} />
            </CardContent>
          </Card>

          {allRegions.length ? (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <GitBranch className="size-4" />
                  Conditional regions
                </CardTitle>
                <CardDescription>
                  Paragraphs that only reach the printed document when their rule passes.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                <ul className="divide-y border-t">
                  {allRegions.map(({ rule, templateId, templateName }) => (
                    <li key={`${templateId}-${rule.block}`} className="flex items-start gap-3 px-5 py-3">
                      <div className="min-w-0 flex-1">
                        <Link
                          href={`/admin/groups/${group.id}/templates/${templateId}`}
                          className="mono text-xs font-semibold hover:underline"
                        >
                          {rule.inverted ? `{{^${rule.block}}}` : `{{#${rule.block}}}`}
                        </Link>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {describeRule(rule, labelFor)}
                        </p>
                      </div>
                      <Badge variant="muted" className="shrink-0">
                        {templateName}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Users className="size-4" />
                Submissions
              </CardTitle>
              <CardDescription>{group.submissions.length} most recent</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {group.submissions.length ? (
                <ul className="divide-y border-t">
                  {group.submissions.map((submission) => (
                    <li
                      key={submission.id}
                      className="flex flex-wrap items-center gap-3 px-5 py-3 transition-colors hover:bg-muted/40"
                    >
                      <div className="min-w-0 flex-1">
                        <Link
                          className="text-sm font-medium hover:underline"
                          href={`/admin/submissions/${submission.id}`}
                        >
                          {submission.candidateName ||
                            submission.candidateEmail ||
                            "Unnamed candidate"}
                        </Link>
                        <p className="mt-0.5 text-2xs text-muted-foreground">
                          updated {timeAgo(submission.updatedAt)}
                        </p>
                      </div>
                      <SubmissionStatusBadge status={submission.status} />
                      <CopyLink compact base={appBase()} path={fillPath(submission.accessToken)} />
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="p-5">
                  <EmptyState
                    icon={<Send />}
                    title="Nothing submitted yet"
                    hint="Send a fill link to get the first one."
                  />
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Send className="size-4" />
                Send a fill link
              </CardTitle>
            </CardHeader>
            <CardContent>
              <InviteCandidate groupId={group.id} disabled={publishedCount === 0} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Link2 className="size-4" />
                Shared field pool
              </CardTitle>
              <CardDescription>
                {group.variables.length} field{group.variables.length === 1 ? "" : "s"}. A name used
                in two documents is asked once.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {group.variables.length ? (
                <ul className="max-h-[520px] divide-y overflow-y-auto border-t">
                  {group.variables.map((variable) => {
                    const properties = parseJson<VariableProperties>(variable.properties, {});
                    const usedIn = new Set(variable.instances.map((i) => i.templateId)).size;
                    return (
                      <li key={variable.id} className="px-5 py-2.5">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-sm font-medium">{variable.label}</span>
                          <span className="mono shrink-0 text-2xs text-muted-foreground">
                            {VARIABLE_TYPE_LABELS[variable.type as VariableType] ?? variable.type}
                          </span>
                        </div>
                        <p className="mono mt-0.5 truncate text-2xs text-muted-foreground">
                          {`{{${variable.name}}}`} · {usedIn} document{usedIn === 1 ? "" : "s"}
                          {variable.aliasOf ? ` · shares {{${variable.aliasOf.name}}}` : ""}
                        </p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {properties.required ? (
                            <Badge variant="outline" className="text-2xs">
                              required
                            </Badge>
                          ) : null}
                          {properties.hidden ? (
                            <Badge variant="muted" className="text-2xs">
                              hidden
                            </Badge>
                          ) : null}
                          {properties.readOnly ? (
                            <Badge variant="muted" className="text-2xs">
                              view only
                            </Badge>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="p-5">
                  <EmptyState
                    title="No fields detected"
                    hint="Placeholders appear here as soon as you upload a template that contains them."
                  />
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </AppShell>
  );
}
