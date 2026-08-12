import { prisma } from "./db";
import type {
  FieldModel,
  InstanceOverrides,
  Signer,
  TemplateDefinition,
  VariableProperties,
  VariableType
} from "./types";
import { suppressedAcrossDocuments, type SuppressionDocument } from "./conditions";
import { humanizeName, inferType } from "./field-names";
import { namesInCell } from "./xlsx";
import { applyMirrors, mirrorState } from "./mirror";
import {
  METADATA_LABELS,
  METADATA_PLACEHOLDERS,
  effectiveMetadata,
  isMetadataPlaceholder,
  metadataPlaceholderValues
} from "./taxonomy";

// Naming lives in field-names.ts so the editor can import it without dragging
// Prisma into the browser bundle. Re-exported here because every server caller
// already reaches for it through this module.
export { humanizeName, inferType } from "./field-names";

export function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

/** Every placeholder name in a parsed template, in document order. */
export function namesFromDefinition(definition: TemplateDefinition): string[] {
  if (definition.kind === "docx") {
    return definition.tokens.map((token) => token.name);
  }
  // A standalone form was never parsed from anything — its fields are its own
  // record, kept in the order they were added.
  if (definition.kind === "form") return definition.fields;

  const names: string[] = [];
  definition.cells.forEach((cell) => names.push(...namesInCell(cell.raw)));
  return names;
}

export interface SyncOptions {
  /**
   * Regions the admin marked as repeats. They use the same `{{#name}}` syntax
   * as a condition, so the file cannot tell us — the intent lives in the
   * template's condition rules and is handed down from the caller.
   */
  repeatBlocks?: string[];
}

/**
 * Auto-matching from PRD 3.4: identical names inside a group collapse into a
 * single global variable, and each placeholder becomes an instance pointing at it.
 */
export async function syncTemplateVariables(
  templateId: string,
  groupId: string,
  definition: TemplateDefinition,
  options: SyncOptions = {}
) {
  const names = namesFromDefinition(definition);
  const seen = new Map<string, number>();
  const positions: { name: string; position: string }[] = [];

  if (definition.kind === "docx") {
    definition.tokens.forEach((token) => {
      positions.push({
        name: token.name,
        position: JSON.stringify({ token: token.name, occurrence: token.occurrence })
      });
    });
  } else if (definition.kind === "form") {
    // Forms bind their own instances as fields are added, in src/lib/forms.ts.
    // Reaching here means a caller re-synced one; rebuilding the same one
    // instance per field keeps that harmless rather than wiping the form.
    definition.fields.forEach((name) => {
      positions.push({ name, position: JSON.stringify({ token: name, occurrence: 1 }) });
    });
  } else {
    definition.cells.forEach((cell) => {
      namesInCell(cell.raw).forEach((name) => {
        const occurrence = (seen.get(name) ?? 0) + 1;
        seen.set(name, occurrence);
        positions.push({
          name,
          position: JSON.stringify({
            token: name,
            occurrence,
            sheet: cell.sheet,
            cell: cell.cell
          })
        });
      });
    });
  }

  // Every `{{#region}}` gets a checkbox of the same name, which is what
  // docxtemplater already means by the tag. An admin can later point the
  // region's rule at a different field, but the flag always exists.
  //
  // A repeat is the exception. Its tag names a collection, not a question, so
  // asking a candidate to tick "Previous employers" would be nonsense — the
  // region's rule prints it unconditionally instead.
  const repeats = new Set(options.repeatBlocks ?? []);
  const blockNames =
    definition.kind === "docx"
      ? (definition.blocks ?? [])
          .map((block) => block.name)
          .filter((name) => !repeats.has(name))
      : [];
  blockNames.forEach((name, index) => {
    positions.push({
      name,
      position: JSON.stringify({ token: name, occurrence: 1, blockIndex: index, isBlock: true })
    });
  });

  const unique = Array.from(new Set([...names, ...blockNames]));
  const blockSet = new Set(blockNames);
  const idByName = new Map<string, string>();

  for (const name of unique) {
    const existing = await prisma.globalVariable.findUnique({
      where: { groupId_name: { groupId, name } }
    });
    if (existing) {
      idByName.set(name, existing.id);
      continue;
    }
    // `{{region}}`, `{{ats_id}}` and their siblings are answered by the pack's
    // own classification, so they are created switched off: never shown to a
    // candidate, never required, resolved at assembly time from the document's
    // effective metadata.
    const reserved = isMetadataPlaceholder(name);
    const type = reserved ? "HIDDEN" : blockSet.has(name) ? "CHECKBOX" : inferType(name);
    const properties: VariableProperties = reserved
      ? { required: false, hidden: true, readOnly: true, systemParam: name }
      : {
          required: type !== "HIDDEN" && type !== "CHECKBOX",
          hidden: type === "HIDDEN"
        };
    const created = await prisma.globalVariable.create({
      data: {
        groupId,
        name,
        label: reserved ? METADATA_LABELS[METADATA_PLACEHOLDERS[name].key] : humanizeName(name),
        type,
        properties: JSON.stringify(properties)
      }
    });
    idByName.set(name, created.id);
  }

  await prisma.templateVariableInstance.deleteMany({ where: { templateId } });
  for (const entry of positions) {
    const globalVariableId = idByName.get(entry.name);
    if (!globalVariableId) continue;
    await prisma.templateVariableInstance.create({
      data: { templateId, globalVariableId, position: entry.position, overrides: "{}" }
    });
  }

  return { variableCount: unique.length, instanceCount: positions.length };
}

