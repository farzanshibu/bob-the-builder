import ExcelJS from "exceljs";
import { prisma } from "../src/lib/db";
import { ensureStorage } from "../src/lib/storage";
import { ingestTemplate } from "../src/lib/templates";
import { htmlToDocx } from "../src/lib/html-to-docx";

/**
 * The demo offer letter, authored as HTML and written out through the same
 * serialiser the editor saves with. Seeding therefore exercises the real write
 * path rather than a hand-rolled shortcut, and the seeded file carries proper
 * heading styles, a list and a table.
 *
 * The clauses between {{#tag}} and {{/tag}} only reach the printed letter when
 * that region resolves true. The three here show the range: one driven by a
 * tick box, one by a number crossing a threshold, and one that prints unless a
 * box is ticked.
 */
const OFFER_LETTER_HTML = `
<h1>Employment offer</h1>
<p>This offer is made on {{issued_on}} by Document Filler to <strong>{{full_name}}</strong>, reachable at {{email}}.</p>
<p>Your role will be <strong>{{job_title}}</strong> in {{business_unit}} ({{sub_business_unit}}), based in our {{region}} region, starting {{start_date}}, at an annual salary of {{annual_salary}}.</p>

<h2>Your details on record</h2>
<table>
  <tbody>
    <tr><th>Employee reference</th><td>{{employee_id}}</td></tr>
    <tr><th>Address</th><td>{{address}}</td></tr>
    <tr><th>Start date</th><td>{{start_date}}</td></tr>
    <tr><th>Requisition</th><td>{{job_data_id}} &middot; {{ats_id}}</td></tr>
  </tbody>
</table>

<div class="df-block" data-block="has_relocation" data-inverted="false">
  <h2>Relocation</h2>
  <p>Document Filler will reimburse relocation costs up to {{relocation_amount}} against receipts submitted within 60 days of {{start_date}}. Your relocation is to {{relocation_city}}.</p>
</div>

<div class="df-block" data-block="senior_grade" data-inverted="false">
  <h2>Long-term incentive</h2>
  <p>As a senior grade appointment you are eligible for:</p>
  <ul>
    <li>An annual performance bonus of {{bonus_percent}}% of base salary, reviewed each April.</li>
    <li>Participation in the employee stock option pool.</li>
  </ul>
</div>

<div class="df-block" data-block="has_probation_waiver" data-inverted="true">
  <h2>Probation</h2>
  <p>This appointment carries a probation period of six months from {{start_date}}, during which either party may terminate with two weeks&rsquo; notice.</p>
</div>

<h2>Acceptance</h2>
<p>Signed by the candidate:</p>
<p>{{%signature}}</p>
<p>Countersigned for Document Filler.</p>

<h2>Witnessed by</h2>
<p>I confirm that the acceptance above was signed in my presence.</p>
<p>{{%witness_signature}}</p>
<p>Name: {{witness_full_name}} &mdash; dated {{witness_date}}</p>
`;

function sampleDocx(): Buffer {
  return htmlToDocx(OFFER_LETTER_HTML);
}

async function sampleXlsx(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Bank details");
  sheet.columns = [{ width: 26 }, { width: 34 }];
  sheet.addRow(["Employee name", "{{full_name}}"]);
  sheet.addRow(["Employee reference", "{{employee_id}}"]);
  sheet.addRow(["Bank name", "{{bank_name}}"]);
  sheet.addRow(["Account number", "{{account_number}}"]);
  sheet.addRow(["IFSC code", "{{ifsc_code}}"]);
  sheet.getColumn(1).font = { bold: true };
  const out = await workbook.xlsx.writeBuffer();
  return Buffer.from(out);
}

