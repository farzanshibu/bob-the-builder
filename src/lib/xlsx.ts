import ExcelJS from "exceljs";
import type { FormSchema, XlsxDefinition, XlsxCellRef } from "./types";

const PLACEHOLDER = /\{\{\s*%?([a-zA-Z0-9_]+)\s*\}\}/g;

function cellText(cell: ExcelJS.Cell): string {
  const value = cell.value as unknown;
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "object") {
    const rich = value as { richText?: { text: string }[]; text?: string; result?: unknown };
    if (Array.isArray(rich.richText)) return rich.richText.map((r) => r.text).join("");
    if (typeof rich.text === "string") return rich.text;
    if (rich.result !== undefined) return String(rich.result);
  }
  return "";
}

/** Uses the cell to the left, then the cell above, as the human label for a field. */
function findNearbyLabel(sheet: ExcelJS.Worksheet, row: number, col: number): string | undefined {
  const candidates = [
    col > 1 ? sheet.getCell(row, col - 1) : null,
    row > 1 ? sheet.getCell(row - 1, col) : null
  ];
  for (const cell of candidates) {
    if (!cell) continue;
    const text = cellText(cell).replace(PLACEHOLDER, "").trim();
    if (text && text.length < 60) return text.replace(/[:*]\s*$/, "");
  }
  return undefined;
}

export async function buildXlsxDefinition(buffer: Buffer): Promise<XlsxDefinition> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);

  const cells: XlsxCellRef[] = [];
  const sheets: string[] = [];
  const warnings: string[] = [];

  workbook.eachSheet((sheet) => {
    sheets.push(sheet.name);
    sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        const raw = cellText(cell);
        if (!raw || !/\{\{/.test(raw)) return;
        PLACEHOLDER.lastIndex = 0;
        if (!PLACEHOLDER.test(raw)) {
          warnings.push(`${sheet.name}!${cell.address} contains braces but no valid variable name.`);
          return;
        }
        cells.push({
          sheet: sheet.name,
          cell: cell.address,
          raw,
          nearbyLabel: findNearbyLabel(sheet, rowNumber, colNumber)
        });
      });
    });
  });

  return { kind: "xlsx", sheets, cells, warnings };
}

/**
 * Every non-empty cell, as `Sheet!A1\ttext` lines.
 *
 * The parsed definition records only the cells that already hold a placeholder,
 * which is all the filler needs but far too little to *read* a workbook: a
 * question with no `{{tag}}` beside it is invisible there, and that is exactly
 * the kind of gap document analysis exists to find. So the original binary is
 * re-read whole. `limit` keeps a 50-sheet workbook from swamping a prompt.
 */
export async function sheetOutline(buffer: Buffer, limit = 600): Promise<string> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);

  const lines: string[] = [];
  let truncated = false;

  workbook.eachSheet((sheet) => {
    if (lines.length >= limit) {
      truncated = true;
      return;
    }
    lines.push(`# sheet: ${sheet.name}`);
    sheet.eachRow({ includeEmpty: false }, (row) => {
      row.eachCell({ includeEmpty: false }, (cell) => {
        if (lines.length >= limit) {
          truncated = true;
          return;
        }
        const text = cellText(cell).trim();
        if (text) lines.push(`${sheet.name}!${cell.address}\t${text}`);
      });
    });
  });

  if (truncated) lines.push(`… (truncated at ${limit} cells)`);
  return lines.join("\n");
}

export function namesInCell(raw: string): string[] {
  const names: string[] = [];
  PLACEHOLDER.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PLACEHOLDER.exec(raw)) !== null) names.push(match[1]);
  return names;
}

/** One section per sheet, fields in reading order. Admins can rearrange it later. */
export function defaultFormSchema(definition: XlsxDefinition): FormSchema {
  const bySheet = new Map<string, string[]>();
  definition.cells.forEach((cell) => {
    const list = bySheet.get(cell.sheet) ?? [];
    namesInCell(cell.raw).forEach((name) => {
      if (!list.includes(name)) list.push(name);
    });
    bySheet.set(cell.sheet, list);
  });

  const sections = Array.from(bySheet.entries())
    .filter(([, fields]) => fields.length > 0)
    .map(([sheet, fields], index) => ({
      id: `section_${index + 1}`,
      title: sheet,
      fields
    }));

  // Sheets are the author's own grouping, so a workbook with more than one is
  // asked a sheet at a time rather than as one endless page.
  return { sections, wizard: sections.length > 1 };
}

export interface FillXlsxOptions {
  text: Record<string, string>;
  /** name -> PNG/JPEG bytes, anchored to the cell that held the placeholder. */
  images?: Record<string, Buffer>;
  /** Variables typed as Number, written as real numbers so Excel can calculate on them. */
  numeric?: string[];
}

/**
 * Writes submitted values into the original workbook. Only placeholder cells are
 * touched, so formulas, charts and formatting on every other cell survive.
 */
export async function fillXlsx(template: Buffer, options: FillXlsxOptions): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(template as unknown as ArrayBuffer);
  const images = options.images ?? {};
  const numeric = new Set(options.numeric ?? []);

  workbook.eachSheet((sheet) => {
    sheet.eachRow({ includeEmpty: false }, (row) => {
      row.eachCell({ includeEmpty: false }, (cell) => {
        const raw = cellText(cell);
        if (!raw || !/\{\{/.test(raw)) return;

        const names = namesInCell(raw);
        const imageName = names.find((name) => images[name]);

        if (imageName && names.length === 1 && raw.trim().replace(PLACEHOLDER, "").trim() === "") {
          const imageId = workbook.addImage({
            buffer: images[imageName] as unknown as ExcelJS.Buffer,
            extension: "png"
          });
          const col = Number(cell.col) - 1;
          const rowIndex = Number(cell.row) - 1;
          sheet.addImage(imageId, {
            tl: { col, row: rowIndex },
            ext: { width: 160, height: 64 }
          });
          cell.value = "";
          return;
        }

        PLACEHOLDER.lastIndex = 0;
        const filled = raw.replace(PLACEHOLDER, (_m, name: string) => options.text[name] ?? "");

        // Only fields the admin typed as Number become numbers. Everything else
        // stays text, so account numbers and IDs keep their leading zeros.
        const isNumeric =
          names.length === 1 &&
          numeric.has(names[0]) &&
          raw.trim() === `{{${names[0]}}}` &&
          filled !== "" &&
          /^-?\d+(\.\d+)?$/.test(filled);

        cell.value = isNumeric ? Number(filled) : filled;
      });
    });
  });

  const out = await workbook.xlsx.writeBuffer();
  return Buffer.from(out);
}
