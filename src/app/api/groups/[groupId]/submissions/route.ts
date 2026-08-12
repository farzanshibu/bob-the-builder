import { NextResponse } from "next/server";
import { nanoid } from "nanoid";
import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { parseJson } from "@/lib/variables";
import { applyPrefill } from "@/lib/prefill";
import { appBase, fillPath } from "@/lib/urls";
import type { VariableProperties } from "@/lib/types";

export const runtime = "nodejs";
/** The prefill call below is one request to somebody else's ATS. */
export const maxDuration = 60;

/** Creates a fill invite and seeds hidden/pre-filled values. */
export async function POST(request: Request, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const body = await request.json().catch(() => ({}));
  const user = await currentUser();

  const submission = await prisma.submission.create({
    data: {
      groupId: params.groupId,
      accessToken: nanoid(24),
      candidateName: body.candidateName ? String(body.candidateName) : null,
      candidateEmail: body.candidateEmail ? String(body.candidateEmail) : null
    }
  });

  const variables = await prisma.globalVariable.findMany({ where: { groupId: params.groupId } });
  for (const variable of variables) {
    const properties = parseJson<VariableProperties>(variable.properties, {});
    let seeded = properties.defaultValue ?? "";
    if (properties.systemParam === "submission_id") seeded = submission.id;
    if (properties.systemParam === "issued_on") seeded = new Date().toISOString().slice(0, 10);
    if (properties.systemParam === "candidate_email") seeded = submission.candidateEmail ?? "";
    if (!seeded) continue;
    await prisma.fieldValue.create({
      data: { submissionId: submission.id, globalVariableId: variable.id, value: seeded }
    });
  }

  await prisma.auditEvent.create({
    data: {
      submissionId: submission.id,
      actorId: user?.id ?? null,
      action: "SUBMISSION_CREATED",
      detail: JSON.stringify({ candidateEmail: submission.candidateEmail })
    }
  });

  /**
   * Whatever the pack's API already knows about this person, fetched now rather
   * than when they open the link — so the first page they meet is mostly filled
   * in and the wait is the admin's, not theirs.
   *
   * `applyPrefill` swallows its own failures into an audit line. A dead ATS
   * costs a blank form, never an invite that could not be sent.
   */
  const prefill = await applyPrefill(
    submission.id,
    params.groupId,
    submission.candidateEmail ?? ""
  );

  const path = fillPath(submission.accessToken);
  const base = appBase() || "http://localhost:3000";
  return NextResponse.json(
    { submission, fillPath: path, fillUrl: `${base}${path}`, prefill },
    { status: 201 }
  );
}
