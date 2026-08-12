import { NextResponse } from "next/server";
import { ensureStorage } from "@/lib/storage";
import { fileTypeOf, ingestTemplate } from "@/lib/templates";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  await ensureStorage();

  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Attach a .docx or .xlsx file." }, { status: 400 });
  }

  const fileType = fileTypeOf(file.name);
  if (!fileType) {
    return NextResponse.json(
      { error: "Only .docx and .xlsx templates are supported." },
      { status: 400 }
    );
  }

  const { template, stats, parsed } = await ingestTemplate({
    groupId: params.groupId,
    name: String(form.get("name") || file.name),
    filename: file.name,
    fileType,
    buffer: Buffer.from(await file.arrayBuffer())
  });

  return NextResponse.json(
    { template, ...stats, warnings: parsed.definition.warnings },
    { status: 201 }
  );
}
