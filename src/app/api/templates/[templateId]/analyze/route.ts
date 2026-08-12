import { NextResponse } from "next/server";
import { analyzeTemplate, applyAnalysis, applySuggestions } from "@/lib/analysis";
import { geminiConfigured, describeGeminiConfig } from "@/lib/vertex";

export const runtime = "nodejs";
/**
 * A thorough read of a long contract is a slow call, and the wizard fires one
 * of these per document at the same time, so each has the whole window to
 * itself.
 */
export const maxDuration = 300;

/** Reads one document with the model and stores the result on its row. */
export async function POST(_request: Request, props: { params: Promise<{ templateId: string }> }) {
  const params = await props.params;

  if (!geminiConfigured()) {
    return NextResponse.json(
      { error: `Vertex AI is not configured. ${describeGeminiConfig()}` },
      { status: 503 }
    );
  }

  try {
    const analysis = await analyzeTemplate(params.templateId);
    return NextResponse.json({ templateId: params.templateId, analysis });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 404 });
  }
}

/**
 * Accepts part of a reading. The body names the fields to apply; anything the
 * admin left unticked is simply not in the list.
 *
 * `mode: "suggested"` is the other half — turning blanks on the page into real
 * placeholders, which rewrites the document itself rather than a variable's
 * settings, so it is asked for explicitly rather than folded in silently.
 */
export async function PATCH(request: Request, props: { params: Promise<{ templateId: string }> }) {
  const params = await props.params;
  const body = (await request.json().catch(() => ({}))) as { fields?: unknown; mode?: unknown };

  const fields = Array.isArray(body.fields) ? body.fields.map(String) : [];
  if (!fields.length) {
    return NextResponse.json({ error: "Choose at least one field to apply." }, { status: 422 });
  }

  try {
    if (body.mode === "suggested") {
      const result = await applySuggestions(params.templateId, fields);
      return NextResponse.json(result);
    }
    const result = await applyAnalysis(params.templateId, fields);
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 422 });
  }
}
