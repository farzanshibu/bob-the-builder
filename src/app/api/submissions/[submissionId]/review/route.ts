import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { assembleFields, resolveValueOwner, suppressedForSubmission } from "@/lib/variables";
import { generateSubmissionDocuments } from "@/lib/generate";
import { notifyApproved, notifyChangesRequested } from "@/lib/notify";

interface Decision {
  variableId: string;
  status: "VERIFIED" | "REJECTED" | "PENDING";
  comment?: string;
}

/**
 * Field-by-field verification. Accepts one decision or a bulk list. When every
 * field is verified the submission flips to APPROVED and the pack is generated.
 */
export async function POST(request: Request, props: { params: Promise<{ submissionId: string }> }) {
  const params = await props.params;
  const user = await currentUser();
  const body = await request.json();
  const decisions: Decision[] = body.decisions ?? (body.decision ? [body.decision] : []);

  const submission = await prisma.submission.findUnique({
    where: { id: params.submissionId },
    include: { group: { include: { variables: true } } }
  });
  if (!submission) return NextResponse.json({ error: "Submission not found." }, { status: 404 });

  const all: Decision[] =
    body.bulk === "verifyAll"
      ? submission.group.variables.map((variable) => ({
          variableId: variable.id,
          status: "VERIFIED" as const
        }))
      : decisions;

  for (const decision of all) {
    if (decision.status === "REJECTED" && !decision.comment?.trim()) {
      return NextResponse.json(
        { error: "Add a comment explaining what needs to change." },
        { status: 400 }
      );
    }

    const ownerId = await resolveValueOwner(decision.variableId);
    const value = await prisma.fieldValue.upsert({
      where: {
        submissionId_globalVariableId: { submissionId: submission.id, globalVariableId: ownerId }
      },
      create: { submissionId: submission.id, globalVariableId: ownerId, status: decision.status },
      update: { status: decision.status }
    });

    if (decision.status === "REJECTED") {
      await prisma.rejectionComment.create({
        data: {
          fieldValueId: value.id,
          comment: decision.comment!.trim(),
          authorId: user?.id ?? null
        }
      });
    }

    await prisma.auditEvent.create({
      data: {
        submissionId: submission.id,
        actorId: user?.id ?? null,
        action: `FIELD_${decision.status}`,
        detail: JSON.stringify({ variableId: decision.variableId, comment: decision.comment ?? null })
      }
    });
  }

  const fields = await assembleFields(submission.id);

  // A clause that is switched off is not part of this candidate's pack, so its
  // fields are not reviewed. Counting them would leave the submission short of
  // APPROVED forever, waiting on a decision no reviewer is ever offered.
  const values = Object.fromEntries(fields.map((field) => [field.name, field.value]));
  const suppressed = await suppressedForSubmission(submission.id, values);
  const visible = fields.filter((field) => !field.hidden && !suppressed.has(field.name));
  const anyRejected = visible.some((field) => field.status === "REJECTED");
  const allVerified = visible.length > 0 && visible.every((field) => field.status === "VERIFIED");

  let status = submission.status;
  if (anyRejected) status = "REJECTED";
  else if (allVerified) status = "APPROVED";
  else if (status === "APPROVED") status = "SUBMITTED";

  const updated = await prisma.submission.update({
    where: { id: submission.id },
    data: { status, approvedAt: status === "APPROVED" ? new Date() : null }
  });

  if (status === "APPROVED" && submission.status !== "APPROVED") {
    await generateSubmissionDocuments(submission.id).catch(() => undefined);
    await notifyApproved(submission.id, submission.candidateEmail);
  }

  if (status === "REJECTED" && submission.status !== "REJECTED") {
    await notifyChangesRequested(
      submission.id,
      submission.candidateEmail,
      visible
        .filter((field) => field.status === "REJECTED")
        .map((field) => ({
          label: field.label,
          comment:
            field.comments.find((entry) => !entry.resolved)?.comment ?? "Please review this value."
        }))
    );
  }

  return NextResponse.json({ submission: updated, fields });
}
