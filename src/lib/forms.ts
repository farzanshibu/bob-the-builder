import { prisma } from "./db";
import { slugifyFieldName } from "./field-names";
import { parseJson } from "./variables";
import type {
  FormDefinition,
  FormSchema,
  VariableProperties,
  VariableType
} from "./types";

/**
 * Standalone forms — the kind that came from no file.
 *
 * A DOCX or XLSX template is parsed into fields; a form is the other way round,
 * the fields are the whole of it. Everything downstream is deliberately
 * unchanged: each field is still a GlobalVariable in the pack's pool with a
 * TemplateVariableInstance binding it to this template, so sharing, aliasing,
 * validation, review, conditions and the witness split all work here without
 * knowing that this kind of template exists.
 */

export interface FormFieldDraft {
  /** Placeholder name. Generated from the label when the caller leaves it out. */
  name?: string;
  label: string;
  type: VariableType;
  properties?: VariableProperties;
}

export const EMPTY_FORM_DEFINITION: FormDefinition = { kind: "form", fields: [], warnings: [] };

export function isFormDefinition(
  definition: { kind?: string } | null | undefined
): definition is FormDefinition {
  return definition?.kind === "form";
}

/** Reads a template's field order, tolerating a row saved before this existed. */
export function formDefinition(raw: string | null | undefined): FormDefinition {
  const parsed = parseJson<FormDefinition>(raw, EMPTY_FORM_DEFINITION);
  return {
    kind: "form",
    fields: Array.isArray(parsed.fields) ? parsed.fields : [],
    warnings: Array.isArray(parsed.warnings) ? parsed.warnings : []
  };
}

/**
 * A name nothing in the pack is using yet. Two fields called "Photo" must not
 * collapse into one shared value just because they were labelled the same.
 */
export async function uniqueFieldName(groupId: string, seed: string): Promise<string> {
  const base = slugifyFieldName(seed) || "field";
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const candidate = attempt === 0 ? base : `${base}_${attempt + 1}`;
    const clash = await prisma.globalVariable.findUnique({
      where: { groupId_name: { groupId, name: candidate } }
    });
    if (!clash) return candidate;
  }
  return `${base}_${Date.now()}`;
}

/**
 * Adds a field to a form: creates the pack variable if the name is new, binds
 * an instance to this template, and appends it to the field order.
 *
 * Reusing an existing name is how a form comes to share an answer with a Word
 * document in the same pack — the candidate types it once. That is the same
 * rule syncTemplateVariables applies to a parsed file.
 */
export async function addFormField(
  templateId: string,
  groupId: string,
  draft: FormFieldDraft
): Promise<{ name: string; variableId: string }> {
  const label = draft.label.trim() || "Untitled field";
  const name = draft.name?.trim()
    ? slugifyFieldName(draft.name)
    : await uniqueFieldName(groupId, label);

  const existing = await prisma.globalVariable.findUnique({
    where: { groupId_name: { groupId, name } }
  });

  const variable =
    existing ??
    (await prisma.globalVariable.create({
      data: {
        groupId,
        name,
        label,
        type: draft.type,
        properties: JSON.stringify(draft.properties ?? {})
      }
    }));

  await prisma.templateVariableInstance.upsert({
    where: {
      templateId_globalVariableId_position: {
        templateId,
        globalVariableId: variable.id,
        position: JSON.stringify({ token: name, occurrence: 1 })
      }
    },
    create: {
      templateId,
      globalVariableId: variable.id,
      position: JSON.stringify({ token: name, occurrence: 1 }),
      overrides: "{}"
    },
    update: {}
  });

  await appendToOrder(templateId, name);
  return { name, variableId: variable.id };
}

/** Puts a new field at the end of the order and into the last section. */
async function appendToOrder(templateId: string, name: string) {
  const template = await prisma.documentTemplate.findUnique({ where: { id: templateId } });
  if (!template) return;

  const definition = formDefinition(template.definition);
  if (definition.fields.includes(name)) return;
  definition.fields.push(name);

  const schema = parseJson<FormSchema>(template.formSchema, { sections: [] });
  if (!schema.sections.length) {
    schema.sections = [{ id: "section_1", title: "Documents", fields: [] }];
  }
  const placed = schema.sections.some((section) => section.fields.includes(name));
  if (!placed) schema.sections[schema.sections.length - 1].fields.push(name);

  await prisma.documentTemplate.update({
    where: { id: templateId },
    data: {
      definition: JSON.stringify(definition),
      formSchema: JSON.stringify(schema)
    }
  });
}

