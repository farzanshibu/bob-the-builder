"use client";

import { useMemo, useState } from "react";
import {
  CheckCheck,
  CheckCircle2,
  Download,
  FileWarning,
  History,
  Mail,
  Paperclip,
  RotateCcw,
  XCircle
} from "lucide-react";
import DocumentCanvas from "./DocumentCanvas";
import DocumentSheet from "./DocumentSheet";
import { ClampedValue, LongTextValue, isLongValue } from "./LongTextValue";
import { FieldStatusBadge, SubmissionStatusBadge } from "./status";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { EmptyState, Meter } from "@/components/ui/misc";
import { attachmentSummary, formatBytes, parseAttachments } from "@/lib/attachments";
import {
  describeRule,
  evaluateConditions,
  parseConditions,
  regionKind,
  suppressedAcrossDocuments
} from "@/lib/conditions";
import { hintForField } from "@/lib/slot-highlight";
import { cn, timeAgo } from "@/lib/utils";
import type { FieldModel, FileType, FormSchema, TemplateDefinition } from "@/lib/types";

export interface ReviewDocument {
  id: string;
  name: string;
  fileType: FileType;
  definition: TemplateDefinition;
  formSchema: FormSchema;
  fieldNames: string[];
  conditions: string;
}

interface Props {
  submissionId: string;
  status: string;
  candidate: string;
  documents: ReviewDocument[];
  initialFields: FieldModel[];
  events: { id: string; action: string; detail: string; createdAt: string }[];
  notifications: {
    id: string;
    recipient: string;
    subject: string;
    sentAt: string | null;
    createdAt: string;
  }[];
}

function displayValue(field: FieldModel) {
  if (!field.value) return "—";
  if (field.type === "CHECKBOX") return field.value === "true" ? "Yes" : "No";
  if (field.type === "FILE") return attachmentSummary(field.value) || "—";
  return field.value;
}

