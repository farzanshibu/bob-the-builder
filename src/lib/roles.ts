/**
 * The four roles the product has always had, split out from auth.ts so that
 * keycloak.ts can map onto them and client components can label them without
 * pulling Prisma or the session into their bundle.
 */
export type Role = "SUPER_ADMIN" | "TEMPLATE_CREATOR" | "REVIEWER" | "CANDIDATE";

export const ROLES: Role[] = ["SUPER_ADMIN", "TEMPLATE_CREATOR", "REVIEWER", "CANDIDATE"];

/** Most capable first. A user holding several realm roles is treated as the first match. */
export const ROLE_PRECEDENCE: Role[] = [
  "SUPER_ADMIN",
  "TEMPLATE_CREATOR",
  "REVIEWER",
  "CANDIDATE"
];

/** Realm role names assumed when KEYCLOAK_ROLE_* is not set. */
export const DEFAULT_REALM_ROLES: Record<Role, string[]> = {
  SUPER_ADMIN: ["super_admin", "df_admin", "document_admin"],
  TEMPLATE_CREATOR: ["template_creator", "document_author"],
  REVIEWER: ["reviewer", "document_reviewer"],
  CANDIDATE: ["candidate"]
};

export const ROLE_LABELS: Record<Role, string> = {
  SUPER_ADMIN: "Admin",
  TEMPLATE_CREATOR: "Author",
  REVIEWER: "Reviewer",
  CANDIDATE: "Candidate"
};

export function canReview(role: string) {
  return role === "SUPER_ADMIN" || role === "REVIEWER";
}

export function canAuthorTemplates(role: string) {
  return role === "SUPER_ADMIN" || role === "TEMPLATE_CREATOR";
}

/** Everyone who has any business in the admin console. */
export function canUseConsole(role: string) {
  return role === "SUPER_ADMIN" || role === "REVIEWER" || role === "TEMPLATE_CREATOR";
}
