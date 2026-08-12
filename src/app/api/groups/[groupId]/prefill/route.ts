import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { parseJson } from "@/lib/variables";
import { CurlParseError, readPrefillConfig, requestFromCurl } from "@/lib/prefill";
import {
  EMAIL_TOKEN,
  EMPTY_PREFILL_SCHEMA,
  type PrefillSchemaDoc,
  type VariableProperties
} from "@/lib/types";

/**
 * The pack's prefill source, plus the mapping as it actually stands — which
 * lives on the variables, not on the source, so the two are read together or
 * the mapping screen opens showing suggestions it has already saved.
 */
export async function GET(request: Request, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  // No templateId asks for the pack's own source; one asks for that document's
  // override of it.
  const templateId = new URL(request.url).searchParams.get("templateId");

  const [config, variables] = await Promise.all([
    readPrefillConfig(params.groupId, templateId),
    prisma.globalVariable.findMany({
      where: { groupId: params.groupId },
      orderBy: { createdAt: "asc" }
    })
  ]);

  const mapping: Record<string, string> = {};
  variables.forEach((variable) => {
    const path = parseJson<VariableProperties>(variable.properties, {}).prefillPath;
    if (path) mapping[variable.name] = path;
  });

  return NextResponse.json({
    config,
    mapping,
    variables: variables.map((variable) => ({
      id: variable.id,
      name: variable.name,
      label: variable.label,
      type: variable.type
    }))
  });
}

/** Saves the request itself. Editing it never touches an existing mapping. */
export async function PUT(request: Request, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const body = (await request.json().catch(() => ({}))) as {
    curl?: string;
    sampleEmail?: string;
    templateId?: string | null;
  };

  const templateId = body.templateId?.trim() || null;
  const command = String(body.curl ?? "").trim();
  const sampleEmail = String(body.sampleEmail ?? "").trim();
  if (!command) {
    return NextResponse.json({ error: "Paste the curl command for the API." }, { status: 422 });
  }

  // Parsing here rather than at probe time means a command that can never work
  // is refused while the person who wrote it is still looking at it.
  let parsed;
  try {
    parsed = requestFromCurl(command, sampleEmail);
  } catch (error) {
    const message =
      error instanceof CurlParseError ? error.message : "That command could not be read.";
    return NextResponse.json({ error: message }, { status: 422 });
  }

  try {
    const url = new URL(parsed.url.split(EMAIL_TOKEN).join("placeholder"));
    if (!/^https?:$/.test(url.protocol)) throw new Error("protocol");
  } catch {
    return NextResponse.json(
      { error: `That is not a valid http(s) URL: ${parsed.url}` },
      { status: 422 }
    );
  }

  const group = await prisma.documentGroup.findUnique({ where: { id: params.groupId } });
  if (!group) return NextResponse.json({ error: "This pack no longer exists." }, { status: 404 });

  if (templateId) {
    const template = await prisma.documentTemplate.findUnique({ where: { id: templateId } });
    if (!template || template.groupId !== params.groupId) {
      return NextResponse.json({ error: "That document is not in this pack." }, { status: 404 });
    }
  }

  // Changing the request invalidates whatever was learned from the old one, so
  // the source drops back to DRAFT and asks to be read again.
  const existing = templateId
    ? await prisma.prefillSource.findUnique({ where: { templateId } })
    : await prisma.prefillSource.findFirst({ where: { groupId: params.groupId, templateId: null } });
  const moved = existing
    ? existing.urlTemplate !== parsed.url ||
      existing.method !== parsed.method ||
      existing.bodyTemplate !== (parsed.body ?? "")
    : true;

  const data = {
    curlCommand: command,
    method: parsed.method,
    urlTemplate: parsed.url,
    bodyTemplate: parsed.body ?? "",
    headers: JSON.stringify(parsed.headers),
    sampleEmail,
    ...(moved
      ? { status: "DRAFT", schema: JSON.stringify(EMPTY_PREFILL_SCHEMA as PrefillSchemaDoc), lastError: null }
      : {})
  };

  // Not an upsert: SQLite treats NULLs as distinct in a unique index, so the
  // pack's own source cannot be keyed on (groupId, templateId=null) and the
  // "one per scope" rule is kept here instead.
  if (existing) {
    await prisma.prefillSource.update({ where: { id: existing.id }, data });
  } else {
    await prisma.prefillSource.create({ data: { groupId: params.groupId, templateId, ...data } });
  }

  return NextResponse.json({ config: await readPrefillConfig(params.groupId, templateId) });
}

export async function DELETE(request: Request, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const templateId = new URL(request.url).searchParams.get("templateId");

  // Removing a document's override drops it back to the pack's source; removing
  // the pack's leaves any document override standing on its own.
  await prisma.prefillSource.deleteMany({
    where: { groupId: params.groupId, templateId: templateId ?? null }
  });
  return NextResponse.json({ ok: true });
}
