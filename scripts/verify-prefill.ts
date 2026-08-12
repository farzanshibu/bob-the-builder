/**
 * Database-free checks on the pure parts of document analysis and API prefill:
 * how a stored template reads back as text, how a sample API response flattens
 * into paths, and how a JSON value becomes the string a FieldValue stores.
 *
 * These are the pieces where a quiet mistake is expensive — a date that reaches
 * a contract as "2026-09-01T00:00:00.000Z", an account number that loses its
 * leading zeros — so they are checked without a model, a network or a database.
 */
import { docxExcerpt } from "../src/lib/analysis";
import {
  flattenPayload,
  resolvePath,
  coerceValue,
  buildPrefillUrl,
  buildPrefillRequest,
  requestFromCurl
} from "../src/lib/prefill";
import { parseCurl } from "../src/lib/curl";

let failures = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  const ok = a === e;
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${ok ? "" : `\n       got ${a}\n       want ${e}`}`);
}

// --- docxExcerpt -----------------------------------------------------------
const html =
  '<p>I am <span class="df-slot" data-variable="full_name" data-occurrence="1"></span> of ' +
  '<span class="df-slot" data-variable="address" data-occurrence="1"></span>.</p>' +
  '<div class="df-block" data-block="has_relocation" data-inverted="false">' +
  '<p>We pay up to <span class="df-slot" data-variable="relocation_amount" data-occurrence="1"></span>.</p>' +
  "</div><p>Signed &amp; dated</p>";

check(
  "docxExcerpt puts placeholders and regions back, opened AND closed",
  docxExcerpt(html),
  "I am {{full_name}} of {{address}}.\n\n{{#has_relocation}}\nWe pay up to {{relocation_amount}}.\n\n{{/has_relocation}}\nSigned & dated"
);

// An inverted region, one nested inside another, and an ordinary <div> that is
// not a region at all — the three shapes that would each break a naive pair of
// regex replacements and make a sound document read as corrupted.
check(
  "docxExcerpt closes nested and inverted regions in the right order",
  docxExcerpt(
    '<div class="df-block" data-block="outer" data-inverted="false">' +
      "<p>Outer.</p>" +
      '<div class="df-block" data-block="inner" data-inverted="true">' +
      "<p>Inner.</p>" +
      "</div>" +
      "<div><p>Not a region.</p></div>" +
      "</div>"
  ),
  "{{#outer}}\nOuter.\n\n{{^inner}}\nInner.\n\n{{/inner}}\nNot a region.\n\n{{/outer}}"
);

// --- flattenPayload --------------------------------------------------------
const payload = {
  status: "ok",
  data: {
    employee: { emp_nm: "Asha", dt_join: "2026-09-01", ctc: 2750000, ok: true },
    bank: [{ ifsc: "HDFC0001234" }, { ifsc: "OTHER" }],
    empty: [],
    nothing: null
  }
};
const flat = flattenPayload(payload);
check(
  "flattenPayload finds every leaf, arrays via their first entry",
  flat.map((f) => f.path),
  [
    "status",
    "data.employee.emp_nm",
    "data.employee.dt_join",
    "data.employee.ctc",
    "data.employee.ok",
    "data.bank[].ifsc",
    "data.empty",
    "data.nothing"
  ]
);
check(
  "flattenPayload types a date string and an email apart from plain text",
  flat.filter((f) => ["data.employee.dt_join", "status"].includes(f.path)).map((f) => f.type),
  ["string", "date"]
);

// --- resolvePath -----------------------------------------------------------
check("resolvePath reads a nested value", resolvePath(payload, "data.employee.emp_nm"), "Asha");
check("resolvePath [] takes the first entry", resolvePath(payload, "data.bank[].ifsc"), "HDFC0001234");
check("resolvePath [1] takes that entry", resolvePath(payload, "data.bank[1].ifsc"), "OTHER");
check("resolvePath on a missing path is undefined", resolvePath(payload, "data.nope.deep"), undefined);
check("resolvePath past the end of an array is undefined", resolvePath(payload, "data.bank[9].ifsc"), undefined);
check("resolvePath on an empty path is undefined", resolvePath(payload, ""), undefined);

// --- coerceValue -----------------------------------------------------------
check("DATE from an ISO timestamp", coerceValue("2026-09-01T00:00:00.000Z", "DATE"), "2026-09-01");
check("DATE left alone when unparseable", coerceValue("next Tuesday", "DATE"), "next Tuesday");
check("CHECKBOX from a boolean", coerceValue(true, "CHECKBOX"), "true");
check("CHECKBOX from 'yes'", coerceValue("yes", "CHECKBOX"), "true");
check("CHECKBOX from anything else", coerceValue("no", "CHECKBOX"), "false");
check("a leading-zero account number keeps its zeros", coerceValue("00123456789012", "NUMBER"), "00123456789012");
check("a number becomes its digits", coerceValue(2750000, "NUMBER"), "2750000");
check("an array joins", coerceValue(["a", null, "b"], "TEXT"), "a, b");
check("an object yields nothing rather than [object Object]", coerceValue({ a: 1 }, "TEXT"), "");
check("null yields nothing", coerceValue(null, "TEXT"), "");
check("a boolean outside a checkbox reads as a word", coerceValue(false, "TEXT"), "No");

// --- parseCurl -------------------------------------------------------------
const simple = parseCurl(`curl 'https://ats.example.com/api/candidates/asha@example.com'`);
check("a bare GET", [simple.method, simple.url], [
  "GET",
  "https://ats.example.com/api/candidates/asha@example.com"
]);

// The shape a real pasted command takes: continuations, several headers, and
// noise flags that say how curl should behave rather than what to send.
const pasted = parseCurl(`curl -s --compressed -X GET \\
  'https://ats.example.com/api/candidates?email=asha%40example.com&tenant=acme' \\
  -H 'Authorization: Bearer abc.def.ghi' \\
  -H "X-Tenant: acme"`);
check("line continuations, noise flags and several headers", [pasted.method, pasted.url], [
  "GET",
  "https://ats.example.com/api/candidates?email=asha%40example.com&tenant=acme"
]);
check("headers are read whichever way they are quoted", pasted.headers, {
  Authorization: "Bearer abc.def.ghi",
  "X-Tenant": "acme"
});

const posted = parseCurl(
  `curl https://ats.example.com/lookup -H 'Content-Type: application/json' -d '{"email":"asha@example.com","fields":["name"]}'`
);
check("a body implies POST and survives its single quotes", [posted.method, posted.body], [
  "POST",
  '{"email":"asha@example.com","fields":["name"]}'
]);

