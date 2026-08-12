# Document Filler

Upload DOCX and Excel templates, configure their `{{placeholders}}` as typed form fields, let a
candidate fill them inside a rendering of the real document, review the answers field by field, and
export the filled originals as DOCX, XLSX, PDF or one ZIP.

Built on Next.js 16 (App Router) + Prisma 7 + SQLite, with local disk storage.

---

## Run it

```bash
npm install
cp .env.example .env
npm run setup      # prisma generate + db push + seed
npm run dev
```

Then open:

| What | Where |
| --- | --- |
| Dashboard | http://localhost:3000/admin |
| Review queue | http://localhost:3000/admin/submissions |
| Document packs | http://localhost:3000/admin/groups |
| Candidate link, blank | http://localhost:3000/fill/demo-fill-link |
| Candidate link, changes requested | http://localhost:3000/fill/demo-changes-requested |
| Witness link | http://localhost:3000/witness/demo-witness-link |

The seed creates an **Onboarding pack** with a DOCX offer letter and an XLSX bank mandate that share
`full_name` and `employee_id`, so cross-document value sharing is visible immediately. The offer
letter carries three conditional regions, and five submissions are spread across the lifecycle so the
dashboard, the queue and the turnaround figure all open with something to say.

`npm run verify` runs a database-free smoke test of three things: the parsing and generation
pipelines, the value coercion and curl parsing behind API prefill, and the blank-matching that
decides where a suggested placeholder gets written into a contract.

### Gemini on Vertex AI

Two screens use a model, and both are advisory: reading an uploaded document so an admin can check
how it was templated, and reading a prefill API's sample response into a schema. Leave it unset and
everything else works exactly as before — the wizard says so and the mapping is filled in by hand.

```bash
GOOGLE_CLOUD_PROJECT="my-gcp-project"
GOOGLE_APPLICATION_CREDENTIALS="/etc/secrets/vertex-sa.json"   # needs roles/aiplatform.user
```

Locally, `GOOGLE_VERTEX_ACCESS_TOKEN="$(gcloud auth print-access-token)"` is quicker and lasts an
hour. `VERTEX_API_KEY` works for Vertex in express mode. The model defaults to
`gemini-3.1-pro-preview` on the global endpoint; `GEMINI_MODEL`, `GOOGLE_CLOUD_LOCATION` and
`VERTEX_BASE_URL` override that last one being for a private endpoint or a proxy.

**Nothing about filling, validation, review or generation touches a model.** A pack whose documents
were never read still fills, reviews and prints exactly as it always did.

### PDF export

PDFs are produced by handing the **filled** DOCX/XLSX to LibreOffice — the same file the pack
exports, with its answers already in it — which is the only reliable way to keep the original
layout. There is no second rendering path that could disagree with the first. Install it and point
`SOFFICE_BIN` at the binary:

```bash
sudo apt install libreoffice        # or: brew install --cask libreoffice
```

Without LibreOffice everything still works; the ZIP simply contains no PDFs, and
`pdfUnavailableReason()` says why rather than leaving somebody to wonder.

### Signing in

Out of the box the console is open and `src/lib/auth.ts` hands out a development
identity, which is what makes `npm run dev` enough to see the whole product.

Set three variables and it goes behind your Keycloak realm instead:

```bash
KEYCLOAK_ISSUER="https://sso.example.com/realms/acme"
KEYCLOAK_CLIENT_ID="document-filler"
SESSION_SECRET="$(openssl rand -base64 32)"
```

In Keycloak the client wants **Standard flow** on, **PKCE method S256**,
`http://localhost:3000/api/auth/callback` as a valid redirect URI and
`http://localhost:3000/login` as a valid post-logout URI. A public client needs
no secret; a confidential one adds `KEYCLOAK_CLIENT_SECRET`.

Realm roles map onto the four roles the schema has always had —
`super_admin`, `template_creator`, `reviewer`, `candidate` by default, and
whatever your realm already calls them if you set `KEYCLOAK_ROLE_SUPER_ADMIN`
and its three siblings. Someone holding several is treated as the most capable
one. Someone holding none can sign in but is turned away from the console.

`/fill/…` and `/witness/…` stay open. Those links are the credential — putting
them behind the realm would mean a Keycloak account for every candidate.

---

## Writing a template

Most real documents do not arrive as templates. A consent letter comes as prose with rules ruled
across it — `I ______________(Prospective Employee) has accepted the offer…` — and the placeholders
have to be made from what is already on the page. Select a blank in the editor and press **⌘E**, or
*Insert field → New field from selection*. The dialog reads the words around the blank to name it:
a parenthetical straight after the rule wins (`______(joining date)` → `joining_date`), then the
words the selection replaces, then the phrase leading into it (`for the position of ______` →
`position`). The name, label and type are all editable before anything is written.

