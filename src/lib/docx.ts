import PizZip from "pizzip";
import Docxtemplater from "docxtemplater";
import mammoth from "mammoth";
import type { DocxDefinition } from "./types";

const NAME_RE = "[a-zA-Z0-9_]+";

/**
 * Word frequently splits a typed placeholder across several runs, so `{{name}}`
 * arrives as `{{na` + `me}}` with markup in between. Collapse anything that sits
 * between a pair of braces before we look for names.
 */
function joinSplitPlaceholders(input: string): string {
  return input.replace(/\{\{[\s\S]*?\}\}/g, (match) => match.replace(/<[^>]+>/g, ""));
}

function stripXml(input: string): string {
  return input.replace(/<[^>]+>/g, "");
}

/** Reads document.xml plus every header and footer part. */
function readDocumentParts(buffer: Buffer): string[] {
  const zip = new PizZip(buffer);
  const parts: string[] = [];
  Object.keys(zip.files)
    .filter((name) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(name))
    .forEach((name) => parts.push(zip.files[name].asText()));
  return parts;
}

export interface DocxToken {
  name: string;
  occurrence: number;
  isImage: boolean;
  /** Innermost conditional region this placeholder sits inside, if any. */
  block?: string;
}

export interface DocxBlock {
  name: string;
  /** `{{^name}}` regions render when the flag is false. */
  inverted: boolean;
  /** Placeholder names that live inside this region. */
  fields: string[];
}

/** `{{#name}}`, `{{^name}}` and `{{/name}}` in one pass, in document order. */
const TAG_RE = new RegExp(`\\{\\{\\s*([#^/%]?)\\s*(${NAME_RE})\\s*\\}\\}`, "g");

interface ScanResult {
  tokens: DocxToken[];
  blocks: DocxBlock[];
  warnings: string[];
}

/**
 * Walks the flattened text of a document once, tracking the stack of open
 * regions so every placeholder knows which region it belongs to.
 */
function scanTags(flat: string, seen: Map<string, number>, result: ScanResult) {
  const stack: string[] = [];
  const blockByName = new Map(result.blocks.map((block) => [block.name, block]));

  TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TAG_RE.exec(flat)) !== null) {
    const [, sigil, name] = match;

    if (sigil === "#" || sigil === "^") {
      if (!blockByName.has(name)) {
        const block: DocxBlock = { name, inverted: sigil === "^", fields: [] };
        result.blocks.push(block);
        blockByName.set(name, block);
      }
      stack.push(name);
      continue;
    }

    if (sigil === "/") {
      const open = stack.pop();
      if (open !== name) {
        result.warnings.push(
          `The region {{#${name}}} is closed out of order. Check that every {{#tag}} has a matching {{/tag}}.`
        );
      }
      continue;
    }

    const occurrence = (seen.get(name) ?? 0) + 1;
    seen.set(name, occurrence);
    const block = stack[stack.length - 1];
    result.tokens.push({ name, occurrence, isImage: sigil === "%", block });
    if (block) {
      const entry = blockByName.get(block);
      if (entry && !entry.fields.includes(name)) entry.fields.push(name);
    }
  }

  stack.forEach((name) => {
    result.warnings.push(`The region {{#${name}}} is never closed with {{/${name}}}.`);
  });
}

/**
 * Pulls every `{{name}}` placeholder and every `{{#region}}` out of a docx in
 * document order. Image and signature placeholders are written `{{%name}}` so
 * the generator can substitute a picture rather than text.
 */
export function extractDocxTokens(buffer: Buffer): DocxToken[] {
  return scanDocx(buffer).tokens;
}

export function scanDocx(buffer: Buffer): ScanResult {
  const result: ScanResult = { tokens: [], blocks: [], warnings: [] };
  const seen = new Map<string, number>();
  for (const part of readDocumentParts(buffer)) {
    const flat = stripXml(joinSplitPlaceholders(part));
    scanTags(flat, seen, result);
  }
  return result;
}