check(
  "-u becomes a Basic header",
  parseCurl("curl https://x.example.com -u alice:s3cret").headers.Authorization,
  `Basic ${Buffer.from("alice:s3cret").toString("base64")}`
);

// --- requestFromCurl: finding where the address goes -----------------------
check(
  "a literal sample address in the path is marked",
  requestFromCurl(`curl 'https://ats.example.com/api/c/asha@example.com'`, "asha@example.com").url,
  "https://ats.example.com/api/c/{email}"
);
check(
  "a url-encoded sample address is marked too",
  requestFromCurl(`curl 'https://x.example.com/c?email=asha%40example.com'`, "asha@example.com").url,
  "https://x.example.com/c?email={email}"
);
check(
  "an explicit {email} needs no sample at all",
  requestFromCurl(`curl 'https://x.example.com/c/{email}'`, "").url,
  "https://x.example.com/c/{email}"
);
check(
  "the address is found in a POST body",
  requestFromCurl(
    `curl https://x.example.com/lookup -d '{"email":"asha@example.com"}'`,
    "asha@example.com"
  ).body,
  '{"email":"{email}"}'
);

// A command that mentions the address nowhere would fetch the same person for
// every candidate — the one failure that is silent and wrong rather than loud.
let refused = "";
try {
  requestFromCurl(`curl 'https://x.example.com/c/12345'`, "asha@example.com");
} catch (error) {
  refused = (error as Error).message;
}
check("a command with no address anywhere is refused", refused.length > 0, true);

// --- buildPrefillRequest ---------------------------------------------------
const template = {
  method: "POST",
  urlTemplate: "https://x.example.com/c/{email}",
  bodyTemplate: '{"email":"{email}"}',
  headers: { Authorization: "Bearer t" }
};
const built = buildPrefillRequest(template, "a+b@x.com");
check(
  "the address is url-encoded in the path but left plain in the body",
  [built.url, built.body],
  ["https://x.example.com/c/a%2Bb%40x.com", '{"email":"a+b@x.com"}']
);
check("method and headers carry through", [built.method, built.headers.Authorization], [
  "POST",
  "Bearer t"
]);
check(
  "buildPrefillUrl is just the URL half",
  buildPrefillUrl(template, "a@x.com"),
  "https://x.example.com/c/a%40x.com"
);

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
