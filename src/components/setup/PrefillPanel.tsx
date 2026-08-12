"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Plug, Save, Sparkles, Trash2, TriangleAlert } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/misc";
import { cn } from "@/lib/utils";
import {
  EMAIL_TOKEN,
  VARIABLE_TYPE_LABELS,
  type PrefillConfig,
  type VariableType
} from "@/lib/types";

export interface PoolVariable {
  id: string;
  name: string;
  label: string;
  type: string;
  /** Documents this field appears in, so a document scope can narrow the list. */
  templateIds?: string[];
}

export interface PrefillScope {
  /** Null is the pack itself — the source every document inherits. */
  templateId: string | null;
  label: string;
  /** Whether this scope already has a source of its own. */
  configured: boolean;
}

/** Fields no API value should ever be poured into. */
const NEVER = new Set<VariableType>(["SIGNATURE", "IMAGE", "FILE"]);

/** Only ever shown as placeholder text in the empty box. */
const EXAMPLE_URL = "https://ats.example.com/api/candidates/{email}";

/**
 * Where a pack's answers come from before anyone types them.
 *
 * Three things in one panel because they are one thought: point at the
 * endpoint, let it be read once, then say which value fills which field. The
 * reading is the only part a model does, and the pairing it proposes is never
 * saved until somebody has looked at it.
 *
 * The scope selector at the top is what makes this per-document. A pack usually
 * has one source, but the moment it spans two teams it has two — the offer
 * letter from the ATS, the bank mandate from payroll — so a document may
 * override the pack's endpoint with its own, and fills the fields it uses from
 * there. Everything else still comes from the pack's.
 */