/**
 * Rewrites the region tags in the preview HTML into wrapper elements the UI can
 * switch on and off. A region whose tags each sit alone in a paragraph becomes a
 * block-level wrapper; one that opens and closes inside a single paragraph
 * becomes an inline wrapper. Anything that nests badly is left visible with a
 * warning rather than producing broken markup.
 */
function wrapBlocks(html: string, warnings: string[]): string {
  const balanced = checkBalance(html);
  if (!balanced) {
    warnings.push(
      "Conditional regions in this file are not properly nested, so they are shown as plain text. Fix the {{#tag}} / {{/tag}} pairs and upload again."
    );
    return html;
  }

  let output = html;

  // Region tags that own their whole paragraph become block wrappers.
  output = output.replace(
    new RegExp(`<p[^>]*>\\s*\\{\\{\\s*([#^])\\s*(${NAME_RE})\\s*\\}\\}\\s*</p>`, "g"),
    (_full, sigil: string, name: string) =>
      `<div class="df-block" data-block="${name}" data-inverted="${sigil === "^"}">`
  );
  output = output.replace(
    new RegExp(`<p[^>]*>\\s*\\{\\{\\s*/\\s*${NAME_RE}\\s*\\}\\}\\s*</p>`, "g"),
    "</div>"
  );

  // Whatever is left opened and closed mid-sentence.
  output = output.replace(
    new RegExp(`\\{\\{\\s*([#^])\\s*(${NAME_RE})\\s*\\}\\}`, "g"),
    (_full, sigil: string, name: string) =>
      `<span class="df-block df-block-inline" data-block="${name}" data-inverted="${sigil === "^"}">`
  );
  output = output.replace(new RegExp(`\\{\\{\\s*/\\s*${NAME_RE}\\s*\\}\\}`, "g"), "</span>");

  return output;
}

/** True when every region opens and closes in the right order. */
function checkBalance(html: string): boolean {
  const stack: string[] = [];
  TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TAG_RE.exec(html)) !== null) {
    const [, sigil, name] = match;
    if (sigil === "#" || sigil === "^") stack.push(name);
    else if (sigil === "/") {
      if (stack.pop() !== name) return false;
    }
  }
  return stack.length === 0;
}

/**
 * The column widths of every table in document.xml, in document order, read
 * from `w:tblGrid`. A table whose grid is missing or malformed yields an empty
 * entry so the tables after it still line up with their own grids.
 */
function extractTableGrids(xml: string): number[][] {
  const grids: number[][] = [];
  // A table resized with Track Changes on keeps its previous grid nested
  // inside the live one as <w:tblGridChange><w:tblGrid>…</...>. The lazy match
  // below would stop at that inner close tag, so everything from the revision
  // marker on is cut first — only the live columns count.
  const gridRe = /<w:tblGrid>([\s\S]*?)<\/w:tblGrid>/g;
  let grid: RegExpExecArray | null;
  while ((grid = gridRe.exec(xml)) !== null) {
    const live = grid[1].split("<w:tblGridChange")[0];
    const cols: number[] = [];
    let valid = true;
    const colRe = /<w:gridCol\b[^>]*>/g;
    let col: RegExpExecArray | null;
    while ((col = colRe.exec(live)) !== null) {
      const width = col[0].match(/w:w="(\d+)"/);
      if (!width) {
        valid = false;
        break;
      }
      cols.push(Number(width[1]));
    }
    grids.push(valid ? cols : []);
  }
  return grids;
}

/**
 * Mammoth drops Word's column grid, which used to leave every table to size
 * itself by content. The preview lays tables out `table-layout: fixed` so they
 * can never outgrow the paper, and fixed layout reads its column widths from
 * `<colgroup>` — so the grid goes back in, as percentages of the table.
 *
 * Matching is by order of appearance: mammoth converts document.xml only, and
 * a `w:tbl` always carries its own `w:tblGrid` before any table nested inside
 * it opens, so the Nth `<table>` in the HTML belongs to the Nth grid. When the
 * counts disagree — a table inside a text box that mammoth dropped, say — the
 * pairing can no longer be trusted, and every table keeps even columns rather
 * than risk wearing a neighbour's widths. A table without a usable grid is
 * likewise left alone.
 */
