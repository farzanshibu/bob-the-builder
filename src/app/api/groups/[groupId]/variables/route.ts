import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { humanizeName, inferType, isValidFieldName, slugifyFieldName } from "@/lib/field-names";
import { VARIABLE_TYPES, type VariableProperties, type VariableType } from "@/lib/types";

/**
 * Creates a field for a pack from the document editor.
 *
 * The editor makes the variable before it writes the chip, so the admin's label
 * and type survive: the save that follows re-parses the document and finds a
 * variable already sitting under that name rather than inventing one from the
 * placeholder text.
 *
 * A name that is already taken is not an error. Two documents calling the same
 * thing by the same name is precisely how the pack shares a value, so the
 * existing field is handed back and flagged as such.
 */
export async function POST(request: Request, props: { params: Promise<{ groupId: string }> }) {
  const params = await props.params;

  const group = await prisma.documentGroup.findUnique({ where: { id: params.groupId } });
  if (!group) return NextResponse.json({ error: "This pack no longer exists." }, { status: 404 });

  const body = (await request.json()) as {
    name?: string;
    label?: string;
    type?: string;
    properties?: VariableProperties;
  };

  const name = slugifyFieldName(String(body.name ?? ""));
  if (!name || !isValidFieldName(name)) {
    return NextResponse.json(
      { error: "A field name needs at least one letter or number." },
      { status: 422 }
    );
  }

  const existing = await prisma.globalVariable.findUnique({
    where: { groupId_name: { groupId: params.groupId, name } }
  });
  if (existing) {
    return NextResponse.json({ variable: existing, existing: true });
  }

  const type: VariableType = VARIABLE_TYPES.includes(body.type as VariableType)
    ? (body.type as VariableType)
    : inferType(name);

  const properties: VariableProperties = {
    required: type !== "HIDDEN" && type !== "CHECKBOX",
    hidden: type === "HIDDEN",
    ...(body.properties ?? {})
  };

  const variable = await prisma.globalVariable.create({
    data: {
      groupId: params.groupId,
      name,
      label: body.label?.trim() || humanizeName(name),
      type,
      properties: JSON.stringify(properties)
    }
  });

  return NextResponse.json({ variable, existing: false }, { status: 201 });
}
