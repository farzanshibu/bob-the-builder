import PizZip from "pizzip";

/**
 * Serialises the editor's HTML back into a real .docx.
 *
 * The editor works on the same HTML the preview is built from, so saving has to
 * travel the other way: HTML in, WordprocessingML out. Two things matter more
 * than breadth of formatting support.
 *
 * First, a placeholder must come out as one unbroken run. Word itself splits
 * typed text across runs constantly, which is why the parser upstream has to
 * stitch `{{na` + `me}}` back together; by emitting each `{{tag}}` as its own
 * run we guarantee docxtemplater finds it on the way out.
 *
 * Second, the region tags `{{#name}}` and `{{/name}}` have to land in their own
 * paragraphs, because that is what lets docxtemplater drop whole paragraphs
 * rather than leaving empty ones behind.
 */

// --- A very small HTML parser ------------------------------------------------

interface TextNode {
  type: "text";
  value: string;
}

interface ElementNode {
  type: "element";
  tag: string;
  attrs: Record<string, string>;
  children: Node[];
}

type Node = TextNode | ElementNode;

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr"
]);

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”"
};

function decodeEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (full, body: string) => {
    if (body[0] === "#") {
      const code =
        body[1] === "x" || body[1] === "X"
          ? Number.parseInt(body.slice(2), 16)
          : Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    return ENTITIES[body.toLowerCase()] ?? full;
  });
}

function parseAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source)) !== null) {
    const value = match[3] ?? match[4] ?? match[5] ?? "";
    attrs[match[1].toLowerCase()] = decodeEntities(value);
  }
  return attrs;
}

export function parseHtml(html: string): Node[] {
  const root: ElementNode = { type: "element", tag: "#root", attrs: {}, children: [] };
  const stack: ElementNode[] = [root];
  const re = /<!--[\s\S]*?-->|<\/([a-zA-Z][-a-zA-Z0-9]*)\s*>|<([a-zA-Z][-a-zA-Z0-9]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;

  let cursor = 0;
  let match: RegExpExecArray | null;

  const pushText = (raw: string) => {
    if (!raw) return;
    const value = decodeEntities(raw);
    if (!value) return;
    stack[stack.length - 1].children.push({ type: "text", value });
  };

  while ((match = re.exec(html)) !== null) {
    pushText(html.slice(cursor, match.index));
    cursor = match.index + match[0].length;

    if (match[0].startsWith("<!--")) continue;

    if (match[1]) {
      const tag = match[1].toLowerCase();
      // Close the nearest matching element, tolerating stray end tags.
      for (let index = stack.length - 1; index > 0; index -= 1) {
        if (stack[index].tag === tag) {
          stack.length = index;
          break;
        }
      }
      continue;
    }

    const tag = match[2].toLowerCase();
    const rest = match[3] ?? "";
    const selfClosing = rest.trimEnd().endsWith("/");
    const node: ElementNode = {
      type: "element",
      tag,
      attrs: parseAttrs(selfClosing ? rest.trimEnd().slice(0, -1) : rest),
      children: []
    };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing && !VOID_TAGS.has(tag)) stack.push(node);
  }

  pushText(html.slice(cursor));
  return root.children;
}

// --- WordprocessingML output -------------------------------------------------

function escapeXml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

interface RunStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  superscript?: boolean;
  subscript?: boolean;
  code?: boolean;
}

interface Media {
  /** word/media/<name> */
  name: string;
  data: Buffer;
  relId: string;
  contentType: string;
  widthEmu: number;
  heightEmu: number;
}

const EMU_PER_PX = 9525;

class DocxBuilder {
  paragraphs: string[] = [];
  media: Media[] = [];
  private mediaCount = 0;
  private numberingUsed = { bullet: false, ordered: false };

  addMedia(dataUri: string, widthPx: number, heightPx: number): Media | null {
    const match = /^data:(image\/(png|jpeg|jpg|gif));base64,(.+)$/i.exec(dataUri.trim());
    if (!match) return null;
    this.mediaCount += 1;
    const ext = match[2].toLowerCase() === "jpg" ? "jpeg" : match[2].toLowerCase();
    const media: Media = {
      name: `image${this.mediaCount}.${ext}`,
      data: Buffer.from(match[3], "base64"),
      relId: `rIdImg${this.mediaCount}`,
      contentType: match[1].toLowerCase(),
      widthEmu: Math.round((widthPx || 240) * EMU_PER_PX),
      heightEmu: Math.round((heightPx || 120) * EMU_PER_PX)
    };
    this.media.push(media);
    return media;
  }

