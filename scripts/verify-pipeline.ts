/**
 * End-to-end check of the parsing and generation pipelines with no database.
 * Run with: npx tsx scripts/verify-pipeline.ts
 */
import assert from "assert";
import PizZip from "pizzip";
import ExcelJS from "exceljs";
import { buildDocxDefinition, extractDocxTokens, fillDocx } from "../src/lib/docx";
import { buildXlsxDefinition, defaultFormSchema, fillXlsx } from "../src/lib/xlsx";
import { htmlToDocx } from "../src/lib/html-to-docx";
import {
  conditionFlags,
  defaultRuleFor,
  describeRule,
  evaluateConditions,
  reconcileConditions,
  regionKind,
  repeatBlockNames,
  suppressedFields
} from "../src/lib/conditions";
import { suggestFieldName } from "../src/lib/field-names";

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Default Extension="png" ContentType="image/png"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

const RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

function makeDocx(body: string) {
  const zip = new PizZip();
  zip.file("[Content_Types].xml", CONTENT_TYPES);
  zip.folder("_rels")!.file(".rels", RELS);
  const word = zip.folder("word")!;
  word.file(
    "document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`
  );
  word
    .folder("_rels")!
    .file(
      "document.xml.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`
    );
  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
}

async function docxChecks() {
  // The second paragraph splits a placeholder across runs, the way Word does.
  const body = [
    `<w:p><w:r><w:t xml:space="preserve">I am {{full_name}} and my email is {{email}}.</w:t></w:r></w:p>`,
    `<w:p><w:r><w:t xml:space="preserve">Reference {{</w:t></w:r><w:r><w:t xml:space="preserve">employee_id</w:t></w:r><w:r><w:t xml:space="preserve">}} confirmed.</w:t></w:r></w:p>`,
    `<w:p><w:r><w:t xml:space="preserve">Countersigned by {{full_name}}.</w:t></w:r></w:p>`
  ].join("");

  const template = makeDocx(body);

  const tokens = extractDocxTokens(template);
  const names = tokens.map((token) => token.name);
  assert.deepStrictEqual(names, ["full_name", "email", "employee_id", "full_name"], "token order");
  assert.strictEqual(tokens[3].occurrence, 2, "repeat occurrence is counted");

  const definition = await buildDocxDefinition(template);
  assert.strictEqual(definition.kind, "docx");
  assert.strictEqual(
    (definition.html.match(/data-variable=/g) ?? []).length,
    4,
    "every placeholder becomes a slot"
  );
  assert.ok(definition.html.includes('data-variable="employee_id"'), "split run was rejoined");
  assert.ok(!definition.html.includes("{{"), "no raw braces survive into the preview");

  const filled = fillDocx(template, {
    text: { full_name: "Asha Menon", email: "asha@example.com", employee_id: "HYR-0042" }
  });
  const rendered = new PizZip(filled).file("word/document.xml")!.asText();
  assert.ok(rendered.includes("Asha Menon"), "text substituted");
  assert.ok(rendered.includes("HYR-0042"), "split placeholder substituted");
  assert.ok(!rendered.includes("{{"), "no placeholders left behind");
  console.log("docx pipeline ok");
}

/**
 * What the editor saves has to come back as the same document.
 *
 * A field made from a blank on the page and a region marked as a repeat both
 * exist only in the editor's HTML; this proves they survive the trip out to a
 * real .docx and back through the parser an upload uses — including the one
 * thing the file cannot carry, which is whether a region is a repeat.
 */
