"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ClipboardList, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export interface StarterOption {
  id: string;
  label: string;
  description: string;
  fieldCount: number;
}

/**
 * Creates a form that came from no file — the way to collect scans without
 * first inventing a Word document to hang them off.
 */
export default function NewFormButton({
  groupId,
  starters
}: {
  groupId: string;
  starters: StarterOption[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [starter, setStarter] = useState(starters[0]?.id ?? "blank");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setError(null);
    const response = await fetch(`/api/groups/${groupId}/forms`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, starter })
    });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) {
      setError(data.error ?? "The form could not be created.");
      return;
    }
    setOpen(false);
    router.push(`/admin/groups/${groupId}/templates/${data.id}`);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5">
          <ClipboardList className="size-3.5" />
          New form
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>New form</DialogTitle>
          <DialogDescription>
            A form has no Word or Excel file behind it. Use one to collect documents as proof —
            identity, address, qualifications — and the pack generates a sheet listing everything
            that came in.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="form-name" required>
              Name
            </Label>
            <Input
              id="form-name"
              value={name}
              placeholder="Identity proof"
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && name.trim()) void create();
              }}
            />
          </div>

          <div className="space-y-1.5">
            <Label>Start from</Label>
            <ul className="space-y-1.5">
              {starters.map((option) => (
                <li key={option.id}>
                  <button
                    type="button"
                    onClick={() => setStarter(option.id)}
                    aria-pressed={starter === option.id}
                    className={cn(
                      "w-full rounded-lg border px-3 py-2.5 text-left transition-colors",
                      starter === option.id
                        ? "border-foreground bg-accent"
                        : "hover:bg-muted/50"
                    )}
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-medium">{option.label}</span>
                      {option.fieldCount ? (
                        <span className="mono shrink-0 text-2xs text-muted-foreground">
                          {option.fieldCount} fields
                        </span>
                      ) : null}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {option.description}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="text-2xs text-muted-foreground">
              A starter is only a starting point — every field it creates is editable, movable and
              removable afterwards.
            </p>
          </div>

          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => setOpen(false)} disabled={busy}>
            Cancel
          </Button>
          <Button size="sm" onClick={create} disabled={busy || !name.trim()}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {busy ? "Creating…" : "Create form"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