The same dialog's other tab inserts a field the pack already has, which is how two documents come to
share one answer. Typing a name that already exists does the same thing rather than failing — the
dialog says so and binds to the existing field.

You can also put placeholders in the Word or Excel file by hand, exactly as you would type them:

```
I am {{full_name}} and my email is {{email}}.
Employee reference: {{employee_id}}
```

For a picture or a signature, prefix the name with `%` so the generator inserts an image instead of
text:

```
{{%signature}}
```

Names must match `[a-zA-Z0-9_]+`. Word often splits a typed placeholder across several runs; the
parser rejoins them, so you do not need to retype anything.

### Regions

A region is `{{#name}} … {{/name}}` wrapped around part of the document. There are two kinds, and
because the Word file writes them identically, which one a region is lives on its rule in
`DocumentTemplate.conditions` and travels with the template through every save.

#### Conditions

Wrap anything that should only appear sometimes in docxtemplater's section syntax. The region is
dropped whole — paragraphs, headings, tables and all — when its condition does not hold:

```
{{#has_relocation}}
Relocation
We will reimburse relocation costs up to {{relocation_amount}}.
{{/has_relocation}}

{{^has_probation_waiver}}
This appointment carries a probation period of six months.
{{/has_probation_waiver}}
```

`{{#name}}` prints when `name` is true; `{{^name}}` prints when it is false.

Each region resolves to one boolean, and there are two ways to decide it:

- **A tick box.** Every region detected in a file gets a checkbox of the same name, which is exactly
  what docxtemplater already means by the tag. Someone ticks *Relocating for this role* and the
  clause appears.
- **A rule.** Open the document, go to **Logic**, and point the region at any other field instead:
  *show when Annual salary is at least 2500000*. Nobody has to remember to tick "senior" on a ₹25L
  offer. Rules combine with match-all or match-any, and read `is`, `contains`, `is empty`, and the
  numeric comparisons.

The same boolean drives all three surfaces, so what an admin sees in the editor is what the
candidate fills and what the generator prints. Fields inside a switched-off region are not shown,
not required, and not reviewed — but only when *every* place that field appears is switched off, so
a `{{start_date}}` used both in the opening paragraph and inside a clause is still asked for.

#### Repeats

Select a block and press *Repeat* to mark it as a region that prints once per entry — a table of
previous employers, a list of dependants. The margin draws it with a doubled bracket labelled
*repeats for each employer*, and the `.docx` keeps a real `{{#previous_employers}} … {{/…}}` loop
through every save, so the file is already the shape docxtemplater needs to iterate an array.

A repeat gets no tick box. Its tag names a collection rather than a question, so asking a candidate
to tick *Previous employers* would be nonsense; the rule prints it unconditionally instead, and you
can still put a condition on top of that if the whole block should sometimes vanish.

**What is not built yet:** the candidate still fills one set of values, and the generator prints one
copy. Row-by-row entry — add a row, remove a row, one value set per row — is the remaining work, and
it is the reason `ConditionRule.itemLabel` records what one entry is called. Everything upstream of
that is in place.

---

## Editing a document

`/admin/groups/:id/templates/:id` opens a Word document in a Google-Docs-style editor: an A4 page
canvas with a real ruler-width margin, an outline, and an inspector. The canvas is 794 × 1123px —
A4 at 96dpi — because that is the `sectPr` `html-to-docx.ts` writes, and a page that is not the page
that prints is quietly lying about where every line breaks.

- **Formatting** — bold, italic, underline, strikethrough, headings, alignment, bulleted and numbered
  lists, links, tables, dividers.
- **Placeholders** are atoms. Each one renders as a chip with `contenteditable="false"`, so a caret
  can never land inside `{{full_name}}` and split it in half.
- **Making fields from the page** — select a blank, press **⌘E**, name it, done. The dialog guesses
  the name from the surrounding sentence, offers to share an existing pack field instead, and creates
  the variable before the chip is written so the label and type you chose are what the next save
  finds. *Insert field* also lists every field in the document and in the rest of the pack.
- **Conditions** — select a paragraph, press *Add condition*, and the region is wrapped in place. The
  margin draws a bracket around it labelled with its rule, green when it would print and dimmed grey
  when it would not. The *Try values* box under the rule list lets an admin test the logic without
  touching a real submission.
- **Repeats** — *Repeat* wraps the same kind of region for a block that prints once per entry. The
  Logic panel switches a region between the two kinds after the fact, because everyone picks wrong
  once.
- **Saving** converts the editor's HTML back into a real `.docx` through `src/lib/html-to-docx.ts`,
  stores it as the template's binary, and re-parses it with the same code path an upload takes. A
  saved document and an uploaded one are therefore indistinguishable downstream. Autosave runs a
  couple of seconds after typing stops; ⌘S saves immediately.

