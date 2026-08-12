import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { deleteFile, getFile, putFile } from "@/lib/storage";
import { assembleFields, parseJson, resolveValueOwner, saveFieldValues } from "@/lib/variables";
import {
  acceptHint,
  fileMatchesAccept,
  formatBytes,
  maxBytesFor,
  parseAttachments,
  serializeAttachments,
  type Attachment
} from "@/lib/attachments";
import type { VariableProperties } from "@/lib/types";

// Uploads land on disk through lib/storage, which is Node-only.
export const runtime = "nodejs";
export const maxDuration = 60;

interface FieldContext {
  submission: { id: string; groupId: string; status: string };
  variableId: string;
  variableName: string;
  properties: VariableProperties;
}

/**
 * Resolves the submission and the FILE field named in the request, refusing
 * anything that is not actually an upload field.
 */
async function fieldContext(
  submissionId: string,
  fieldName: string
): Promise<FieldContext | { error: string; status: number }> {
  const submission = await prisma.submission.findUnique({ where: { id: submissionId } });
  if (!submission) return { error: "Submission not found.", status: 404 };
  if (!fieldName) return { error: "No field named in the request.", status: 400 };

  const variable = await prisma.globalVariable.findUnique({
    where: { groupId_name: { groupId: submission.groupId, name: fieldName } }
  });
  if (!variable) return { error: "That field is not part of this pack.", status: 404 };
  if (variable.type !== "FILE") {
    return { error: "That field does not take documents.", status: 400 };
  }
  if (submission.status === "APPROVED") {
    return { error: "This submission is approved and locked.", status: 409 };
  }

  return {
    submission,
    variableId: variable.id,
    variableName: variable.name,
    properties: parseJson<VariableProperties>(variable.properties, {})
  };
}

/** The documents already attached to a field, following any alias. */
async function currentAttachments(submissionId: string, variableId: string) {
  const ownerId = await resolveValueOwner(variableId);
  const stored = await prisma.fieldValue.findUnique({
    where: { submissionId_globalVariableId: { submissionId, globalVariableId: ownerId } }
  });
  return parseAttachments(stored?.value);
}

/** POST — attach one or more documents to a FILE field. */
export async function POST(request: Request, props: { params: Promise<{ submissionId: string }> }) {
  const params = await props.params;
  const form = await request.formData();
  const fieldName = String(form.get("field") ?? "");

  const context = await fieldContext(params.submissionId, fieldName);
  if ("error" in context) {
    return NextResponse.json({ error: context.error }, { status: context.status });
  }

  const incoming = form
    .getAll("files")
    .filter((entry): entry is File => typeof entry !== "string" && entry.size >= 0);
  if (!incoming.length) return NextResponse.json({ error: "No file received." }, { status: 400 });

  const { properties } = context;
  const multiple = properties.multiple ?? false;
  if (!multiple && incoming.length > 1) {
    return NextResponse.json(
      { error: "This field takes a single document." },
      { status: 400 }
    );
  }

  const limit = maxBytesFor(properties);
  for (const file of incoming) {
    if (!file.size) {
      return NextResponse.json({ error: `${file.name} is empty.` }, { status: 400 });
    }
    if (file.size > limit) {
      return NextResponse.json(
        { error: `${file.name} is ${formatBytes(file.size)} — the limit is ${formatBytes(limit)}.` },
        { status: 400 }
      );
    }
    // The browser's accept attribute is a convenience; this is the check.
    if (!fileMatchesAccept(properties.accept, { name: file.name, type: file.type })) {
      return NextResponse.json(
        { error: `${file.name} is not a ${acceptHint(properties.accept)} file.` },
        { status: 400 }
      );
    }
  }

  const existing = await currentAttachments(context.submission.id, context.variableId);
  const added: Attachment[] = [];
  for (const file of incoming) {
    const buffer = Buffer.from(await file.arrayBuffer());
    const key = await putFile(`uploads/${context.submission.id}`, file.name, buffer);
    added.push({
      key,
      name: file.name,
      size: file.size,
      type: file.type || "application/octet-stream",
      uploadedAt: new Date().toISOString()
    });
  }

  // A single-document field replaces rather than accumulates, so the old blob
  // has no owner left and goes with it.
  const next = multiple ? [...existing, ...added] : added;
  const orphaned = multiple ? [] : existing;

  const value = serializeAttachments(next);
  await saveFieldValues(context.submission.id, context.submission.groupId, {
    [context.variableName]: value
  });
  await Promise.all(orphaned.map((file) => deleteFile(file.key).catch(() => undefined)));

  return NextResponse.json({
    ok: true,
    value,
    attachments: next,
    fields: await assembleFields(context.submission.id)
  });
}

/** DELETE ?field=…&key=… — detach one document and remove it from disk. */
export async function DELETE(
  request: Request,
  props: { params: Promise<{ submissionId: string }> }
) {
  const params = await props.params;
  const url = new URL(request.url);
  const fieldName = url.searchParams.get("field") ?? "";
  const key = url.searchParams.get("key") ?? "";

  const context = await fieldContext(params.submissionId, fieldName);
  if ("error" in context) {
    return NextResponse.json({ error: context.error }, { status: context.status });
  }

  const existing = await currentAttachments(context.submission.id, context.variableId);
  if (!existing.some((file) => file.key === key)) {
    return NextResponse.json({ error: "That document is not attached here." }, { status: 404 });
  }

  const next = existing.filter((file) => file.key !== key);
  const value = serializeAttachments(next);
  await saveFieldValues(context.submission.id, context.submission.groupId, {
    [context.variableName]: value
  });
  await deleteFile(key).catch(() => undefined);

  return NextResponse.json({
    ok: true,
    value,
    attachments: next,
    fields: await assembleFields(context.submission.id)
  });
}

/**
 * GET ?key=… — hand back a document the candidate attached.
 *
 * The key is only served when it is still referenced by a value on this
 * submission, so a guessed path from another submission reads as missing.
 */
export async function GET(request: Request, props: { params: Promise<{ submissionId: string }> }) {
  const params = await props.params;
  const key = new URL(request.url).searchParams.get("key") ?? "";

  const values = await prisma.fieldValue.findMany({
    where: { submissionId: params.submissionId }
  });
  const found = values
    .flatMap((value) => parseAttachments(value.value))
    .find((file) => file.key === key);
  if (!found) return NextResponse.json({ error: "Document not found." }, { status: 404 });

  const body = await getFile(found.key).catch(() => null);
  if (!body) return NextResponse.json({ error: "Document not found." }, { status: 404 });

  return new NextResponse(body as unknown as BodyInit, {
    headers: {
      "Content-Type": found.type || "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(found.name)}`
    }
  });
}
