import { cache } from "react";
import { cookies } from "next/headers";
import { prisma } from "./db";
import {
  displayName,
  emailFromClaims,
  isKeycloakEnabled,
  mapRole,
  rolesFromClaims,
  verifyToken,
  type KeycloakClaims
} from "./keycloak";
import { isExpired, persistSession, readSession, refreshSession, type SessionData } from "./session";
import { ROLE_LABELS, canAuthorTemplates, canReview, canUseConsole, type Role } from "./roles";

export type { Role };
export { canReview, canAuthorTemplates, canUseConsole, ROLE_LABELS };

/**
 * Identity. With KEYCLOAK_ISSUER set this validates the realm's JWT on every
 * request; without it the app falls back to the development identity it has
 * always used, so a single-machine run still works with no realm to point at.
 *
 * Either way the rest of the product sees the same thing: a row in User, whose
 * `role` is one of the four the schema has always had. Keycloak decides who
 * that row belongs to and what role it carries; nothing downstream had to change.
 */

export type AppUser = Awaited<ReturnType<typeof prisma.user.findFirst>>;

/**
 * Memoised for the length of one render pass or request, because the shell, the
 * page and every route handler on the way through all ask for it.
 */
export const currentUser = cache(async (): Promise<AppUser> => {
  if (!isKeycloakEnabled()) return developmentUser();

  const session = await activeSession();
  if (!session) return null;

  return syncUser(session);
});

/**
 * The session, refreshed if the access token has run out. The refresh is
 * persisted where the caller is allowed to write cookies (route handlers,
 * server actions); from a Server Component it is used in memory and proxy.ts
 * writes the durable one on the next navigation.
 */
async function activeSession(): Promise<SessionData | null> {
  const stored = await readSession();
  if (!stored) return null;

  if (!isExpired(stored)) {
    // Cheap in the steady state: jose keeps the realm's signing keys in memory
    // and only refetches when it meets a `kid` it does not know.
    try {
      await verifyToken(stored.accessToken);
      return stored;
    } catch {
      // Signed with a key the realm has since rotated away, or revoked. Falling
      // through to the refresh gives it one honest chance to recover.
    }
  }

  const refreshed = await refreshSession(stored);
  if (!refreshed) return null;
  await persistSession(refreshed);
  return refreshed;
}

/**
 * Mirrors the Keycloak account into User. The realm owns the name, the email
 * and the role; this row exists so that ownership, audit events and submissions
 * still have something to point at.
 */
async function syncUser(session: SessionData) {
  const existing =
    (await prisma.user.findUnique({ where: { keycloakId: session.sub } })) ??
    (await prisma.user.findUnique({ where: { email: session.email } }));

  if (!existing) {
    return prisma.user.create({
      data: {
        email: session.email,
        name: session.name,
        role: session.role,
        keycloakId: session.sub
      }
    });
  }

  const changed =
    existing.keycloakId !== session.sub ||
    existing.email !== session.email ||
    existing.name !== session.name ||
    existing.role !== session.role;

  if (!changed) return existing;

  return prisma.user.update({
    where: { id: existing.id },
    data: {
      keycloakId: session.sub,
      email: session.email,
      name: session.name,
      role: session.role
    }
  });
}

/**
 * No realm configured. The `df_user` cookie picks a seeded account so the demo
 * can move between roles, and the first admin stands in when it is absent.
 */
async function developmentUser() {
  const store = await cookies();
  const id = store.get("df_user")?.value;
  if (id) {
    const found = await prisma.user.findUnique({ where: { id } });
    if (found) return found;
  }
  return prisma.user.findFirst({ where: { role: "SUPER_ADMIN" } });
}

export async function requireRole(...roles: Role[]) {
  const user = await currentUser();
  if (!user) throw new Error("Not signed in");
  if (roles.length && !roles.includes(user.role as Role)) throw new Error("Forbidden");
  return user;
}

/**
 * Reads a bearer token instead of the session cookie, for callers that already
 * hold a Keycloak access token — a server-to-server integration, or the ATS
 * driving this app's API directly. Returns null when there is no usable token,
 * so a route can fall back to the cookie session.
 */
export async function userFromBearer(request: Request): Promise<AppUser> {
  if (!isKeycloakEnabled()) return null;

  const header = request.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!token) return null;

  let claims: KeycloakClaims;
  try {
    claims = await verifyToken(token);
  } catch {
    return null;
  }

  const role = mapRole(rolesFromClaims(claims));
  if (!role) return null;

  return syncUser({
    sub: claims.sub,
    email: emailFromClaims(claims),
    name: displayName(claims),
    role,
    accessToken: token,
    expiresAt: (claims.exp ?? 0) * 1000
  });
}
