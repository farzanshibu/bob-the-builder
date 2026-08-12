import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { canAuthorTemplates } from "@/lib/roles";
import { FORM_STARTERS, applyStarter, createForm } from "@/lib/forms";

/** The starters an admin can begin from, for the new-form dialog. */
export async function GET() {
  return NextResponse.json(
    FORM_STARTERS.map((starter) => ({
      id: starter.id,
      label: starter.label,
      description: starter.description,
      fieldCount: starter.sections.reduce((total, section) => total + section.fields.length, 0)
    }))
  );
}

/**
 * Creates a standalone form in a pack — a document with no document behind it,
 * for collecting answers and, mostly, scans.
 */
export async function POST(request: Request, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (!canAuthorTemplates(user.role)) {
    return NextResponse.json({ error: "You cannot add documents." }, { status: 403 });
  }

  const group = await prisma.documentGroup.findUnique({ where: { id: params.groupId } });
  if (!group) return NextResponse.json({ error: "This pack no longer exists." }, { status: 404 });

  const body = await request.json().catch(() => ({}));
  const name = String(body?.name ?? "").trim();
  if (!name) return NextResponse.json({ error: "Give the form a name." }, { status: 400 });

  const template = await createForm(params.groupId, name);

  const starterId = String(body?.starter ?? "").trim();
  if (starterId && starterId !== "blank") {
    if (!FORM_STARTERS.some((starter) => starter.id === starterId)) {
      return NextResponse.json({ error: "Unknown starter." }, { status: 400 });
    }
    await applyStarter(template.id, params.groupId, starterId);
  }

  const created = await prisma.documentTemplate.findUnique({ where: { id: template.id } });
  return NextResponse.json(created, { status: 201 });
}
