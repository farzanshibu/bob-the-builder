import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import WitnessClient, { type WitnessDocument } from "@/components/WitnessClient";
import { assembleFields, parseJson, witnessFieldNames } from "@/lib/variables";
import type { FileType, FormSchema, TemplateDefinition } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * The witness's view. Everything about it is narrower than the candidate's on
 * purpose: only the documents that actually carry a signature of theirs, and
 * within those, only their own fields are live.
 */
export default async function WitnessPage(props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  const submission = await prisma.submission.findUnique({
    where: { witnessToken: params.token },
    include: {
      group: {
        include: { templates: { where: { isPublished: true }, orderBy: { sortOrder: "asc" } } }
      }
    }
  });
  if (!submission) notFound();

  const witnessNames = new Set(await witnessFieldNames(submission.groupId));

  // Which documents this witness may open at all: the ones a field of theirs
  // appears in, and no others.
  const instances = await prisma.templateVariableInstance.findMany({
    where: {
      template: { groupId: submission.groupId },
      variable: { groupId: submission.groupId, name: { in: [...witnessNames] } }
    },
    select: { templateId: true }
  });
  const witnessTemplateIds = new Set(instances.map((instance) => instance.templateId));

  const documents: WitnessDocument[] = await Promise.all(
    submission.group.templates
      .filter((template) => witnessTemplateIds.has(template.id))
      .map(async (template) => ({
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

  const fields = await assembleFields(submission.id, { signer: "witness" });

  return (
    <WitnessClient
      submissionId={submission.id}
      token={params.token}
      groupName={submission.group.name}
      candidateName={submission.candidateName}
      witnessName={submission.witnessName}
      status={submission.status}
      submitted={Boolean(submission.submittedAt)}
      signedAt={submission.witnessSignedAt?.toISOString() ?? null}
      documents={documents}
      fields={fields}
      witnessFieldNames={[...witnessNames]}
    />
  );
}