async function addTemplate(
  groupId: string,
  name: string,
  fileType: "docx" | "xlsx",
  buffer: Buffer
) {
  const { template } = await ingestTemplate({
    groupId,
    name,
    filename: name,
    fileType,
    buffer,
    publish: true
  });
  return template;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function ago(ms: number) {
  return new Date(Date.now() - ms);
}

/**
 * A handful of submissions spread across the lifecycle, so the dashboard and the
 * review queue open with something to say. Without this every counter reads zero
 * and the queue, the turnaround figure and the rejected-questions list all look
 * broken rather than empty.
 */
async function seedActivity(groupId: string, reviewerId: string) {
  const variables = await prisma.globalVariable.findMany({ where: { groupId } });
  const byName = new Map(variables.map((variable) => [variable.name, variable]));

  const base: Record<string, string> = {
    job_title: "Product Designer",
    start_date: "2026-09-01",
    annual_salary: "1450000",
    address: "12 Marine Drive, Kochi",
    bank_name: "State Bank of India",
    ifsc_code: "SBIN0001234",
    has_relocation: "",
    has_probation_waiver: ""
  };

  const people = [
    {
      name: "Ravi Krishnan",
      email: "ravi@example.com",
      token: "demo-awaiting-review",
      status: "SUBMITTED",
      submittedAt: ago(3 * DAY + 4 * HOUR), // deliberately stale: shows the red "waiting" state
      witnessToken: "demo-witness-link",
      witnessName: "Lakshmi Iyer",
      witnessEmail: "lakshmi@example.com",
      values: { ...base, employee_id: "HY-2287", account_number: "00123456789" }
    },
    {
      name: "Meera Nair",
      email: "meera@example.com",
      token: "demo-resubmitted",
      status: "RESUBMITTED",
      submittedAt: ago(5 * HOUR),
      values: {
        ...base,
        job_title: "Staff Engineer",
        annual_salary: "2800000",
        employee_id: "HY-2288",
        account_number: "00987654321",
        has_relocation: "true",
        relocation_amount: "150000",
        relocation_city: "Bengaluru",
        bonus_percent: "15"
      }
    },
    {
      name: "Daniel Joseph",
      email: "daniel@example.com",
      token: "demo-changes-requested",
      status: "REJECTED",
      submittedAt: ago(2 * DAY),
      values: { ...base, employee_id: "hy 2289", account_number: "123", ifsc_code: "sbi1234" },
      rejections: {
        account_number: "This is only 3 digits. Enter the full account number from your passbook.",
        ifsc_code: "IFSC codes are 11 characters, like SBIN0001234. Check your cheque book."
      }
    },
    {
      name: "Priya Raghavan",
      email: "priya@example.com",
      token: "demo-approved",
      status: "APPROVED",
      submittedAt: ago(6 * DAY),
      approvedAt: ago(6 * DAY - 9 * HOUR),
      values: {
        ...base,
        job_title: "Engineering Manager",
        annual_salary: "3200000",
        employee_id: "HY-2290",
        account_number: "00456789012",
        has_probation_waiver: "true",
        bonus_percent: "18"
      }
    },
    {
      name: "Anil Thomas",
      email: "anil@example.com",
      token: "demo-in-progress",
      status: "DRAFT",
      values: { job_title: "Support Lead", employee_id: "HY-2292" }
    }
  ] as const;

  for (const person of people) {
    // Name and email are shared across both documents in the pack, so they are
    // seeded from the candidate record rather than repeated per person.
    const values: Record<string, string> = {
      full_name: person.name,
      email: person.email,
      ...person.values
    };

    const submission = await prisma.submission.create({
      data: {
        groupId,
        accessToken: person.token,
        candidateName: person.name,
        candidateEmail: person.email,
        status: person.status,
        submittedAt: "submittedAt" in person ? person.submittedAt : null,
        approvedAt: "approvedAt" in person ? person.approvedAt : null,
        updatedAt: "submittedAt" in person ? person.submittedAt! : ago(2 * HOUR),
        // One submitted pack carries a witness link, so witness mode is
        // reachable from the first run without inventing a submission first.
        ...("witnessToken" in person
          ? {
              witnessToken: person.witnessToken,
              witnessName: person.witnessName,
              witnessEmail: person.witnessEmail
            }
          : {})
      }
    });

    const rejections: Record<string, string> =
      "rejections" in person ? (person.rejections as Record<string, string>) : {};

    for (const [name, value] of Object.entries(values)) {
      const variable = byName.get(name);
      if (!variable || !value) continue;

      const rejected = rejections[name];
      const status = rejected
        ? "REJECTED"
        : person.status === "APPROVED" || person.status === "RESUBMITTED"
          ? "VERIFIED"
          : "PENDING";

      const fieldValue = await prisma.fieldValue.create({
        data: { submissionId: submission.id, globalVariableId: variable.id, value, status }
      });

      if (rejected) {
        await prisma.rejectionComment.create({
          data: { fieldValueId: fieldValue.id, comment: rejected, authorId: reviewerId }
        });
      }
    }

    if (person.status !== "DRAFT") {
      await prisma.auditEvent.create({
        data: { submissionId: submission.id, actorId: null, action: "submitted" }
      });
    }
    if (person.status === "APPROVED") {
      await prisma.auditEvent.create({
        data: { submissionId: submission.id, actorId: reviewerId, action: "approved" }
      });
      await prisma.notification.create({
        data: {
          submissionId: submission.id,
          recipient: person.email,
          subject: "Your documents are approved",
          body: "Everything checked out. Your onboarding pack is complete.",
          sentAt: ago(6 * DAY - 9 * HOUR)
        }
      });
    }
    if (person.status === "REJECTED") {
      await prisma.auditEvent.create({
        data: { submissionId: submission.id, actorId: reviewerId, action: "changes requested" }
      });
      await prisma.notification.create({
        data: {
          submissionId: submission.id,
          recipient: person.email,
          subject: "Two fields need correcting",
          body: "Your reviewer left a note on the account number and the IFSC code."
        }
      });
    }
  }
}

async function main() {
  await ensureStorage();

  const admin = await prisma.user.upsert({
    where: { email: "admin@example.com" },
    update: {},
    create: { email: "admin@example.com", name: "Ops admin", role: "SUPER_ADMIN" }
  });
  await prisma.user.upsert({
    where: { email: "reviewer@example.com" },
    update: {},
    create: { email: "reviewer@example.com", name: "Reviewer", role: "REVIEWER" }
  });

  const existing = await prisma.documentGroup.findFirst({ where: { name: "Onboarding pack" } });
  if (existing) {
    console.log("Seed data already present. Nothing to do.");
    return;
  }

  const group = await prisma.documentGroup.create({
    data: {
      name: "Onboarding pack",
      description: "Offer letter and bank mandate, filled together.",
      status: "PUBLISHED",
      ownerId: admin.id,
      // Ids from src/config/org-taxonomy.json. The offer letter prints these
      // through {{region}}, {{business_unit}} and their siblings, so the
      // classification is visible in the generated document from the first run.
      region: "IN",
      businessUnit: "TECH",
      subBusinessUnit: "TECH_PLATFORM",
      jobDataId: "REQ-100482",
      atsId: "ATS-77310",
      atsStatus: "PRE_ONBOARDING",
      atsSubStatus: "PRE_DOCS_REQUESTED"
    }
  });

  const offerLetter = await addTemplate(group.id, "Offer letter.docx", "docx", sampleDocx());
  await addTemplate(group.id, "Bank mandate.xlsx", "xlsx", await sampleXlsx());

  // Two regions keep the tick box they were detected with. The third is
  // rewritten to read the salary, which is the case the rule builder exists for:
  // nobody should have to remember to tick "senior" on a ₹25L offer.
  const conditions = [
    {
      id: "cond_has_relocation",
      block: "has_relocation",
      inverted: false,
      mode: "rules",
      join: "all",
      clauses: [{ variable: "has_relocation", operator: "is_checked" }]
    },
    {
      id: "cond_senior_grade",
      block: "senior_grade",
      inverted: false,
      mode: "rules",
      join: "all",
      clauses: [{ variable: "annual_salary", operator: "gte", value: "2500000" }]
    },
    {
      id: "cond_has_probation_waiver",
      block: "has_probation_waiver",
      inverted: true,
      mode: "rules",
      join: "all",
      clauses: [{ variable: "has_probation_waiver", operator: "is_checked" }]
    }
  ];
  await prisma.documentTemplate.updateMany({
    where: { familyId: offerLetter.familyId },
    data: { conditions: JSON.stringify(conditions) }
  });

  const copy: Record<string, { label: string; tooltip?: string }> = {
    has_relocation: {
      label: "Relocating for this role",
      tooltip: "Tick this to add the relocation clause to the letter."
    },
    relocation_amount: { label: "Relocation cap", tooltip: "Maximum reimbursed against receipts." },
    relocation_city: { label: "Relocating to" },
    senior_grade: { label: "Senior grade appointment" },
    bonus_percent: { label: "Bonus, % of base" },
    has_probation_waiver: {
      label: "Probation waived",
      tooltip: "Tick this to remove the probation clause from the letter."
    }
  };

  for (const [name, entry] of Object.entries(copy)) {
    const variable = await prisma.globalVariable.findUnique({
      where: { groupId_name: { groupId: group.id, name } }
    });
    if (!variable) continue;
    const properties = JSON.parse(variable.properties || "{}");
    await prisma.globalVariable.update({
      where: { id: variable.id },
      data: {
        label: entry.label,
        properties: JSON.stringify({ ...properties, tooltip: entry.tooltip })
      }
    });
  }

  // issued_on is a system parameter, not something the candidate types.
  const issued = await prisma.globalVariable.findUnique({
    where: { groupId_name: { groupId: group.id, name: "issued_on" } }
  });
  if (issued) {
    await prisma.globalVariable.update({
      where: { id: issued.id },
      data: {
        type: "HIDDEN",
        properties: JSON.stringify({ hidden: true, systemParam: "issued_on" })
      }
    });
  }

  // The three fields at the foot of the letter belong to the witness, not the
  // candidate. Marking them here is the whole of what witness mode needs: the
  // candidate now sees them as view-only, and the witness's link opens the
  // letter read-only with exactly these three live.
  const witnessFields: Record<string, string> = {
    witness_signature: "Witness signature",
    witness_full_name: "Witness name",
    witness_date: "Date witnessed"
  };
  for (const [name, label] of Object.entries(witnessFields)) {
    const variable = await prisma.globalVariable.findUnique({
      where: { groupId_name: { groupId: group.id, name } }
    });
    if (!variable) continue;
    const properties = JSON.parse(variable.properties || "{}");
    await prisma.globalVariable.update({
      where: { id: variable.id },
      data: {
        label,
        properties: JSON.stringify({ ...properties, signer: "witness", required: true })
      }
    });
  }

  const submission = await prisma.submission.create({
    data: {
      groupId: group.id,
      accessToken: "demo-fill-link",
      candidateName: "Asha Menon",
      candidateEmail: "asha@example.com"
    }
  });

  await seedActivity(group.id, admin.id);

  console.log("Seeded.");
  console.log(`  Admin dashboard: http://localhost:3000/admin`);
  console.log(`  Candidate link:  http://localhost:3000/fill/${submission.accessToken}`);
  console.log(`  Witness link:    http://localhost:3000/witness/demo-witness-link`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