  useNumbering(kind: "bullet" | "ordered") {
    this.numberingUsed[kind] = true;
  }

  get needsNumbering() {
    return this.numberingUsed.bullet || this.numberingUsed.ordered;
  }
}

function runProps(style: RunStyle): string {
  const parts: string[] = [];
  if (style.code) parts.push(`<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>`);
  if (style.bold) parts.push("<w:b/>");
  if (style.italic) parts.push("<w:i/>");
  if (style.underline) parts.push('<w:u w:val="single"/>');
  if (style.strike) parts.push("<w:strike/>");
  if (style.superscript) parts.push('<w:vertAlign w:val="superscript"/>');
  if (style.subscript) parts.push('<w:vertAlign w:val="subscript"/>');
  return parts.length ? `<w:rPr>${parts.join("")}</w:rPr>` : "";
}

/**
 * Splits text so each `{{…}}` becomes its own run. Word can then never break a
 * placeholder across runs, whatever it does to the surrounding prose.
 */
const TAG_SPLIT_RE = /(\{\{[^{}]*\}\})/g;

function textRuns(text: string, style: RunStyle): string {
  if (!text) return "";
  return text
    .split(TAG_SPLIT_RE)
    .filter((part) => part !== "")
    .map(
      (part) =>
        `<w:r>${runProps(style)}<w:t xml:space="preserve">${escapeXml(part)}</w:t></w:r>`
    )
    .join("");
}

