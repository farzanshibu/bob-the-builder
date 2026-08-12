import { prisma } from "../db";
import { currentUser } from "../auth";
import { ensureStorage } from "../storage";
import { htmlToDocx } from "../html-to-docx";
import { ingestTemplate, publishTemplate } from "../templates";
import { addFormField, createForm } from "../forms";
import { parseJson } from "../variables";
import { isValidFieldName, slugifyFieldName } from "../field-names";
import { isMetadataPlaceholder } from "../taxonomy";
import type { FormSchema, VariableProperties } from "../types";
import type { BuildResult, PackPlan, PlannedDocument, PlannedField } from "./types";

/**
 * Turning an approved plan into a real pack.
 *
 * Every row written here is written through the path a person's own clicks
 * take: ingestTemplate for a Word file, createForm and addFormField for a form,
 * publishTemplate to put a document live. Nothing is inserted behind those
 * functions and nothing on a row records that an agent was involved, so the
 * editor, the candidate's page, review, conditions, aliasing and generation all
 * meet a pack they already know how to work with. The only trace of the
 * conversation is on the BuildSession it came from.
 *
 * The plan is a proposal, not a promise. A letter whose prose will not convert
 * must not take the rest of the pack down with it, so failures are collected
 * and returned rather than thrown — what got built is still worth having.
 */

export interface MaterialiseOptions {
  /** Who the pack belongs to. Falls back to whoever is signed in. */
  ownerId?: string;
}

export async function materialisePlan(
  plan: PackPlan,
  options: MaterialiseOptions = {}
): Promise<BuildResult> {
  const ownerId = options.ownerId ?? (await currentUser())?.id;
  if (!ownerId) throw new Error("A pack needs an owner, and nobody is signed in.");

  await ensureStorage();

  // A built pack starts as a draft like any other, because somebody still has
  // to read what the agent wrote before candidates are invited into it.
  const group = await prisma.documentGroup.create({
    data: {
      name: plan.name.trim() || "Untitled pack",
      description: plan.description?.trim() || null,
      ownerId
    }
  });

  const documents: BuildResult["documents"] = [];
  const warnings: string[] = [];
  const takenNames = new Set<string>();
  const described: PlannedField[] = [];

  // Strictly one at a time: both ingestTemplate and createForm take their
  // sortOrder from how many documents the pack already has, which is what keeps
  // the pack in the order the plan proposed it.
  for (const planned of plan.documents) {
    const name = uniqueDocumentName(takenNames, planned.name);
    try {
      const built =
        planned.kind === "form"
          ? await buildForm(group.id, planned, name)
          : await buildDocx(group.id, planned, name);

      documents.push({ templateId: built.templateId, name, kind: planned.kind, fields: built.fields });
      warnings.push(...built.warnings.map((warning) => `${name}: ${warning}`));
      described.push(...planned.fields);
    } catch (error) {
      warnings.push(`${name} could not be built: ${(error as Error).message}`);
    }
  }

  // Left until every document is in, so a field two documents share is typed
  // once against the single variable they both ended up pointing at.
  warnings.push(...(await applyPlannedTyping(group.id, described)));

  return { groupId: group.id, documents, warnings };
}

interface BuiltDocument {
  templateId: string;
  /** Distinct pack variables this document asks for. */
  fields: number;
  warnings: string[];
}

/**
 * A planned letter becomes a Word file the way the editor's save does: the
 * prose goes through htmlToDocx and the binary is ingested like an upload.
 *
 * That is deliberate rather than roundabout. The `{{placeholders}}` the agent
 * wrote into the prose are found by the ordinary docx parser, which is what
 * creates the pack's variables and binds an instance per occurrence — so the
 * letter is templated by the same code that templates a file somebody dragged
 * in, and a placeholder the agent mentioned but never used simply never exists.
 */
async function buildDocx(
  groupId: string,
  planned: PlannedDocument,
  name: string
): Promise<BuiltDocument> {
  const html = planned.html?.trim();
  if (!html) throw new Error("the plan proposed a Word document with no prose in it");

  const { template, stats, parsed } = await ingestTemplate({
    groupId,
    name,
    filename: `${slugifyFieldName(name) || "document"}.docx`,
    buffer: htmlToDocx(html),
    fileType: "docx",
    publish: true
  });

  return { templateId: template.id, fields: stats.variableCount, warnings: parsed.definition.warnings };
}

/**
 * A planned form is built field by field, because there is no file to parse —
 * the fields are the whole of it. addFormField reuses a pack variable whose
 * name already exists, which is how a form comes to ask for the same answer a
 * letter prints without asking for it twice.
 */