/**
 * Detaches a field from this form. The pack variable itself survives when
 * another document still uses it — removing a question from one form must not
 * silently blank the same answer everywhere else.
 */
export async function removeFormField(templateId: string, groupId: string, name: string) {
  const variable = await prisma.globalVariable.findUnique({
    where: { groupId_name: { groupId, name } }
  });
  if (variable) {
    await prisma.templateVariableInstance.deleteMany({
      where: { templateId, globalVariableId: variable.id }
    });
    const elsewhere = await prisma.templateVariableInstance.count({
      where: { globalVariableId: variable.id }
    });
    if (elsewhere === 0) {
      await prisma.globalVariable.delete({ where: { id: variable.id } });
    }
  }

  const template = await prisma.documentTemplate.findUnique({ where: { id: templateId } });
  if (!template) return;

  const definition = formDefinition(template.definition);
  definition.fields = definition.fields.filter((field) => field !== name);

  const schema = parseJson<FormSchema>(template.formSchema, { sections: [] });
  schema.sections = schema.sections.map((section) => ({
    ...section,
    fields: section.fields.filter((field) => field !== name)
  }));

  await prisma.documentTemplate.update({
    where: { id: templateId },
    data: {
      definition: JSON.stringify(definition),
      formSchema: JSON.stringify(schema)
    }
  });
}

/**
 * Creates an empty form in a pack. It has no storageKey because there is no
 * original file — the row is the document.
 */
export async function createForm(groupId: string, name: string) {
  const sortOrder = await prisma.documentTemplate.count({ where: { groupId } });
  const template = await prisma.documentTemplate.create({
    data: {
      groupId,
      name: name.trim() || "New form",
      fileType: "form",
      storageKey: "",
      version: 1,
      sortOrder,
      isPublished: false,
      familyId: "",
      definition: JSON.stringify(EMPTY_FORM_DEFINITION),
      formSchema: JSON.stringify({ sections: [{ id: "section_1", title: "Documents", fields: [] }] }),
      conditions: "[]"
    }
  });
  return prisma.documentTemplate.update({
    where: { id: template.id },
    data: { familyId: template.id }
  });
}

/* -------------------------------------------------------------------------- */
/* Starters                                                                   */
/* -------------------------------------------------------------------------- */

export interface FormStarter {
  id: string;
  label: string;
  description: string;
  sections: { title: string; description?: string; fields: FormFieldDraft[] }[];
}

const PDF_OR_PHOTO = "application/pdf,image/png,image/jpeg";
const PHOTO_ONLY = "image/png,image/jpeg";

/**
 * Ready-made forms for the collections everybody builds anyway. An admin picks
 * one and edits it — nothing here is fixed, and every field is an ordinary pack
 * field the moment it is created.
 *
 * Front and back are separate fields rather than one multi-file upload on
 * purpose: a reviewer needs to reject a blurred back without also throwing away
 * a perfectly good front.
 */