/** The documents attached to a FILE field, each one openable. */
function AttachmentList({ submissionId, field }: { submissionId: string; field: FieldModel }) {
  const files = parseAttachments(field.value);
  if (!files.length) return <p className="mt-1 text-sm text-muted-foreground">Nothing attached.</p>;

  return (
    <ul className="mt-1 space-y-1">
      {files.map((file) => (
        <li key={file.key}>
          <a
            href={`/api/submissions/${submissionId}/files?key=${encodeURIComponent(file.key)}`}
            className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 transition-colors hover:bg-accent"
          >
            <Paperclip className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate text-xs font-medium">{file.name}</span>
            <span className="mono shrink-0 text-2xs text-muted-foreground">
              {formatBytes(file.size)}
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export default function ReviewClient(props: Props) {
  const [fields, setFields] = useState(props.initialFields);
  const [status, setStatus] = useState(props.status);
  const [activeDoc, setActiveDoc] = useState(props.documents[0]?.id ?? "");
  const [selected, setSelected] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<"fields" | "activity">("fields");

  const byName = useMemo(() => new Map(fields.map((field) => [field.name, field])), [fields]);
  const values = useMemo(
    () => Object.fromEntries(fields.map((field) => [field.name, field.value])),
    [fields]
  );

  const activeDocument = props.documents.find((doc) => doc.id === activeDoc);
  const rules = useMemo(
    () => parseConditions(activeDocument?.conditions),
    [activeDocument?.conditions]
  );
  const blockState = useMemo(() => evaluateConditions(rules, values), [rules, values]);
  const blockLabels = useMemo(
    () =>
      Object.fromEntries(
        rules.map((rule) => [
          rule.block,
          describeRule(rule, (name) => byName.get(name)?.label ?? name)
        ])
      ),
    [rules, byName]
  );
  const blockKinds = useMemo(
    () => Object.fromEntries(rules.map((rule) => [rule.block, regionKind(rule)])),
    [rules]
  );

  // A field that reaches no printed page is not the reviewer's problem — but it
  // only counts as suppressed when no document still prints it anywhere.
  const suppressed = useMemo(
    () => suppressedAcrossDocuments(props.documents, values),
    [props.documents, values]
  );

  const visible = fields.filter((field) => !field.hidden && !suppressed.has(field.name));
  const verified = visible.filter((field) => field.status === "VERIFIED").length;
  const rejected = visible.filter((field) => field.status === "REJECTED").length;
  const pending = visible.length - verified - rejected;

  async function decide(
    variableId: string,
    decisionStatus: "VERIFIED" | "REJECTED" | "PENDING",
    text?: string
  ) {
    setBusy(true);
    setError(null);
    const response = await fetch(`/api/submissions/${props.submissionId}/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: { variableId, status: decisionStatus, comment: text } })
    });
    const data = await response.json();
    setBusy(false);
    if (!response.ok) {
      setError(data.error ?? "The decision could not be saved.");
      return;
    }
    setFields(data.fields);
    setStatus(data.submission.status);
    setComment("");
  }

  async function verifyAll() {
    setBusy(true);
    const response = await fetch(`/api/submissions/${props.submissionId}/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bulk: "verifyAll" })
    });
    const data = await response.json();
    setBusy(false);
    if (response.ok) {
      setFields(data.fields);
      setStatus(data.submission.status);
    }
  }

  function renderSlot(name: string) {
    const field = byName.get(name);
    if (!field) return <span className="slot-readonly">—</span>;
    // Hidden fields are not reviewable, but the sentence still needs its words.
    if (field.hidden) {
      return <span className="text-muted-foreground">{field.value || "—"}</span>;
    }
    return (
      <button
        type="button"
        className={cn(
          "slot-readonly cursor-pointer text-left transition-shadow",
          field.status === "VERIFIED" && "border-b-2 border-b-positive",
          field.status === "REJECTED" && "border-b-2 border-b-critical bg-critical-subtle",
          selected === field.variableId && "ring-2 ring-ring"
        )}
        onClick={() => {
          setSelected(field.variableId);
          setPanel("fields");
        }}
      >
        {field.type === "IMAGE" || field.type === "SIGNATURE" ? (
          field.value ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={field.value} alt={field.label} className="inline max-h-16 rounded border" />
          ) : (
            "—"
          )
        ) : isLongValue(displayValue(field)) ? (
          // The whole slot is already the button that selects this field, so the
          // page shows the first few lines and the panel — where clicking lands
          // — holds the reader. A "View all" button nested in a button would be
          // invalid markup, and a second click target on the paper besides.
          <ClampedValue value={displayValue(field)} />
        ) : (
          displayValue(field)
        )}
      </button>
    );
  }

  const selectedField = fields.find((field) => field.variableId === selected) ?? null;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{props.candidate}</h1>
            <SubmissionStatusBadge status={status} />
          </div>
          {/* A count of zero has nothing to signal, so it stays grey. */}
          <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className={verified ? "font-semibold text-positive" : "text-muted-foreground"}>
              {verified} verified
            </span>
            <span className={rejected ? "font-semibold text-critical" : "text-muted-foreground"}>
              {rejected} rejected
            </span>
            <span className={pending ? "font-medium" : "text-muted-foreground"}>
              {pending} not reviewed
            </span>
          </p>
          <Meter
            className="mt-2 w-56"
            tone={rejected ? "critical" : verified === visible.length ? "positive" : "default"}
            value={visible.length ? ((verified + rejected) / visible.length) * 100 : 0}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={verifyAll} disabled={busy}>
            <CheckCheck className="size-4" />
            Verify everything
          </Button>
          <Button variant="outline" asChild>
            <a href={`/api/submissions/${props.submissionId}/download?format=zip`}>
              <Download className="size-4" />
              Download pack
            </a>
          </Button>
          <Button asChild>
            <a href={`/api/submissions/${props.submissionId}/download?format=pdf`}>
              <Download className="size-4" />
              With PDFs
            </a>
          </Button>
        </div>
      </div>

      {error ? (
        <Alert variant="destructive">
          <FileWarning className="size-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {props.documents.length > 1 ? (
        <Tabs value={activeDoc} onValueChange={setActiveDoc}>
          <TabsList>
            {props.documents.map((doc) => (
              <TabsTrigger key={doc.id} value={doc.id} className="text-xs">
                {doc.name}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <div className="doc-canvas-bg scroll-thin overflow-auto rounded-lg border p-6">
          {!activeDocument ? (
            <EmptyState
              title="No published documents"
              hint="Publish at least one template in this pack to review a submission against it."
            />
          ) : activeDocument.definition.kind === "docx" ? (
            <DocumentSheet>
              <DocumentCanvas
                html={activeDocument.definition.html}
                renderSlot={renderSlot}
                describeSlot={(name) => {
                  const field = byName.get(name);
                  return field ? hintForField(field) : null;
                }}
                blockState={blockState}
                blockLabels={blockLabels}
                blockKinds={blockKinds}
                hideInactive
              />
            </DocumentSheet>
          ) : (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">{activeDocument.name}</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <ul className="divide-y border-t">
                  {activeDocument.fieldNames
                    .map((name) => byName.get(name))
                    .filter((field): field is FieldModel => Boolean(field) && !field!.hidden)
                    .map((field) => (
                      <li
                        key={field.variableId}
                        className="flex items-start justify-between gap-4 px-5 py-2.5"
                      >
                        <span className="text-xs font-medium text-muted-foreground">
                          {field.label}
                        </span>
                        <button
                          type="button"
                          className={cn(
                            "slot-readonly max-w-[60%] text-left",
                            field.status === "VERIFIED" && "border-b-2 border-b-positive",
                            field.status === "REJECTED" &&
                              "border-b-2 border-b-critical bg-critical-subtle"
                          )}
                          onClick={() => setSelected(field.variableId)}
                        >
                          {/* One line was enough when every answer was one; a
                              paragraph gets three and the panel gets the rest. */}
                          {isLongValue(displayValue(field)) ? (
                            <ClampedValue value={displayValue(field)} />
                          ) : (
                            <span className="block truncate">{displayValue(field)}</span>
                          )}
                        </button>
                      </li>
                    ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </div>

        <aside className="space-y-4">
          {/* Decision */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Field decision</CardTitle>
            </CardHeader>
            <CardContent>
              {!selectedField ? (
                <p className="text-sm text-muted-foreground">
                  Select any value in the document to verify it or send it back.
                </p>
              ) : (
                <div className="space-y-3">
                  <div>
                    <Label className="text-muted-foreground">{selectedField.label}</Label>
                    {selectedField.type === "FILE" ? (
                      <AttachmentList submissionId={props.submissionId} field={selectedField} />
                    ) : isLongValue(displayValue(selectedField)) ? (
                      // Where a long answer is actually read. Capped so the
                      // verify and request-change buttons below it stay on
                      // screen, whatever the candidate wrote.
                      <LongTextValue
                        label={selectedField.label}
                        value={displayValue(selectedField)}
                        className="mt-1"
                      />
                    ) : (
                      <p className="mt-1 wrap-break-word text-sm font-medium">
                        {displayValue(selectedField)}
                      </p>
                    )}
                    <p className="mono mt-0.5 text-2xs text-muted-foreground">
                      {`{{${selectedField.name}}}`}
                    </p>
                  </div>
                  <FieldStatusBadge status={selectedField.status} />

                  {selectedField.comments.length ? (
                    <div className="rounded-md border bg-muted/50 p-2.5">
                      <p className="text-2xs font-medium text-muted-foreground">Review history</p>
                      <ul className="mt-1 space-y-1 text-xs">
                        {selectedField.comments.map((entry) => (
                          <li
                            key={entry.id}
                            className={entry.resolved ? "text-muted-foreground line-through" : ""}
                          >
                            {/* A reason for sending something back can run long
                                too, and it is the one thing the candidate will
                                have read most closely. */}
                            {isLongValue(entry.comment) ? (
                              <LongTextValue
                                dense
                                label={`Note on ${selectedField.label}`}
                                value={entry.comment}
                              />
                            ) : (
                              entry.comment
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  <div className="space-y-1.5">
                    <Label htmlFor="review-comment">Reason for sending it back</Label>
                    <Textarea
                      id="review-comment"
                      rows={3}
                      value={comment}
                      placeholder="Explain exactly what needs to change."
                      onChange={(event) => setComment(event.target.value)}
                    />
                    <p className="text-2xs text-muted-foreground">
                      Required before requesting a change — the candidate sees this text.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      variant="positive"
                      disabled={busy}
                      onClick={() => decide(selectedField.variableId, "VERIFIED")}
                    >
                      <CheckCircle2 className="size-4" />
                      Verify
                    </Button>
                    <Button
                      variant="critical"
                      disabled={busy || !comment.trim()}
                      onClick={() => decide(selectedField.variableId, "REJECTED", comment)}
                    >
                      <XCircle className="size-4" />
                      Request change
                    </Button>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full"
                    disabled={busy}
                    onClick={() => decide(selectedField.variableId, "PENDING")}
                  >
                    <RotateCcw className="size-3.5" />
                    Reset to not reviewed
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="overflow-hidden">
            <Tabs value={panel} onValueChange={(value) => setPanel(value as "fields" | "activity")}>
              <div className="border-b p-2">
                <TabsList className="grid h-8 w-full grid-cols-2">
                  <TabsTrigger value="fields" className="text-xs">
                    Fields
                  </TabsTrigger>
                  <TabsTrigger value="activity" className="text-xs">
                    Activity
                  </TabsTrigger>
                </TabsList>
              </div>

              {panel === "fields" ? (
                <ul className="max-h-[420px] divide-y overflow-y-auto">
                  {visible.map((field) => (
                    <li key={field.variableId}>
                      <button
                        type="button"
                        className={cn(
                          "flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left transition-colors hover:bg-accent",
                          selected === field.variableId && "bg-muted"
                        )}
                        onClick={() => setSelected(field.variableId)}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm">{field.label}</span>
                          <span className="block truncate text-2xs text-muted-foreground">
                            {displayValue(field)}
                          </span>
                        </span>
                        <FieldStatusBadge status={field.status} />
                      </button>
                    </li>
                  ))}
                  {suppressed.size ? (
                    <li className="px-4 py-2.5">
                      <p className="text-2xs text-muted-foreground">
                        <span className="font-medium text-foreground">{suppressed.size}</span> field
                        {suppressed.size === 1 ? "" : "s"} sit inside a conditional region that will
                        not print, so {suppressed.size === 1 ? "it is" : "they are"} not reviewed.
                      </p>
                    </li>
                  ) : null}
                </ul>
              ) : (
                <div className="max-h-[420px] overflow-y-auto">
                  <div className="border-b p-4">
                    <p className="flex items-center gap-1.5 text-xs font-medium">
                      <Mail className="size-3.5" />
                      Messages to the candidate
                    </p>
                    {props.notifications.length ? (
                      <ul className="mt-2 space-y-2">
                        {props.notifications.map((message) => (
                          <li key={message.id}>
                            <p className="text-xs">{message.subject}</p>
                            <p className="mono text-2xs text-muted-foreground">
                              {message.recipient || "no address on file"} ·{" "}
                              <span className={message.sentAt ? "text-positive" : undefined}>
                                {message.sentAt ? "sent" : "queued"}
                              </span>{" "}
                              {timeAgo(message.createdAt)}
                            </p>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-1.5 text-2xs text-muted-foreground">
                        Nothing sent yet. Requesting a change or approving queues a message.
                      </p>
                    )}
                  </div>
                  <div className="p-4">
                    <p className="flex items-center gap-1.5 text-xs font-medium">
                      <History className="size-3.5" />
                      Audit trail
                    </p>
                    <ul className="mt-2 space-y-1">
                      {props.events.map((event) => (
                        <li key={event.id} className="flex items-baseline gap-2 text-2xs">
                          <Badge variant="muted" className="shrink-0 text-2xs">
                            {event.action}
                          </Badge>
                          <span className="text-muted-foreground">{timeAgo(event.createdAt)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </Tabs>
          </Card>
        </aside>
      </div>
    </div>
  );
}