function injectTableGrids(html: string, documentXml: string): string {
  // Drawings arrive as <mc:AlternateContent> with the same content in a
  // Choice and a Fallback branch; mammoth reads only the Fallback. Counting
  // both would double every text-box table and shift the pairing, so the
  // Choice branch is dropped before grids are read.
  const grids = extractTableGrids(documentXml.replace(/<mc:Choice\b[\s\S]*?<\/mc:Choice>/g, ""));
  if (!grids.length) return html;
  const tableCount = (html.match(/<table[^>]*>/g) ?? []).length;
  if (tableCount !== grids.length) return html;
  let index = 0;
  return html.replace(/<table[^>]*>/g, (tag) => {
    const grid = grids[index];
    index += 1;
    if (!grid || grid.length < 2) return tag;
    const total = grid.reduce((sum, width) => sum + width, 0);
    if (total <= 0) return tag;
    const cols = grid
      .map((width) => `<col style="width: ${((width / total) * 100).toFixed(2)}%" />`)
      .join("");
    return `${tag}<colgroup>${cols}</colgroup>`;
  });
}

/**
 * Which header and footer part a page actually shows.
 *
 * Word stores up to three of each — first page, even pages, the rest — and the
 * section's `sectPr` says which is which by relationship id. A preview is one
 * page, so the "first" pair is right when the document turns it on and the
 * default pair otherwise. Guessing `header1.xml` gets this wrong on any document
 * with a distinct first page, which is most letterheads.
 */
function referencedParts(zip: PizZip): { header?: string; footer?: string } {
  const document = zip.files["word/document.xml"]?.asText() ?? "";
  const rels = zip.files["word/_rels/document.xml.rels"]?.asText() ?? "";
  if (!document || !rels) return {};

  const targets = new Map<string, string>();
  for (const match of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /Id="([^"]+)"/.exec(match[0])?.[1];
    const target = /Target="([^"]+)"/.exec(match[0])?.[1];
    if (id && target) targets.set(id, `word/${target.replace(/^\/?word\//, "")}`);
  }

  // Only the last section's properties describe the page a preview stands for.
  const sectPr = document.slice(document.lastIndexOf("<w:sectPr"));
  const wantFirst = /<w:titlePg\b/.test(sectPr);

  const pick = (kind: "header" | "footer") => {
    const found = new Map<string, string>();
    for (const match of sectPr.matchAll(
      new RegExp(`<w:${kind}Reference\\b[^>]*>`, "g")
    )) {
      const type = /w:type="([^"]+)"/.exec(match[0])?.[1] ?? "default";
      const id = /r:id="([^"]+)"/.exec(match[0])?.[1];
      const target = id ? targets.get(id) : undefined;
      if (target && zip.files[target]) found.set(type, target);
    }
    return (wantFirst ? found.get("first") : undefined) ?? found.get("default") ?? found.get("first");
  };

  return { header: pick("header"), footer: pick("footer") };
}

/**
 * Renders one header or footer part by lending it the rest of the document.
 *
 * mammoth converts a whole `.docx`, not a fragment, so the part is dressed up
 * as one: its own content becomes the body, and its own relationships, media,
 * styles and numbering come along so a logo resolves to a picture rather than a
 * broken reference. Everything else about the file is left behind, which is the
 * point — this is a rendering, and the original is never touched.
 */