/** Follows an alias chain to the variable that actually stores the value. */
export async function resolveValueOwner(variableId: string): Promise<string> {
  let current = variableId;
  for (let hop = 0; hop < 8; hop += 1) {
    const variable = await prisma.globalVariable.findUnique({
      where: { id: current },
      select: { aliasOfId: true }
    });
    if (!variable?.aliasOfId) return current;
    current = variable.aliasOfId;
  }
  return current;
}

/**
 * Writes answers for one submission. A value is stored once per global variable
 * so every document that mentions the field sees it, and editing a rejected
 * field clears the rejection so the reviewer meets it fresh.
 *
 * Both autosave and the upload endpoint go through here, so an attached
 * document behaves exactly like a typed answer.
 */
export async function saveFieldValues(
  submissionId: string,
  groupId: string,
  values: Record<string, string>
): Promise<void> {
  const variables = await prisma.globalVariable.findMany({ where: { groupId } });
  const byName = new Map(variables.map((variable) => [variable.name, variable]));

  for (const [name, value] of Object.entries(values)) {
    const variable = byName.get(name);
    if (!variable) continue;
    const ownerId = await resolveValueOwner(variable.id);
    const existing = await prisma.fieldValue.findUnique({
      where: { submissionId_globalVariableId: { submissionId, globalVariableId: ownerId } }
    });

    if (existing && existing.value === value) continue;

    await prisma.fieldValue.upsert({
      where: {
        submissionId_globalVariableId: { submissionId, globalVariableId: ownerId }
      },
      create: { submissionId, globalVariableId: ownerId, value },
      update: { value, status: existing?.status === "REJECTED" ? "PENDING" : existing?.status }
    });

    if (existing?.status === "REJECTED") {
      await prisma.rejectionComment.updateMany({
        where: { fieldValueId: existing.id, resolved: false },
        data: { resolved: true }
      });
    }
  }

  await prisma.submission.update({
    where: { id: submissionId },
    data: { updatedAt: new Date() }
  });
}

export interface AssembleOptions {
  /** Applies per-document overrides for one template. */
  templateId?: string;
  /**
   * Whose view this is. Fields belonging to the other signer come back
   * view-only and no longer required, which is what keeps a candidate from
   * being asked for the witness's signature and a witness from touching
   * anything but their own. Omit it — as review and generation do — to see
   * every field exactly as it stands.
   */
  signer?: Signer;
}

/** Fields nobody has claimed belong to the candidate, as they always did. */
export function signerOf(properties: VariableProperties): Signer {
  return properties.signer === "witness" ? "witness" : "candidate";
}

/** Names of every field a witness is expected to fill on this pack. */
export async function witnessFieldNames(groupId: string): Promise<string[]> {
  const variables = await prisma.globalVariable.findMany({ where: { groupId } });
  return variables
    .filter((variable) => signerOf(parseJson<VariableProperties>(variable.properties, {})) === "witness")
    .map((variable) => variable.name);
}

/**
 * Builds the field list a candidate or reviewer works with: one entry per unique
 * global variable, with values, review status and comments already attached.
 */
