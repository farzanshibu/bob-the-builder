"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileStack,
  Link2,
  Loader2,
  Send,
  Sparkles
} from "lucide-react";
import { Stepper, type StepDescriptor } from "@/components/ui/stepper";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/misc";
import TemplateUpload from "@/components/TemplateUpload";
import NewFormButton, { type StarterOption } from "@/components/forms/NewFormButton";
import InviteCandidate from "@/components/InviteCandidate";
import AnalysisCard, { type AnalysisTarget } from "./AnalysisCard";
import PrefillPanel, { type PoolVariable, type PrefillScope } from "./PrefillPanel";
import type { PrefillConfig, TemplateAnalysis } from "@/lib/types";

export interface SetupDocument {
  id: string;
  name: string;
  fileType: string;
  version: number;
  isPublished: boolean;
  placeholders: number;
  analysis: TemplateAnalysis;
  /** True when this document overrides the pack's prefill endpoint with its own. */
  hasOwnPrefill: boolean;
  /** Field names this document already shares with another in the pack. */
  sharedNames: string[];
}

const STEPS: { id: string; title: string }[] = [
  { id: "documents", title: "Upload documents" },
  { id: "fields", title: "Define the fields" },
  { id: "share", title: "Share the link" }
];

/**
 * The path from an empty pack to a link somebody can fill.
 *
 * The pack page shows everything at once, which is right once you know the
 * product and wrong the first time: upload, classification, the field pool and
 * the invite box all ask for attention with nothing saying which comes first.
 * This says it. Each step is gated on the thing the next one genuinely needs —
 * a document to read, a live version to send — so the rail is never a way to
 * skip past work that has not been done.
 */
