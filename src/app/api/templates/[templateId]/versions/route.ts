import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { ensureStorage } from "@/lib/storage";
import { fileTypeOf, ingestTemplate } from "@/lib/templates";
import { parseJson } from "@/lib/variables";
import type { FormSchema } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Uploads a replacement file as the next draft version of the same document. */
export async function POST(request: Request, props: { params: Promise<{ templateId: string }> }) {
  const params = await props.params;
  await ensureStorage();

  const current = await prisma.documentTemplate.findUnique({ where: { id: params.templateId } });
  if (!current) return NextResponse.json({ error: "Template not found." }, { status: 404 });

  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Attach the replacement file." }, { status: 400 });
  }

  const fileType = fileTypeOf(file.name);
  if (!fileType || fileType !== current.fileType) {
    return NextResponse.json(
      { error: `This document is a ${current.fileType.toUpperCase()}. Upload a .${current.fileType} file.` },
      { status: 400 }
    );
  }

  const { template, stats, parsed } = await ingestTemplate({
    groupId: current.groupId,
    name: String(form.get("name") || current.name),
    filename: file.name,
    fileType,
    buffer: Buffer.from(await file.arrayBuffer()),
    familyId: current.familyId || current.id,
    inheritFormSchema: parseJson<FormSchema>(current.formSchema, { sections: [] }),
    // A rule someone wrote against {{#clause}} survives re-uploading the file.
    inheritConditions: current.conditions
  });

  return NextResponse.json(
    { template, ...stats, warnings: parsed.definition.warnings },
    { status: 201 }
  );
}
