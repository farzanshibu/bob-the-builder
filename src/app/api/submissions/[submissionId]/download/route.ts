import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { generateSubmissionDocuments, submissionAttachments, zipSubmission } from "@/lib/generate";
import { getFile } from "@/lib/storage";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * ?format=zip      every document in one archive (default)
 * ?format=pdf      regenerate and include PDFs
 * ?templateId=...  a single document
 */
export async function GET(request: Request, props: { params: Promise<{ submissionId: string }> }) {
  const params = await props.params;
  const url = new URL(request.url);
  const format = url.searchParams.get("format") ?? "zip";
  const templateId = url.searchParams.get("templateId");

  const submission = await prisma.submission.findUnique({ where: { id: params.submissionId } });
  if (!submission) return NextResponse.json({ error: "Submission not found." }, { status: 404 });

  const files = await generateSubmissionDocuments(submission.id, { pdf: format === "pdf" });
  if (!files.length) {
    return NextResponse.json(
      { error: "Publish at least one template in this group first." },
      { status: 400 }
    );
  }

  if (templateId) {
    const wanted =
      files.find((file) => file.templateId === templateId && file.format === format) ??
      files.find((file) => file.templateId === templateId);
    if (!wanted) return NextResponse.json({ error: "Document not found." }, { status: 404 });
    const body = await getFile(wanted.storageKey);
    return new NextResponse(body as unknown as BodyInit, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${wanted.filename}"`
      }
    });
  }

  // Whatever the candidate attached belongs in the pack too — the generated
  // documents only name those files, they do not contain them.
  const attachments = await submissionAttachments(submission.id);
  const stream = await zipSubmission(submission.id, [...files, ...attachments]);
  return new NextResponse(stream as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="submission-${submission.id}.zip"`
    }
  });
}
