import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { METADATA_KEYS, normalizeMetadata } from "@/lib/taxonomy";

export async function GET() {
  const groups = await prisma.documentGroup.findMany({
    orderBy: { updatedAt: "desc" },
    include: { _count: { select: { templates: true, submissions: true, variables: true } } }
  });
  return NextResponse.json(groups);
}

export async function POST(request: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });

  const body = await request.json();
  if (!body?.name?.trim()) {
    return NextResponse.json({ error: "Give the group a name." }, { status: 400 });
  }

  // The classification is optional at creation — a pack raised before the
  // requisition is known can be filled in later from the pack page.
  const { metadata, dropped } = normalizeMetadata(body.metadata ?? null);
  const classification: Record<string, string | null> = {};
  METADATA_KEYS.forEach((key) => {
    classification[key] = metadata[key];
  });

  const group = await prisma.documentGroup.create({
    data: {
      name: String(body.name).trim(),
      description: body.description ? String(body.description) : null,
      ownerId: user.id,
      ...classification
    }
  });
  return NextResponse.json({ ...group, dropped }, { status: 201 });
}