Every `{{tag}}` is written out as its own unbroken run, which is what guarantees docxtemplater still
finds it after the round trip.

---

## How it fits together

### Upload
`POST /api/groups/:id/templates` stores the original binary untouched and parses it:

- **DOCX** — `mammoth` converts it to HTML for the editor and the candidate view. Each placeholder
  becomes `<span class="df-slot" data-variable="…">`, and the React layer portals a live input into
  every marker. The original file is never edited; only the *definition* is.
- **XLSX** — `exceljs` walks every sheet, records the address of each placeholder cell, and picks up
  the label sitting to its left or above it to seed the generated form.

### Building a pack by describing it
`/admin/build` is the other way in. Instead of uploading a Word file, you say what
you need in your own words — *"an onboarding pack for engineers we hire in
Bengaluru, offer letter, and collect Aadhaar and PAN"* — and an agent takes it
from there.

What makes it worth having is that **it asks by rendering a form into the
conversation**, not by writing you a paragraph of questions. When it needs to
know the probation period it shows a dropdown; when it needs to know which
documents belong in the pack it shows a checklist; and every answer it can guess
is pre-filled, so most of them are a nod. Anything it decided without asking goes
into **What was assumed**, where it can be read and corrected, because the
alternative — twenty questions before it will do anything — is what makes this
kind of thing worse than a blank form.

The right-hand pane holds the pack as it currently stands: each document, what it
is for, and every field with its type. A field name that appears in more than one
document is marked **shared**, because that is the whole idea of the pool and it
is the thing you most want to check before building.

**It writes the documents.** For a Word document the agent writes the actual
prose — a real offer letter, with `{{placeholders}}` inline where the answers go
and `{{%signature}}` where somebody signs — and that HTML goes through
`src/lib/html-to-docx.ts`, the same converter the editor's save uses. The binary
is then ingested by the same `ingestTemplate` an upload takes, so its placeholders
are found by the ordinary parser and the result is **indistinguishable from a pack
somebody built by hand**. Nothing on any row records that an agent was involved;
the editor, the candidate's page, review, conditions, aliasing and generation all
meet a pack they already know.

For the things a candidate only has to hand over, it builds a form instead — no
document, just questions, typed `FILE`.

Three deliberate limits:

- **A built pack is a draft.** Somebody still has to read what the agent wrote
  before candidates are invited into it, so building lands you in the setup guide
  rather than at a share link.
- **The prose is sanitised before it becomes a file.** Only the tags the converter
  understands survive, all attributes are stripped, and `{{#region}}` tags are
  removed rather than guessed at — an unclosed region takes the rest of the
  document with it, and whether a region is a condition or a repeat is a decision
  that belongs on the template's rules. `{{%signature}}` is kept, because it
  stands alone and a letter meant to be signed needs somewhere to sign.
- **A document that fails to build does not take the pack with it.** Failures come
  back as warnings against what did get built.

### Setting a pack up
Creating a pack lands on `/admin/groups/:id/setup` rather than the pack page,
because an empty pack page asks four things at once without saying which comes
first. The guide says it: **upload the documents → agree what each field is →
share the link.** Each step is gated on what the next genuinely needs — a
document to read, a live version to send — so the rail is a way back but never a
way to skip work that has not been done.

It is re-entrable, and *Setup guide* on the pack page is how you get back in. It
reads current state every time rather than remembering a first visit, so it is
also the screen you return to when a document is replaced or the ATS moves.

### Reading a document with a model
The parser knows what a `{{placeholder}}` is. What it cannot know is whether the
file was templated *well* — and that is a judgement about prose. A consent letter
arrives with half its blanks ruled in underscores and no tags at all, a workbook
calls the same thing `emp_nm` on one sheet and `employee` on another, and
`joining` is typed as text when every value it will ever hold is a date.

Step two of the wizard reads every document in the pack with Gemini on Vertex AI
— **all of them at once**, because each is an independent call of tens of seconds
and a pack of five read one after another is a wait nobody sits through. Each
card fills in as its own answer lands.

What comes back is three things:

- **What the document is** — "Offer letter. Offers employment and states the terms."
- **What each field should be** — the label and type judged from the sentence the
  placeholder sits in rather than from its name. Tick the ones you agree with and
  press *Apply*; they are written onto the pack's variables.
- **What looks wrong** — a date typed as text, a signature block with nowhere to
  sign, two placeholders asking for the same thing under different names, a
  region that can never be false.

#### Blanks with no placeholder

Most real documents arrive as prose with rules ruled across them and not a
`{{tag}}` in sight. The reading lists every one it finds — a ruled line, a
labelled empty cell — with the sentence each sits in, and **Write into the
document** turns the ticked ones into real placeholders.

