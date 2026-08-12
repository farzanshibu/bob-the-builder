import { notFound } from "next/navigation";
import Link from "next/link";
import { Link2 } from "lucide-react";
import { prisma } from "@/lib/db";
import AppShell from "@/components/shell/AppShell";
import PrefillPanel from "@/components/setup/PrefillPanel";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { readPrefillConfig } from "@/lib/prefill";
import { parseJson } from "@/lib/variables";
import { geminiConfigured } from "@/lib/vertex";
import type { VariableProperties } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * One document's own prefill endpoint.
 *
 * The pack's source is the default and covers most packs whole. This exists for
 * the case that turns up as soon as a pack spans two teams: the offer letter is
 * answered by the ATS and the bank mandate by payroll, and there is no single
 * URL that knows both. Setting one here overrides the pack's for the fields
 * this document uses, and changes nothing about the rest.
 */
export default async function TemplatePrefillPage(props: {
  params: Promise<{ groupId: string; templateId: string }>;
}) {
  const params = await props.params;

  const template = await prisma.documentTemplate.findUnique({
    where: { id: params.templateId },
    include: {
      group: { select: { id: true, name: true } },
      instances: { include: { variable: true } }
    }
  });
  if (!template || template.groupId !== params.groupId) notFound();

  const own = await readPrefillConfig(params.groupId, params.templateId);
  const inherited = await readPrefillConfig(params.groupId);

  // One row per field this document prints, with the path it is currently
  // filled from. Duplicated placeholders collapse, as they do everywhere else.
  const seen = new Map<string, (typeof template.instances)[number]["variable"]>();
  template.instances.forEach(({ variable }) => {
    if (!seen.has(variable.name)) seen.set(variable.name, variable);
  });

  const mapping: Record<string, string> = {};
  seen.forEach((variable) => {
    const path = parseJson<VariableProperties>(variable.properties, {}).prefillPath;
    if (path) mapping[variable.name] = path;
  });

  return (
    <AppShell
      crumbs={[
        { label: "Packs", href: "/admin/groups" },
        { label: template.group.name, href: `/admin/groups/${params.groupId}` },
        {
          label: template.name,
          href: `/admin/groups/${params.groupId}/templates/${params.templateId}`
        },
        { label: "Prefill" }
      ]}
      title={`Prefill ${template.name}`}
      description="Where this document's answers are fetched from before the candidate sees them."
    >
      <div className="max-w-3xl">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Link2 className="size-4" />
              This document's endpoint
            </CardTitle>
            <CardDescription>
              {own ? (
                <>
                  This document is answered by its own API rather than the pack's. Remove it below
                  to go back to inheriting.
                </>
              ) : inherited ? (
                <>
                  This document currently inherits the pack's endpoint —{" "}
                  <span className="mono">{inherited.urlTemplate}</span>. Give it one of its own only
                  if a different system answers for it.{" "}
                  <Link
                    href={`/admin/groups/${params.groupId}/setup`}
                    className="font-medium text-foreground underline underline-offset-2"
                  >
                    Edit the pack's instead
                  </Link>
                  .
                </>
              ) : (
                <>
                  Neither this document nor its pack has an endpoint yet. One set here answers for
                  this document alone.
                </>
              )}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <PrefillPanel
              groupId={params.groupId}
              lockedScope={params.templateId}
              scopes={[
                { templateId: params.templateId, label: template.name, configured: Boolean(own) }
              ]}
              variables={Array.from(seen.values()).map((variable) => ({
                id: variable.id,
                name: variable.name,
                label: variable.label,
                type: variable.type,
                templateIds: [params.templateId]
              }))}
              initial={own}
              initialMapping={mapping}
              modelReady={geminiConfigured()}
            />
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