export default function SetupWizard({
  groupId,
  groupName,
  documents,
  variables,
  starters,
  prefill,
  mapping,
  modelReady,
  modelHint,
  hasSubmissions
}: {
  groupId: string;
  groupName: string;
  documents: SetupDocument[];
  variables: PoolVariable[];
  starters: StarterOption[];
  prefill: PrefillConfig | null;
  mapping: Record<string, string>;
  modelReady: boolean;
  modelHint: string;
  hasSubmissions: boolean;
}) {
  const router = useRouter();
  const published = documents.filter((document) => document.isPublished);

  // Where the pack actually is, so re-entering the wizard lands on the work
  // that is left rather than back at step one. A pack with documents in it has
  // finished step one whether or not any of them is live yet.
  const initialStep = documents.length === 0 ? 0 : 1;
  const [current, setCurrent] = useState(initialStep);
  const [furthest, setFurthest] = useState(initialStep);

  const [analyses, setAnalyses] = useState<Record<string, TemplateAnalysis>>(
    Object.fromEntries(documents.map((document) => [document.id, document.analysis]))
  );
  const [running, setRunning] = useState<Set<string>>(new Set());
  const [publishing, setPublishing] = useState<string | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  /** The document whose fields were written most recently, if any. */
  const [justWrote, setJustWrote] = useState<string | null>(null);

  function go(index: number) {
    const target = Math.max(0, Math.min(STEPS.length - 1, index));
    setCurrent(target);
    setFurthest((current) => Math.max(current, target));
  }

  /**
   * Reads documents with the model.
   *
   * Every document goes at once. They are independent calls of tens of seconds
   * each, so a pack of five read one after another is a wait nobody sits
   * through — and because each card owns its own state, the first to answer
   * fills in while the rest are still working.
   */
  async function analyze(ids: string[]) {
    if (!ids.length) return;
    setAnalysisError(null);
    setRunning((current) => new Set([...current, ...ids]));

    await Promise.all(
      ids.map(async (id) => {
        try {
          const response = await fetch(`/api/templates/${id}/analyze`, { method: "POST" });
          const data = await response.json().catch(() => ({}));
          if (!response.ok) {
            setAnalysisError(data.error ?? "A document could not be read.");
            setAnalyses((current) => ({
              ...current,
              [id]: { status: "FAILED", fields: [], checks: [], error: data.error }
            }));
            return;
          }
          setAnalyses((current) => ({ ...current, [id]: data.analysis }));
        } catch (error) {
          setAnalyses((current) => ({
            ...current,
            [id]: { status: "FAILED", fields: [], checks: [], error: (error as Error).message }
          }));
        } finally {
          setRunning((current) => {
            const next = new Set(current);
            next.delete(id);
            return next;
          });
        }
      })
    );

    router.refresh();
  }

  async function publish(templateId: string) {
    setPublishing(templateId);
    await fetch(`/api/templates/${templateId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isPublished: true })
    });
    setPublishing(null);
    router.refresh();
  }

  // The pack's own source first, then one entry per document that may override
  // it — which is what makes the endpoint configurable document by document.
  const scopes: PrefillScope[] = [
    { templateId: null, label: "Whole pack (the default)", configured: Boolean(prefill) },
    ...documents.map((document) => ({
      templateId: document.id,
      label: document.name,
      configured: document.hasOwnPrefill
    }))
  ];

  const unread = documents.filter((document) => analyses[document.id]?.status !== "READY");
  const openChecks = documents.reduce(
    (total, document) =>
      total + (analyses[document.id]?.checks ?? []).filter((c) => c.severity !== "info").length,
    0
  );

  /**
   * Why the next step is out of reach, or null when it is not.
   *
   * Only step one gates, and only on there being a document at all — reading a
   * document, agreeing what its fields are and pointing it at an API are all
   * things you do to a draft, and usually *before* deciding it is ready. Making
   * it live is what step three needs, and step three asks for it there, next to
   * the link it would hand out.
   */
  const blocked =
    current === 0 && documents.length === 0
      ? "Add a document to carry on."
      : null;

  const steps: StepDescriptor[] = [
    { id: "documents", title: "Upload documents", complete: documents.length > 0 },
    {
      id: "fields",
      title: "Define the fields",
      complete: variables.length > 0 && unread.length === 0,
      invalid: openChecks > 0
    },
    { id: "share", title: "Share the link", complete: hasSubmissions }
  ];

  return (
    <div className="space-y-6">
      <Stepper steps={steps} current={current} furthest={furthest} onSelect={go} />

      {current === 0 ? (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <FileStack className="size-4" />
              Upload the documents this pack sends
            </CardTitle>
            <CardDescription>
              A Word file or a spreadsheet with <code className="mono">{"{{placeholders}}"}</code> in
              it, or a form for the things a candidate only has to attach. Every document you add is
              read straight away so you can check how it was templated.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <TemplateUpload groupId={groupId} />
            <div className="flex justify-start">
              <NewFormButton groupId={groupId} starters={starters} />
            </div>

            {documents.length ? (
              <ul className="divide-y overflow-hidden rounded-lg border">
                {documents.map((document) => (
                  <li key={document.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                    <div className="min-w-0 flex-1">
                      <Link
                        href={`/admin/groups/${groupId}/templates/${document.id}`}
                        className="truncate text-sm font-medium hover:underline"
                      >
                        {document.name}
                      </Link>
                      <p className="mt-0.5 text-2xs text-muted-foreground">
                        v{document.version} · {document.placeholders} placeholder
                        {document.placeholders === 1 ? "" : "s"}
                        {document.hasOwnPrefill ? " · own prefill API" : ""}
                      </p>
                    </div>
                    <Link href={`/admin/groups/${groupId}/templates/${document.id}/prefill`}>
                      <Button variant="ghost" size="sm">
                        <Link2 className="size-3.5" />
                        Prefill
                      </Button>
                    </Link>
                    <Badge variant={document.isPublished ? "positive" : "muted"}>
                      {document.isPublished ? "Live" : "Draft"}
                    </Badge>
                    {document.isPublished ? null : (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={publishing === document.id}
                        onClick={() => publish(document.id)}
                      >
                        {publishing === document.id ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : null}
                        Make live
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState
                icon={<FileStack />}
                title="Nothing in this pack yet"
                hint="Drop a file above, or build a form for documents a candidate only has to attach."
              />
            )}

            {documents.length > 0 && published.length === 0 ? (
              <Alert>
                <AlertDescription className="text-xs">
                  Nothing is live yet — that is fine for now. A draft can be edited, read and
                  pointed at an API, so carry on to the next step; only handing out a link needs a
                  live version, and <strong>Make live</strong> is here when a document is ready.
                </AlertDescription>
              </Alert>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {current === 1 ? (
        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Sparkles className="size-4" />
                Check how each document was templated
              </CardTitle>
              <CardDescription>
                {modelReady ? (
                  <>
                    Every document is read by {modelHint}, all at the same time. It says what each
                    placeholder should be and what looks wrong — a date typed as text, a signature
                    block with nowhere to sign, a blank nothing fills. Nothing changes until you
                    apply it.
                  </>
                ) : (
                  <>Reading documents needs Vertex AI. {modelHint}</>
                )}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {documents.length ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      disabled={!modelReady || running.size > 0}
                      onClick={() => analyze(documents.map((document) => document.id))}
                    >
                      {running.size ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Sparkles className="size-4" />
                      )}
                      {running.size
                        ? `Reading ${running.size} document${running.size === 1 ? "" : "s"}…`
                        : `Read all ${documents.length}`}
                    </Button>
                    {openChecks ? (
                      <Badge variant="attention">
                        {openChecks} thing{openChecks === 1 ? "" : "s"} to look at
                      </Badge>
                    ) : null}
                  </div>

                  {analysisError ? (
                    <Alert variant="destructive">
                      <AlertDescription>{analysisError}</AlertDescription>
                    </Alert>
                  ) : null}

                  {/*
                    Every document is read at the same time, which is what makes
                    reading a pack bearable — but it also means each one only
                    ever saw the fields that existed when it started. Fields
                    written since are exactly what the others should be reusing
                    rather than inventing their own names for.
                  */}
                  {justWrote && documents.length > 1 ? (
                    <Alert>
                      <AlertDescription className="flex flex-wrap items-center gap-2 text-xs">
                        <span>
                          The other {documents.length - 1} document
                          {documents.length === 2 ? "" : "s"} were read before those fields existed.
                          Read them again and they can ask for the same answers instead of inventing
                          their own.
                        </span>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={running.size > 0}
                          onClick={() => {
                            setJustWrote(null);
                            void analyze(
                              documents
                                .filter((document) => document.id !== justWrote)
                                .map((document) => document.id)
                            );
                          }}
                        >
                          <Sparkles className="size-4" />
                          Read the others again
                        </Button>
                      </AlertDescription>
                    </Alert>
                  ) : null}

                  <div className="space-y-4">
                    {documents.map((document) => (
                      <AnalysisCard
                        key={document.id}
                        running={running.has(document.id)}
                        target={
                          {
                            id: document.id,
                            name: document.name,
                            fileType: document.fileType,
                            groupId,
                            sharedNames: document.sharedNames,
                            analysis: analyses[document.id] ?? {
                              status: "NONE",
                              fields: [],
                              checks: []
                            }
                          } satisfies AnalysisTarget
                        }
                        onRun={() => analyze([document.id])}
                        onWritten={() => setJustWrote(document.id)}
                      />
                    ))}
                  </div>
                </>
              ) : (
                <EmptyState
                  title="No documents to read"
                  hint="Go back a step and upload one."
                  action={
                    <Button variant="outline" size="sm" onClick={() => go(0)}>
                      Back to documents
                    </Button>
                  }
                />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Link2 className="size-4" />
                Fill these fields from an API
                <Badge variant="muted" className="font-normal">
                  Optional
                </Badge>
              </CardTitle>
              <CardDescription>
                Skip this and the candidate fills everything in themselves. Set it up and the pack
                is pointed at an endpoint addressed by their email: read once so its shape can be
                learned and paired with the fields above, then called on every invite so the form
                opens already filled. A document answered by a different system can carry its own
                endpoint instead.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <PrefillPanel
                groupId={groupId}
                variables={variables}
                scopes={scopes}
                initial={prefill}
                initialMapping={mapping}
                modelReady={modelReady}
              />
            </CardContent>
          </Card>
        </div>
      ) : null}

      {current === 2 ? (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Send className="size-4" />
              Send it to somebody
            </CardTitle>
            <CardDescription>
              The link is the credential — whoever holds it can fill this pack, with no account of
              their own.
              {prefill?.status === "READY"
                ? " Their answers are fetched from the API as the link is created, so the form opens already filled."
                : ""}
            </CardDescription>
          </CardHeader>
          <CardContent className="max-w-md space-y-4">
            <InviteCandidate groupId={groupId} disabled={published.length === 0} />
            {published.length === 0 ? (
              <Button variant="outline" size="sm" onClick={() => go(0)}>
                <ArrowLeft className="size-4" />
                Make a document live first
              </Button>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <div className="flex items-center justify-between gap-3">
        <Button variant="outline" size="sm" disabled={current === 0} onClick={() => go(current - 1)}>
          <ArrowLeft className="size-4" />
          Back
        </Button>

        <div className="flex items-center gap-2">
          {/* A disabled button that does not say why is a dead end, and the one
              thing this screen exists to avoid is somebody stuck wondering what
              the product wants from them. */}
          {blocked ? <p className="text-xs text-muted-foreground">{blocked}</p> : null}
          <Link href={`/admin/groups/${groupId}`}>
            <Button variant="ghost" size="sm">
              {current === STEPS.length - 1 ? (
                <>
                  <CheckCircle2 className="size-4" />
                  Finish — open {groupName}
                </>
              ) : (
                "Skip to the pack"
              )}
            </Button>
          </Link>
          {current < STEPS.length - 1 ? (
            <Button size="sm" disabled={Boolean(blocked)} onClick={() => go(current + 1)}>
              Next
              <ArrowRight className="size-4" />
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