The quoted sentence is the whole basis for that write. Every blank on the page
is scored against it on the words *immediately* either side, all the fields are
assigned at once so a strong pairing never loses its blank to a weaker one, and
a field that cannot be placed with confidence is left alone and says why. Three
things it took a real consent letter to learn:

- **`______ ______` is one blank**, not two. Word splits a rule across runs
  constantly, and counting the halves separately leaves a spare that steals the
  next field and shifts every placement after it down the page.
- **A quote with no rule in it — "Address:" — is not placed at all.** It says
  what the field is for but not where it goes, and a phrase that short matches
  half the page.
- **Order matters.** A contract says "(Name)" and "(address)" in several places,
  so two blanks genuinely tie on words alone; the model reads top to bottom, and
  that ordering breaks the tie.

**The file is edited, not rebuilt.** The obvious way to insert a tag is to take
the preview HTML, edit that, and convert it back with `html-to-docx` — which is
right for the editor, where somebody is looking at the page and the HTML *is*
what they edited. It is quite wrong for a document nobody has opened: mammoth's
HTML is a reading of a docx, not a copy of one, with no header image, no footer,
no justification, no fonts, no margins. A letter that arrives on a company's
letterhead has to still arrive on it after a placeholder is added.

So `src/lib/docx-edit.ts` writes into the original zip. Every `<w:t>` in the
body, the headers and the footers is read into one string, the blanks are matched
against that, and the offsets are written back into those same text nodes.
Against a real 25-part letter, **24 parts come back byte-identical** — the logo,
three headers, three footers, styles, numbering and theme untouched — and only
`word/document.xml` differs. Word splits a rule of underscores across several
runs constantly, so an edit is applied across every node it touches, with the tag
landing whole in the first so the parser still sees it as one placeholder.

The reading's typing is then written over the parser's name-based guess, which
matters more than it sounds: `inferType` sees "pin" inside "ship**pin**g" and
makes a shipping name a number.

#### Naming is what makes a pack share

One name is one question. The reading is told both what this document already
has *and what the rest of the pack asks for*, and told to reuse a name rather
than invent a synonym — so a gap certificate's deponent and an undertaking's
prospective employee end up as one field, and the candidate types their name
once. Without that the two documents are read in isolation and the same person
is asked for the same answer once per file.

The same holds inside one document. A consent letter asks for the employee's
name at the top, on its shipping line and under its signature: that is one
question and three places on the page, so the reading emits one entry per blank
all sharing a name, and the row says **asked once · fills 3**. Collapsing them
by name would leave two blanks empty; keeping them apart would ask three times.

Because every document is read at the same time, each only saw the pool as it
stood when it started — so once fields are written into one, the wizard offers
to read the others again, which is when they can pick those names up.

Against that consent letter — 14 blanks, no placeholders at all — 13 are written
correctly and the 14th is reported. `npm run verify` holds that passage as a
regression test.

Nothing downstream reads the analysis. A wrong reading costs a click.

### Filling from an API
Almost everything a candidate is asked for on the first page is already in the
system that raised the pack. Point the pack at that system by **pasting the curl
command that calls it**:

```bash
curl 'https://ats.example.com/api/candidates/asha@example.com' \
  -H 'Authorization: Bearer …'
```

Nobody documents an internal API as "base URL, plus the email as the last path
segment, plus an Authorization header". They document it as the line that works —
copied out of Postman, or off the page the ATS team wrote. Asking someone to take
that apart into four boxes is asking them to make four mistakes, and four boxes
cannot express a POST with a JSON body at all. So the command is the input:
headers, query parameters, `-u` basic auth, a body — whatever curl does, this
does.

Where the candidate's address goes is worked out from the command. Write
`{email}` and you have said so outright; paste the line that worked for one real
candidate and the sample address is found in it, url-encoded or plain. A command
that mentions the address nowhere is **refused** — it would fetch the same person
for every invite, which is the one failure that is silent and wrong rather than
loud. The panel says which of the two happened before anything is saved.

The address is url-encoded where it lands in a URL and left plain where it lands
in a body, because `{"email":"a%40x.com"}` is not an address anybody sent.

It is then read **once**, with the sample address, so its shape can be learned:

1. The response is flattened to one line per value: the path, its JSON type, and
   the sample found there.
2. That, plus the pack's field pool, goes to the model, which names each path and
   proposes which pack field it fills — matching on meaning, not spelling, so
   `emp_nm` finds `full_name` and `dt_join` finds `joining_date`.
3. **The pairing is never saved for you.** It is filled into the mapping table for
   an admin to check, because a wrong prefill is worse than a blank box — the
   candidate signs what it printed.

After that the model is out of the loop entirely. Every invite calls the endpoint
and resolves the saved paths, which is one HTTP request and no judgement, so an
invite is cheap and cannot be surprised. The candidate opens a link that is
already filled in.