export async function assembleFields(
  submissionId: string,
  options: AssembleOptions = {}
): Promise<FieldModel[]> {
  const submission = await prisma.submission.findUnique({
    where: { id: submissionId },
    include: {
      group: {
        include: {
          variables: { orderBy: { createdAt: "asc" } }
        }
      },
      values: { include: { comments: { orderBy: { createdAt: "desc" } } } }
    }
  });
  if (!submission) return [];

  const overridesByVariable = new Map<string, InstanceOverrides>();
  let template: Awaited<ReturnType<typeof prisma.documentTemplate.findUnique>> = null;
  if (options.templateId) {
    const [instances, found] = await Promise.all([
      prisma.templateVariableInstance.findMany({ where: { templateId: options.templateId } }),
      prisma.documentTemplate.findUnique({ where: { id: options.templateId } })
    ]);
    instances.forEach((instance) => {
      overridesByVariable.set(
        instance.globalVariableId,
        parseJson<InstanceOverrides>(instance.overrides, {})
      );
    });
    template = found;
  }

  const valueByVariable = new Map(submission.values.map((value) => [value.globalVariableId, value]));

  /**
   * Values the system knows without asking. A field marked with a systemParam is
   * never shown to the candidate, so if we do not resolve it here it reaches the
   * printed document blank.
   *
   * The classification is read live rather than copied onto the submission when
   * the invite was sent: a pack moved to another sub status prints the sub
   * status it has now. Where a document overrides the pack, its own value wins —
   * which is only visible when a templateId narrows this call to that document.
   */
  const systemValues: Record<string, string> = {
    submission_id: submission.id,
    issued_on: submission.createdAt.toISOString().slice(0, 10),
    candidate_email: submission.candidateEmail ?? "",
    candidate_name: submission.candidateName ?? "",
    ...metadataPlaceholderValues(effectiveMetadata(submission.group, template))
  };

  const assembled = submission.group.variables
    .filter((variable) => !options.templateId || overridesByVariable.has(variable.id))
    .map((variable) => {
      const properties = parseJson<VariableProperties>(variable.properties, {});
      const overrides = overridesByVariable.get(variable.id) ?? {};
      const owner = variable.aliasOfId ?? variable.id;
      const stored = valueByVariable.get(owner) ?? valueByVariable.get(variable.id);

      // Classification is always read live. Anything ever written against one of
      // these fields is ignored on purpose, so a pack whose status moved on does
      // not keep printing the status it was invited under.
      const live =
        properties.systemParam && isMetadataPlaceholder(properties.systemParam)
          ? systemValues[properties.systemParam]
          : undefined;

      // Somebody else's field. Still shown — a witness needs to read what they
      // are attesting to — but never editable and never demanded at submit.
      const otherSigner = Boolean(options.signer) && signerOf(properties) !== options.signer;

      return {
        variableId: variable.id,
        name: variable.name,
        label: overrides.label ?? variable.label,
        type: variable.type as VariableType,
        properties: { ...properties, placeholder: overrides.placeholder ?? properties.placeholder },
        readOnly: otherSigner || (overrides.readOnly ?? properties.readOnly ?? false),
        hidden: overrides.hidden ?? properties.hidden ?? variable.type === "HIDDEN",
        required: otherSigner ? false : (overrides.required ?? properties.required ?? false),
        value:
          live ??
          (stored?.value ||
            (properties.systemParam ? systemValues[properties.systemParam] : undefined) ||
            properties.defaultValue ||
            ""),
        status: (stored?.status ?? "PENDING") as FieldModel["status"],
        comments:
          stored?.comments.map((comment) => ({
            id: comment.id,
            comment: comment.comment,
            createdAt: comment.createdAt.toISOString(),
            resolved: comment.resolved
          })) ?? []
      } satisfies FieldModel;
    });

  /**
   * "Same as above", applied last so it wins over whatever is stored.
   *
   * A candidate who ticked the box, filled the first block and never touched
   * the second has nothing stored under the second block's names — and if they
   * later untick it, the answers they had typed before are still there. Doing
   * this at read time rather than at write time is what makes both true.
   */
  const mirrored = applyMirrors(
    assembled,
    Object.fromEntries(assembled.map((field) => [field.name, field.value]))
  );
  const { sourceOf } = mirrorState(assembled, mirrored);
  if (!sourceOf.size) return assembled;

  return assembled.map((field) =>
    sourceOf.has(field.name)
      ? {
          ...field,
          value: mirrored[field.name] ?? field.value,
          // Following another field means it is not separately answerable, and
          // not separately required either.
          readOnly: true,
          required: false
        }
      : field
  );
}

/**
 * Fields nobody can answer right now, because every place they appear sits in a
 * switched-off region. The candidate's form already hides these, so the server
 * must not require them either — otherwise submit asks for a field the page
 * never rendered and the candidate is stuck with no way out.
 */
export async function suppressedForSubmission(
  submissionId: string,
  values: Record<string, string>
): Promise<Set<string>> {
  const submission = await prisma.submission.findUnique({
    where: { id: submissionId },
    include: {
      group: {
        include: { templates: { where: { isPublished: true }, orderBy: { sortOrder: "asc" } } }
      }
    }
  });
  if (!submission) return new Set();

  const documents: SuppressionDocument[] = await Promise.all(
    submission.group.templates.map(async (template) => {
      const definition = parseJson<TemplateDefinition>(template.definition, {
        kind: "docx",
        html: "",
        tokens: [],
        warnings: []
      } as TemplateDefinition);
      return {
        definition,
        conditions: template.conditions,
        fieldNames:
          definition.kind === "docx"
            ? undefined
            : (await assembleFields(submissionId, { templateId: template.id })).map(
                (field) => field.name
              )
      };
    })
  );

  return suppressedAcrossDocuments(documents, values);
}

/** Flat name -> value map used by the docx and xlsx generators. */
export async function valueMap(submissionId: string): Promise<Record<string, string>> {
  const fields = await assembleFields(submissionId);
  const map: Record<string, string> = {};
  fields.forEach((field) => {
    map[field.name] = field.value;
  });
  return map;
}
