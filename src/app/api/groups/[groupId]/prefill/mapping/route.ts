import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { readPrefillConfig, saveMapping } from "@/lib/prefill";

/**
 * Writes which API path fills which pack field.
 *
 * The pairing lives on each variable's properties rather than on the source, so
 * a field carries its own answer to "where does this come from" everywhere it is
 * read — and nothing else in the product had to learn a new table.
 */
export async function PUT(request: Request, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const body = (await request.json().catch(() => ({}))) as {
    mapping?: Record<string, string | null>;
    templateId?: string | null;
  };
  const templateId = body.templateId?.trim() || null;

  if (!body.mapping || typeof body.mapping !== "object") {
    return NextResponse.json({ error: "Send a mapping." }, { status: 422 });
  }

  const source = await prisma.prefillSource.findFirst({
    where: { groupId: params.groupId, templateId }
  });
  if (!source) {
    return NextResponse.json(
      { error: templateId ? "This document has no prefill source." : "This pack has no prefill source." },
      { status: 404 }
    );
  }

  const changed = await saveMapping(params.groupId, body.mapping);

  // A mapping is what makes the source usable, so saving one is also what turns
  // a source that has been read but never paired into one invites will call.
  if (source.status !== "READY" && Object.values(body.mapping).some(Boolean)) {
    await prisma.prefillSource.update({
      where: { id: source.id },
      data: { status: "READY", lastError: null }
    });
  }

  return NextResponse.json({
    changed,
    config: await readPrefillConfig(params.groupId, templateId)
  });
}