The pairing lives in each variable's `properties.prefillPath` rather than in a
table of its own, so a field carries its own answer to *where does this come
from* everywhere it is already read.

Values are coerced to what each field actually stores: an ISO timestamp becomes
`YYYY-MM-DD` for a date picker, a boolean becomes a tick, and an account number
keeps its leading zeros because it is text however much it looks like a number.
Signatures, images and uploads are never prefilled whatever a mapping says.

#### One pack, more than one system
A pack spanning two teams has two sources — the offer letter answered by the ATS,
the bank mandate by payroll — and no single URL knows both. So the pack's source
is the default, and **any document may override it with its own**: the scope
selector at the top of the prefill panel, or *Prefill source…* on the document's
own menu.

A document with its own endpoint fills the fields that document uses; everything
else still comes from the pack's. Each distinct endpoint is called once, and they
are called together, so three sources do not take three times as long to invite.

#### When it goes wrong
An invite is a promise to a person, so a nightly ATS outage must not be able to
stop one being sent. A failed prefill is an audit line and an empty form, never
an error on the admin's screen — and where a pack has several sources, one being
down still fills from the others. *Fetch again* on the review page re-reads a
candidate whose record moved after the invite went out.

### Forms with no document behind them
Not everything a candidate has to hand over is a document to be filled. Proof of
identity is a scan of something they already own, and inventing a Word file to
hang it off is ceremony. **New form** on a pack creates a template with no source
file at all: the questions are the document.

A form is an ordinary member of the pack. Its fields are ordinary pack
variables — so a form can share `{{full_name}}` with the offer letter, be
aliased, carry conditions, be reviewed field by field, and hand one of its
signatures to a witness. Nothing downstream knows this kind exists.

Four starters cover what people build anyway, and every field they create is
editable afterwards:

| Starter | What it asks for |
| --- | --- |
| Identity & address proof (India) | Aadhaar number, Aadhaar front and back, PAN, PAN card, photograph |
| Passport | Number, expiry, first and last pages |
| Education & employment proof | Degree certificate, relieving letter, payslips, cancelled cheque |
| Empty form | One section, nothing in it |

Front and back are separate fields rather than one multi-file upload on purpose:
a reviewer needs to reject a blurred back without throwing away a good front.

The builder adds questions, groups them into sections, orders them, and sets the
upload rules that matter for proof — what the browser will accept, whether more
than one document is allowed, and the size ceiling. **Preview** shows the form
exactly as the candidate meets it. The step-by-step wizard works here too.

**What it produces.** There is no original to fill, so the pack generates a cover
sheet instead: a DOCX — and a PDF, where LibreOffice is installed — listing every
question with its answer and every uploaded document with its filename and size.
The uploads themselves still travel in the ZIP under `attachments/`. The sheet is
what makes the pack a record of what was collected rather than a folder of loose
scans:

```
onboarding-pack.zip
├─ Offer letter.docx
├─ Identity proof.docx      ← generated
├─ Identity proof.pdf       ← generated
└─ attachments/
   ├─ aadhaar_front-aadhaar-front.jpg
   └─ aadhaar_back-aadhaar-back.jpg
```

### Classification
Every pack carries seven values that say where in the organisation it sits and
what it was raised against:

| | |
| --- | --- |
| **Region** | Chosen from a list |
| **Business unit** | Narrowed by the region |
| **Sub business unit** | Narrowed by the business unit |
| **Status** | Chosen from a list |
| **Sub status** | Narrowed by the status |
| **Job data ID** | Free text from the ATS |
| **ATS ID** | Free text from the ATS |

The lists come from `src/config/org-taxonomy.json` and nowhere else — no table,
no admin screen, no migration. Replacing that file re-points the product at
another company's structure, which is why the ids in it should outlive the
labels beside them: a pack stores the id, so a reworded label costs nothing and
a renamed id orphans whatever referenced it.

Each dropdown is narrowed by the one above it, and choosing a new parent clears
a child that no longer belongs to it, so the form cannot hold a combination the
server would refuse. The server checks the same rules again in
`normalizeMetadata()`, and a value that has since left the taxonomy is dropped
on the next save rather than blocking it — classification is a label, not
consent, and a retired business unit should not make a pack unsaveable.

**Each document inherits the pack's values and may override any of them**, which
is what the *Classification…* item on a document's menu edits. Null means
inherit; the row shows a count when a document sets something of its own.

#### Printing it

Twelve placeholder names are reserved across every pack. The bare name prints
the label a person reads, the `_id` twin prints the code the ATS knows it by:

```
{{region}}              {{region_id}}
{{business_unit}}       {{business_unit_id}}
{{sub_business_unit}}   {{sub_business_unit_id}}
{{status}}              {{status_id}}
{{sub_status}}          {{sub_status_id}}
{{job_data_id}}         {{ats_id}}
```

