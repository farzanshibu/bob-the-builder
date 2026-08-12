import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { applyPrefill } from "@/lib/prefill";

export const runtime = "nodejs";

/**
 * Re-reads the ATS for one submission.
 *
 * An invite prefills itself at creation, which is the point — but records move:
 * a joining date is agreed a week later, a name is corrected. This pulls the
 * current answer without the candidate having to be re-invited.
 *
 * Values already typed are overwritten, so it is an explicit action on the
 * review page rather than something that runs on its own.
 */
export async function POST(
  _request: Request,
  props: { params: Promise<{ submissionId: string }> }
) {
  const params = await props.params;

  const submission = await prisma.submission.findUnique({
    where: { id: params.submissionId },
    select: { id: true, groupId: true, candidateEmail: true, status: true }
  });
  if (!submission) {
    return NextResponse.json({ error: "This submission no longer exists." }, { status: 404 });
  }
  if (!submission.candidateEmail) {
    return NextResponse.json(
      { error: "This invite carries no email, so there is nothing to look the candidate up by." },
      { status: 422 }
    );
  }
  if (submission.status === "APPROVED") {
    return NextResponse.json(
      { error: "This submission is approved. Reopen it before changing any answer." },
      { status: 409 }
    );
  }

  const result = await applyPrefill(submission.id, submission.groupId, submission.candidateEmail);

  // A pack can have several sources. One of them being down is reported, but it
  // is not a failure while the others filled something.
  if (result.error && !result.filled.length) {
    return NextResponse.json({ error: result.error }, { status: 502 });
  }

  return NextResponse.json(result);
}
