import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { parseJson } from "@/lib/variables";
import type { VariableProperties } from "@/lib/types";

export async function PATCH(request: Request, props: { params: Promise<{ variableId: string }> }) {
  const params = await props.params;
  const body = await request.json();
  const existing = await prisma.globalVariable.findUnique({ where: { id: params.variableId } });
  if (!existing) return NextResponse.json({ error: "Variable not found." }, { status: 404 });

  const properties = {
    ...parseJson<VariableProperties>(existing.properties, {}),
    ...(body.properties ?? {})
  };

  const variable = await prisma.globalVariable.update({
    where: { id: params.variableId },
    data: {
      label: typeof body.label === "string" ? body.label : existing.label,
      type: typeof body.type === "string" ? body.type : existing.type,
      aliasOfId: body.aliasOfId === undefined ? existing.aliasOfId : body.aliasOfId || null,
      properties: JSON.stringify(properties)
    }
  });
  return NextResponse.json(variable);
}
