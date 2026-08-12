import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { parseJson } from "@/lib/variables";
import type { InstanceOverrides } from "@/lib/types";

export async function PATCH(request: Request, props: { params: Promise<{ instanceId: string }> }) {
  const params = await props.params;
  const body = await request.json();
  const existing = await prisma.templateVariableInstance.findUnique({
    where: { id: params.instanceId }
  });
  if (!existing) return NextResponse.json({ error: "Placeholder not found." }, { status: 404 });

  const overrides: InstanceOverrides = {
    ...parseJson<InstanceOverrides>(existing.overrides, {}),
    ...(body.overrides ?? {})
  };

  const instance = await prisma.templateVariableInstance.update({
    where: { id: params.instanceId },
    data: { overrides: JSON.stringify(overrides) }
  });
  return NextResponse.json(instance);
}
