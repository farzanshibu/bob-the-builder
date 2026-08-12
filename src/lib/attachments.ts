import type { VariableProperties } from "./types";

/**
 * A FILE field stores its answer the same way every other field does — as one
 * string on FieldValue.value — so aliases, review status and autosave keep
 * working untouched. The string is a JSON list of the documents attached.
 */
export interface Attachment {
  /** Storage key under `uploads/<submissionId>/`. */
  key: string;
  /** Filename as the candidate had it on disk. */
  name: string;
  size: number;
  /** MIME type reported by the browser, empty when it could not tell. */
  type: string;
  uploadedAt: string;
}

/**
 * Ceiling applied when a field sets no maxSizeMb of its own.
 *
 * NEXT_PUBLIC_, because the upload box checks the size before sending and the
 * submit route checks it again after. A server-only variable would read as
 * undefined in the browser, and the two ends would police different limits.
 */
export const MAX_UPLOAD_MB = Number(process.env.NEXT_PUBLIC_MAX_UPLOAD_MB || 10);

export function parseAttachments(value: string | null | undefined): Attachment[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is Attachment =>
        Boolean(entry) && typeof entry.key === "string" && typeof entry.name === "string"
    );
  } catch {
    // The field was some other type before an admin switched it to FILE.
    return [];
  }
}

export function serializeAttachments(list: Attachment[]): string {
  return list.length ? JSON.stringify(list) : "";
}

export function formatBytes(bytes: number): string {
  if (!bytes) return "0 KB";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** What the printed document shows where a FILE placeholder sits. */
export function attachmentSummary(value: string): string {
  return parseAttachments(value)
    .map((file) => file.name)
    .join(", ");
}

/** The ready-made answers to "which documents do you accept here?". */
export const ACCEPT_PRESETS: { value: string; label: string; hint: string }[] = [
  { value: "", label: "Any file", hint: "any file" },
  { value: "application/pdf", label: "PDF only", hint: "PDF" },
  {
    value: "application/pdf,image/png,image/jpeg",
    label: "PDF or photo",
    hint: "PDF, PNG or JPEG"
  },
  { value: "image/png,image/jpeg", label: "Photo or scan", hint: "PNG or JPEG" },
  {
    value:
      ".doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    label: "Word document",
    hint: "DOC or DOCX"
  },
  {
    value:
      ".xls,.xlsx,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    label: "Spreadsheet",
    hint: "XLS or XLSX"
  }
];

/** A short phrase for the hint under an upload box. */
export function acceptHint(accept: string | undefined): string {
  const cleaned = (accept ?? "").trim();
  const preset = ACCEPT_PRESETS.find((entry) => entry.value === cleaned);
  if (preset) return preset.hint;
  return cleaned
    .split(",")
    .map((token) => token.trim())
    .filter(Boolean)
    .map((token) =>
      token.startsWith(".")
        ? token.slice(1).toUpperCase()
        : token.replace(/^.+\//, "").replace(/^\*$/, "any").toUpperCase()
    )
    .filter((token, index, all) => all.indexOf(token) === index)
    .join(", ");
}

/**
 * The same rule the browser's own `accept` attribute follows, repeated on the
 * server: a token is an extension, a `type/*` family, or an exact MIME type.
 * The browser filter is a convenience, not a check — this one decides.
 */
export function fileMatchesAccept(
  accept: string | undefined,
  file: { name: string; type: string }
): boolean {
  const tokens = (accept ?? "")
    .split(",")
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);
  if (!tokens.length) return true;

  const name = file.name.toLowerCase();
  const type = (file.type || "").toLowerCase();

  return tokens.some((token) => {
    if (token.startsWith(".")) return name.endsWith(token);
    if (token.endsWith("/*")) return type.startsWith(token.slice(0, -1));
    return type === token;
  });
}

export function maxBytesFor(properties: VariableProperties): number {
  const mb = properties.maxSizeMb && properties.maxSizeMb > 0 ? properties.maxSizeMb : MAX_UPLOAD_MB;
  return mb * 1024 * 1024;
}
