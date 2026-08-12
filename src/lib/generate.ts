import { execFile } from "child_process";
import { promises as fs } from "fs";
import os from "os";
import path from "path";
import { promisify } from "util";
import { ZipArchive } from "archiver";
import { PassThrough } from "stream";
import { prisma } from "./db";
import { getFile, putFile } from "./storage";
import { fillDocx, type DocxImageInput } from "./docx";
import { fillXlsx } from "./xlsx";
import { assembleFields } from "./variables";
import { attachmentSummary, parseAttachments } from "./attachments";
import { conditionFlags, parseConditions } from "./conditions";
import { effectiveMetadata, isMetadataPlaceholder, metadataPlaceholderValues } from "./taxonomy";
import { buildCoverSheet } from "./cover-sheet";

const execFileAsync = promisify(execFile);

function dataUrlToBuffer(value: string): Buffer | null {
  const match = /^data:(image\/[a-zA-Z+]+);base64,(.+)$/.exec(value ?? "");
  if (!match) return null;
  return Buffer.from(match[2], "base64");
}

function sanitize(name: string) {
  return name.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "document";
}

interface Payload {
  text: Record<string, string>;
  docxImages: Record<string, DocxImageInput>;
  xlsxImages: Record<string, Buffer>;
  numeric: string[];
  /** Raw values, used to resolve conditional regions per template. */
  raw: Record<string, string>;
  /**
   * Placeholders answered by the pack's classification. They are the only
   * values that differ between documents in one submission, because a document
   * may override what it inherits — see classificationFor() below.
   */
  metadataNames: Set<string>;
}

async function buildPayload(submissionId: string): Promise<Payload> {
  const fields = await assembleFields(submissionId);
  const text: Record<string, string> = {};
  const docxImages: Record<string, DocxImageInput> = {};
  const xlsxImages: Record<string, Buffer> = {};
  const numeric: string[] = [];
  const raw: Record<string, string> = {};
  const metadataNames = new Set<string>();

  fields.forEach((field) => {
    raw[field.name] = field.value ?? "";
    const param = field.properties.systemParam;
    if (param && isMetadataPlaceholder(param)) metadataNames.add(field.name);
    if (field.type === "NUMBER") numeric.push(field.name);
    if (field.type === "IMAGE" || field.type === "SIGNATURE") {
      const buffer = dataUrlToBuffer(field.value);
      if (buffer) {
        docxImages[field.name] = {
          data: buffer,
          widthPx: field.type === "SIGNATURE" ? 180 : 240,
          heightPx: field.type === "SIGNATURE" ? 70 : 160
        };
        xlsxImages[field.name] = buffer;
      }
      text[field.name] = "";
      return;
    }
    if (field.type === "CHECKBOX") {
      text[field.name] = field.value === "true" ? "Yes" : "No";
      return;
    }
    // The attached documents travel with the pack as separate files, so the
    // placeholder itself prints what was attached rather than a JSON blob.
    if (field.type === "FILE") {
      text[field.name] = attachmentSummary(field.value);
      return;
    }
    text[field.name] = field.value ?? "";
  });

  return { text, docxImages, xlsxImages, numeric, raw, metadataNames };
}

/**
 * The classification values for one document, layered over the pack-level ones
 * the payload was built with. Only the reserved placeholder names are touched,
 * so a pack that happens to have its own field called `region` — created before
 * these names were reserved — is left exactly as the candidate answered it.
 */
function classificationFor(
  payload: Payload,
  group: Parameters<typeof effectiveMetadata>[0],
  template: Parameters<typeof effectiveMetadata>[1]
): Record<string, string> {
  if (!payload.metadataNames.size) return {};
  const resolved = metadataPlaceholderValues(effectiveMetadata(group, template));
  const values: Record<string, string> = {};
  payload.metadataNames.forEach((name) => {
    if (name in resolved) values[name] = resolved[name];
  });
  return values;
}

/**
 * Why the last PDF conversion did not happen.
 *
 * `toPdf` returning null used to be the whole story, which meant a pack quietly
 * arrived without the PDFs somebody expected and nothing anywhere said why.
 * The reason is kept here so the caller can put it in front of a person.
 */
let lastPdfError: string | null = null;

export function pdfUnavailableReason(): string | null {
  return lastPdfError;
}

/**
 * Converts docx/xlsx to PDF with LibreOffice. Returns null when it is
 * unavailable, and records why.
 *
 * The conversion runs on the *filled* file, which is the original binary with
 * its values written in — so whatever the DOCX keeps, the PDF keeps: the
 * letterhead, the footer, the fonts, the table widths. There is no second
 * rendering path that could disagree with the first.
 */
