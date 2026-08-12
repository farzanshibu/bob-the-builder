import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { describeApi, probePrefill, readPrefillConfig } from "@/lib/prefill";
import { geminiConfigured, describeGeminiConfig } from "@/lib/vertex";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Reads the API once with a sample address and learns its shape: fetch, then
 * hand the response and the pack's field pool to the model, then save what
 * comes back as the source's schema.
 *
 * The mapping it proposes is *not* written onto the variables here. An admin
 * reviews it on the next screen and saves it themselves, because a wrong pairing
 * silently prints the wrong thing on a document someone signs.
 */
export async function POST(request: Request, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const body = (await request.json().catch(() => ({}))) as {
    sampleEmail?: string;
    templateId?: string | null;
  };
  const templateId = body.templateId?.trim() || null;

  const config = await readPrefillConfig(params.groupId, templateId);
  if (!config) {
    return NextResponse.json({ error: "Save the API's base URL first." }, { status: 404 });
  }

  const sampleEmail = String(body.sampleEmail ?? config.sampleEmail ?? "").trim();
  if (!sampleEmail) {
    return NextResponse.json(
      { error: "Give a sample email so the API has something to answer about." },
      { status: 422 }
    );
  }

  if (!geminiConfigured()) {
    return NextResponse.json(
      { error: `Vertex AI is not configured. ${describeGeminiConfig()}` },
      { status: 503 }
    );
  }

  try {
    const { url, payload } = await probePrefill(config, sampleEmail);

    // A document's own source is paired only against the fields that document
    // actually uses — offering it the whole pack would invite a mapping that
    // reads from an API the other documents never call.
    const variables = await prisma.globalVariable.findMany({
      where: templateId
        ? { groupId: params.groupId, instances: { some: { templateId } } }
        : { groupId: params.groupId },
      orderBy: { createdAt: "asc" }
    });

    const schema = await describeApi(
      payload,
      variables.map((variable) => ({
        name: variable.name,
        label: variable.label,
        type: variable.type
      })),
      url
    );

    await updateSource(params.groupId, templateId, {
      sampleEmail,
      schema: JSON.stringify(schema),
      status: "READY",
      lastError: null,
      probedAt: new Date()
    });

    return NextResponse.json({ schema, sample: payload, url });
  } catch (error) {
    const message = (error as Error).message;
    await updateSource(params.groupId, templateId, {
      status: "FAILED",
      lastError: message,
      sampleEmail
    });
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

/** Writes to whichever scope is being probed — the pack's source or a document's. */
async function updateSource(
  groupId: string,
  templateId: string | null,
  data: Record<string, unknown>
) {
  await prisma.prefillSource.updateMany({ where: { groupId, templateId }, data });
}