function drawing(media: Media, id: number): string {
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${media.widthEmu}" cy="${media.heightEmu}"/><wp:docPr id="${id}" name="${media.name}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="${media.name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${media.relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${media.widthEmu}" cy="${media.heightEmu}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

const HEADING_STYLE: Record<string, string> = {
  h1: "Title",
  h2: "Heading1",
  h3: "Heading2",
  h4: "Heading3",
  h5: "Heading4",
  h6: "Heading5"
};

function alignmentOf(node: ElementNode): string | null {
  const style = node.attrs.style ?? "";
  const align = /text-align\s*:\s*(left|right|center|justify)/i.exec(style)?.[1]?.toLowerCase();
  if (align) return align === "justify" ? "both" : align;
  if (node.attrs.align) {
    const value = node.attrs.align.toLowerCase();
    return value === "justify" ? "both" : value;
  }
  return null;
}

interface ParaContext {
  style?: string;
  numId?: number;
  level?: number;
  align?: string | null;
}

function paragraph(content: string, context: ParaContext = {}): string {
  const props: string[] = [];
  if (context.style) props.push(`<w:pStyle w:val="${context.style}"/>`);
  if (context.numId !== undefined) {
    props.push(
      `<w:numPr><w:ilvl w:val="${context.level ?? 0}"/><w:numId w:val="${context.numId}"/></w:numPr>`
    );
  }
  if (context.align) props.push(`<w:jc w:val="${context.align}"/>`);
  const pPr = props.length ? `<w:pPr>${props.join("")}</w:pPr>` : "";
  return `<w:p>${pPr}${content}</w:p>`;
}

const INLINE_TAGS = new Set([
  "span",
  "a",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "strike",
  "del",
  "code",
  "sup",
  "sub",
  "br",
  "img",
  "mark",
  "small",
  "font"
]);

function isBlock(node: Node): boolean {
  return node.type === "element" && !INLINE_TAGS.has(node.tag);
}

class Serializer {
  builder = new DocxBuilder();
  private imageCounter = 0;

  /** Inline content of one paragraph. */
  private inline(nodes: Node[], style: RunStyle): string {
    let out = "";
    for (const node of nodes) {
      if (node.type === "text") {
        out += textRuns(node.value, style);
        continue;
      }

      // A region that opened and closed inside one sentence keeps its tags
      // inline, so only the words between them disappear.
      if (node.attrs.class?.includes("df-block") && node.attrs["data-block"]) {
        const name = node.attrs["data-block"];
        const sigil = node.attrs["data-inverted"] === "true" ? "^" : "#";
        out += textRuns(`{{${sigil}${name}}}`, style);
        out += this.inline(node.children, style);
        out += textRuns(`{{/${name}}}`, style);
        continue;
      }

      // A placeholder chip is an atom: it always writes back the exact tag it
      // stands for, whatever the editor rendered inside it.
      if (node.attrs.class?.includes("df-slot") && node.attrs["data-variable"]) {
        const sigil = node.attrs["data-image"] === "true" ? "%" : "";
        out += textRuns(`{{${sigil}${node.attrs["data-variable"]}}}`, style);
        continue;
      }

      const next: RunStyle = { ...style };
      switch (node.tag) {
        case "strong":
        case "b":
          next.bold = true;
          break;
        case "em":
        case "i":
          next.italic = true;
          break;
        case "u":
          next.underline = true;
          break;
        case "s":
        case "strike":
        case "del":
          next.strike = true;
          break;
        case "code":
          next.code = true;
          break;
        case "sup":
          next.superscript = true;
          break;
        case "sub":
          next.subscript = true;
          break;
        case "br":
          out += "<w:r><w:br/></w:r>";
          continue;
        case "img": {
          const width = Number(node.attrs.width) || 240;
          const height = Number(node.attrs.height) || 120;
          const media = this.builder.addMedia(node.attrs.src ?? "", width, height);
          if (media) {
            this.imageCounter += 1;
            out += drawing(media, this.imageCounter);
          }
          continue;
        }
        default:
          break;
      }

      // Inline styles written by the editor's own formatting commands.
      const inlineStyle = node.attrs.style ?? "";
      if (/font-weight\s*:\s*(bold|[6-9]00)/i.test(inlineStyle)) next.bold = true;
      if (/font-style\s*:\s*italic/i.test(inlineStyle)) next.italic = true;
      if (/text-decoration[^;]*underline/i.test(inlineStyle)) next.underline = true;
      if (/text-decoration[^;]*line-through/i.test(inlineStyle)) next.strike = true;

      out += this.inline(node.children, next);
    }
    return out;
  }

  /** True when the node holds only whitespace. */
  private isBlank(nodes: Node[]): boolean {
    return nodes.every(
      (node) =>
        (node.type === "text" && !node.value.trim()) ||
        (node.type === "element" && node.tag !== "img" && node.tag !== "br" && this.isBlank(node.children))
    );
  }

  private tableCell(node: ElementNode, width: number, span: number): string {
    const inner = this.blocks(node.children).join("") || paragraph("");
    const header = node.tag === "th";
    const shading = header ? '<w:shd w:val="clear" w:fill="F4F4F5"/>' : "";
    const gridSpan = span > 1 ? `<w:gridSpan w:val="${span}"/>` : "";
    return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${gridSpan}${shading}</w:tcPr>${inner}</w:tc>`;
  }

  /** How many grid columns one cell covers — merged cells arrive as td[colspan]. */
  private spanOf(cell: ElementNode): number {
    const parsed = Number.parseInt(cell.attrs.colspan ?? "1", 10);
    return Number.isFinite(parsed) && parsed > 1 ? parsed : 1;
  }

  /**
   * The preview parser writes the document's own `w:tblGrid` into each table
   * as a `<colgroup>` of percentages. Reading it back here closes the loop:
   * saving an uploaded template from the editor keeps the columns Word gave
   * it, instead of flattening every table to equal widths. A colgroup that is
   * missing or does not line up with the cells falls back to the even split.
   */
  private columnWidths(table: ElementNode, columns: number): number[] | null {
    const colgroup = table.children.find(
      (child): child is ElementNode => child.type === "element" && child.tag === "colgroup"
    );
    if (!colgroup) return null;
    const cols = colgroup.children.filter(
      (child): child is ElementNode => child.type === "element" && child.tag === "col"
    );
    if (cols.length !== columns) return null;
    const percents = cols.map((col) => {
      const match = /width:\s*([\d.]+)%/.exec(col.attrs.style ?? "");
      return match ? Number(match[1]) : NaN;
    });
    const total = percents.reduce((sum, percent) => sum + percent, 0);
    if (!total || percents.some((percent) => !Number.isFinite(percent) || percent <= 0)) {
      return null;
    }
    return percents.map((percent) => Math.max(1, Math.round((percent / total) * 9360)));
  }

  private table(node: ElementNode): string {
    const rows: ElementNode[] = [];
    const collectRows = (nodes: Node[]) => {
      nodes.forEach((child) => {
        if (child.type !== "element") return;
        if (child.tag === "tr") rows.push(child);
        else if (["thead", "tbody", "tfoot"].includes(child.tag)) collectRows(child.children);
      });
    };
    collectRows(node.children);
    if (!rows.length) return "";

    // Column count means grid columns, so a merged cell counts for every
    // column it covers — otherwise a table whose every row merges somewhere
    // would undercount and its colgroup widths would be thrown away.
    const columns = Math.max(
      ...rows.map((row) =>
        row.children
          .filter(
            (cell): cell is ElementNode =>
              cell.type === "element" && (cell.tag === "td" || cell.tag === "th")
          )
          .reduce((sum, cell) => sum + this.spanOf(cell), 0)
      )
    );
    const even = Math.floor(9360 / Math.max(columns, 1));
    const widths = this.columnWidths(node, columns) ?? Array.from({ length: columns }, () => even);

    const grid = `<w:tblGrid>${widths
      .map((width) => `<w:gridCol w:w="${width}"/>`)
      .join("")}</w:tblGrid>`;

    const body = rows
      .map((row) => {
        const cells = row.children.filter(
          (cell): cell is ElementNode =>
            cell.type === "element" && (cell.tag === "td" || cell.tag === "th")
        );
        // Cells are placed on the grid, not counted: a merged cell is as wide
        // as the columns it spans and carries w:gridSpan so Word keeps the row
        // aligned with the grid.
        let column = 0;
        return `<w:tr>${cells
          .map((cell) => {
            const span = this.spanOf(cell);
            const covered = widths.slice(column, column + span);
            const width = covered.length
              ? covered.reduce((sum, value) => sum + value, 0)
              : even * span;
            column += span;
            return this.tableCell(cell, width, span);
          })
          .join("")}</w:tr>`;
      })
      .join("");

    const borders = ["top", "left", "bottom", "right", "insideH", "insideV"]
      .map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`)
      .join("");

    return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr>${grid}${body}</w:tbl>`;
  }

  private list(node: ElementNode, level: number): string[] {
    const ordered = node.tag === "ol";
    this.builder.useNumbering(ordered ? "ordered" : "bullet");
    const numId = ordered ? 2 : 1;
    const out: string[] = [];

    node.children.forEach((child) => {
      if (child.type !== "element" || child.tag !== "li") return;
      const nested = child.children.filter(
        (grand): grand is ElementNode =>
          grand.type === "element" && (grand.tag === "ul" || grand.tag === "ol")
      );
      const direct = child.children.filter((grand) => !nested.includes(grand as ElementNode));
      out.push(
        paragraph(this.inline(direct, {}), {
          style: "ListParagraph",
          numId,
          level: Math.min(level, 8)
        })
      );
      nested.forEach((sub) => out.push(...this.list(sub, level + 1)));
    });

    return out;
  }

  /** Block-level content. Returns finished `<w:p>` / `<w:tbl>` strings. */
  blocks(nodes: Node[]): string[] {
    const out: string[] = [];
    let pending: Node[] = [];

    const flush = () => {
      if (!pending.length) return;
      if (!this.isBlank(pending)) out.push(paragraph(this.inline(pending, {})));
      pending = [];
    };

    for (const node of nodes) {
      if (!isBlock(node)) {
        pending.push(node);
        continue;
      }
      flush();

      const element = node as ElementNode;

      // A conditional region contributes its tags as standalone paragraphs so
      // docxtemplater removes the whole region, not just its text.
      if (element.attrs.class?.includes("df-block") && element.attrs["data-block"]) {
        const name = element.attrs["data-block"];
        const sigil = element.attrs["data-inverted"] === "true" ? "^" : "#";
        out.push(paragraph(textRuns(`{{${sigil}${name}}}`, {})));
        out.push(...this.blocks(element.children));
        out.push(paragraph(textRuns(`{{/${name}}}`, {})));
        continue;
      }

      switch (element.tag) {
        case "p":
        case "div":
        case "section":
        case "article": {
          const align = alignmentOf(element);
          const content = this.inline(element.children, {});
          // Keep genuinely empty paragraphs: they are the author's spacing.
          out.push(paragraph(content, { align }));
          break;
        }
        case "h1":
        case "h2":
        case "h3":
        case "h4":
        case "h5":
        case "h6":
          out.push(
            paragraph(this.inline(element.children, {}), {
              style: HEADING_STYLE[element.tag],
              align: alignmentOf(element)
            })
          );
          break;
        case "ul":
        case "ol":
          out.push(...this.list(element, 0));
          break;
        case "table":
          out.push(this.table(element));
          // Word needs a paragraph after a table or the next block merges into it.
          out.push(paragraph(""));
          break;
        case "blockquote":
          out.push(
            ...this.blocks(element.children).map((para) =>
              para.replace("<w:p>", '<w:p><w:pPr><w:ind w:left="567"/></w:pPr>')
            )
          );
          break;
        case "hr":
          out.push(
            `<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="D4D4D8"/></w:pBdr></w:pPr></w:p>`
          );
          break;
        case "br":
          out.push(paragraph(""));
          break;
        default:
          out.push(...this.blocks(element.children));
          break;
      }
    }

    flush();
    return out;
  }
}

// --- Package parts -----------------------------------------------------------

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="52"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="0"/><w:spacing w:before="360" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="1"/><w:spacing w:before="280" w:after="100"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="2"/><w:spacing w:before="240" w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="3"/></w:pPr><w:rPr><w:b/><w:sz w:val="22"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading5"><w:name w:val="heading 5"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="4"/></w:pPr><w:rPr><w:b/><w:i/><w:sz w:val="22"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="60"/><w:contextualSpacing/></w:pPr></w:style>
</w:styles>`;

function numberingXml(): string {
  const bulletLevels = Array.from({ length: 9 })
    .map(
      (_unused, level) =>
        `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${
          level % 3 === 0 ? "" : level % 3 === 1 ? "o" : "▪"
        }"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (level + 1)}" w:hanging="360"/></w:pPr><w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol" w:hint="default"/></w:rPr></w:lvl>`
    )
    .join("");

  const orderedLevels = Array.from({ length: 9 })
    .map((_unused, level) => {
      const format = level % 3 === 0 ? "decimal" : level % 3 === 1 ? "lowerLetter" : "lowerRoman";
      return `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="%${
        level + 1
      }."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (level + 1)}" w:hanging="360"/></w:pPr></w:lvl>`;
    })
    .join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${bulletLevels}</w:abstractNum>
<w:abstractNum w:abstractNumId="2"><w:multiLevelType w:val="hybridMultilevel"/>${orderedLevels}</w:abstractNum>
<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
<w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>
</w:numbering>`;
}

function contentTypes(media: Media[]): string {
  const seen = new Set<string>();
  const defaults = media
    .map((entry) => entry.name.split(".").pop() ?? "png")
    .filter((ext) => {
      if (seen.has(ext)) return false;
      seen.add(ext);
      return true;
    })
    .map((ext) => `<Default Extension="${ext}" ContentType="image/${ext}"/>`)
    .join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
${defaults}
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
</Types>`;
}

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

function documentRels(media: Media[]): string {
  const imageRels = media
    .map(
      (entry) =>
        `<Relationship Id="${entry.relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${entry.name}"/>`
    )
    .join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
<Relationship Id="rIdNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>
${imageRels}
</Relationships>`;
}

/**
 * Turns the editor HTML into a .docx buffer. The result goes through the same
 * parser as an uploaded file, so a saved document and an uploaded one are
 * indistinguishable downstream.
 */
export function htmlToDocx(html: string): Buffer {
  const serializer = new Serializer();
  const nodes = parseHtml(html);
  const body = serializer.blocks(nodes);
  if (!body.length) body.push(paragraph(""));

  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
<w:body>${body.join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr></w:body>
</w:document>`;

  const zip = new PizZip();
  zip.file("[Content_Types].xml", contentTypes(serializer.builder.media));
  zip.folder("_rels")!.file(".rels", ROOT_RELS);
  const word = zip.folder("word")!;
  word.file("document.xml", document);
  word.file("styles.xml", STYLES_XML);
  word.file("numbering.xml", numberingXml());
  word.folder("_rels")!.file("document.xml.rels", documentRels(serializer.builder.media));
  if (serializer.builder.media.length) {
    const mediaFolder = word.folder("media")!;
    serializer.builder.media.forEach((entry) => mediaFolder.file(entry.name, entry.data));
  }

  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
}