export async function toPdf(source: Buffer, extension: "docx" | "xlsx"): Promise<Buffer | null> {
  const bin = process.env.SOFFICE_BIN || "soffice";
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "df-pdf-"));
  const input = path.join(dir, `input.${extension}`);
  try {
    await fs.writeFile(input, source);
    await execFileAsync(bin, [
      "--headless",
      "--norestore",
      "--convert-to",
      "pdf",
      "--outdir",
      dir,
      input
    ]);
    const pdf = await fs.readFile(path.join(dir, "input.pdf"));
    lastPdfError = null;
    return pdf;
  } catch (error) {
    const code = (error as { code?: string }).code;
    lastPdfError =
      code === "ENOENT"
        ? `LibreOffice was not found at "${bin}". Install it and set SOFFICE_BIN; without it the pack is complete but carries no PDFs.`
        : `LibreOffice could not convert this file: ${(error as Error).message}`;
    return null;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

export interface GeneratedFile {
  templateId: string;
  templateName: string;
  format: "docx" | "xlsx" | "pdf";
  storageKey: string;
  filename: string;
}

/**
 * Regenerates every document in the submission from its original template, so
 * output is a byte-faithful copy of the upload with values substituted.
 */
export async function generateSubmissionDocuments(
  submissionId: string,
  options: { pdf?: boolean } = {}
): Promise<GeneratedFile[]> {
  const submission = await prisma.submission.findUnique({
    where: { id: submissionId },
    include: { group: { include: { templates: { orderBy: { sortOrder: "asc" } } } } }
  });
  if (!submission) throw new Error("Submission not found");

  const payload = await buildPayload(submissionId);
  const results: GeneratedFile[] = [];

  await prisma.submissionDocument.deleteMany({ where: { submissionId } });

  for (const template of submission.group.templates.filter((t) => t.isPublished)) {
    const base = sanitize(template.name.replace(/\.(docx|xlsx)$/i, ""));

    // This document's own classification, where it overrides the pack's. It
    // goes into `raw` as well as `text` so a region rule can branch on the
    // business unit the document actually belongs to.
    const classification = classificationFor(payload, submission.group, template);
    const text = { ...payload.text, ...classification };
    const raw = { ...payload.raw, ...classification };

    // A standalone form has no original to fill, so its output is written from
    // scratch: a sheet listing what was collected. Everything downstream —
    // storage, the PDF, the archive — treats it as an ordinary .docx.
    const outputType: "docx" | "xlsx" = template.fileType === "xlsx" ? "xlsx" : "docx";

    let filled: Buffer;
    if (template.fileType === "form") {
      filled = buildCoverSheet({
        title: template.name,
        packName: submission.group.name,
        candidate: submission.candidateName ?? submission.candidateEmail,
        issuedOn: new Date().toISOString().slice(0, 10),
        formSchema: template.formSchema,
        fields: await assembleFields(submissionId, { templateId: template.id })
      });
    } else if (template.fileType === "docx") {
      filled = fillDocx(await getFile(template.storageKey), {
        text,
        images: payload.docxImages,
        flags: conditionFlags(parseConditions(template.conditions), raw)
      });
    } else {
      filled = await fillXlsx(await getFile(template.storageKey), {
        text,
        images: payload.xlsxImages,
        numeric: payload.numeric
      });
    }

    const key = await putFile(`generated/${submissionId}`, `${base}.${outputType}`, filled);
    await prisma.submissionDocument.create({
      data: {
        submissionId,
        templateId: template.id,
        format: outputType,
        storageKey: key
      }
    });
    results.push({
      templateId: template.id,
      templateName: template.name,
      format: outputType,
      storageKey: key,
      filename: `${base}.${outputType}`
    });

    if (options.pdf) {
      const pdf = await toPdf(filled, outputType);
      if (pdf) {
        const pdfKey = await putFile(`generated/${submissionId}`, `${base}.pdf`, pdf);
        await prisma.submissionDocument.create({
          data: { submissionId, templateId: template.id, format: "pdf", storageKey: pdfKey }
        });
        results.push({
          templateId: template.id,
          templateName: template.name,
          format: "pdf",
          storageKey: pdfKey,
          filename: `${base}.pdf`
        });
      }
    }
  }

  return results;
}

/** Anything that can go into the download archive, generated or attached. */
export interface ArchiveEntry {
  storageKey: string;
  filename: string;
}

/**
 * The documents the candidate attached to FILE fields. They are not generated
 * from a template, so they ride along in the archive under their own folder
 * rather than being regenerated.
 */
export async function submissionAttachments(submissionId: string): Promise<ArchiveEntry[]> {
  const fields = await assembleFields(submissionId);
  const used = new Set<string>();

  return fields
    .filter((field) => field.type === "FILE")
    .flatMap((field) =>
      parseAttachments(field.value).map((file) => {
        // Two fields may well hold a file called scan.pdf.
        let filename = `attachments/${sanitize(field.name)}-${sanitize(file.name)}`;
        for (let copy = 2; used.has(filename); copy += 1) {
          filename = `attachments/${sanitize(field.name)}-${copy}-${sanitize(file.name)}`;
        }
        used.add(filename);
        return { storageKey: file.key, filename };
      })
    );
}

/** Streams every generated file for a submission as one archive. */
export async function zipSubmission(submissionId: string, files: ArchiveEntry[]) {
  // archiver 8 replaced the callable factory with one class per format.
  const archive = new ZipArchive({ zlib: { level: 9 } });
  const stream = new PassThrough();
  archive.pipe(stream);

  for (const file of files) {
    // A blob that went missing must not cost the reviewer the whole archive.
    const body = await getFile(file.storageKey).catch(() => null);
    if (body) archive.append(body, { name: file.filename });
  }
  await archive.finalize();
  return stream;
}
