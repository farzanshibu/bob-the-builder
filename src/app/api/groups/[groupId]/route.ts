import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { canAuthorTemplates } from "@/lib/roles";
import { METADATA_KEYS, normalizeMetadata, readMetadata } from "@/lib/taxonomy";

export async function GET(_request: Request, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const group = await prisma.documentGroup.findUnique({
    where: { id: params.groupId },
    include: { _count: { select: { templates: true, submissions: true, variables: true } } }
  });
  if (!group) return NextResponse.json({ error: "Pack not found." }, { status: 404 });
  return NextResponse.json(group);
}

/**
 * Renames a pack, moves it through its lifecycle, and sets the classification
 * every document in it inherits. A `metadata` object replaces all seven values
 * at once — omit the key to leave them alone, send null inside it to clear one.
 */
export async function PATCH(request: Request, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (!canAuthorTemplates(user.role)) {
    return NextResponse.json({ error: "You cannot edit packs." }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const data: Record<string, unknown> = {};

  if (typeof body.name === "string") {
    if (!body.name.trim()) {
      return NextResponse.json({ error: "Give the pack a name." }, { status: 400 });
    }
    data.name = body.name.trim();
  }
  if (typeof body.description === "string") data.description = body.description.trim() || null;
  if (typeof body.status === "string" && ["DRAFT", "PUBLISHED", "ARCHIVED"].includes(body.status)) {
    data.status = body.status;
  }

  let dropped: string[] = [];
  if (body.metadata && typeof body.metadata === "object") {
    const result = normalizeMetadata(body.metadata);
    METADATA_KEYS.forEach((key) => {
      data[key] = result.metadata[key];
    });
    dropped = result.dropped;
  }

  if (!Object.keys(data).length) {
    return NextResponse.json({ error: "Nothing to change." }, { status: 400 });
  }

  const group = await prisma.documentGroup.update({ where: { id: params.groupId }, data });

  // A value that no longer exists in the taxonomy is dropped rather than
  // rejected, but the admin who just chose it deserves to be told.
  return NextResponse.json({ ...group, metadata: readMetadata(group), dropped });
}
