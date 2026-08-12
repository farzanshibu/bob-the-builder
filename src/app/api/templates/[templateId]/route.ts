import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { deleteFile } from "@/lib/storage";
import { publishTemplate } from "@/lib/templates";
import { METADATA_KEYS, normalizeMetadata, readMetadata } from "@/lib/taxonomy";

export async function PATCH(request: Request, props: { params: Promise<{ templateId: string }> }) {
  const params = await props.params;
  const body = await request.json();

  if (body.isPublished === true) {
    const published = await publishTemplate(params.templateId);
    return NextResponse.json(published);
  }

  const data: Record<string, unknown> = {};
  if (typeof body.name === "string") data.name = body.name;
  if (body.isPublished === false) data.isPublished = false;
  if (typeof body.sortOrder === "number") data.sortOrder = body.sortOrder;
  if (body.formSchema) data.formSchema = JSON.stringify(body.formSchema);

  let dropped: string[] = [];
  if (body.metadata && typeof body.metadata === "object") {
    // A document only ever overrides, so its values are checked against what it
    // inherits: overriding the sub business unit alone is legitimate as long as
    // the unit it belongs to is the one the pack already carries.
    const existing = await prisma.documentTemplate.findUnique({
      where: { id: params.templateId },
      select: {
        group: {
          select: {
            region: true,
            businessUnit: true,
            subBusinessUnit: true,
            jobDataId: true,
            atsId: true,
            atsStatus: true,
            atsSubStatus: true
          }
        }
      }
    });
    if (!existing) return NextResponse.json({ error: "Template not found." }, { status: 404 });

    const result = normalizeMetadata(body.metadata, { inherited: readMetadata(existing.group) });
    METADATA_KEYS.forEach((key) => {
      data[key] = result.metadata[key];
    });
    dropped = result.dropped;
  }

  const template = await prisma.documentTemplate.update({
    where: { id: params.templateId },
    data
  });
  return NextResponse.json({ ...template, dropped });
}

export async function DELETE(_request: Request, props: { params: Promise<{ templateId: string }> }) {
  const params = await props.params;
  const template = await prisma.documentTemplate.findUnique({ where: { id: params.templateId } });
  if (!template) return NextResponse.json({ error: "Template not found." }, { status: 404 });

  const siblings = await prisma.documentTemplate.count({
    where: { familyId: template.familyId, id: { not: template.id } }
  });
  if (template.isPublished && siblings > 0) {
    return NextResponse.json(
      { error: "Publish another version before removing the live one." },
      { status: 409 }
    );
  }

  await prisma.documentTemplate.delete({ where: { id: params.templateId } });
  await deleteFile(template.storageKey).catch(() => undefined);
  return NextResponse.json({ ok: true });
}
