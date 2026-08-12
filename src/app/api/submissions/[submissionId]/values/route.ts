import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { assembleFields, saveFieldValues, signerOf } from "@/lib/variables";
import { parseJson } from "@/lib/variables";
import type { VariableProperties } from "@/lib/types";

/** Autosave. Values are stored once per global variable, so every document sees them. */
export async function PATCH(request: Request, props: { params: Promise<{ submissionId: string }> }) {
  const params = await props.params;
  const body = await request.json();
  const values: Record<string, string> = body?.values ?? {};

  const submission = await prisma.submission.findUnique({
    where: { id: params.submissionId }
  });
  if (!submission) return NextResponse.json({ error: "Submission not found." }, { status: 404 });
  if (submission.status === "APPROVED") {
    return NextResponse.json({ error: "This submission is approved and locked." }, { status: 409 });
  }

  // This is the candidate's endpoint. A witness signs through
  // /api/submissions/:id/witness with their own token, so anything belonging to
  // them is dropped here rather than trusted because it arrived in the body.
  const variables = await prisma.globalVariable.findMany({ where: { groupId: submission.groupId } });
  const witnessOnly = new Set(
    variables
      .filter((variable) => signerOf(parseJson<VariableProperties>(variable.properties, {})) === "witness")
      .map((variable) => variable.name)
  );
  const allowed = Object.fromEntries(
    Object.entries(values).filter(([name]) => !witnessOnly.has(name))
  );

  await saveFieldValues(submission.id, submission.groupId, allowed);

  const fields = await assembleFields(submission.id, { signer: "candidate" });
  return NextResponse.json({ ok: true, fields });
}
