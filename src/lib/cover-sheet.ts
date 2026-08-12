import { htmlToDocx } from "./html-to-docx";
import { formatBytes, parseAttachments } from "./attachments";
import { parseJson } from "./variables";
import type { FieldModel, FormSchema } from "./types";

/**
 * What a standalone form produces when the pack is generated.
 *
 * A DOCX or XLSX template has an original file to fill; a form has none, so the
 * output has to be written from scratch. It is a manifest: every question with
 * its answer, and every uploaded document named, sized and typed, so the pack
 * in the file is a record of what was collected rather than a folder of loose
 * scans nobody can account for.
 *
 * It goes through htmlToDocx — the same serialiser the editor saves with — so
 * the sheet is a real Word file and LibreOffice can turn it into a PDF beside
 * every other document in the pack.
 */

function escape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** An answer as it should read on paper, per field type. */
function present(field: FieldModel, value: string): string {
  const trimmed = (value ?? "").trim();

  if (field.type === "FILE") {
    const files = parseAttachments(value);
    if (!files.length) return "—";
    return files
      .map((file) => `${escape(file.name)} (${formatBytes(file.size)})`)
      .join("<br />");
  }

  if (field.type === "SIGNATURE" || field.type === "IMAGE") {
    return trimmed.startsWith("data:image/") ? "Provided" : "—";
  }

  if (field.type === "CHECKBOX") return trimmed === "true" ? "Yes" : "No";

  return trimmed ? escape(trimmed) : "—";
}

export interface CoverSheetOptions {
  /** The form's own name, used as the heading. */
  title: string;
  packName: string;
  candidate?: string | null;
  /** ISO date the pack was generated. */
  issuedOn?: string;
  /** The form's section layout, so the sheet reads in the order it was asked. */
  formSchema: string;
  /** Every field bound to this form, already resolved for the submission. */
  fields: FieldModel[];
}

/**
 * Builds the sheet's HTML. Separated from the DOCX so the same markup can be
 * shown as a preview in the editor without writing a file.
 */
export function coverSheetHtml(options: CoverSheetOptions): string {
  const byName = new Map(options.fields.map((field) => [field.name, field]));
  const schema = parseJson<FormSchema>(options.formSchema, { sections: [] });

  // Anything the layout does not mention still has to appear — a field dropped
  // from a section is a field the candidate answered and nobody would see.
  const placed = new Set(schema.sections.flatMap((section) => section.fields));
  const orphans = options.fields
    .filter((field) => !placed.has(field.name) && !field.hidden)
    .map((field) => field.name);

  const sections = [
    ...schema.sections,
    ...(orphans.length ? [{ id: "other", title: "Other", fields: orphans }] : [])
  ].filter((section) => section.fields.length);

  const meta = [
    options.candidate ? `<tr><th>Candidate</th><td>${escape(options.candidate)}</td></tr>` : "",
    `<tr><th>Pack</th><td>${escape(options.packName)}</td></tr>`,
    options.issuedOn ? `<tr><th>Generated</th><td>${escape(options.issuedOn)}</td></tr>` : ""
  ]
    .filter(Boolean)
    .join("");

  const body = sections
    .map((section) => {
      const rows = section.fields
        .map((name) => {
          const field = byName.get(name);
          if (!field || field.hidden) return "";
          return `<tr><th>${escape(field.label)}</th><td>${present(field, field.value)}</td></tr>`;
        })
        .filter(Boolean)
        .join("");
      if (!rows) return "";
      return [
        `<h2>${escape(section.title)}</h2>`,
        section.description ? `<p>${escape(section.description)}</p>` : "",
        `<table><tbody>${rows}</tbody></table>`
      ].join("");
    })
    .filter(Boolean)
    .join("");

  const attachmentCount = options.fields
    .filter((field) => field.type === "FILE")
    .reduce((total, field) => total + parseAttachments(field.value).length, 0);

  return [
    `<h1>${escape(options.title)}</h1>`,
    meta ? `<table><tbody>${meta}</tbody></table>` : "",
    body || "<p>No answers were recorded.</p>",
    attachmentCount
      ? `<p>${attachmentCount} document${
          attachmentCount === 1 ? "" : "s"
        } accompany this sheet, filed under <strong>attachments</strong> in the pack.</p>`
      : ""
  ]
    .filter(Boolean)
    .join("");
}

export function buildCoverSheet(options: CoverSheetOptions): Buffer {
  return htmlToDocx(coverSheetHtml(options));
}
