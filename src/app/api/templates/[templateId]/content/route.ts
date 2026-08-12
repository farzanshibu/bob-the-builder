import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { putFile } from "@/lib/storage";
import { htmlToDocx } from "@/lib/html-to-docx";
import { buildDocxDefinition } from "@/lib/docx";
import { syncTemplateVariables } from "@/lib/variables";
import {
  parseConditions,
  reconcileConditions,
  repeatBlockNames,
  type ConditionRule
} from "@/lib/conditions";

/**
 * Saves the editor's document back to a real .docx.
 *
 * The HTML becomes a Word file, that file is stored as the template's binary,
 * and it is then re-parsed by the same code path an upload goes through. Saving
 * therefore cannot drift from uploading: whatever the editor writes has to
 * survive a full round trip before it is committed.
 */
export async function PUT(request: Request, props: { params: Promise<{ templateId: string }> }) {
  const params = await props.params;
  const template = await prisma.documentTemplate.findUnique({
    where: { id: params.templateId }
  });
  if (!template) {
    return NextResponse.json({ error: "This template no longer exists." }, { status: 404 });
  }
  if (template.fileType !== "docx") {
    return NextResponse.json(
      { error: "Only Word documents can be edited here. Spreadsheets use the form builder." },
      { status: 400 }
    );
  }

  const body = (await request.json()) as {
    html?: string;
    conditions?: ConditionRule[];
  };
  if (typeof body.html !== "string") {
    return NextResponse.json({ error: "No document content was sent." }, { status: 400 });
  }

  let buffer: Buffer;
  try {
    buffer = htmlToDocx(body.html);
  } catch (error) {
    return NextResponse.json(
      { error: `The document could not be written: ${(error as Error).message}` },
      { status: 422 }
    );
  }

  const definition = await buildDocxDefinition(buffer);

  // Rules the admin edited win; regions that no longer exist in the document
  // drop out, and regions that just appeared get the default rule.
  const submitted = Array.isArray(body.conditions) ? body.conditions : parseConditions(template.conditions);
  const conditions = reconcileConditions(submitted, definition.blocks ?? []);

  const storageKey = await putFile(
    `uploads/${template.groupId}`,
    template.name.endsWith(".docx") ? template.name : `${template.name}.docx`,
    buffer
  );

  const updated = await prisma.documentTemplate.update({
    where: { id: template.id },
    data: {
      storageKey,
      definition: JSON.stringify(definition),
      conditions: JSON.stringify(conditions)
    }
  });

  const stats = await syncTemplateVariables(template.id, template.groupId, definition, {
    repeatBlocks: repeatBlockNames(conditions)
  });

  return NextResponse.json({
    template: { id: updated.id, updatedAt: updated.updatedAt },
    definition,
    conditions,
    stats
  });
}
