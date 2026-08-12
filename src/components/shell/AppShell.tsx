import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { isKeycloakEnabled } from "@/lib/keycloak";
import { canUseConsole } from "@/lib/roles";
import ShellFrame, { type Crumb } from "./ShellFrame";
import type { CommandTarget } from "./CommandMenu";

/**
 * Server half of the shell: everything the sidebar and the command palette
 * need, fetched once per page render.
 */
export default async function AppShell({
  crumbs,
  title,
  description,
  actions,
  children,
  bleed
}: {
  crumbs: Crumb[];
  title?: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  bleed?: boolean;
}) {
  // proxy.ts already turned an anonymous request away, but the check that
  // matters is the one next to the data. A candidate who signed in through the
  // realm has no business in the console either.
  const signedIn = await currentUser();
  if (isKeycloakEnabled() && (!signedIn || !canUseConsole(signedIn.role))) {
    redirect(signedIn ? "/login?error=no_role" : "/login");
  }

  const [user, groups, templateCount, needsReview, withCandidate, recentSubmissions] =
    await Promise.all([
      currentUser(),
      prisma.documentGroup.findMany({
        orderBy: { updatedAt: "desc" },
        take: 30,
        select: { id: true, name: true, status: true }
      }),
      prisma.documentTemplate.count({ where: { isPublished: true } }),
      prisma.submission.count({ where: { status: { in: ["SUBMITTED", "RESUBMITTED"] } } }),
      prisma.submission.count({ where: { status: "REJECTED" } }),
      prisma.submission.findMany({
        orderBy: { updatedAt: "desc" },
        take: 20,
        select: {
          id: true,
          candidateName: true,
          candidateEmail: true,
          status: true,
          group: { select: { name: true } }
        }
      })
    ]);

  const templates = await prisma.documentTemplate.findMany({
    where: { isPublished: true },
    orderBy: { updatedAt: "desc" },
    take: 30,
    select: { id: true, name: true, groupId: true, group: { select: { name: true } } }
  });

  const targets: CommandTarget[] = [
    ...groups.map((group) => ({
      id: group.id,
      label: group.name,
      hint: group.status === "PUBLISHED" ? "Live" : "Draft",
      href: `/admin/groups/${group.id}`,
      kind: "pack" as const
    })),
    ...templates.map((template) => ({
      id: template.id,
      label: template.name,
      hint: template.group.name,
      href: `/admin/groups/${template.groupId}/templates/${template.id}`,
      kind: "template" as const
    })),
    ...recentSubmissions.map((submission) => ({
      id: submission.id,
      label: submission.candidateName ?? submission.candidateEmail ?? "Unnamed candidate",
      hint: submission.group.name,
      href: `/admin/submissions/${submission.id}`,
      kind: "submission" as const
    }))
  ];

  return (
    <ShellFrame
      counts={{
        groups: groups.length,
        templates: templateCount,
        needsReview,
        withCandidate
      }}
      user={{
        name: user?.name ?? "Ops admin",
        email: user?.email ?? "admin@example.com",
        role: user?.role ?? "SUPER_ADMIN",
        signedInWithKeycloak: isKeycloakEnabled()
      }}
      targets={targets}
      crumbs={crumbs}
      title={title}
      description={description}
      actions={actions}
      bleed={bleed}
    >
      {children}
    </ShellFrame>
  );
}