async function renderPart(zip: PizZip, path: string): Promise<string> {
  const xml = zip.files[path]?.asText();
  if (!xml) return "";

  const open = /<w:(hdr|ftr)\b([^>]*)>/.exec(xml);
  if (!open) return "";
  const inner = xml.slice(open.index + open[0].length, xml.lastIndexOf(`</w:${open[1]}>`));
  if (!inner.trim()) return "";

  const shim = new PizZip();
  shim.file(
    "[Content_Types].xml",
    zip.files["[Content_Types].xml"]?.asText() ?? "<Types/>"
  );
  shim.file("_rels/.rels", zip.files["_rels/.rels"]?.asText() ?? "<Relationships/>");
  shim.file("word/document.xml", `<w:document${open[2]}><w:body>${inner}</w:body></w:document>`);
  // The part's own rels become the document's, so r:embed ids resolve.
  shim.file(
    "word/_rels/document.xml.rels",
    zip.files[`word/_rels/${path.split("/").pop()}.rels`]?.asText() ??
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>'
  );
  ["word/styles.xml", "word/numbering.xml", "word/theme/theme1.xml", "word/fontTable.xml"].forEach(
    (name) => {
      const part = zip.files[name];
      if (part) shim.file(name, part.asText());
    }
  );
  Object.keys(zip.files)
    .filter((name) => name.startsWith("word/media/"))
    .forEach((name) => shim.file(name, zip.files[name].asUint8Array()));

  try {
    const result = await mammoth.convertToHtml(
      { buffer: shim.generate({ type: "nodebuffer" }) },
      {
        convertImage: mammoth.images.imgElement(async (image) => {
          const base64 = await image.read("base64");
          return { src: `data:${image.contentType};base64,${base64}` };
        })
      }
    );
    return joinSplitPlaceholders(result.value);
  } catch {
    // A part that will not convert is simply not shown; the body still is.
    return "";
  }
}

/**
 * Carries Word's paragraph alignment through to the preview.
 *
 * mammoth drops it, so a justified contract renders ragged-right and no longer
 * looks like the document that prints. The alignment is stamped onto a class
 * the canvas styles, which is the one piece of formatting worth rescuing this
 * way — everything else it keeps already.
 */
interface MammothParagraph {
  alignment?: string;
  styleId?: string;
  styleName?: string;
}

// `transforms` is real but absent from mammoth's type definitions.
const transforms = (mammoth as unknown as {
  transforms: { paragraph(fn: (p: MammothParagraph) => MammothParagraph): unknown };
}).transforms;

const alignmentTransform = transforms.paragraph((paragraph) => {
  const alignment = paragraph.alignment;
  if (!alignment || alignment === "left") return paragraph;
  // A style name is the only channel mammoth offers into the output, so the
  // alignment is smuggled through one the style map then turns into a class.
  return { ...paragraph, styleId: `Align${alignment}`, styleName: `Align ${alignment}` };
});

const ALIGNMENT_STYLE_MAP = ["both", "center", "right"].map(
  (name) => `p[style-name='Align ${name}'] => p.df-align-${name === "both" ? "justify" : name}:fresh`
);

/**
 * Converts the docx to HTML for the editor and the candidate view, replacing
 * every placeholder with a marker span the React layer mounts an input into.
 */
