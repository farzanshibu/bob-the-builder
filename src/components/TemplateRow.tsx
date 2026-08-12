"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  ClipboardList,
  FileSpreadsheet,
  FileText,
  Link2,
  MoreHorizontal,
  Pencil,
  Tags,
  Trash2
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu";
import TemplateMetadataDialog from "@/components/TemplateMetadataDialog";
import { METADATA_KEYS, type Metadata } from "@/lib/taxonomy";

export interface TemplateRowData {
  id: string;
  name: string;
  fileType: string;
  version: number;
  versionCount: number;
  hasDraft: boolean;
  isPublished: boolean;
  placeholders: number;
  regions?: number;
  /** This document's own overrides. Null in every field means "inherit". */
  metadata: Metadata;
}

export default function TemplateRow({
  groupId,
  template,
  inherited
}: {
  groupId: string;
  template: TemplateRowData;
  /** The pack's classification, which this document inherits. */
  inherited: Metadata;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [classifying, setClassifying] = useState(false);
  const isForm = template.fileType === "form";
  const Icon = isForm ? ClipboardList : template.fileType === "xlsx" ? FileSpreadsheet : FileText;
  const overrides = METADATA_KEYS.filter((key) => template.metadata[key] !== null).length;

  async function togglePublish() {
    setBusy(true);
    await fetch(`/api/templates/${template.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isPublished: !template.isPublished })
    });
    setBusy(false);
    router.refresh();
  }

  async function remove() {
    if (!window.confirm(`Remove ${template.name} from this pack? Submissions keep their copies.`)) {
      return;
    }
    setBusy(true);
    await fetch(`/api/templates/${template.id}`, { method: "DELETE" });
    setBusy(false);
    router.refresh();
  }

  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/40">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-background">
        <Icon className="size-4 text-muted-foreground" />
      </span>

      <div className="min-w-0 flex-1">
        <Link
          href={`/admin/groups/${groupId}/templates/${template.id}`}
          className="truncate text-sm font-medium hover:underline"
        >
          {template.name}
        </Link>
        <p className="mono mt-0.5 truncate text-2xs text-muted-foreground">
          {/* A form has no file behind it, so it has no versions to count and
              its fields are questions rather than placeholders in a page. */}
          {isForm
            ? `Form · ${template.placeholders} question${template.placeholders === 1 ? "" : "s"}`
            : `v${template.version} of ${template.versionCount} · ${template.placeholders} placeholder${
                template.placeholders === 1 ? "" : "s"
              }`}
          {template.regions ? ` · ${template.regions} conditional` : ""}
        </p>
      </div>

      {overrides ? (
        <Badge variant="outline" className="shrink-0 gap-1">
          <Tags className="size-3" />
          {overrides} override{overrides === 1 ? "" : "s"}
        </Badge>
      ) : null}
      {template.hasDraft ? (
        <Badge variant="attention" className="shrink-0">
          Newer draft
        </Badge>
      ) : null}
      <Badge
        variant={template.isPublished ? ("positive" as never) : ("muted" as never)}
        className="shrink-0"
      >
        {template.isPublished ? "Live" : "Draft"}
      </Badge>

      <Button variant="outline" size="sm" asChild>
        <Link href={`/admin/groups/${groupId}/templates/${template.id}`}>
          <Pencil className="size-3.5" />
          Open
        </Link>
      </Button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" disabled={busy} aria-label="More actions">
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={togglePublish}>
            {template.isPublished ? "Take offline" : "Make live"}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setClassifying(true)}>
            <Tags className="size-3.5" />
            Classification…
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href={`/admin/groups/${groupId}/templates/${template.id}/prefill`}>
              <Link2 className="size-3.5" />
              Prefill source…
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={remove} className="text-critical focus:text-critical">
            <Trash2 className="size-3.5" />
            Remove
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {classifying ? (
        <TemplateMetadataDialog
          templateId={template.id}
          templateName={template.name}
          initial={template.metadata}
          inherited={inherited}
          open={classifying}
          onOpenChange={setClassifying}
        />
      ) : null}
    </li>
  );
}
