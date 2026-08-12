"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { FileStack, FileText, Inbox, LayoutDashboard, Search, Users } from "lucide-react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator
} from "@/components/ui/command";
import { Kbd } from "@/components/ui/misc";

export interface CommandTarget {
  id: string;
  label: string;
  hint?: string;
  href: string;
  kind: "pack" | "template" | "submission";
}

export default function CommandMenu({ targets }: { targets: CommandTarget[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setOpen((current) => !current);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  function go(href: string) {
    setOpen(false);
    router.push(href);
  }

  const packs = targets.filter((target) => target.kind === "pack");
  const templates = targets.filter((target) => target.kind === "template");
  const submissions = targets.filter((target) => target.kind === "submission");

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-9 w-full max-w-md items-center gap-2 rounded-md border bg-background px-3 text-sm text-muted-foreground shadow-xs transition-colors hover:bg-accent focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-ring"
      >
        <Search className="size-4 shrink-0" />
        <span className="flex-1 text-left">Search packs, templates, candidates…</span>
        <Kbd>⌘K</Kbd>
      </button>

      <CommandDialog open={open} onOpenChange={setOpen}>
        <CommandInput placeholder="Type to search, or jump to a page…" />
        <CommandList>
          <CommandEmpty>Nothing matches that.</CommandEmpty>

          <CommandGroup heading="Go to">
            <CommandItem onSelect={() => go("/admin")}>
              <LayoutDashboard className="size-4" /> Dashboard
            </CommandItem>
            <CommandItem onSelect={() => go("/admin/submissions")}>
              <Inbox className="size-4" /> Review queue
            </CommandItem>
            <CommandItem onSelect={() => go("/admin/groups")}>
              <FileStack className="size-4" /> Document packs
            </CommandItem>
            <CommandItem onSelect={() => go("/admin/templates")}>
              <FileText className="size-4" /> Templates
            </CommandItem>
            <CommandItem onSelect={() => go("/admin/candidates")}>
              <Users className="size-4" /> Candidates
            </CommandItem>
          </CommandGroup>

          {packs.length ? (
            <>
              <CommandSeparator />
              <CommandGroup heading="Packs">
                {packs.map((target) => (
                  <CommandItem
                    key={target.id}
                    value={`${target.label} ${target.hint ?? ""}`}
                    onSelect={() => go(target.href)}
                  >
                    <FileStack className="size-4" />
                    <span className="flex-1 truncate">{target.label}</span>
                    {target.hint ? (
                      <span className="text-xs text-muted-foreground">{target.hint}</span>
                    ) : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            </>
          ) : null}

          {templates.length ? (
            <>
              <CommandSeparator />
              <CommandGroup heading="Templates">
                {templates.map((target) => (
                  <CommandItem
                    key={target.id}
                    value={`${target.label} ${target.hint ?? ""}`}
                    onSelect={() => go(target.href)}
                  >
                    <FileText className="size-4" />
                    <span className="flex-1 truncate">{target.label}</span>
                    {target.hint ? (
                      <span className="text-xs text-muted-foreground">{target.hint}</span>
                    ) : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            </>
          ) : null}

          {submissions.length ? (
            <>
              <CommandSeparator />
              <CommandGroup heading="Candidates">
                {submissions.map((target) => (
                  <CommandItem
                    key={target.id}
                    value={`${target.label} ${target.hint ?? ""}`}
                    onSelect={() => go(target.href)}
                  >
                    <Users className="size-4" />
                    <span className="flex-1 truncate">{target.label}</span>
                    {target.hint ? (
                      <span className="text-xs text-muted-foreground">{target.hint}</span>
                    ) : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            </>
          ) : null}
        </CommandList>
      </CommandDialog>
    </>
  );
}