Typing one of these into a Word file creates a hidden field rather than a
question: the candidate never sees it, it is never required, and it resolves at
generation time from the document's effective classification. Region rules can
branch on them too — *show this clause when Business unit is Manufacturing* —
because they go into the condition values alongside everything else.

They are read **live**, not copied onto the submission when the invite was sent.
A pack moved to another sub status prints the sub status it has now.

### The shared variable pool
Every placeholder name in a group resolves to one `GlobalVariable`. Repeated names collapse
automatically, so a value typed once appears everywhere. When two documents call the same thing by
different names, point one variable at the other with **Share value with** in the editor — that
writes `aliasOfId`, and `resolveValueOwner()` follows the chain so both read and write one value.

Per-document exceptions live on `TemplateVariableInstance.overrides`, so a field can be editable in
the offer letter and view-only in the annexure.

### Versions
Every version of a document shares a `familyId`, and only one of them may be published. Uploading a
replacement file creates the next version as a **draft** — the live version keeps serving candidates
until someone presses *Make live*, which retires the previous one in the same step. For spreadsheets
the section layout carries forward, with any newly detected fields collected under a *New fields*
heading rather than silently dropped.

### The Excel form builder
Detected fields start in one section per sheet, in reading order. The builder lets an admin add
sections, write headings and instructions, reorder fields, and move them between sections. Only the
questionnaire changes — every field stays bound to the cell it came from.

The same panel carries a **step-by-step wizard** switch, stored as `wizard` on the template's
`formSchema`. With it on, each section becomes one step: the candidate answers a step, it is
validated, and only then does the next one open. Steps already reached stay clickable, so the rail
is a way back but never a way to skip ahead. This is a spreadsheet-only option — a Word document is
filled in place on the page it prints from, which is the point of that view.

### Document uploads
A field typed **Document upload** asks for files rather than words. The admin chooses which types
are accepted (a preset, or a custom `accept` list), the size ceiling, and whether more than one
document may be attached; with `multiple` off, a new upload replaces the old one and the orphaned
blob is deleted. Files go to `uploads/<submissionId>/` through `src/lib/storage.ts` as they are
chosen, and the field's value is the JSON manifest that comes back — so aliases, autosave, review
status and comments keep working exactly as they do for text.

Both ends check the same rules: the browser filters by `accept` and size for convenience,
`/api/submissions/:id/files` re-checks both before writing anything, and `validateField` checks the
stored manifest again at submit. A document is only served back when a value on that submission
still references its key. Where a `{{placeholder}}` for an upload field sits, the generated document
prints the filenames; the files themselves ride along in the ZIP under `attachments/`.

### Filling
Values autosave about a second after typing stops, and on page unload. Editing a field that a
reviewer rejected clears the rejection and resolves its comment, so the reviewer sees it fresh.
Submitting runs the same validation catalogue on the server that the browser just ran.

### Witnessing
Some documents need a second person to attest that the first one signed them. In
the field settings, **Answered by → A witness** marks a field as theirs — usually
an e-signature, often the name and date beside it.

That one setting is the whole feature:

- **The candidate** sees the witness's fields on the page, view-only, and is
  never asked for them at submit.
- **The witness** gets their own link from the review page — a separate token, no
  Keycloak account — which opens `/witness/:token`. Every document is rendered
  read-only with the candidate's answers printed as text on the lines they were
  typed into, and the only live inputs on the page are the witness's own.
- **Documents that carry no witness field are not listed at all.** A witness to
  the offer letter never sees the bank mandate.

Signing opens once the candidate has submitted — a witness attests to a finished
document, not a half-filled one — and closes again when the submission is
approved. `witnessSignedAt` and an audit event record it.

The read-only rendering is a view, not the protection. `PATCH
/api/submissions/:id/witness` authorises on the witness token alone and
intersects the incoming names with the fields actually assigned to that witness
before writing anything, and the candidate's own autosave endpoint drops witness
fields the other way. Neither side can reach the other's answers by crafting a
request.

### Reviewing
`POST /api/submissions/:id/review` takes one decision or a bulk list. A rejection requires a comment.
After each decision the submission status is recomputed: any rejection → `REJECTED`, everything
verified → `APPROVED`, which also generates the document pack. Every decision is written to
`AuditEvent`, and crossing into either state queues a message to the candidate.

`/admin/submissions` is the reviewer's queue across every group, filtered by what needs attention,
what is back with the candidate, and what is done.

### Notifications
Rejections and approvals are written to a `Notification` row rather than sent inline, so a missing
mail config can never block a review decision. `deliverQueued()` in `src/lib/notify.ts` is the single
function to point at your mailer; it marks whatever it accepts as sent, so retrying is just calling
it again. The review page shows the outbox for a submission.

