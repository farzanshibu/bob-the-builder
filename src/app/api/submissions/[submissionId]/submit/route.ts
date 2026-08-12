import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { assembleFields, suppressedForSubmission } from "@/lib/variables";
import { validateAll } from "@/lib/validation";

export async function POST(_request: Request, props: { params: Promise<{ submissionId: string }> }) {
  const params = await props.params;
  const submission = await prisma.submission.findUnique({ where: { id: params.submissionId } });
  if (!submission) return NextResponse.json({ error: "Submission not found." }, { status: 404 });

  // The candidate's own view: a witness's signature is not theirs to give, so
  // it comes back view-only here and validateAll leaves it alone.
  const fields = await assembleFields(submission.id, { signer: "candidate" });
  const values = Object.fromEntries(fields.map((field) => [field.name, field.value]));

  // A field inside a switched-off region was never shown, so it is never asked
  // for here either. Validating it would reject a submission for a blank the
  // candidate had no way to fill.
  const suppressed = await suppressedForSubmission(submission.id, values);
  const asked = fields.filter((field) => !suppressed.has(field.name));
  const errors = validateAll(asked, values);

  if (Object.keys(errors).length) {
    return NextResponse.json({ error: "Some fields still need attention.", errors }, { status: 422 });
  }

  const wasRejected = submission.status === "REJECTED";
  const updated = await prisma.submission.update({
    where: { id: submission.id },
    data: {
      status: wasRejected ? "RESUBMITTED" : "SUBMITTED",
      submittedAt: new Date()
    }
  });

  await prisma.auditEvent.create({
    data: {
      submissionId: submission.id,
      action: wasRejected ? "RESUBMITTED" : "SUBMITTED",
      detail: "{}"
    }
  });

  return NextResponse.json({ submission: updated });
}
