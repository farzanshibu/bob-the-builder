import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import FillClient, { type FillDocument } from "@/components/FillClient";
import { assembleFields, parseJson } from "@/lib/variables";
import type { FileType, TemplateDefinition, FormSchema } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function FillPage(props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  const submission = await prisma.submission.findUnique({
    where: { accessToken: params.token },
    include: {
      group: {
        include: {
          templates: {
            where: { isPublished: true },
            orderBy: { sortOrder: "asc" }
          }
        }
      }
    }
  });
  if (!submission) notFound();

  const documents: FillDocument[] = await Promise.all(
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

  const fields = await assembleFields(submission.id, { signer: "candidate" });

  return (
    <FillClient
      submissionId={submission.id}
      groupName={submission.group.name}
      status={submission.status}
      candidateName={submission.candidateName}
      documents={documents}
      initialFields={fields}
    />
  );
}
