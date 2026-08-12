import PizZip from "pizzip";

/**
 * Writing placeholders into a Word file without rebuilding it.
 *
 * The obvious way to insert a `{{tag}}` is to take the preview HTML, edit that,
 * and convert it back with html-to-docx. That is what the editor does, and for
 * the editor it is right: somebody is looking at the page and the HTML *is* what
 * they edited.
 *
 * It is quite wrong for a document nobody has opened. Mammoth's HTML is a
 * reading of a docx, not a copy of one — it has no header image, no footer, no
 * justification, no fonts, no margins, no section properties. Converting it back
 * produces a document that says the same words and looks nothing like the one
 * that was uploaded, and a letter that arrives on a company's letterhead must
 * still arrive on it after a placeholder is added.
 *
 * So this edits the original zip in place. Every `<w:t>` in the body, the
 * headers and the footers is read into one plain string; a caller matches
 * against that string and hands back offsets; those offsets are written back
 * into the very same text nodes. Every other byte of the file is untouched.
 */

/** The parts of a docx that hold text a person reads. */
const TEXT_PART = /^word\/(document|header\d*|footer\d*)\.xml$/;

const TEXT_NODE = /<w:t(\s[^>]*)?>([\s\S]*?)<\/w:t>/g;

interface TextNode {
  path: string;
  /** Offsets of the node's *inner* text within its part's XML. */
  xmlStart: number;
  xmlEnd: number;
  /** Raw inner XML, entities and all. */
  raw: string;
  /** Where this node's text begins in the flattened plain string. */
  plainStart: number;
}

export interface DocxText {
  /** Every readable run, in order, as one string a matcher can work on. */
  text: string;
  nodes: TextNode[];
  parts: Map<string, string>;
}

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'"
};

/** Entities read as their characters; only ever used for scoring, never offsets. */
export function decodeXml(input: string): string {
  return input.replace(/&(amp|lt|gt|quot|apos);/g, (match) => ENTITIES[match] ?? match);
}

function encodeXml(input: string): string {
  return input.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * The document as one string, with a note of where every piece of it lives.
 *
 * Paragraph ends become newlines so a matcher can tell one line from the next.
 * They belong to no node, which is deliberate: nothing can ever be written over
 * one, and a blank run can never span it.
 */
export function readDocxText(buffer: Buffer): DocxText {
  const zip = new PizZip(buffer);
  const paths = Object.keys(zip.files)
    .filter((path) => TEXT_PART.test(path))
    // document.xml first, then headers and footers in a stable order, so the
    // offsets a caller works with do not move between reads of the same file.
    .sort((a, b) => (a === "word/document.xml" ? -1 : b === "word/document.xml" ? 1 : a.localeCompare(b)));

  const nodes: TextNode[] = [];
  const parts = new Map<string, string>();
  let plain = "";

  for (const path of paths) {
    const xml = zip.files[path].asText();
    parts.set(path, xml);

    TEXT_NODE.lastIndex = 0;
    let match: RegExpExecArray | null;
    let previousEnd = 0;

    while ((match = TEXT_NODE.exec(xml)) !== null) {
      const raw = match[2];
      const openLength = match[0].length - raw.length - "</w:t>".length;
      const xmlStart = match.index + openLength;

      // A paragraph or line break between the last run and this one is a break
      // in the text, and reads as one.
      const between = xml.slice(previousEnd, match.index);
      if (/<\/w:p>|<w:br\b/.test(between)) plain += "\n";

      nodes.push({ path, xmlStart, xmlEnd: xmlStart + raw.length, raw, plainStart: plain.length });
      plain += raw;
      previousEnd = match.index + match[0].length;
    }

    // Parts never run into each other.
    plain += "\n";
  }

  return { text: plain, nodes, parts };
}

export interface DocxTagEdit {
  /** Half-open span of `DocxText.text` to replace. */
  start: number;
  end: number;
  /** What to write there, e.g. `{{full_name}}` or `{{%signature}}`. */
  tag: string;
}

/**
 * Writes each edit into the original file and returns the new bytes.
 *
 * A run of underscores in Word is very often split across several `<w:t>`
 * elements — a spell-check boundary, a formatting change, a revision mark — so
 * an edit is applied across every node it touches: the tag replaces the first
 * node's share of the span, and the remaining nodes lose theirs. That is why
 * this works on nodes rather than on a naive string replace over the XML, which
 * would either miss the split runs or corrupt the markup between them.
 */
export function writeDocxTags(buffer: Buffer, edits: DocxTagEdit[]): Buffer {
  const document = readDocxText(buffer);
  if (!edits.length) return buffer;

  /** Per node, the replacements to make within its own raw text. */
  const perNode = new Map<TextNode, { from: number; to: number; insert: string }[]>();

  for (const edit of edits) {
    if (edit.end <= edit.start) continue;
    let written = false;

    for (const node of document.nodes) {
      const nodeStart = node.plainStart;
      const nodeEnd = node.plainStart + node.raw.length;
      if (nodeEnd <= edit.start || nodeStart >= edit.end) continue;

      const from = Math.max(0, edit.start - nodeStart);
      const to = Math.min(node.raw.length, edit.end - nodeStart);
      const list = perNode.get(node) ?? [];
      // The tag lands in the first node the span touches; the rest just lose
      // their piece of the blank.
      list.push({ from, to, insert: written ? "" : encodeXml(edit.tag) });
      perNode.set(node, list);
      written = true;
    }
  }

  // Rewrite each node's text, then splice the results back from the end of each
  // part so an earlier edit never shifts a later offset.
  const rewritten = new Map<TextNode, string>();
  perNode.forEach((list, node) => {
    let text = node.raw;
    list
      .sort((a, b) => b.from - a.from)
      .forEach(({ from, to, insert }) => {
        text = text.slice(0, from) + insert + text.slice(to);
      });
    rewritten.set(node, text);
  });

  const zip = new PizZip(buffer);
  document.parts.forEach((xml, path) => {
    const touched = document.nodes
      .filter((node) => node.path === path && rewritten.has(node))
      .sort((a, b) => b.xmlStart - a.xmlStart);
    if (!touched.length) return;

    let next = xml;
    touched.forEach((node) => {
      next = next.slice(0, node.xmlStart) + rewritten.get(node) + next.slice(node.xmlEnd);
    });
    zip.file(path, next);
  });

  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
}
