"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ChevronsUpDown,
  FileStack,
  FileText,
  Inbox,
  LayoutDashboard,
  LogOut,
  MessagesSquare,
  PanelLeftClose,
  Users
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ROLE_LABELS, type Role } from "@/lib/roles";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";

export interface SidebarCounts {
  groups: number;
  templates: number;
  needsReview: number;
  withCandidate: number;
}

export interface SidebarUser {
  name: string;
  email: string;
  role: string;
  /** False when no realm is configured, in which case there is no session to end. */
  signedInWithKeycloak?: boolean;
}

const SECTIONS = [
  {
    label: "Overview",
    items: [
      { href: "/admin", label: "Dashboard", icon: LayoutDashboard, exact: true, count: null },
      { href: "/admin/submissions", label: "Review queue", icon: Inbox, count: "needsReview" }
    ]
  },
  {
    label: "Library",
    items: [
      { href: "/admin/groups", label: "Document packs", icon: FileStack, count: "groups" },
      { href: "/admin/templates", label: "Templates", icon: FileText, count: "templates" },
      // The other way in: describe the pack you need and let the agent build it.
      { href: "/admin/build", label: "Build with the agent", icon: MessagesSquare, count: null }
    ]
  },
  {
    label: "People",
    items: [{ href: "/admin/candidates", label: "Candidates", icon: Users, count: null }]
  }
] as const;

export default function Sidebar({
  counts,
  user,
  onCollapse
}: {
  counts: SidebarCounts;
  user: SidebarUser;
  onCollapse?: () => void;
}) {
  const pathname = usePathname();

  return (
    <div className="flex h-full flex-col bg-muted/40">
      <div className="flex h-14 shrink-0 items-center gap-2 border-b px-3">
        <Link href="/admin" className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md p-1 hover:bg-accent">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <FileText className="size-4" />
          </span>
          <span className="min-w-0 flex-1 text-left leading-tight">
            <span className="block truncate text-sm font-semibold tracking-tight">Document Filler</span>
          </span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
        </Link>
        {onCollapse ? (
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onCollapse}
            className="hidden lg:inline-flex"
            aria-label="Collapse sidebar"
          >
            <PanelLeftClose className="size-4" />
          </Button>
        ) : null}
      </div>

      <ScrollArea className="flex-1">
        <nav className="px-2 pb-4">
          {SECTIONS.map((section) => (
            <div key={section.label}>
              <p className="nav-label">{section.label}</p>
              <ul className="space-y-0.5">
                {section.items.map((item) => {
                  const active =
                    "exact" in item && item.exact
                      ? pathname === item.href
                      : pathname === item.href || pathname.startsWith(`${item.href}/`);
                  const count = item.count ? counts[item.count as keyof SidebarCounts] : null;
                  const Icon = item.icon;
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors",
                          active
                            ? "bg-background font-medium text-foreground shadow-xs ring-1 ring-border"
                            : "text-muted-foreground hover:bg-accent hover:text-foreground"
                        )}
                      >
                        <Icon className="size-4 shrink-0" />
                        <span className="flex-1 truncate">{item.label}</span>
                        {count ? (
                          <Badge
                            variant={
                              item.count === "needsReview" && count > 0
                                ? ("critical" as never)
                                : ("muted" as never)
                            }
                            className="mono h-5 px-1.5 text-2xs font-semibold"
                          >
                            {count}
                          </Badge>
                        ) : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
      </ScrollArea>

      <div className="shrink-0 space-y-3 border-t p-3">
        {counts.withCandidate > 0 ? (
          <div className="rounded-lg border border-attention-border bg-attention-subtle p-3">
            <p className="text-xs font-semibold text-attention">
              {counts.withCandidate} pack{counts.withCandidate === 1 ? "" : "s"} back with candidates
            </p>
            <p className="mt-1 text-2xs leading-snug text-attention/80">
              Waiting on corrections. Nothing to do until they resubmit.
            </p>
          </div>
        ) : null}

        <div className="flex items-center gap-2.5 rounded-md p-1">
          <Avatar className="size-8">
            <AvatarFallback className="bg-primary text-2xs font-semibold text-primary-foreground">
              {user.name.slice(0, 2).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-xs font-medium">{user.name}</p>
            <p className="truncate text-2xs text-muted-foreground">{user.email}</p>
          </div>
          <Badge variant="outline" className="shrink-0 text-2xs">
            {ROLE_LABELS[user.role as Role] ?? user.role}
          </Badge>
          {user.signedInWithKeycloak ? (
            <Button variant="ghost" size="icon-sm" asChild aria-label="Sign out" title="Sign out">
              <a href="/api/auth/logout">
                <LogOut className="size-4" />
              </a>
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