async function buildForm(
  groupId: string,
  planned: PlannedDocument,
  name: string
): Promise<BuiltDocument> {
  const template = await createForm(groupId, name);
  const actualNames = new Map<string, string>();

  for (const field of planned.fields) {
    const wanted = slugifyFieldName(field.name ?? "");
    const added = await addFormField(template.id, groupId, {
      // A name that cannot be spelled as a placeholder is left to addFormField,
      // which derives an unused one from the label rather than refusing.
      name: isValidFieldName(wanted) ? wanted : undefined,
      label: field.label,
      type: field.type,
      properties: field.properties
    });
    actualNames.set(field.name, added.name);
  }

  await layOutSections(template.id, planned, actualNames);
  await publishTemplate(template.id);

  return { templateId: template.id, fields: new Set(actualNames.values()).size, warnings: [] };
}

/**
 * Writes the plan's headings over the single "Documents" section a new form
 * starts with, exactly as applyStarter does for a starter — addFormField placed
 * each field as it went, and the grouping the plan proposed is the one that
 * should survive.
 */
async function layOutSections(
  templateId: string,
  planned: PlannedDocument,
  actualNames: Map<string, string>
) {
  if (!planned.sections?.length) return;

  const placed = new Set<string>();
  const sections: FormSchema["sections"] = planned.sections.map((section, index) => {
    const fields: string[] = [];
    for (const field of section.fields) {
      const actual = actualNames.get(field);
      // One question belongs in one place on the page, so a field the plan
      // listed under two headings is asked under the first of them.
      if (!actual || placed.has(actual)) continue;
      placed.add(actual);
      fields.push(actual);
    }
    return {
      id: `section_${index + 1}`,
      title: section.title.trim() || `Section ${index + 1}`,
      description: section.description,
      fields
    };
  });

  // A field the plan forgot to place still has to be askable — dropping it from
  // every section would leave a question nobody is ever shown.
  const stranded = Array.from(new Set(actualNames.values())).filter((name) => !placed.has(name));
  if (stranded.length) sections[sections.length - 1].fields.push(...stranded);

  await prisma.documentTemplate.update({
    where: { id: templateId },
    data: { formSchema: JSON.stringify({ sections }) }
  });
}

/**
 * Puts the plan's reading of each field onto the variable the pack ended up
 * with, and returns whatever could not be applied.
 *
 * The parser guesses a field entirely from its name — `{{joining_date}}` is a
 * date because it is spelled like one, and `{{ctc}}` is a number for the same
 * reason. The agent knows what the field is actually for, which is the whole
 * value of its typing, so its label, type, requiredness and validation are
 * written over that guess once the variables exist.
 */
async function applyPlannedTyping(groupId: string, fields: PlannedField[]): Promise<string[]> {
  const warnings: string[] = [];

  for (const field of fields) {
    const variable = await findVariable(groupId, field.name);
    if (!variable) {
      warnings.push(`No document in the pack asks for ${field.name}, so it was not created.`);
      continue;
    }

    // Reserved placeholders are answered by the pack's own classification.
    // Typing one as a question would put it back in front of the candidate and
    // stop it resolving at assembly time.
    if (isMetadataPlaceholder(variable.name)) continue;

    const properties = parseJson<VariableProperties>(variable.properties, {});
    await prisma.globalVariable.update({
      where: { id: variable.id },
      data: {
        label: field.label.trim() || variable.label,
        type: field.type,
        properties: JSON.stringify({
          ...properties,
          ...(field.properties ?? {}),
          required: field.required,
          // A field typed HIDDEN is one nobody is asked, so the flag the
          // candidate's form reads has to follow the type it was given.
          hidden: field.properties?.hidden ?? field.type === "HIDDEN"
        })
      }
    });
  }

  return warnings;
}

/**
 * The variable a planned field ended up as. A plan that named a field the way a
 * person would rather than the way a placeholder must be spelled still finds
 * its variable, because that is the name the form path gave it.
 */
async function findVariable(groupId: string, name: string) {
  const exact = await prisma.globalVariable.findUnique({
    where: { groupId_name: { groupId, name } }
  });
  if (exact) return exact;

  const slug = slugifyFieldName(name);
  if (!slug || slug === name) return null;
  return prisma.globalVariable.findUnique({ where: { groupId_name: { groupId, name: slug } } });
}

/**
 * Two documents proposed under the same name are still two documents. The pack
 * page lists them by name and nothing else, so they are told apart here rather
 * than left for whoever opens the pack to guess between.
 */
function uniqueDocumentName(taken: Set<string>, name: string): string {
  const base = name.trim() || "Untitled document";
  let candidate = base;
  for (let suffix = 2; taken.has(candidate); suffix += 1) candidate = `${base} (${suffix})`;
  taken.add(candidate);
  return candidate;
}
