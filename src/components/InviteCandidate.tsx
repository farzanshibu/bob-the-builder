"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Send } from "lucide-react";
import CopyLink from "./CopyLink";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function InviteCandidate({
  groupId,
  disabled
}: {
  groupId: string;
  disabled?: boolean;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true);
    const response = await fetch(`/api/groups/${groupId}/submissions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ candidateName: name, candidateEmail: email })
    });
    const data = await response.json();
    setBusy(false);
    if (response.ok) {
      setLink(data.fillPath ?? data.fillUrl);
      setName("");
      setEmail("");
      router.refresh();
    }
  }

  if (disabled) {
    return (
      <p className="text-sm text-muted-foreground">
        Publish at least one document in this pack before sending a fill link.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="cand-name">Candidate name</Label>
        <Input
          id="cand-name"
          value={name}
          placeholder="Asha Menon"
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="cand-email">Email</Label>
        <Input
          id="cand-email"
          type="email"
          value={email}
          placeholder="asha@example.com"
          onChange={(event) => setEmail(event.target.value)}
        />
      </div>
      <Button className="w-full" onClick={create} disabled={busy}>
        <Send className="size-4" />
        {busy ? "Creating…" : "Create fill link"}
      </Button>
      {link ? <CopyLink path={link} label="Share this link" /> : null}
    </div>
  );
}
