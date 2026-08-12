/**
 * Database-free checks on the part of document analysis that writes into a
 * contract: finding the ruled blanks on a page, and deciding which one a quoted
 * sentence refers to.
 *
 * This is the code with the least margin for error in the product. Putting a
 * placeholder in the wrong sentence of something a person signs is not a bug
 * they will notice on the screen — it is a bug they notice in the printed
 * document, after it has been sent. Every case below is one that actually went
 * wrong against a real consent letter before it was fixed.
 */
import PizZip from "pizzip";
import { docxExcerpt, findBlankSites, matchScore, planPlacements } from "../src/lib/analysis";
import { readDocxText, writeDocxTags } from "../src/lib/docx-edit";
import { extractDocxTokens, fillDocx } from "../src/lib/docx";

let failures = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  const ok = a === e;
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${ok ? "" : `\n       got ${a}\n       want ${e}`}`);
}

/**
 * Where every field lands, as the real thing decides it — all fields at once,
 * so ties break the way they do in the product rather than the way a
 * one-field-at-a-time helper would pretend.
 */
function placeAll(html: string, fields: { name: string; evidence?: string }[]) {
  const placement = planPlacements(findBlankSites(html), fields);
  return Object.fromEntries(fields.map((f, i) => [f.name, placement.get(i) ?? -1]));
}

/** Placements as `name → [blank, blank…]`, for a name that fills several. */
function placeShared(html: string, fields: { name: string; evidence?: string }[]) {
  const placement = planPlacements(findBlankSites(html), fields);
  const out: Record<string, number[]> = {};
  fields.forEach((f, i) => {
    const site = placement.get(i);
    if (site === undefined) return;
    (out[f.name] ??= []).push(site);
  });
  Object.values(out).forEach((list) => list.sort((a, b) => a - b));
  return out;
}

// --- findBlankSites --------------------------------------------------------

check(
  "a rule of underscores is a blank",
  findBlankSites("<p>Name: ______ here</p>").length,
  1
);
check(
  "two rules separated only by a space are ONE blank a person writes one answer on",
  findBlankSites("<p>_______________ __________________ (address)</p>").length,
  1
);
check(
  "two rules with words between them are two blanks",
  findBlankSites("<p>_______ (Name) __________ (address)</p>").length,
  2
);
check(
  "a rule split across a run boundary is still one blank",
  findBlankSites("<p><strong>______</strong><em>______</em> (address)</p>").length,
  1
);
check(
  "underscores inside a tag are markup, not a blank",
  findBlankSites('<p><img src="data:image/png;base64,AAA___BBB" /> ______ </p>').length,
  1
);
check("punctuation shorter than three characters is not a blank", findBlankSites("<p>a__b</p>").length, 0);

// --- matchScore ------------------------------------------------------------

// The passage that kept going wrong: an address rule and an execution date one
// line apart, sharing most of their vocabulary.
const SHIPPING = `<p>My complete postal address for shipping the hardware is</p>
<p>_____________________________________(Employee Name)</p>
<p>_______________________________ __________________________ (address)</p>
<p>On this day ____________, I have executed this undertaking to CDPL.</p>
<p>Signature _________</p>
<p>(Name) ___________________</p>
<p>Address:</p>
<p>Witness: Signature________________________</p>
<p>Name and address: ______________________</p>`;

check("the shipping passage has seven blanks once adjacent rules merge", findBlankSites(SHIPPING).length, 7);

/**
 * The fields as the model actually reported them for this passage, in the order
 * it read them. `employee_signature_address` quotes a line with no rule on it,
 * which is the case that used to shift everything after it down the page.
 */
const FIELDS = [
  { name: "shipping_employee_name", evidence: "_____________________________________(Employee Name)" },
  { name: "shipping_address", evidence: "_______________________________ __________________________ (address)" },
  { name: "execution_date", evidence: "On this day ____________, I have executed this undertaking" },
  { name: "employee_signature", evidence: "Signature _________" },
  { name: "employee_printed_name", evidence: "(Name) ___________________" },
  { name: "employee_signature_address", evidence: "Address:" },
  { name: "witness_signature", evidence: "Witness: Signature________________________" },
  { name: "witness_name_and_address", evidence: "Name and address: ______________________" }
];

check("every field lands on its own blank, in document order", placeAll(SHIPPING, FIELDS), {
  shipping_employee_name: 0,
  shipping_address: 1,
  execution_date: 2,
  employee_signature: 3,
  employee_printed_name: 4,
  // No rule in the quote, so nothing to write into — reported, never guessed.
  employee_signature_address: -1,
  witness_signature: 5,
  witness_name_and_address: 6
});

check("scoring a quote with no blank yields nothing", matchScore("Address:", findBlankSites(SHIPPING)[3]), 0);

// A blank at the end of a line quotes nothing after it. That side is unknown,
// not a match, and scoring it as one handed the wrong blank a free half mark.
const TAIL = `<p>Signature _________</p><p>Countersigned _________</p>`;
check(
  "a quote with only a lead-in still picks the right one",
  placeAll(TAIL, [{ name: "countersigned", evidence: "Countersigned _________" }]).countersigned,
  1
);

// Two entries can never share one blank.
check(
  "a blank is claimed by exactly one field",
  new Set(Object.values(placeAll(SHIPPING, FIELDS)).filter((i) => i >= 0)).size,
  7
);

// --- one answer, several blanks --------------------------------------------

/**
 * The reason this matters: the same person's name is asked for three times on
 * one page. Under one name it is one question the candidate answers once, and
 * three spots that have to be written into — so three entries share the name
 * and are told apart by what each quotes.
 */
const REPEATED = `<p>I ____________________(Prospective Employee) accept the offer.</p>
<p>Shipping to _____________________________________(Employee Name)</p>
<p>Signed, (Name) ___________________</p>`;

check("one name fills every blank that asks for it", placeShared(REPEATED, [
  { name: "employee_name", evidence: "I ____________________(Prospective Employee) accept" },
  { name: "employee_name", evidence: "Shipping to _____________________________________(Employee Name)" },
  { name: "employee_name", evidence: "Signed, (Name) ___________________" }
]), { employee_name: [0, 1, 2] });

// Repeated names must not all collapse onto the first entry's expected position,
// or the ordering prior drags every one of them to the top of the page.
check(
  "repeated entries keep their own place in the document",
  placeAll(REPEATED, [
    { name: "employee_name", evidence: "I ____________________(Prospective Employee) accept" },
    { name: "employee_name", evidence: "Signed, (Name) ___________________" }
  ]),
  { employee_name: 2 }
);

// --- docxExcerpt, which feeds the model in the first place -----------------

check(
  "regions are opened and closed, so a sound document does not read as broken",
  docxExcerpt(
    '<div class="df-block" data-block="clause" data-inverted="false"><p>Body.</p></div>'
  ),
  "{{#clause}}\nBody.\n\n{{/clause}}"
);

// --- writing into the file without rebuilding it ---------------------------

/**
 * A stand-in docx carrying the things a rebuild loses: a header, a footer, a
 * picture, styles and numbering. Only `word/document.xml` may ever change.
 */
function sampleDocx(body: string): Buffer {
  const zip = new PizZip();
  // Enough real OOXML scaffolding that docxtemplater will open it: without the
  // content types and the package relationship it reports the file as corrupt.
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Default Extension="png" ContentType="image/png"/>` +
      `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
      `</Types>`
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
      `</Relationships>`
  );
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`
  );
  zip.file(
    "word/document.xml",
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`
  );
  zip.file("word/header1.xml", "<w:hdr><w:p><w:r><w:t>Culinary Digital</w:t></w:r></w:p></w:hdr>");
  zip.file("word/footer1.xml", "<w:ftr><w:p><w:r><w:t>culinarydigital.com</w:t></w:r></w:p></w:ftr>");
  zip.file("word/media/image1.png", Buffer.from("89504e470d0a1a0a", "hex"));
  zip.file("word/styles.xml", "<w:styles><w:style w:styleId='Title'/></w:styles>");
  zip.file("word/numbering.xml", "<w:numbering/>");
  return zip.generate({ type: "nodebuffer" });
}

const para = (runs: string) => `<w:p><w:r>${runs}</w:r></w:p>`;
const SAMPLE = sampleDocx(
  para("<w:t>Name ____________ (Employee)</w:t>") +
    // Word splits a rule across runs constantly; this is that case.
    para("<w:t>Signed </w:t></w:r><w:r><w:t>______</w:t></w:r><w:r><w:t>______</w:t>")
);

const before = new PizZip(SAMPLE).files;
const read = readDocxText(SAMPLE);
const blanks = findBlankSites(read.text);

check("the file's own text is read, headers and footers included", read.text.includes("Culinary Digital"), true);
check("a rule split across runs still reads as one blank", blanks.length, 2);

const edited = writeDocxTags(SAMPLE, [
  { start: blanks[0].start, end: blanks[0].end, tag: "{{employee_name}}" },
  { start: blanks[1].start, end: blanks[1].end, tag: "{{%signature}}" }
]);
const after = new PizZip(edited).files;

const digest = (files: Record<string, { asUint8Array(): Uint8Array }>, name: string) =>
  Buffer.from(files[name].asUint8Array()).toString("base64");

check(
  "every part except the body is byte-identical",
  ["word/header1.xml", "word/footer1.xml", "word/media/image1.png", "word/styles.xml", "word/numbering.xml"].filter(
    (name) => digest(before, name) !== digest(after, name)
  ),
  []
);
check("the part list is unchanged", Object.keys(before).sort().join(), Object.keys(after).sort().join());

const body = new PizZip(edited).files["word/document.xml"].asText();
check("the tag is written into the body", /\{\{employee_name\}\}/.test(body), true);
check("a picture tag keeps its sigil", /\{\{%signature\}\}/.test(body), true);
check("no rule survives where a tag went", /_{3,}/.test(body), false);
check(
  "the tag lands in one run, so the parser sees it whole",
  extractDocxTokens(edited).map((t) => `${t.isImage ? "%" : ""}${t.name}`),
  ["employee_name", "%signature"]
);
check("the words around the edit are untouched", body.includes("(Employee)") && body.includes("Signed"), true);

// --- what comes out is what went in ----------------------------------------

/**
 * The export is the uploaded file with its answers written in — not a rendering
 * of it. Generation reloads the original binary and substitutes into it, so
 * everything that makes a document look like itself has to survive untouched.
 * The PDF is LibreOffice's conversion of that same filled file, so it inherits
 * whatever this keeps.
 */
const TEMPLATE = sampleDocx(para("<w:t>I, {{full_name}}, agree.</w:t>") + para("<w:t>Signed {{%signature}}</w:t>"));
const filled = fillDocx(TEMPLATE, {
  text: { full_name: "Asha Menon" },
  images: { signature: { data: Buffer.from("89504e470d0a1a0a", "hex"), widthPx: 150, heightPx: 60 } }
});

const inParts = new PizZip(TEMPLATE).files;
const outParts = new PizZip(filled).files;

check(
  "the letterhead, footer, styles and numbering come out untouched",
  ["word/header1.xml", "word/footer1.xml", "word/styles.xml", "word/numbering.xml"].filter(
    (name) => digest(inParts, name) !== digest(outParts, name)
  ),
  []
);
check(
  "the answer is printed and no placeholder survives",
  (() => {
    const body = new PizZip(filled).files["word/document.xml"].asText().replace(/<[^>]+>/g, "");
    return [body.includes("Asha Menon"), /\{\{/.test(body)];
  })(),
  [true, false]
);

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