export const FORM_STARTERS: FormStarter[] = [
  {
    id: "kyc_in",
    label: "Identity & address proof (India)",
    description: "Aadhaar front and back, PAN, and a photograph.",
    sections: [
      {
        title: "Aadhaar",
        description: "Both sides, as a photo or a PDF. Make sure all four corners are visible.",
        fields: [
          {
            label: "Aadhaar number",
            type: "TEXT",
            properties: {
              required: true,
              placeholder: "0000 0000 0000",
              regex: "^[0-9]{4} ?[0-9]{4} ?[0-9]{4}$",
              tooltip: "Twelve digits, as printed on the card."
            }
          },
          {
            label: "Aadhaar — front",
            type: "FILE",
            properties: {
              required: true,
              accept: PDF_OR_PHOTO,
              maxSizeMb: 5,
              tooltip: "The side showing your photograph and Aadhaar number."
            }
          },
          {
            label: "Aadhaar — back",
            type: "FILE",
            properties: {
              required: true,
              accept: PDF_OR_PHOTO,
              maxSizeMb: 5,
              tooltip: "The side showing your address."
            }
          }
        ]
      },
      {
        title: "PAN",
        fields: [
          {
            label: "PAN",
            type: "TEXT",
            properties: {
              required: true,
              placeholder: "ABCDE1234F",
              regex: "^[A-Z]{5}[0-9]{4}[A-Z]$",
              tooltip: "Ten characters, in capitals."
            }
          },
          {
            label: "PAN card",
            type: "FILE",
            properties: { required: true, accept: PDF_OR_PHOTO, maxSizeMb: 5 }
          }
        ]
      },
      {
        title: "Photograph",
        fields: [
          {
            label: "Passport-size photograph",
            type: "FILE",
            properties: {
              required: true,
              accept: PHOTO_ONLY,
              maxSizeMb: 2,
              tooltip: "Plain background, face clearly visible."
            }
          }
        ]
      }
    ]
  },
  {
    id: "passport",
    label: "Passport",
    description: "First and last pages, with number and expiry.",
    sections: [
      {
        title: "Passport",
        description: "The page carrying your photograph, and the page carrying your address.",
        fields: [
          {
            label: "Passport number",
            type: "TEXT",
            properties: { required: true, placeholder: "A1234567" }
          },
          { label: "Date of expiry", type: "DATE", properties: { required: true } },
          {
            label: "Passport — first page",
            type: "FILE",
            properties: { required: true, accept: PDF_OR_PHOTO, maxSizeMb: 5 }
          },
          {
            label: "Passport — last page",
            type: "FILE",
            properties: { required: true, accept: PDF_OR_PHOTO, maxSizeMb: 5 }
          }
        ]
      }
    ]
  },
  {
    id: "education",
    label: "Education & employment proof",
    description: "Degree certificate, relieving letter, and recent payslips.",
    sections: [
      {
        title: "Education",
        fields: [
          { label: "Highest qualification", type: "TEXT", properties: { required: true } },
          {
            label: "Degree certificate",
            type: "FILE",
            properties: { required: true, accept: "application/pdf", maxSizeMb: 10 }
          }
        ]
      },
      {
        title: "Previous employment",
        description: "Leave blank if this is your first job.",
        fields: [
          { label: "Previous employer", type: "TEXT" },
          {
            label: "Relieving letter",
            type: "FILE",
            properties: { accept: "application/pdf", maxSizeMb: 10 }
          },
          {
            label: "Recent payslips",
            type: "FILE",
            properties: {
              accept: "application/pdf",
              multiple: true,
              maxSizeMb: 10,
              tooltip: "The last three months."
            }
          }
        ]
      },
      {
        title: "Bank",
        fields: [
          {
            label: "Cancelled cheque or passbook",
            type: "FILE",
            properties: { required: true, accept: PDF_OR_PHOTO, maxSizeMb: 5 }
          }
        ]
      }
    ]
  },
  {
    id: "blank",
    label: "Empty form",
    description: "One section, no fields. Build it yourself.",
    sections: [{ title: "Documents", fields: [] }]
  }
];

/** Writes a starter's fields into a form, in order, and lays out its sections. */
export async function applyStarter(templateId: string, groupId: string, starterId: string) {
  const starter = FORM_STARTERS.find((entry) => entry.id === starterId);
  if (!starter) throw new Error("Unknown starter");

  const sections: FormSchema["sections"] = [];
  for (const [index, group] of starter.sections.entries()) {
    const names: string[] = [];
    for (const field of group.fields) {
      const { name } = await addFormField(templateId, groupId, field);
      names.push(name);
    }
    sections.push({
      id: `section_${index + 1}`,
      title: group.title,
      description: group.description,
      fields: names
    });
  }

  // addFormField appended each field to whatever section existed at the time;
  // the starter's own grouping is the one that should survive.
  const definition = formDefinition(
    (await prisma.documentTemplate.findUnique({ where: { id: templateId } }))?.definition
  );
  return prisma.documentTemplate.update({
    where: { id: templateId },
    data: {
      definition: JSON.stringify(definition),
      formSchema: JSON.stringify({ sections })
    }
  });
}
