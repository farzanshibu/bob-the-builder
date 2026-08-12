import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import AppShell from "@/components/shell/AppShell";
import ReviewClient, { type ReviewDocument } from "@/components/ReviewClient";
import CopyLink from "@/components/CopyLink";
import WitnessLink from "@/components/WitnessLink";
import RefreshPrefill from "@/components/RefreshPrefill";
import { readPrefillConfig } from "@/lib/prefill";
import { appBase, fillPath } from "@/lib/urls";
import { witnessPath } from "@/lib/witness";
import { assembleFields, parseJson, witnessFieldNames } from "@/lib/variables";
import type { FileType, FormSchema, TemplateDefinition } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function ReviewPage(props: { params: Promise<{ submissionId: string }> }) {
  const params = await props.params;
  const submission = await prisma.submission.findUnique({
    where: { id: params.submissionId },
    include: {
      group: {
        include: { templates: { where: { isPublished: true }, orderBy: { sortOrder: "asc" } } }
      },
      events: { orderBy: { createdAt: "desc" }, take: 40 },
      notifications: { orderBy: { createdAt: "desc" }, take: 20 }
    }
  });
  if (!submission) notFound();

  const documents: ReviewDocument[] = await Promise.all(
    submission.group.templates.map(async (template) => ({
      id: template.id,
      name: template.name,
      fileType: template.fileType as FileType,
      definition: parseJson<TemplateDefinition>(template.definition, {
        kind: "docx",
        html: "",
        tokens: [],
        warnings: []
      } as TemplateDefinition),
      formSchema: parseJson<FormSchema>(template.formSchema, { sections: [] }),
      conditions: template.conditions,
      fieldNames: (await assembleFields(submission.id, { templateId: template.id })).map(
        (field) => field.name
      )
    }))
  );

  const fields = await assembleFields(submission.id);
  const candidate =
    submission.candidateName || submission.candidateEmail || "Unnamed candidate";

  // Only offered where the pack actually has a source to read; everywhere else
  // it would be a button that can only ever say "nothing configured".
  const prefill = await readPrefillConfig(submission.groupId);

  const witnessNames = new Set(await witnessFieldNames(submission.groupId));
  const witnessLabels = fields
    .filter((field) => witnessNames.has(field.name))
    .map((field) => field.label);

  return (
    <AppShell
      crumbs={[
        { label: "Review queue", href: "/admin/submissions" },
        { label: submission.group.name, href: `/admin/groups/${submission.groupId}` },
        { label: candidate }
      ]}
    >
      <div className="mb-6 grid max-w-4xl gap-4 md:grid-cols-2">
        <CopyLink base={appBase()} path={fillPath(submission.accessToken)} />
        <WitnessLink
          submissionId={submission.id}
          base={appBase()}
          witnessPath={submission.witnessToken ? witnessPath(submission.witnessToken) : null}
          witnessName={submission.witnessName}
          witnessEmail={submission.witnessEmail}
          signedAt={submission.witnessSignedAt?.toISOString() ?? null}
          expectedFields={witnessLabels}
        />
        {prefill?.status === "READY" ? (
          <RefreshPrefill submissionId={submission.id} email={submission.candidateEmail} />
        ) : null}
      </div>

      <ReviewClient
        submissionId={submission.id}
        status={submission.status}
        candidate={candidate}
        documents={documents}
        initialFields={fields}
        events={submission.events.map((event) => ({
          id: event.id,
          action: event.action,
          detail: event.detail,
          createdAt: event.createdAt.toISOString()
        }))}
        notifications={submission.notifications.map((message) => ({
          id: message.id,
          recipient: message.recipient,
          subject: message.subject,
          sentAt: message.sentAt ? message.sentAt.toISOString() : null,
          createdAt: message.createdAt.toISOString()
        }))}
      />
    </AppShell>
  );
}
