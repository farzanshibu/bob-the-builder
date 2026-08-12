import Link from "next/link";
import { FileStack, Plus } from "lucide-react";
import { prisma } from "@/lib/db";
import AppShell from "@/components/shell/AppShell";
import NewGroupForm from "@/components/NewGroupForm";
import GroupFilters from "@/components/GroupFilters";
import { GroupStatusBadge } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/misc";
import { timeAgo } from "@/lib/utils";
import { describeMetadata, findBusinessUnit, findRegion, readMetadata } from "@/lib/taxonomy";

export const dynamic = "force-dynamic";

export default async function GroupsPage(props: {
  searchParams: Promise<{ region?: string; businessUnit?: string }>;
}) {
  const searchParams = await props.searchParams;

  // Only filter on a value the taxonomy still recognises — a stale query string
  // should show everything rather than an empty page with no explanation.
  const region = findRegion(searchParams.region)?.id;
  const businessUnit = findBusinessUnit(searchParams.businessUnit)?.id;

  const groups = await prisma.documentGroup.findMany({
    where: {
      ...(region ? { region } : {}),
      ...(businessUnit ? { businessUnit } : {})
    },
    orderBy: { updatedAt: "desc" },
    include: { _count: { select: { templates: true, variables: true, submissions: true } } }
  });
  const filtered = Boolean(region || businessUnit);

  return (
    <AppShell
      crumbs={[{ label: "Packs" }]}
      title="Document packs"
      description="A pack is a set of documents filled together. Fields with the same name are shared across every template in it, so a candidate types each value once."
    >
      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <FileStack className="size-4" />
              All packs
            </CardTitle>
            <CardDescription>
              {groups.length} {filtered ? "matching" : "total"}
            </CardDescription>
            <div className="pt-3">
              <GroupFilters region={region ?? null} businessUnit={businessUnit ?? null} />
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {groups.length ? (
              <ul className="divide-y border-t">
                {groups.map((group) => {
                  const chips = describeMetadata(readMetadata(group));
                  return (
                    <li
                      key={group.id}
                      className="flex flex-wrap items-center gap-3 px-5 py-4 transition-colors hover:bg-muted/40"
                    >
                      <div className="min-w-0 flex-1">
                        <Link
                          href={`/admin/groups/${group.id}`}
                          className="text-sm font-medium hover:underline"
                        >
                          {group.name}
                        </Link>
                        {group.description ? (
                          <p className="mt-0.5 truncate text-xs text-muted-foreground">
                            {group.description}
                          </p>
                        ) : null}
                        {chips.length ? (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {chips.map((chip) => (
                              <Badge
                                key={chip.key}
                                variant="muted"
                                className="text-2xs font-normal"
                                title={chip.label}
                              >
                                {chip.value}
                              </Badge>
                            ))}
                          </div>
                        ) : null}
                        <p className="mono mt-1 text-2xs text-muted-foreground">
                          {group._count.templates} document
                          {group._count.templates === 1 ? "" : "s"} · {group._count.variables} field
                          {group._count.variables === 1 ? "" : "s"} · {group._count.submissions}{" "}
                          submission{group._count.submissions === 1 ? "" : "s"} · updated{" "}
                          {timeAgo(group.updatedAt)}
                        </p>
                      </div>
                      <GroupStatusBadge status={group.status} />
                      <Button variant="outline" size="sm" asChild>
                        <Link href={`/admin/groups/${group.id}`}>Open</Link>
                      </Button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="p-5">
                <EmptyState
                  icon={<FileStack />}
                  title={filtered ? "No packs match that filter" : "No packs yet"}
                  hint={
                    filtered
                      ? "Clear the region or business unit above to see the rest."
                      : "Create one on the right, then upload the Word and Excel templates that belong in it."
                  }
                />
              </div>
            )}
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Plus className="size-4" />
                New pack
              </CardTitle>
            </CardHeader>
            <CardContent>
              <NewGroupForm />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">How a pack flows</CardTitle>
              <CardDescription>Four steps, in order.</CardDescription>
            </CardHeader>
            <CardContent>
              <ol className="space-y-3">
                {[
                  "Upload templates with {{field}} placeholders.",
                  "Set each field's type, rules and visibility.",
                  "Publish, then send a fill link to the candidate.",
                  "Review field by field, approve, download the pack."
                ].map((step, index) => (
                  <li key={index} className="flex gap-3">
                    <span className="mono flex size-5 shrink-0 items-center justify-center rounded-full border text-2xs font-semibold">
                      {index + 1}
                    </span>
                    <span className="text-xs leading-relaxed text-muted-foreground">{step}</span>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </div>
      </div>
    </AppShell>
  );
}