async function editorRoundTripChecks() {
  const html = [
    `<p>Date: <span class="df-slot" data-variable="date"></span></p>`,
    // A blank turned into a field, exactly as the dialog writes it.
    `<p>I <span class="df-slot" data-variable="prospective_employee"></span> accept the offer.</p>`,
    // data-kind is painted state; it must not confuse the serialiser if it leaks.
    `<div class="df-block" data-block="previous_employers" data-inverted="false" data-kind="repeat" data-active="true">`,
    `<p><span class="df-slot" data-variable="company"></span> until <span class="df-slot" data-variable="left_in"></span></p>`,
    `</div>`,
    `<div class="df-block" data-block="has_relocation" data-inverted="false">`,
    `<p>Relocation up to <span class="df-slot" data-variable="relocation_amount"></span>.</p>`,
    `</div>`
  ].join("");

  const buffer = htmlToDocx(html);
  const xml = new PizZip(buffer).file("word/document.xml")!.asText();
  assert.ok(xml.includes("{{#previous_employers}}"), "repeat opens with a section tag");
  assert.ok(xml.includes("{{/previous_employers}}"), "repeat closes");
  assert.ok(!xml.includes("data-kind"), "painted state never reaches the file");

  const definition = await buildDocxDefinition(buffer);
  assert.deepStrictEqual(
    (definition.blocks ?? []).map((block) => block.name),
    ["previous_employers", "has_relocation"],
    "both regions parsed back, in document order"
  );
  assert.deepStrictEqual(
    definition.tokens.map((token) => token.name),
    ["date", "prospective_employee", "company", "left_in", "relocation_amount"],
    "every field survived the round trip"
  );
  assert.strictEqual(definition.tokens[2].block, "previous_employers", "field knows its region");

  // The file cannot say which region is a repeat, so the stored rules must.
  const stored = [
    { ...defaultRuleFor("previous_employers", false, "repeat"), itemLabel: "employer" },
    defaultRuleFor("has_relocation", false, "condition")
  ];
  const reconciled = reconcileConditions(stored, definition.blocks ?? []);
  assert.strictEqual(regionKind(reconciled[0]), "repeat", "repeat survives a save");
  assert.strictEqual(reconciled[0].itemLabel, "employer", "so does what one entry is called");
  assert.strictEqual(regionKind(reconciled[1]), "condition", "a condition stays a condition");
  assert.deepStrictEqual(repeatBlockNames(reconciled), ["previous_employers"]);
  assert.strictEqual(describeRule(reconciled[0]), "repeats for each employer");

  // A repeat has no tick box to wait on; a condition does.
  const values = { has_relocation: "" };
  const flags = conditionFlags(reconciled, values);
  assert.strictEqual(flags.previous_employers, true, "a repeat prints unconditionally");
  assert.strictEqual(flags.has_relocation, false, "an unticked condition does not");

  const state = evaluateConditions(reconciled, values);
  const off = suppressedFields(definition.tokens, state);
  assert.ok(off.has("relocation_amount"), "a field in a switched-off clause is not asked for");
  assert.ok(!off.has("company"), "a field inside a repeat still is");

  const filled = fillDocx(buffer, {
    text: {
      date: "29 July 2026",
      prospective_employee: "Asha Menon",
      company: "Acme Ltd",
      left_in: "2022",
      relocation_amount: "50000"
    },
    flags
  });
  const rendered = new PizZip(filled).file("word/document.xml")!.asText();
  assert.ok(rendered.includes("Asha Menon"), "field made from a blank prints");
  assert.ok(rendered.includes("Acme Ltd"), "repeat region prints");
  assert.ok(!rendered.includes("Relocation up to"), "switched-off clause is dropped whole");
  assert.ok(!rendered.includes("{{"), "no tags left behind");

  // The blanks in a consent letter are named by the words around them.
  assert.strictEqual(
    suggestFieldName({
      before: "I ",
      selection: "____________________",
      after: "(Prospective Employee) has accepted"
    }),
    "prospective_employee",
    "a parenthetical after the rule names the blank"
  );
  assert.strictEqual(
    suggestFieldName({ before: "for the position of ", selection: "________", after: "and agreed" }),
    "position",
    "otherwise the phrase leading into it does"
  );

  console.log("editor round trip ok");
}

async function xlsxChecks() {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Bank details");
  sheet.addRow(["Employee name", "{{full_name}}"]);
  sheet.addRow(["Account number", "{{account_number}}"]);
  sheet.addRow(["Opening balance", 1000]);
  sheet.getCell("C3").value = { formula: "B3*2", result: 2000 } as ExcelJS.CellFormulaValue;
  const template = Buffer.from(await workbook.xlsx.writeBuffer());

  const definition = await buildXlsxDefinition(template);
  assert.strictEqual(definition.cells.length, 2, "two placeholder cells found");
  assert.strictEqual(definition.cells[0].nearbyLabel, "Employee name", "label picked up from the left");

  const schema = defaultFormSchema(definition);
  assert.deepStrictEqual(schema.sections[0].fields, ["full_name", "account_number"], "reading order");

  const filled = await fillXlsx(template, {
    text: { full_name: "Asha Menon", account_number: "00050100123456" }
  });

  const check = new ExcelJS.Workbook();
  await check.xlsx.load(filled as unknown as ArrayBuffer);
  const out = check.getWorksheet("Bank details")!;
  assert.strictEqual(out.getCell("B1").value, "Asha Menon", "text written");
  assert.strictEqual(
    out.getCell("B2").value,
    "00050100123456",
    "account number stays text, leading zeros intact"
  );
  assert.ok(
    (out.getCell("C3").value as ExcelJS.CellFormulaValue)?.formula === "B3*2",
    "untouched formula survives"
  );
  console.log("xlsx pipeline ok");
}

async function main() {
  await docxChecks();
  await editorRoundTripChecks();
  await xlsxChecks();
  console.log("all pipeline checks passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
