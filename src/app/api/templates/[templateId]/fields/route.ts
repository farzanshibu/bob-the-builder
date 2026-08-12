import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { canAuthorTemplates } from "@/lib/roles";
import { addFormField, removeFormField } from "@/lib/forms";
import { VARIABLE_TYPES, type VariableProperties, type VariableType } from "@/lib/types";

async function formTemplate(templateId: string) {
  const template = await prisma.documentTemplate.findUnique({ where: { id: templateId } });
  if (!template) return { error: "Form not found.", status: 404 as const, template: null };
  if (template.fileType !== "form") {
    // A parsed document's fields come from the file. Adding one here would be
    // a field with nowhere to print.
    return {
      error: "Fields can only be added directly to a standalone form.",
      status: 409 as const,
      template: null
    };
  }
  return { error: null, status: 200 as const, template };
}

/** Adds one field to a standalone form. */
export async function POST(request: Request, props: { params: Promise<{ templateId: string }> }) {
  const params = await props.params;
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (!canAuthorTemplates(user.role)) {
    return NextResponse.json({ error: "You cannot edit forms." }, { status: 403 });
  }

  const found = await formTemplate(params.templateId);
  if (!found.template) return NextResponse.json({ error: found.error }, { status: found.status });

  const body = await request.json().catch(() => ({}));
  const label = String(body?.label ?? "").trim();
  if (!label) return NextResponse.json({ error: "Give the field a label." }, { status: 400 });

  const type: VariableType = VARIABLE_TYPES.includes(body?.type as VariableType)
    ? (body.type as VariableType)
    : "TEXT";

  const created = await addFormField(found.template.id, found.template.groupId, {
    label,
    name: typeof body?.name === "string" ? body.name : undefined,
    type,
    properties: (body?.properties ?? {}) as VariableProperties
  });

  return NextResponse.json(created, { status: 201 });
}

/** Removes a field from this form, keeping it if another document still uses it. */
export async function DELETE(request: Request, props: { params: Promise<{ templateId: string }> }) {
  const params = await props.params;
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (!canAuthorTemplates(user.role)) {
    return NextResponse.json({ error: "You cannot edit forms." }, { status: 403 });
  }

  const found = await formTemplate(params.templateId);
  if (!found.template) return NextResponse.json({ error: found.error }, { status: found.status });

  const name = new URL(request.url).searchParams.get("name");
  if (!name) return NextResponse.json({ error: "Which field?" }, { status: 400 });

  await removeFormField(found.template.id, found.template.groupId, name);
  return NextResponse.json({ ok: true });
}
