"use client";

import { useMemo, useState } from "react";
import { Check, CircleAlert, Eye, FileText, Loader2, PenLine } from "lucide-react";
import DocumentCanvas from "./DocumentCanvas";
import DocumentSheet from "./DocumentSheet";
import FieldInput from "./FieldInput";
import { InlineLongTextValue, isLongValue } from "./LongTextValue";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { validateAll } from "@/lib/validation";
import { hintForField } from "@/lib/slot-highlight";
import { describeRule, evaluateConditions, parseConditions, regionKind } from "@/lib/conditions";
import { attachmentSummary } from "@/lib/attachments";
import type { FieldModel, FileType, FormSchema, TemplateDefinition } from "@/lib/types";

export interface WitnessDocument {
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
  token: string;
  groupName: string;
  candidateName: string | null;
  witnessName: string | null;
  status: string;
  submitted: boolean;
  signedAt: string | null;
  documents: WitnessDocument[];
  fields: FieldModel[];
  witnessFieldNames: string[];
}

/**
 * Witness mode. The documents are here to be read, not filled: every field the
 * candidate answered is printed as text, and the only live inputs on the page
 * are the ones assigned to this witness. The server enforces the same rule
 * again, so this is a view, not a permission.
 */
export default function WitnessClient(props: Props) {
  const mine = useMemo(
    () => new Set(props.witnessFieldNames),
    [props.witnessFieldNames]
  );

  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(props.fields.map((field) => [field.name, field.value]))
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [activeDoc, setActiveDoc] = useState(props.documents[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [signedAt, setSignedAt] = useState(props.signedAt);
  const [error, setError] = useState<string | null>(null);

  const fieldByName = useMemo(
    () => new Map(props.fields.map((field) => [field.name, field])),
    [props.fields]
  );
  const myFields = useMemo(
    () => props.fields.filter((field) => mine.has(field.name) && !field.hidden),
    [props.fields, mine]
  );

  const locked = props.status === "APPROVED";
  const waiting = !props.submitted;
  const done = Boolean(signedAt);
  const canSign = !locked && !waiting && !done;

  const activeDocument = props.documents.find((doc) => doc.id === activeDoc);

  // Regions are resolved against the answers as they stand, so the witness sees
  // the document exactly as it will print rather than with every clause showing.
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
          describeRule(rule, (name) => fieldByName.get(name)?.label ?? name)
        ])
      ),
    [rules, fieldByName]
  );
  const blockKinds = useMemo(
    () => Object.fromEntries(rules.map((rule) => [rule.block, regionKind(rule)])),
    [rules]
  );

  function change(name: string, value: string) {
    setValues((current) => ({ ...current, [name]: value }));
    setErrors((current) => {
      if (!current[name]) return current;
      const next = { ...current };
      delete next[name];
      return next;
    });
  }

  async function sign() {
    const found = validateAll(
      myFields,
      Object.fromEntries(myFields.map((field) => [field.name, values[field.name] ?? ""]))
    );
    if (Object.keys(found).length) {
      setErrors(found);
      return;
    }

    setBusy(true);
    setError(null);
    const response = await fetch(`/api/submissions/${props.submissionId}/witness`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: props.token,
        complete: true,
        values: Object.fromEntries(myFields.map((field) => [field.name, values[field.name] ?? ""]))
      })
    });
    const data = await response.json().catch(() => ({}));
    setBusy(false);

    if (!response.ok) {
      setError(data.error ?? "Your signature could not be recorded.");
      if (data.errors) setErrors(data.errors);
      return;
    }
    setSignedAt(new Date().toISOString());
  }

  /**
   * One placeholder inside the document. A field of this witness's gets a live
   * input; everything else is printed as the text it holds, which is the whole
   * difference between this page and the candidate's.
   */
  function renderSlot(name: string) {
    const field = fieldByName.get(name);
    if (!field) return null;

    if (mine.has(name)) {
      return (
        <span className="df-witness-slot">
          <FieldInput
            field={field}
            value={values[name] ?? ""}
            error={errors[name]}
            inline
            disabled={!canSign}
            onChange={(value) => change(name, value)}
          />
        </span>
      );
    }
    return <ReadOnlyValue field={field} value={values[name] ?? ""} />;
  }

  if (!props.documents.length) {
    return (
      <Shell {...props}>
        <Alert>
          <AlertTitle>Nothing to sign</AlertTitle>
          <AlertDescription>
            No document in this pack carries a signature assigned to a witness.
          </AlertDescription>
        </Alert>
      </Shell>
    );
  }

  return (
    <Shell {...props}>
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-4">
          {props.documents.length > 1 ? (
            <Tabs value={activeDoc} onValueChange={setActiveDoc}>
              <TabsList>
                {props.documents.map((doc) => (
                  <TabsTrigger key={doc.id} value={doc.id} className="gap-1.5">
                    <FileText className="size-3.5" />
                    {doc.name}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          ) : null}

          {activeDocument?.definition.kind === "docx" ? (
            <DocumentSheet>
              <DocumentCanvas
                html={activeDocument.definition.html}
                renderSlot={(name) => renderSlot(name)}
                describeSlot={(name) => {
                  const field = fieldByName.get(name);
                  return field ? hintForField(field) : null;
                }}
                blockState={blockState}
                blockLabels={blockLabels}
                blockKinds={blockKinds}
                hideInactive
              />
            </DocumentSheet>
          ) : activeDocument ? (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">{activeDocument.name}</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <ul className="divide-y border-t">
                  {activeDocument.fieldNames.map((name) => {
                    const field = fieldByName.get(name);
                    if (!field || field.hidden) return null;
                    return (
                      <li key={name} className="flex items-start gap-4 px-5 py-3">
                        <span className="w-48 shrink-0 text-xs text-muted-foreground">
                          {field.label}
                        </span>
                        <span className="min-w-0 flex-1 text-sm">
                          {mine.has(name) ? (
                            <FieldInput
                              field={field}
                              value={values[name] ?? ""}
                              error={errors[name]}
                              disabled={!canSign}
                              onChange={(value) => change(name, value)}
                            />
                          ) : (
                            <ReadOnlyValue field={field} value={values[name] ?? ""} />
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </CardContent>
            </Card>
          ) : null}
        </div>

        <div className="space-y-4 lg:sticky lg:top-6 lg:self-start">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <PenLine className="size-4" />
                Your signature
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {myFields.map((field) => (
                <div key={field.name} className="space-y-1.5">
                  <span className="block text-xs font-medium">{field.label}</span>
                  <FieldInput
                    field={field}
                    value={values[field.name] ?? ""}
                    error={errors[field.name]}
                    disabled={!canSign}
                    onChange={(value) => change(field.name, value)}
                  />
                </div>
              ))}

              {error ? (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}

              {done ? (
                <Alert>
                  <AlertTitle className="flex items-center gap-1.5">
                    <Check className="size-3.5 text-positive" />
                    Signed
                  </AlertTitle>
                  <AlertDescription>
                    Your signature was recorded. Nothing further is needed from you.
                  </AlertDescription>
                </Alert>
              ) : (
                <Button className="w-full gap-1.5" onClick={sign} disabled={!canSign || busy}>
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <PenLine className="size-4" />}
                  {busy ? "Recording…" : "Sign as witness"}
                </Button>
              )}
            </CardContent>
          </Card>

          <p className="text-2xs leading-relaxed text-muted-foreground">
            You are witnessing {props.candidateName ?? "this candidate"}&rsquo;s documents. Every
            other field on this page is shown to you as it was answered and cannot be changed.
          </p>
        </div>
      </div>
    </Shell>
  );
}

/** A candidate's answer, printed rather than offered as an input. */
function ReadOnlyValue({ field, value }: { field: FieldModel; value: string }) {
  if (field.type === "SIGNATURE" || field.type === "IMAGE") {
    return value.startsWith("data:image/") ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={value}
        alt={field.label}
        className="inline-block max-h-16 align-middle"
      />
    ) : (
      <span className="df-blank" aria-label={`${field.label}, not answered`} />
    );
  }

  if (field.type === "FILE") {
    const summary = attachmentSummary(value);
    return <span className="text-sm">{summary || <span className="df-blank" />}</span>;
  }

  if (field.type === "CHECKBOX") {
    return <span className="text-sm">{value === "true" ? "Yes" : "No"}</span>;
  }

  // A witness signs for what the candidate wrote, so a declaration they cannot
  // read is the one thing this page must not print. Long answers keep to a few
  // lines here and open in full.
  if (isLongValue(value)) {
    return <InlineLongTextValue label={field.label} value={value} className="df-answer" />;
  }

  return value ? (
    <span className="df-answer">{value}</span>
  ) : (
    <span className="df-blank" aria-label={`${field.label}, not answered`} />
  );
}

/** Page chrome shared by every state of this view. */
function Shell({
  groupName,
  witnessName,
  status,
  submitted,
  signedAt,
  children
}: Props & { children: React.ReactNode }) {
  const waiting = !submitted;
  const locked = status === "APPROVED";

  return (
    <main className="mx-auto w-full max-w-[1400px] px-4 py-6 lg:px-6">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="gap-1">
              <Eye className="size-3" />
              Witness
            </Badge>
            <h1 className="truncate text-2xl font-semibold tracking-tight">{groupName}</h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {witnessName ? `${witnessName} — you` : "You"} have been asked to witness these
            documents. You can read them in full and sign where your signature is requested.
          </p>
        </div>
      </header>

      {waiting ? (
        <Alert className="mb-6">
          <AlertTitle className="flex items-center gap-1.5">
            <CircleAlert className="size-3.5" />
            Waiting for the candidate
          </AlertTitle>
          <AlertDescription>
            These documents have not been submitted yet. You can read them now; signing opens once
            the candidate has finished.
          </AlertDescription>
        </Alert>
      ) : null}

      {locked && !signedAt ? (
        <Alert className="mb-6">
          <AlertTitle>Already approved</AlertTitle>
          <AlertDescription>
            This submission has been approved and is locked. Nothing further can be added.
          </AlertDescription>
        </Alert>
      ) : null}

      {children}
    </main>
  );
}