### Output
**What comes out is what went in, with the answers written in.** Generation reloads the uploaded
binary and substitutes into it — it is never a rendering of the preview. Measured on a real 25-part
letter, the export comes back with **23 of 25 parts byte-identical**: all three headers, all three
footers, the logo, styles, theme, fonts and numbering untouched. Only `word/document.xml`, where the
values go, and the content-type manifest differ. The PDF is LibreOffice's conversion of that same
filled file, so it inherits every one of those.

Generation always starts from the original upload, never from the HTML preview:

- **DOCX** — `docxtemplater` with `{{ }}` delimiters, plus the free image module for pictures and
  signatures.
- **XLSX** — the workbook is reloaded and only placeholder cells are overwritten, so formulas,
  charts, and every other sheet survive. Only fields typed as **Number** become numeric cells, so
  account numbers keep their leading zeros.
- **PDF** — LibreOffice conversion of the filled file.
- **ZIP** — `archiver`, streamed. Alongside the generated documents it carries every file the
  candidate attached, under `attachments/`, named after the field it answered.

---

## Layout

```
prisma.config.ts            Prisma 7 config: schema path, database URL, seed command
prisma/schema.prisma        Data model: groups, templates, variables, instances,
                            submissions, field values, comments, audit events
prisma/seed.ts              Demo group with a generated DOCX + XLSX
src/generated/prisma        Generated Prisma client (regenerate with `prisma generate`)

src/lib/docx.ts             Token + region extraction, HTML preview, filled DOCX
src/lib/html-to-docx.ts     Editor HTML back to WordprocessingML
src/lib/conditions.ts       Region rules — conditions, repeats, evaluation, field suppression
src/lib/field-names.ts      Naming: slug, humanise, infer type, guess a name from the page
src/lib/xlsx.ts             Cell scan, form schema, filled workbook
src/lib/variables.ts        Pool sync, alias resolution, field assembly, system params
src/lib/validation.ts       Shared client/server validation + progress
src/lib/templates.ts        Upload ingestion, version families, publishing
src/lib/notify.ts           Notification queue and delivery seam
src/lib/generate.ts         Output pack, PDF conversion, ZIP
src/lib/storage.ts          Disk storage (swap these four functions for S3)

src/config/org-taxonomy.json  Regions, business units, statuses — the whole vocabulary
src/lib/taxonomy.ts         Cascading options, validation, inheritance, placeholders
src/lib/forms.ts            Standalone forms: field CRUD and the starters
src/lib/cover-sheet.ts      What a form generates instead of a filled document
src/lib/vertex.ts           Gemini on Vertex AI — the only place a model is called
src/lib/analysis.ts         Reading an uploaded document: fields, types, checks
src/lib/docx-edit.ts        Writing tags into a .docx without rebuilding it
src/lib/curl.ts             Reading a pasted curl command as a request
src/lib/prefill.ts          Prefill APIs: probe, learned schema, mapping, per-invite fill
src/lib/agent/types.ts      The document agent's contract: turns, forms, plans
src/lib/agent/engine.ts     The conversation: prompt, one turn, one session step
src/lib/agent/materialise.ts  An approved plan into a real pack, by the hand-built paths
src/lib/auth.ts             Identity: Keycloak when configured, dev user when not
src/lib/keycloak.ts         Realm endpoints, JWKS verification, code exchange, roles
src/lib/session.ts          Encrypted, chunked session cookie
src/lib/roles.ts            The four roles and what each may do
src/proxy.ts                Route guard and token refresh (Middleware, renamed in Next 16)

src/app/admin/build/…       Describe a pack and let the agent build it
src/app/admin/groups/[groupId]/setup/…    The three-step guide: upload, fields, share
src/app/admin/…             Dashboard, packs, templates, candidates, review
src/app/fill/[token]/…      Candidate experience
src/app/witness/[token]/…   Witness experience — read-only, one signature
src/app/login/…             Sign-in screen
src/app/api/auth/…          Keycloak login, callback, logout
src/app/api/…               Route handlers

src/components/ui/…                 shadcn components (New York, zinc)
src/components/shell/…              Sidebar, top bar, ⌘K command palette
src/components/editor/DocxEditor.tsx      Document editor shell
src/components/editor/EditorCanvas.tsx    The editable page
src/components/editor/EditorToolbar.tsx   Formatting and insert menus
src/components/editor/ConditionBuilder.tsx Visual rule editor for one region
src/components/editor/FieldDialog.tsx     Turn a selection into a new or shared field
src/components/editor/RegionDialog.tsx    Name a condition or a repeat
src/components/editor/VariableInspector.tsx Field settings
src/components/editor/XlsxEditor.tsx      Spreadsheet form editor
src/components/DocumentCanvas.tsx   Mounts React inputs into the parsed document
src/components/FillClient.tsx       Candidate filling, autosave, progress
src/components/ReviewClient.tsx     Field-by-field verification
src/components/FormBuilder.tsx      Excel form sections and ordering
src/components/TemplateVersions.tsx Version history and publishing
src/components/WitnessClient.tsx    The witness's read-only view
src/components/MetadataFields.tsx   The cascading classification dropdowns
src/components/forms/FormEditor.tsx Build a form that has no file behind it
src/components/forms/FormFieldRow.tsx One question and its upload rules
src/components/setup/SetupWizard.tsx  The three-step guide
src/components/setup/AnalysisCard.tsx One document's reading, checked and applied
src/components/setup/PrefillPanel.tsx Endpoint, learned schema, field mapping
src/components/build/BuildChat.tsx    The conversation and the live plan
src/components/build/AgentFormCard.tsx A form the agent rendered, as real inputs
src/components/build/PlanPreview.tsx  The proposed pack, with shared fields marked
```

