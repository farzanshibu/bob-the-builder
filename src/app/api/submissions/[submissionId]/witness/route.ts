import { NextResponse } from "next/server";
import { nanoid } from "nanoid";
import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { assembleFields, saveFieldValues, witnessFieldNames } from "@/lib/variables";
import { validateAll } from "@/lib/validation";
import { appBase } from "@/lib/urls";
import { witnessPath } from "@/lib/witness";

/**
 * Mints the witness link, or returns the one this submission already has. Admin
 * side: it is the reviewer who decides a document needs attesting and who the
 * witness is.
 */
export async function POST(request: Request, props: { params: Promise<{ submissionId: string }> }) {
  const params = await props.params;
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const submission = await prisma.submission.findUnique({ where: { id: params.submissionId } });
  if (!submission) return NextResponse.json({ error: "Submission not found." }, { status: 404 });

  const expected = await witnessFieldNames(submission.groupId);
  if (!expected.length) {
    return NextResponse.json(
      { error: "No field in this pack is assigned to a witness yet." },
      { status: 409 }
    );
  }

  const updated = await prisma.submission.update({
    where: { id: submission.id },
    data: {
      witnessToken: submission.witnessToken ?? nanoid(24),
      witnessName: body.witnessName ? String(body.witnessName).trim() : submission.witnessName,
      witnessEmail: body.witnessEmail ? String(body.witnessEmail).trim() : submission.witnessEmail
    }
  });

  await prisma.auditEvent.create({
    data: {
      submissionId: submission.id,
      actorId: user.id,
      action: "WITNESS_INVITED",
      detail: JSON.stringify({ witnessEmail: updated.witnessEmail })
    }
  });

  const path = witnessPath(updated.witnessToken!);
  return NextResponse.json({
    submission: updated,
    witnessPath: path,
    witnessUrl: `${appBase() || "http://localhost:3000"}${path}`
  });
}

/**
 * The witness signing. Authorised by their own token and by nothing else, and
 * hard-limited to the fields assigned to them: every other name in the body is
 * dropped before anything is written, so a crafted request cannot reach the
 * candidate's answers.
 */
export async function PATCH(request: Request, props: { params: Promise<{ submissionId: string }> }) {
  const params = await props.params;
  const body = await request.json().catch(() => ({}));
  const token = typeof body?.token === "string" ? body.token : "";
  const values: Record<string, string> = body?.values ?? {};

  const submission = await prisma.submission.findUnique({ where: { id: params.submissionId } });
  if (!submission) return NextResponse.json({ error: "Submission not found." }, { status: 404 });
  if (!submission.witnessToken || submission.witnessToken !== token) {
    return NextResponse.json({ error: "This link is not valid." }, { status: 403 });
  }
  if (submission.status === "APPROVED") {
    return NextResponse.json({ error: "This submission is approved and locked." }, { status: 409 });
  }
  if (!submission.submittedAt) {
    return NextResponse.json(
      { error: "The candidate has not submitted these documents yet." },
      { status: 409 }
    );
  }

  const expected = new Set(await witnessFieldNames(submission.groupId));
  const allowed = Object.fromEntries(
    Object.entries(values).filter(([name]) => expected.has(name))
  );

  await saveFieldValues(submission.id, submission.groupId, allowed);

  const fields = await assembleFields(submission.id, { signer: "witness" });
  const mine = fields.filter((field) => expected.has(field.name));

  // Only finalise on an explicit sign-off, so autosave can keep running while
  // the witness is still drawing.
  if (body.complete === true) {
    const errors = validateAll(
      mine,
      Object.fromEntries(mine.map((field) => [field.name, field.value]))
    );
    if (Object.keys(errors).length) {
      return NextResponse.json({ error: "Your signature is not complete.", errors }, { status: 422 });
    }

    await prisma.submission.update({
      where: { id: submission.id },
      data: { witnessSignedAt: new Date() }
    });
    await prisma.auditEvent.create({
      data: {
        submissionId: submission.id,
        action: "WITNESS_SIGNED",
        detail: JSON.stringify({ witnessEmail: submission.witnessEmail, fields: [...expected] })
      }
    });
  }

  return NextResponse.json({ ok: true, fields: mine, signed: body.complete === true });
}
