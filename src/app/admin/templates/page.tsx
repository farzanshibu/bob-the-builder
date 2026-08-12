import Link from "next/link";
import { FileSpreadsheet, FileText, GitBranch } from "lucide-react";
import { prisma } from "@/lib/db";
import AppShell from "@/components/shell/AppShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from "@/components/ui/table";
import { EmptyState } from "@/components/ui/misc";
import { parseJson } from "@/lib/variables";
import { parseConditions } from "@/lib/conditions";
import { timeAgo } from "@/lib/utils";
import type { DocxDefinition } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function TemplatesPage() {
  const templates = await prisma.documentTemplate.findMany({
    orderBy: [{ updatedAt: "desc" }],
    include: {
      group: { select: { id: true, name: true } },
      _count: { select: { instances: true } }
    }
  });

  // Show one row per document, preferring whichever version is live.
  const families = new Map<string, (typeof templates)[number][]>();
  templates.forEach((template) => {
    const key = template.familyId || template.id;
    families.set(key, [...(families.get(key) ?? []), template]);
  });

  const rows = Array.from(families.values()).map((versions) => {
    const shown = versions.find((version) => version.isPublished) ?? versions[0];
    const definition = parseJson<DocxDefinition>(shown.definition, {
      kind: "docx",
      html: "",
      tokens: [],
      warnings: []
    });
    return {
      template: shown,
      versionCount: versions.length,
      regions: shown.fileType === "docx" ? parseConditions(shown.conditions).length : 0,
      warnings: definition.kind === "docx" ? definition.warnings.length : 0
    };
  });

  return (
    <AppShell
      crumbs={[{ label: "Templates" }]}
      title="Templates"
      description="Every document across every pack. Open one to edit its wording, fields and conditional regions."
    >
      <Card>
        <CardContent className="p-0">
          {rows.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Document</TableHead>
                  <TableHead>Pack</TableHead>
                  <TableHead>Fields</TableHead>
                  <TableHead>Conditions</TableHead>
                  <TableHead>Updated</TableHead>
                  <TableHead className="pr-5 text-right">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(({ template, versionCount, regions }) => {
                  const Icon = template.fileType === "xlsx" ? FileSpreadsheet : FileText;
                  return (
                    <TableRow key={template.id}>
                      <TableCell className="pl-5">
                        <Link
                          href={`/admin/groups/${template.groupId}/templates/${template.id}`}
                          className="flex items-center gap-2.5 font-medium hover:underline"
                        >
                          <Icon className="size-4 shrink-0 text-muted-foreground" />
                          <span className="truncate">{template.name}</span>
                        </Link>
                        <p className="mono mt-0.5 pl-6 text-2xs text-muted-foreground">
                          v{template.version} of {versionCount}
                        </p>
                      </TableCell>
                      <TableCell>
                        <Link
                          href={`/admin/groups/${template.groupId}`}
                          className="text-muted-foreground hover:underline"
                        >
                          {template.group.name}
                        </Link>
                      </TableCell>
                      <TableCell className="mono text-xs">{template._count.instances}</TableCell>
                      <TableCell>
                        {regions ? (
                          <span className="mono inline-flex items-center gap-1 text-xs">
                            <GitBranch className="size-3 text-muted-foreground" />
                            {regions}
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {timeAgo(template.updatedAt)}
                      </TableCell>
                      <TableCell className="pr-5 text-right">
                        <Badge
                          variant={
                            template.isPublished ? ("positive" as never) : ("muted" as never)
                          }
                        >
                          {template.isPublished ? "Live" : "Draft"}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          ) : (
            <div className="p-5">
              <EmptyState
                icon={<FileText />}
                title="No templates yet"
                hint="Open a pack and upload a Word or Excel file to get started."
                action={
                  <Button asChild>
                    <Link href="/admin/groups">Go to packs</Link>
                  </Button>
                }
              />
            </div>
          )}
        </CardContent>
      </Card>
    </AppShell>
  );
}
