"use client";

import { Fragment, useState, type ReactNode } from "react";
import Link from "next/link";
import { ChevronRight, Menu, PanelLeftOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import Sidebar, { type SidebarCounts, type SidebarUser } from "./Sidebar";
import CommandMenu, { type CommandTarget } from "./CommandMenu";
import { cn } from "@/lib/utils";

export interface Crumb {
  label: string;
  href?: string;
}

export default function ShellFrame({
  counts,
  user,
  targets,
  crumbs,
  title,
  description,
  actions,
  children,
  bleed = false
}: {
  counts: SidebarCounts;
  user: SidebarUser;
  targets: CommandTarget[];
  crumbs: Crumb[];
  title?: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  /** Full-width pages (the editor) skip the page padding and max width. */
  bleed?: boolean;
}) {
  const [collapsed, setCollapsed] = useState(false);

  return (
    <div className="flex min-h-screen w-full bg-background">
      <aside
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 border-r transition-[width] duration-200 lg:block",
          collapsed ? "w-0 overflow-hidden" : "w-64"
        )}
      >
        <Sidebar counts={counts} user={user} onCollapse={() => setCollapsed(true)} />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-3 border-b bg-background/85 px-4 backdrop-blur supports-backdrop-filter:bg-background/70">
          <Sheet>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon-sm" className="lg:hidden" aria-label="Open menu">
                <Menu className="size-4" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-64 p-0">
              <SheetTitle className="sr-only">Navigation</SheetTitle>
              <Sidebar counts={counts} user={user} />
            </SheetContent>
          </Sheet>

          {collapsed ? (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setCollapsed(false)}
              className="hidden lg:inline-flex"
              aria-label="Expand sidebar"
            >
              <PanelLeftOpen className="size-4" />
            </Button>
          ) : null}

          <nav aria-label="Breadcrumb" className="hidden min-w-0 items-center gap-1 text-sm md:flex">
            {crumbs.map((crumb, index) => (
              <Fragment key={`${crumb.label}-${index}`}>
                {index > 0 ? (
                  <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60" />
                ) : null}
                {crumb.href ? (
                  <Link
                    href={crumb.href}
                    className="truncate text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {crumb.label}
                  </Link>
                ) : (
                  <span className="truncate font-medium">{crumb.label}</span>
                )}
              </Fragment>
            ))}
          </nav>

          <div className="ml-auto flex flex-1 items-center justify-end gap-2">
            <div className="hidden w-full max-w-sm md:block">
              <CommandMenu targets={targets} />
            </div>
          </div>
        </header>

        <main className={cn("flex-1", bleed ? "" : "mx-auto w-full max-w-[1400px] px-4 py-6 lg:px-6")}>
          {title && !bleed ? (
            <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
              <div className="min-w-0">
                <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
                {description ? (
                  <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</p>
                ) : null}
              </div>
              {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
            </div>
          ) : null}
          {children}
        </main>
      </div>
    </div>
  );
}