---

## Interface

shadcn/ui, New York style, zinc base, light only. Components are generated by the CLI into
`src/components/ui` and edited in place, so `npx shadcn@latest add …` keeps working.

The one rule the design holds to: **green and red are the only chromatic values in the product.**
Buttons are black, links are black, nothing else competes. Green means confirmed — verified, live,
approved, a clause that will print. Red means something is actually wrong — a rejected field, a
validation error, a submission that has waited too long, a placeholder bound to nothing. A region
that is simply left out is not a fault, so it recedes to grey rather than turning red, and a count of
zero stays grey because zero has nothing to signal. That discipline is what makes a coloured word on
the page worth looking at.

The document canvas deliberately breaks away from the app's Inter into Word's own faces, so a page
reads as a document rather than another panel of chrome, and reserves a wide left margin for
conditional-region brackets and review marks.

---

## Against the PRD

Implemented: template upload and grouping, draft/live versioning, the DOCX editor with full
formatting and save-back to Word, defining fields from a selection on the page as either a new field
or a shared one, conditional regions with both tag-driven and rule-driven
conditions, the variable configuration panel and preview mode, the Excel form builder with sections
and ordering with an optional step-by-step wizard, the global variable pool with automatic matching
and manual aliasing, system-parameter fields, inline candidate filling with tooltips, validation,
image upload, document upload with type and count rules, e-signature, progress and
autosave, the review queue and the per-field accept/reject workflow with comments, resubmission,
notifications and audit trail, output generation in DOCX/XLSX/PDF plus ZIP, and field-level
view/edit/hidden access control.

Since added: a document agent, where a pack is described in plain English and built for real —
the agent asks by rendering forms into the conversation, writes the letters itself, and its output
goes through the same converter and ingest path an uploaded file takes; a three-step setup guide
from an empty pack to a shareable link; document analysis,
where Gemini on Vertex AI reads every document in a pack at once and reports what each field should
be and what looks wrong, applied a field at a time; and API prefill, where a pack — or any single
document in it — is pointed at an endpoint addressed by the candidate's email, has its shape learned
once by the model, and is thereafter called on every invite so the candidate's link opens already
filled. Also: Keycloak authentication over OpenID Connect with PKCE, JWTs verified against the
realm's JWKS on every request and refreshed in `src/proxy.ts`; pack and per-document classification
by region, business unit, sub business unit, ATS status and sub status, job data ID and ATS ID, all
driven by one JSON file and printable as placeholders; and witness mode, where a second signer holds
their own link, reads the documents they are attesting to, and can touch nothing but their own
signature.

Deliberately left as seams:

- **Repeatable sections** (LE-07, EF-04) — *half built.* An admin can mark a region as a repeat, name
  what one entry is called, and the `{{#tag}} … {{/tag}}` loop round-trips through the `.docx`
  intact; the margin draws it as a repeat and the Logic panel edits it. What is missing is the
  candidate side: row-by-row entry, one value set per row, and the array the generator would hand
  docxtemplater. `FieldValue` is one row per variable per submission, so that is where the work
  starts — a row index alongside `globalVariableId`, which the position JSON already has room for.
- **Mail transport** — notifications are queued and shown in the app; `deliverQueued()` needs your
  mailer. The witness link is minted and copied by hand for the same reason.
- **Storage and database** — SQLite and local disk for a single-machine run. Moving to Postgres means
  changing the datasource provider in `prisma/schema.prisma` and swapping the driver adapter in
  `src/lib/db.ts` for `@prisma/adapter-pg`; `src/lib/storage.ts` is a four-function seam for S3.

## A note on the stack

You previously moved Document Center from Next.js to Vite + Express. This build follows the Next.js
request in the PRD, so route handlers under `src/app/api` are the pieces that would become Express
routes if you want to bring it back in line — the `src/lib` modules are framework-agnostic and port
across unchanged.
