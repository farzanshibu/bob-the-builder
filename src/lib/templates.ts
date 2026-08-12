import { prisma } from "./db";
import { putFile } from "./storage";
import { buildDocxDefinition } from "./docx";
import { buildXlsxDefinition, defaultFormSchema } from "./xlsx";
import { syncTemplateVariables } from "./variables";
import { parseConditions, reconcileConditions, repeatBlockNames } from "./conditions";
import type { FormSchema, TemplateDefinition } from "./types";

export function fileTypeOf(filename: string): "docx" | "xlsx" | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".docx")) return "docx";
  if (lower.endsWith(".xlsx")) return "xlsx";
  return null;
}

export async function parseTemplate(
  buffer: Buffer,
  fileType: "docx" | "xlsx"
): Promise<{ definition: TemplateDefinition; formSchema: FormSchema }> {
  if (fileType === "docx") {
    return { definition: await buildDocxDefinition(buffer), formSchema: { sections: [] } };
  }
  const definition = await buildXlsxDefinition(buffer);
  return { definition, formSchema: defaultFormSchema(definition) };
}

export interface IngestOptions {
  groupId: string;
  name: string;
  filename: string;
  buffer: Buffer;
  fileType: "docx" | "xlsx";
  /** Adds a new version to an existing document instead of starting a new one. */
  familyId?: string;
  publish?: boolean;
  /** Carries the form layout forward from the version being replaced. */
  inheritFormSchema?: FormSchema;
  /** Carries edited condition rules forward from the version being replaced. */
  inheritConditions?: string;
}

/**
 * Stores the original file, parses it, links its placeholders to the group's
 * variable pool, and returns the new template row.
 *
 * A new version starts as a draft: the published version keeps serving
 * candidates until someone publishes the replacement.
 */
export async function ingestTemplate(options: IngestOptions) {
  const storageKey = await putFile(`uploads/${options.groupId}`, options.filename, options.buffer);
  const parsed = await parseTemplate(options.buffer, options.fileType);

  // Keep the admin's section layout when only the spreadsheet changed.
  let formSchema = parsed.formSchema;
  if (options.inheritFormSchema?.sections.length && options.fileType === "xlsx") {
    const known = new Set(parsed.formSchema.sections.flatMap((section) => section.fields));
    const kept = options.inheritFormSchema.sections
      .map((section) => ({ ...section, fields: section.fields.filter((name) => known.has(name)) }))
      .filter((section) => section.fields.length > 0);
    const placed = new Set(kept.flatMap((section) => section.fields));
    const added = Array.from(known).filter((name) => !placed.has(name));
    formSchema = {
      sections: added.length
        ? [...kept, { id: `section_new_${Date.now()}`, title: "New fields", fields: added }]
        : kept,
      // The admin chose how this pack is asked; a new spreadsheet revision is
      // not a reason to put them back at the default.
      wizard: options.inheritFormSchema.wizard ?? parsed.formSchema.wizard
    };
  }

  // A rule an admin wrote survives a re-upload as long as the region is still
  // in the file; regions that vanished drop out, new ones start with the
  // default "when the flag is ticked" rule.
  const conditions =
    parsed.definition.kind === "docx"
      ? reconcileConditions(
          parseConditions(options.inheritConditions),
          parsed.definition.blocks ?? []
        )
      : [];

  const latest = options.familyId
    ? await prisma.documentTemplate.findFirst({
        where: { familyId: options.familyId },
        orderBy: { version: "desc" }
      })
    : null;

  const version = latest ? latest.version + 1 : 1;
  const sortOrder = latest
    ? latest.sortOrder
    : await prisma.documentTemplate.count({ where: { groupId: options.groupId } });

  const template = await prisma.documentTemplate.create({
    data: {
      groupId: options.groupId,
      name: options.name,
      fileType: options.fileType,
      storageKey,
      version,
      sortOrder,
      isPublished: false,
      familyId: options.familyId ?? "",
      definition: JSON.stringify(parsed.definition),
      formSchema: JSON.stringify(formSchema),
      conditions: JSON.stringify(conditions)
    }
  });

  if (!options.familyId) {
    await prisma.documentTemplate.update({
      where: { id: template.id },
      data: { familyId: template.id }
    });
  }

  // A region marked as a repeat in the previous version stays one, so replacing
  // the file does not quietly turn a list back into a tick box.
  const stats = await syncTemplateVariables(template.id, options.groupId, parsed.definition, {
    repeatBlocks: repeatBlockNames(conditions)
  });
  if (options.publish) await publishTemplate(template.id);

  return { template: { ...template, familyId: options.familyId ?? template.id }, stats, parsed };
}

/** Publishing a version retires whichever version of the same document was live. */
export async function publishTemplate(templateId: string) {
  const template = await prisma.documentTemplate.findUnique({ where: { id: templateId } });
  if (!template) throw new Error("Template not found");

  await prisma.documentTemplate.updateMany({
    where: { familyId: template.familyId, id: { not: templateId } },
    data: { isPublished: false }
  });

  return prisma.documentTemplate.update({
    where: { id: templateId },
    data: { isPublished: true }
  });
}