export default function PrefillPanel({
  groupId,
  variables,
  scopes,
  initial,
  initialMapping,
  modelReady,
  lockedScope
}: {
  groupId: string;
  variables: PoolVariable[];
  scopes: PrefillScope[];
  initial: PrefillConfig | null;
  initialMapping: Record<string, string>;
  modelReady: boolean;
  /** Pins the panel to one document, for the document's own settings page. */
  lockedScope?: string;
}) {
  const router = useRouter();

  const [scope, setScope] = useState<string | null>(lockedScope ?? null);
  const [config, setConfig] = useState<PrefillConfig | null>(initial);
  const [known, setKnown] = useState<Record<string, boolean>>(
    Object.fromEntries(scopes.map((entry) => [entry.templateId ?? "", entry.configured]))
  );

  const [curl, setCurl] = useState(initial?.curlCommand ?? "");
  const [sampleEmail, setSampleEmail] = useState(initial?.sampleEmail ?? "");

  const [mapping, setMapping] = useState<Record<string, string>>(initialMapping);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);
  const [savingMap, setSavingMap] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const schema = config?.schema ?? { fields: [], suggestions: [] };

  /**
   * The fields this scope may pair. A document's source answers for the fields
   * that document uses and nothing else, so offering the whole pool here would
   * invite a mapping that reads from an API the other documents never call.
   */
  const fillable = useMemo(
    () =>
      variables.filter((variable) => {
        if (NEVER.has(variable.type as VariableType)) return false;
        if (!scope) return true;
        return variable.templateIds?.includes(scope) ?? true;
      }),
    [variables, scope]
  );

  function fillForm(next: PrefillConfig | null) {
    setConfig(next);
    setCurl(next?.curlCommand ?? "");
    setSampleEmail(next?.sampleEmail ?? "");
  }

  const load = useCallback(
    async (templateId: string | null) => {
      setLoading(true);
      setError(null);
      setNote(null);
      const query = templateId ? `?templateId=${encodeURIComponent(templateId)}` : "";
      const response = await fetch(`/api/groups/${groupId}/prefill${query}`);
      const data = await response.json().catch(() => ({}));
      setLoading(false);
      if (!response.ok) {
        setError(data.error ?? "That source could not be loaded.");
        return;
      }
      fillForm(data.config ?? null);
      setMapping(data.mapping ?? {});
      setKnown((current) => ({ ...current, [templateId ?? ""]: Boolean(data.config) }));
    },
    [groupId]
  );

  // Switching scope loads that scope's source. The first render already has the
  // one the server sent, so it is skipped.
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    if (!mounted) {
      setMounted(true);
      return;
    }
    void load(scope);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  /**
   * Where the candidate's address will be substituted, worked out as the
   * command is typed.
   *
   * Somebody who wrote `{email}` has said so outright; far more often they
   * pasted the line that worked for one real candidate, and the sample address
   * is what marks the spot. Saying which of the two happened — before anything
   * is saved — is the difference between a source that works on every invite
   * and one that fetches the same person forever.
   */
  const substitution = useMemo(() => {
    const text = curl.trim();
    const address = sampleEmail.trim();
    if (!text) return null;
    if (text.includes(EMAIL_TOKEN)) return { ok: true, how: `at ${EMAIL_TOKEN}` } as const;
    if (address && (text.includes(address) || text.includes(encodeURIComponent(address)))) {
      return { ok: true, how: `wherever ${address} appears` } as const;
    }
    return {
      ok: false,
      how: address
        ? `${address} is not in the command — put ${EMAIL_TOKEN} where the address goes`
        : `give a sample email that appears in the command, or write ${EMAIL_TOKEN} where the address goes`
    } as const;
  }, [curl, sampleEmail]);

  const sampleOf = useMemo(() => {
    const map = new Map<string, string>();
    schema.fields.forEach((field) => map.set(field.path, field.sample ?? ""));
    return map;
  }, [schema.fields]);

  const mapped = fillable.filter((variable) => mapping[variable.name]).length;
  const scopeLabel = scopes.find((entry) => entry.templateId === scope)?.label ?? "this pack";
  const inherits = Boolean(scope) && !config;

  async function saveSource() {
    setSaving(true);
    setError(null);
    setNote(null);
    const response = await fetch(`/api/groups/${groupId}/prefill`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ templateId: scope, curl, sampleEmail })
    });
    const data = await response.json().catch(() => ({}));
    setSaving(false);
    if (!response.ok) {
      setError(data.error ?? "The source could not be saved.");
      return;
    }
    setConfig(data.config);
    setKnown((current) => ({ ...current, [scope ?? ""]: true }));
    setNote("Saved.");
    router.refresh();
  }

  async function probe() {
    setProbing(true);
    setError(null);
    setNote(null);
    const response = await fetch(`/api/groups/${groupId}/prefill/probe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sampleEmail, templateId: scope })
    });
    const data = await response.json().catch(() => ({}));
    setProbing(false);
    if (!response.ok) {
      setError(data.error ?? "The API could not be read.");
      return;
    }

    setConfig((current) =>
      current ? { ...current, schema: data.schema, status: "READY" } : current
    );

    // The model's pairing is filled in for the admin to check, never saved for
    // them: a wrong prefill prints the wrong thing on a document someone signs.
    const proposed: Record<string, string> = { ...mapping };
    (data.schema?.suggestions ?? []).forEach((suggestion: { variable: string; path: string }) => {
      if (!proposed[suggestion.variable]) proposed[suggestion.variable] = suggestion.path;
    });
    setMapping(proposed);
    setNote(
      `Read ${data.schema?.fields?.length ?? 0} values. ${
        data.schema?.suggestions?.length ?? 0
      } matched a field in ${scopeLabel} — check them below, then save.`
    );
  }

  async function saveMapping() {
    setSavingMap(true);
    setError(null);
    setNote(null);
    const body: Record<string, string | null> = {};
    fillable.forEach((variable) => {
      body[variable.name] = mapping[variable.name] || null;
    });

    const response = await fetch(`/api/groups/${groupId}/prefill/mapping`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mapping: body, templateId: scope })
    });
    const data = await response.json().catch(() => ({}));
    setSavingMap(false);
    if (!response.ok) {
      setError(data.error ?? "The mapping could not be saved.");
      return;
    }
    setConfig(data.config);
    setNote(`Saved. ${mapped} field${mapped === 1 ? "" : "s"} will be filled on every invite.`);
    router.refresh();
  }

  async function forget() {
    const query = scope ? `?templateId=${encodeURIComponent(scope)}` : "";
    await fetch(`/api/groups/${groupId}/prefill${query}`, { method: "DELETE" });
    fillForm(null);
    setKnown((current) => ({ ...current, [scope ?? ""]: false }));
    setNote(
      scope
        ? "Override removed. This document falls back to the pack's source."
        : "Source removed. Invites will no longer be prefilled from the pack."
    );
    router.refresh();
  }

  return (
    <div className="space-y-5">
      {scopes.length > 1 && !lockedScope ? (
        <div className="space-y-1.5">
          <Label htmlFor="pf-scope">Which documents this endpoint answers for</Label>
          <NativeSelect
            id="pf-scope"
            value={scope ?? ""}
            disabled={loading}
            onChange={(event) => setScope(event.target.value || null)}
            className="h-9 text-sm"
          >
            {scopes.map((entry) => (
              <option key={entry.templateId ?? "pack"} value={entry.templateId ?? ""}>
                {entry.label}
                {entry.templateId && !known[entry.templateId] ? " — inherits the pack's" : ""}
              </option>
            ))}
          </NativeSelect>
          <p className="text-2xs text-muted-foreground">
            {scope
              ? "This document is answered by its own endpoint. Every other document still uses the pack's."
              : "The default. Every document without an endpoint of its own is filled from here."}
          </p>
        </div>
      ) : null}

      {loading ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          Loading this source…
        </p>
      ) : null}

      {inherits ? (
        <Alert>
          <AlertDescription className="text-xs">
            <strong>{scopeLabel}</strong> has no endpoint of its own and is filled from the pack's.
            Give it one below only if this document is answered by a different system.
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="space-y-3">
        <div className="space-y-1.5">
          {/* Not marked required: the whole of prefill is optional, and an
              asterisk here reads as "you cannot leave this screen until you
              have an ATS", which is exactly the wrong thing to tell somebody
              setting up their first pack. */}
          <div className="flex items-baseline justify-between gap-2">
            <Label htmlFor="pf-curl">The curl command that calls your API</Label>
            <span className="text-2xs text-muted-foreground">Optional</span>
          </div>
          <Textarea
            id="pf-curl"
            value={curl}
            rows={5}
            spellCheck={false}
            className="mono text-xs"
            placeholder={`curl '${EXAMPLE_URL}' \\\n  -H 'Authorization: Bearer …'`}
            onChange={(event) => setCurl(event.target.value)}
          />
          <p className="text-2xs leading-snug text-muted-foreground">
            Leave this empty and candidates simply fill everything in themselves — nothing else
            about the pack depends on it. If you do have an API, paste its command as you already
            have it, from Postman or your API's own docs. Headers, query parameters, a POST body:
            whatever the command does, this does. Mark where the candidate's address goes with{" "}
            <code className="mono">{EMAIL_TOKEN}</code>, or just paste the command that worked for
            the sample address below and it will be found.
          </p>
        </div>

        <div className="space-y-1.5 sm:max-w-xs">
          <Label htmlFor="pf-sample">Sample email</Label>
          <Input
            id="pf-sample"
            type="email"
            value={sampleEmail}
            placeholder="asha@example.com"
            onChange={(event) => setSampleEmail(event.target.value)}
          />
        </div>
      </div>

      {substitution ? (
        <p
          className={cn(
            "flex items-start gap-1.5 text-2xs leading-snug",
            substitution.ok ? "text-positive" : "text-attention"
          )}
        >
          {substitution.ok ? (
            <Check className="mt-px size-3 shrink-0" />
          ) : (
            <TriangleAlert className="mt-px size-3 shrink-0" />
          )}
          <span>
            {substitution.ok ? "Each invite substitutes its candidate " : ""}
            {substitution.how}.
          </span>
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={saving || !curl.trim()}
          onClick={saveSource}
        >
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
          {scope ? "Save this document's request" : "Save request"}
        </Button>
        <Button
          size="sm"
          disabled={probing || !config?.urlTemplate || !sampleEmail.trim() || !modelReady}
          onClick={probe}
        >
          {probing ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
          {probing ? "Reading the API…" : "Read the API"}
        </Button>
        {config ? (
          <>
            <Badge variant={config.status === "READY" ? "positive" : "muted"}>
              {config.status === "READY" ? "Ready" : config.status === "FAILED" ? "Failed" : "Draft"}
            </Badge>
            <Button variant="ghost" size="sm" className="ml-auto text-critical" onClick={forget}>
              <Trash2 className="size-4" />
              {scope ? "Use the pack's instead" : "Remove"}
            </Button>
          </>
        ) : null}
      </div>

      {!modelReady ? (
        <Alert>
          <AlertDescription className="text-xs">
            Reading an API's shape needs Vertex AI. Set it up, or pair the fields by hand below —
            the mapping works either way.
          </AlertDescription>
        </Alert>
      ) : null}
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {note ? (
        <Alert className="border-positive-border bg-positive-subtle">
          <Check className="size-4 text-positive!" />
          <AlertDescription className="text-positive">{note}</AlertDescription>
        </Alert>
      ) : null}

      {config?.lastError && config.status === "FAILED" ? (
        <Alert variant="destructive">
          <AlertDescription>{config.lastError}</AlertDescription>
        </Alert>
      ) : null}

      {fillable.length ? (
        <div className="overflow-hidden rounded-lg border">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-4 py-2.5">
            <div className="min-w-0">
              <p className="text-xs font-semibold">
                Which value fills which field{scope ? ` in ${scopeLabel}` : ""}
              </p>
              <p className="mt-0.5 text-2xs text-muted-foreground">
                {schema.fields.length
                  ? `${mapped} of ${fillable.length} paired · ${schema.fields.length} values in the response`
                  : "Read the API to see what it offers, or type a path by hand."}
              </p>
            </div>
            <Button size="sm" disabled={savingMap || inherits} onClick={saveMapping}>
              {savingMap ? <Loader2 className="size-4 animate-spin" /> : <Plug className="size-4" />}
              Save mapping
            </Button>
          </div>
          <ul className="max-h-[420px] divide-y overflow-y-auto">
            {fillable.map((variable) => {
              const path = mapping[variable.name] ?? "";
              const sample = sampleOf.get(path);
              return (
                <li key={variable.id} className="flex flex-wrap items-center gap-3 px-4 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium">{variable.label}</p>
                    <p className="mono truncate text-2xs text-muted-foreground">
                      {`{{${variable.name}}}`} ·{" "}
                      {VARIABLE_TYPE_LABELS[variable.type as VariableType] ?? variable.type}
                    </p>
                  </div>
                  <div className="w-full sm:w-64">
                    {schema.fields.length ? (
                      <NativeSelect
                        value={path}
                        onChange={(event) =>
                          setMapping((current) => ({
                            ...current,
                            [variable.name]: event.target.value
                          }))
                        }
                      >
                        <option value="">— not filled —</option>
                        {schema.fields.map((field) => (
                          <option key={field.path} value={field.path}>
                            {field.path}
                          </option>
                        ))}
                      </NativeSelect>
                    ) : (
                      <Input
                        className="h-8 text-xs"
                        value={path}
                        placeholder="data.employee.first_name"
                        onChange={(event) =>
                          setMapping((current) => ({
                            ...current,
                            [variable.name]: event.target.value
                          }))
                        }
                      />
                    )}
                    {sample ? (
                      <p className="mono mt-1 truncate text-2xs text-muted-foreground">
                        e.g. {sample}
                      </p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {scope
            ? "This document has no fields an API could fill."
            : "Upload a document first — there is nothing to map onto yet."}
        </p>
      )}
    </div>
  );
}