export async function buildDocxDefinition(buffer: Buffer): Promise<DocxDefinition> {
  const warnings: string[] = [];
  let html = "";

  try {
    const result = await mammoth.convertToHtml(
      { buffer },
      {
        transformDocument: alignmentTransform as never,
        styleMap: [
          "p[style-name='Title'] => h1.doc-title:fresh",
          "p[style-name='Heading 1'] => h2:fresh",
          "p[style-name='Heading 2'] => h3:fresh",
          ...ALIGNMENT_STYLE_MAP,
          "u => u"
        ],
        convertImage: mammoth.images.imgElement(async (image) => {
          const base64 = await image.read("base64");
          return { src: `data:${image.contentType};base64,${base64}` };
        })
      }
    );
    html = result.value;
    result.messages.forEach((m) => warnings.push(m.message));
  } catch (error) {
    warnings.push(`Preview could not be rendered: ${(error as Error).message}`);
  }

  const scan = scanDocx(buffer);
  warnings.push(...scan.warnings);

  let documentXml = "";
  let headerHtml = "";
  let footerHtml = "";
  try {
    const zip = new PizZip(buffer);
    documentXml = zip.files["word/document.xml"]?.asText() ?? "";
    const parts = referencedParts(zip);
    headerHtml = parts.header ? await renderPart(zip, parts.header) : "";
    footerHtml = parts.footer ? await renderPart(zip, parts.footer) : "";
  } catch {
    // Unreadable zip: mammoth already reported it, tables just keep even columns.
  }

  const joined = injectTableGrids(joinSplitPlaceholders(html), documentXml);
  const wrapped = wrapBlocks(joined, warnings);

  const counters = new Map<string, number>();
  const tokens: { name: string; occurrence: number; block?: string }[] = [];
  const blockByToken = new Map(
    scan.tokens.map((token) => [`${token.name}#${token.occurrence}`, token.block])
  );

  const markedHtml = wrapped.replace(
    new RegExp(`\\{\\{\\s*%?(${NAME_RE})\\s*\\}\\}`, "g"),
    (_full, name: string) => {
      const occurrence = (counters.get(name) ?? 0) + 1;
      counters.set(name, occurrence);
      const block = blockByToken.get(`${name}#${occurrence}`);
      tokens.push({ name, occurrence, block });
      return `<span class="df-slot" data-variable="${name}" data-occurrence="${occurrence}"${
        block ? ` data-block="${block}"` : ""
      }></span>`;
    }
  );

  return {
    kind: "docx",
    html: markedHtml,
    ...(headerHtml ? { headerHtml } : {}),
    ...(footerHtml ? { footerHtml } : {}),
    tokens,
    blocks: scan.blocks,
    warnings: warnings.filter(Boolean)
  };
}

export interface DocxImageInput {
  /** Raw bytes of the picture. */
  data: Buffer;
  widthPx: number;
  heightPx: number;
}

export interface FillDocxOptions {
  /** name -> plain text value */
  text: Record<string, string>;
  /** name -> picture, used for IMAGE and SIGNATURE variables */
  images?: Record<string, DocxImageInput>;
  /** region name -> whether it renders, from the template's conditions */
  flags?: Record<string, boolean>;
}

function loadImageModule(images: Record<string, DocxImageInput>) {
  try {
    // Optional dependency: text-only templates work without it.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const ImageModule = require("docxtemplater-image-module-free");
    return new ImageModule({
      centered: false,
      getImage: (tagValue: string) => images[tagValue]?.data ?? Buffer.alloc(0),
      getSize: (_img: Buffer, tagValue: string) => {
        const entry = images[tagValue];
        return entry ? [entry.widthPx, entry.heightPx] : [150, 60];
      }
    });
  } catch {
    return null;
  }
}

/**
 * Produces the filled docx from the original binary, so fonts, tables, headers
 * and page breaks survive untouched.
 */
export function fillDocx(template: Buffer, options: FillDocxOptions): Buffer {
  const images = options.images ?? {};
  const zip = new PizZip(template);
  const modules = [];
  const imageModule = Object.keys(images).length ? loadImageModule(images) : null;
  if (imageModule) modules.push(imageModule);

  const doc = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
    delimiters: { start: "{{", end: "}}" },
    modules,
    nullGetter: () => ""
  });

  // Image tags resolve to their own name; the module then looks the buffer up.
  const data: Record<string, string | boolean> = { ...options.text };
  Object.keys(images).forEach((name) => {
    data[name] = name;
  });
  // Region flags are written last so a region name always wins over a stray
  // text value that happens to share it.
  Object.entries(options.flags ?? {}).forEach(([name, on]) => {
    data[name] = on;
  });

  doc.render(data);
  return doc.getZip().generate({ type: "nodebuffer", compression: "DEFLATE" });
}
