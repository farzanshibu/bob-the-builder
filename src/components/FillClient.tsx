"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronsUpDown,
  CircleAlert,
  FileText,
  ListChecks,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  Send
} from "lucide-react";
import DocumentCanvas from "./DocumentCanvas";
import DocumentSheet from "./DocumentSheet";
import FieldInput from "./FieldInput";
import { LongTextValue, isLongValue } from "./LongTextValue";
import { SubmissionStatusBadge } from "./status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger
} from "@/components/ui/sheet";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Meter } from "@/components/ui/misc";
import { Stepper } from "@/components/ui/stepper";
import { completion, validateAll, validateField } from "@/lib/validation";
import { hintForField } from "@/lib/slot-highlight";
import {
  describeRule,
  evaluateConditions,
  parseConditions,
  regionKind,
  suppressedAcrossDocuments
} from "@/lib/conditions";
import { cn } from "@/lib/utils";
import { applyMirrors, mirrorState } from "@/lib/mirror";
import { isLongTextType, usesWizard } from "@/lib/types";
import type { FieldModel, FileType, FormSchema, TemplateDefinition } from "@/lib/types";

export interface FillDocument {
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
  groupName: string;
  status: string;
  candidateName: string | null;
  documents: FillDocument[];
  initialFields: FieldModel[];
}

const AUTOSAVE_MS = 1200;

/** What a small screen is showing: the questions, or the page they print on. */
type SmallView = "form" | "document";

export default function FillClient(props: Props) {
  const [fields, setFields] = useState(props.initialFields);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(props.initialFields.map((field) => [field.name, field.value]))
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [activeDoc, setActiveDoc] = useState(props.documents[0]?.id ?? "");
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [status, setStatus] = useState(props.status);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [showPanel, setShowPanel] = useState(true);
  // Below lg the page cannot show an A4 document and be fillable at the same
  // time, so it shows one or the other. Filling is what the candidate came for.
  const [smallView, setSmallView] = useState<SmallView>("form");
  const [docPicker, setDocPicker] = useState(false);

  const dirty = useRef<Record<string, string>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * "Same as above", applied as the candidate types rather than only after the
   * next save: tick the box and the second block visibly fills from the first.
   * assembleFields applies the identical rule on the way back out, so what is
   * shown here and what is reviewed and printed cannot drift apart.
   */
  const mirrored = useMemo(() => applyMirrors(fields, values), [fields, values]);
  const following = useMemo(() => mirrorState(fields, mirrored).sourceOf, [fields, mirrored]);

  /** A field that is following another is not separately answerable. */
  const effectiveFields = useMemo(
    () =>
      following.size
        ? fields.map((field) =>
            following.has(field.name)
              ? { ...field, readOnly: true, required: false }
              : field
          )
        : fields,
    [fields, following]
  );

  const fieldByName = useMemo(
    () => new Map(effectiveFields.map((field) => [field.name, field])),
    [effectiveFields]
  );
  const locked = status === "APPROVED";
  const uploadUrl = `/api/submissions/${props.submissionId}/files`;

  const activeDocument = props.documents.find((doc) => doc.id === activeDoc);

  /**
   * The side panel lists every question at once. Beside a wizard that is the
   * page the wizard exists to replace, so it steps aside — the steps are the
   * only place those questions are asked.
   */
  const stepped = activeDocument
    ? usesWizard(activeDocument.formSchema, activeDocument.fileType)
    : false;
  const panelOpen = showPanel && !stepped;

  /** True when this document is rendered as a page rather than as a form. */
  const onPaper = activeDocument?.definition.kind === "docx";

  /**
   * Conditional regions are resolved against what the candidate has typed right
   * now, so a clause appears and disappears as they fill the form. Anything
   * inside a region that is currently off is neither shown nor required — that
   * is the whole point of the feature.
   */
  const rules = useMemo(
    () => parseConditions(activeDocument?.conditions),
    [activeDocument?.conditions]
  );
  const blockState = useMemo(() => evaluateConditions(rules, mirrored), [rules, mirrored]);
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

  /**
   * A field only stops being asked when every document that uses it has every
   * use switched off — so it is suppressed here only if no document still
   * needs it.
   */
  const suppressed = useMemo(
    () => suppressedAcrossDocuments(props.documents, mirrored),
    [props.documents, mirrored]
  );

  const askable = useMemo(
    () => effectiveFields.filter((field) => !field.hidden && !suppressed.has(field.name)),
    [effectiveFields, suppressed]
  );

  /** Hovering one blank names it and lights up every other place it is asked. */
  const describeSlot = useCallback(
    (name: string) => {
      const field = fieldByName.get(name);
      return field ? hintForField(field) : null;
    },
    [fieldByName]
  );
  const progress = completion(askable, mirrored);

  const flush = useCallback(async () => {
    const payload = dirty.current;
    dirty.current = {};
    if (!Object.keys(payload).length) return;

    setSaveState("saving");
    try {
      const response = await fetch(`/api/submissions/${props.submissionId}/values`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ values: payload })
      });
      if (!response.ok) throw new Error("save failed");
      const data = await response.json();
      setFields(data.fields);
      setSaveState("saved");
    } catch {
      setSaveState("error");
    }
  }, [props.submissionId]);

  useEffect(() => {
    const handler = () => {
      if (Object.keys(dirty.current).length) void flush();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [flush]);

  function update(name: string, value: string) {
    // A mirrored field shows its source's answer and has no answer of its own;
    // letting it write would store a value that the next read overwrites anyway.
    if (following.has(name)) return;
    setValues((current) => ({ ...current, [name]: value }));
    dirty.current[name] = value;

    const field = fieldByName.get(name);
    if (field) {
      const error = validateField(field, value);
      setErrors((current) => {
        const next = { ...current };
        if (error) next[name] = error;
        else delete next[name];
        return next;
      });
    }

    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), AUTOSAVE_MS);
  }

  /**
   * Checks one slice of the form — the step a wizard is about to leave — and
   * folds the verdict into the errors the whole page already shows.
   */
  const validateNames = useCallback(
    (names: string[]) => {
      const found: Record<string, string> = {};
      names.forEach((name) => {
        const field = fieldByName.get(name);
        if (!field || field.hidden || field.readOnly) return;
        const error = validateField(field, values[name] ?? "");
        if (error) found[name] = error;
      });
      setErrors((current) => {
        const next = { ...current };
        names.forEach((name) => delete next[name]);
        return { ...next, ...found };
      });
      return Object.keys(found).length === 0;
    },
    [fieldByName, values]
  );

  async function submit() {
    setSubmitError(null);
    if (timer.current) clearTimeout(timer.current);
    await flush();

    const found = validateAll(askable, values);
    if (Object.keys(found).length) {
      setErrors(found);
      setSubmitError("Fix the highlighted fields, then submit again.");
      return;
    }

    const response = await fetch(`/api/submissions/${props.submissionId}/submit`, {
      method: "POST"
    });
    const data = await response.json();
    if (!response.ok) {
      setErrors(data.errors ?? {});
      setSubmitError(data.error ?? "Submission failed.");
      return;
    }
    setStatus(data.submission.status);
  }

  function renderSlot(name: string) {
    const field = fieldByName.get(name);
    if (!field) return <span className="slot-readonly">—</span>;
    // A hidden field is still part of the sentence — printing nothing would
    // leave a gap that reads as a typo. Show the value, just not as an input.
    if (field.hidden) {
      return <span className="text-muted-foreground">{field.value || "—"}</span>;
    }

    const comment = field.comments.find((entry) => !entry.resolved);

    return (
      <span
        className="slot-wrap"
        data-state={field.status}
        title={comment ? `Reviewer: ${comment.comment}` : field.properties.tooltip}
      >
        <FieldInput
          field={field}
          inline
          disabled={locked}
          uploadUrl={uploadUrl}
          value={mirrored[field.name] ?? ""}
          error={errors[field.name]}
          onChange={(value) => update(field.name, value)}
        />
      </span>
    );
  }

  const rejectedFields = effectiveFields.filter((field) => field.status === "REJECTED");

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-30 border-b bg-background/85 backdrop-blur supports-backdrop-filter:bg-background/70">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-4 px-4 py-3 lg:px-6">
          <div className="min-w-0">
            <p className="text-2xs font-medium uppercase tracking-widest text-muted-foreground">
              {props.groupName}
            </p>
            <h1 className="truncate text-lg font-semibold tracking-tight">
              {props.candidateName ? `Documents for ${props.candidateName}` : "Complete your documents"}
            </h1>
          </div>

          <div className="ml-auto flex w-full flex-wrap items-center gap-3 sm:w-auto sm:gap-4">
            <div className="min-w-[130px] flex-1 sm:min-w-[150px] sm:flex-none">
              <div className="flex items-baseline justify-between gap-3 text-2xs">
                <SubmissionStatusBadge status={status} showIcon={false} />
                <span className="mono text-muted-foreground">
                  {progress.done}/{progress.total}
                </span>
              </div>
              <Meter
                className="mt-1.5"
                value={progress.percent}
                tone={progress.percent === 100 ? "positive" : "default"}
              />
            </div>

            <span className="mono hidden min-w-[70px] text-2xs text-muted-foreground sm:inline">
              {saveState === "saving" ? (
                <span className="inline-flex items-center gap-1">
                  <Loader2 className="size-3 animate-spin" /> Saving
                </span>
              ) : saveState === "saved" ? (
                <span className="inline-flex items-center gap-1 text-positive">
                  <Check className="size-3" /> Saved
                </span>
              ) : saveState === "error" ? (
                <span className="font-semibold text-critical">Not saved</span>
              ) : null}
            </span>

            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setShowPanel(!showPanel)}
              aria-label={showPanel ? "Hide field list" : "Show field list"}
              className={cn("hidden", !stepped && "xl:inline-flex")}
            >
              {showPanel ? (
                <PanelRightClose className="size-4" />
              ) : (
                <PanelRightOpen className="size-4" />
              )}
            </Button>

            <Button onClick={submit} disabled={locked} className="shrink-0">
              <Send className="size-4" />
              {status === "REJECTED" ? "Resubmit" : "Submit"}
            </Button>
          </div>
        </div>

        {props.documents.length > 1 ? (
          <div className="mx-auto max-w-[1400px] px-4 pb-2 lg:px-6">
            {/* Every tab here is a filename, and a pack of five outruns the
                header. Sharing the width between them would truncate all five
                at once, so the strip keeps each name whole and scrolls
                sideways instead. The scroll lives outside the pill so its bar
                sits under the strip rather than inside the tabs' own height. */}
            <div className="scroll-thin -mb-1 hidden overflow-x-auto pb-1 sm:block">
              <Tabs value={activeDoc} onValueChange={setActiveDoc}>
                <TabsList className="w-max">
                  {props.documents.map((doc) => (
                    <TabsTrigger
                      key={doc.id}
                      value={doc.id}
                      className="flex-none touch-manipulation gap-1.5 px-3 text-xs"
                    >
                      <FileText className="size-3.5" />
                      {doc.name}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            </div>

            {/* On a phone that strip degrades into a blind sideways pan: the
                other filenames sit off-screen, so nothing says how many
                documents there are or which one is next. One full-width
                button naming the current document opens a bottom sheet that
                shows the whole pack at once, each row tall enough for a
                finger. */}
            <Sheet open={docPicker} onOpenChange={setDocPicker}>
              <SheetTrigger asChild>
                <Button
                  variant="outline"
                  className="flex min-h-11 w-full touch-manipulation justify-between sm:hidden"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <FileText className="size-4 shrink-0" />
                    <span className="truncate">
                      {activeDocument?.name ?? "Choose a document"}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2 text-2xs text-muted-foreground">
                    <span className="mono">
                      {props.documents.findIndex((doc) => doc.id === activeDoc) + 1}/
                      {props.documents.length}
                    </span>
                    <ChevronsUpDown className="size-4" />
                  </span>
                </Button>
              </SheetTrigger>
              <SheetContent
                side="bottom"
                className="rounded-t-2xl pb-[env(safe-area-inset-bottom)]"
              >
                <SheetHeader className="pb-2">
                  <SheetTitle>Documents in this pack</SheetTitle>
                  <SheetDescription>
                    Your answers carry across every document automatically.
                  </SheetDescription>
                </SheetHeader>
                <div className="max-h-[60vh] space-y-1 overflow-y-auto px-4 pb-4">
                  {props.documents.map((doc) => {
                    const active = doc.id === activeDoc;
                    return (
                      <button
                        key={doc.id}
                        type="button"
                        aria-current={active ? "true" : undefined}
                        onClick={() => {
                          setActiveDoc(doc.id);
                          setDocPicker(false);
                        }}
                        className={cn(
                          "flex min-h-12 w-full touch-manipulation items-center gap-3 rounded-xl px-3 py-2 text-left text-sm",
                          active ? "bg-secondary font-medium" : "hover:bg-muted"
                        )}
                      >
                        <FileText className="size-4 shrink-0 text-muted-foreground" />
                        {/* The strip keeps names whole by scrolling; here a
                            long one wraps — anywhere, because filenames are
                            single unbroken tokens with no spaces to break at. */}
                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{doc.name}</span>
                        {active ? <Check className="size-4 shrink-0" /> : null}
                      </button>
                    );
                  })}
                </div>
              </SheetContent>
            </Sheet>
          </div>
        ) : null}
      </header>

      <main className="mx-auto max-w-[1400px] px-4 py-6 lg:px-6">
        {submitError ? (
          <Alert variant="destructive" className="mb-4">
            <CircleAlert className="size-4" />
            <AlertDescription>{submitError}</AlertDescription>
          </Alert>
        ) : null}

        {status === "REJECTED" && rejectedFields.length ? (
          <Alert variant="destructive" className="mb-4">
            <CircleAlert className="size-4" />
            <AlertTitle>Changes requested</AlertTitle>
            <AlertDescription>
              <ul className="mt-1.5 space-y-1.5 text-sm">
                {rejectedFields.map((field) => {
                  const note =
                    field.comments.find((entry) => !entry.resolved)?.comment ??
                    "Please review this value.";
                  return (
                    <li key={field.variableId}>
                      <span className="font-semibold">{field.label}:</span>{" "}
                      {/* A reviewer explaining exactly what to change can write
                          several paragraphs, and this banner sits above every
                          question on the page — so a long note keeps to its own
                          box rather than pushing the form off the screen. */}
                      {isLongValue(note) ? (
                        <LongTextValue
                          dense
                          label={`What to change: ${field.label}`}
                          value={note}
                          className="mt-1"
                        />
                      ) : (
                        note
                      )}
                    </li>
                  );
                })}
              </ul>
            </AlertDescription>
          </Alert>
        ) : null}

        {status === "SUBMITTED" || status === "RESUBMITTED" ? (
          <Alert className="mb-4">
            <CheckCircle2 className="size-4" />
            <AlertDescription>
              Your documents are with the reviewer. You can still correct values until they respond.
            </AlertDescription>
          </Alert>
        ) : null}

        {/* A Word page is 794px of fixed A4, which a phone cannot show at full
            size. Small screens get the questions as an ordinary form first, and
            the document tab keeps the live page itself — scaled to fit the
            screen by DocumentSheet, scrolled vertically, pinch-zoomed to read
            or to reach a blank. From lg up nothing changes: the document is
            the form, as before. */}
        {onPaper ? (
          /* Plain buttons rather than Radix tabs. This switch only ever appears
             on a touch screen, where a tab strip is the wrong control twice
             over: it activates on focus, which a tap does not reliably give a
             button inside a scroll container, and its 26px pill is well under
             the 44px a finger needs. Two buttons with onClick have neither
             problem. */
          <div
            role="group"
            aria-label="What to show"
            className="mb-4 flex gap-1 rounded-2xl bg-muted p-1 lg:hidden print:hidden"
          >
            {(
              [
                { id: "form", label: "Fill in", icon: ListChecks },
                { id: "document", label: "Read the document", icon: FileText }
              ] as const
            ).map((option) => {
              const Icon = option.icon;
              const active = smallView === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSmallView(option.id)}
                  className={cn(
                    "flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-medium transition-colors",
                    // Kills the double-tap-to-zoom wait, so the first press lands.
                    "touch-manipulation",
                    active
                      ? "bg-background text-foreground shadow-xs"
                      : "text-foreground/60 hover:text-foreground"
                  )}
                >
                  <Icon className="size-4 shrink-0" />
                  {option.label}
                </button>
              );
            })}
          </div>
        ) : null}

        <div className={cn("grid gap-6", panelOpen && "xl:grid-cols-[1fr_340px]")}>
          <div
            className={cn(
              "doc-canvas-bg scroll-thin overflow-auto rounded-lg border p-4 sm:p-6",
              // Only the paper view is ever hidden — a spreadsheet or a
              // standalone form already renders as a responsive form.
              // `print:block` because print media re-evaluates `lg:` against
              // the paper, and A4 portrait is narrower than lg — without it,
              // printing this page would print the question list, not the
              // document.
              onPaper && smallView === "form" && "hidden lg:block print:block"
            )}
          >
            {!activeDocument ? (
              <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                No published documents in this pack yet.
              </p>
            ) : activeDocument.definition.kind === "docx" ? (
              <DocumentSheet>
                <DocumentCanvas
                  html={activeDocument.definition.html}
                  renderSlot={renderSlot}
                  describeSlot={describeSlot}
                  blockState={blockState}
                  blockLabels={blockLabels}
                  blockKinds={blockKinds}
                  hideInactive
                />
              </DocumentSheet>
            ) : (
              <SectionForm
                key={activeDocument.id}
                document={activeDocument}
                fields={effectiveFields}
                values={mirrored}
                errors={errors}
                locked={locked}
                uploadUrl={uploadUrl}
                onChange={update}
                onValidate={validateNames}
                onSubmit={submit}
                submitLabel={status === "REJECTED" ? "Resubmit" : "Submit"}
              />
            )}
          </div>

          {/* The same questions the side panel carries, at full width. This is
              how a phone fills a Word document: one column of ordinary inputs,
              with the page a tap away when the wording around a blank matters. */}
          {onPaper ? (
            <div className={cn("lg:hidden print:hidden", smallView === "form" ? "block" : "hidden")}>
              <Card>
                <CardHeader className="pb-3">
                  {/* Every question in the pack, not just this document's — the
                      same list the side panel shows, and titled to say so. A
                      value typed once still reaches every page that prints it. */}
                  <CardTitle className="text-sm">All questions</CardTitle>
                  <p className="text-xs text-muted-foreground">
                    {progress.done} of {progress.total} answered
                    {suppressed.size ? ` · ${suppressed.size} not needed with your answers` : ""}
                  </p>
                </CardHeader>
                <CardContent className="space-y-4">
                  <QuestionList
                    fields={askable}
                    values={mirrored}
                    errors={errors}
                    locked={locked}
                    uploadUrl={uploadUrl}
                    idPrefix="mobile"
                    onChange={update}
                  />
                  <Button className="w-full" onClick={submit} disabled={locked}>
                    <Send className="size-4" />
                    {status === "REJECTED" ? "Resubmit" : "Submit"}
                  </Button>
                </CardContent>
              </Card>
            </div>
          ) : null}

          {/* Below lg this list is replaced by the full-width one above, which
              asks the same questions without competing with it for the screen.
              From lg it stacks under the page, and from xl it sits beside it —
              both exactly as before. */}
          {panelOpen ? (
            <aside className="hidden lg:block">
              <Card className="sticky top-24">
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm">All fields</CardTitle>
                  <p className="text-xs text-muted-foreground">
                    {progress.percent}% complete
                    {suppressed.size
                      ? ` · ${suppressed.size} not needed with your answers`
                      : ""}
                  </p>
                </CardHeader>
                <CardContent className="max-h-[60vh] space-y-4 overflow-y-auto">
                  <QuestionList
                    fields={askable}
                    values={mirrored}
                    errors={errors}
                    locked={locked}
                    uploadUrl={uploadUrl}
                    idPrefix="panel"
                    onChange={update}
                  />
                </CardContent>
              </Card>
            </aside>
          ) : null}
        </div>
      </main>
    </div>
  );
}

/**
 * A plain list of questions — the shape the side panel has always had, lifted
 * out so the small-screen view asks them in exactly the same words.
 */
function QuestionList({
  fields,
  values,
  errors,
  locked,
  uploadUrl,
  idPrefix,
  onChange
}: {
  fields: FieldModel[];
  values: Record<string, string>;
  errors: Record<string, string>;
  locked: boolean;
  uploadUrl: string;
  /** Keeps the two copies of this list from sharing input ids. */
  idPrefix: string;
  onChange: (name: string, value: string) => void;
}) {
  return (
    <>
      {fields.map((field) => (
        <div key={field.variableId}>
          <Label htmlFor={`${idPrefix}-${field.name}`} required={field.required}>
            {field.label}
          </Label>
          <div className="mt-1.5">
            <FieldInput
              field={field}
              value={values[field.name] ?? ""}
              disabled={locked}
              uploadUrl={uploadUrl}
              error={errors[field.name]}
              onChange={(value) => onChange(field.name, value)}
            />
          </div>
          {errors[field.name] ? (
            <p className="mt-1 text-xs font-medium text-critical">{errors[field.name]}</p>
          ) : field.properties.tooltip ? (
            <p className="mt-1 text-xs text-muted-foreground">{field.properties.tooltip}</p>
          ) : null}
        </div>
      ))}
    </>
  );
}

interface SectionFormProps {
  document: FillDocument;
  fields: FieldModel[];
  values: Record<string, string>;
  errors: Record<string, string>;
  locked: boolean;
  uploadUrl: string;
  submitLabel: string;
  onChange: (name: string, value: string) => void;
  /** Validates one step's fields and returns whether they all passed. */
  onValidate: (names: string[]) => boolean;
  onSubmit: () => void;
}

/** The questions of one section, laid out the same in both form modes. */
function SectionFields({
  fields,
  values,
  errors,
  locked,
  uploadUrl,
  onChange
}: Pick<SectionFormProps, "values" | "errors" | "locked" | "uploadUrl" | "onChange"> & {
  fields: FieldModel[];
}) {
  return (
    <>
      {fields.map((field) => (
        // Half a card is the wrong width to write a paragraph in, and the wrong
        // width to read one back in. The two long types take the whole row.
        <div
          key={field.variableId}
          className={cn(isLongTextType(field.type) && "md:col-span-2")}
        >
          <Label required={field.required}>{field.label}</Label>
          <div className="mt-1.5">
            <FieldInput
              field={field}
              value={values[field.name] ?? ""}
              disabled={locked}
              uploadUrl={uploadUrl}
              error={errors[field.name]}
              onChange={(value) => onChange(field.name, value)}
            />
          </div>
          {errors[field.name] ? (
            <p className="mt-1 text-xs font-medium text-critical">{errors[field.name]}</p>
          ) : field.properties.tooltip ? (
            <p className="mt-1 text-xs text-muted-foreground">{field.properties.tooltip}</p>
          ) : null}
        </div>
      ))}
    </>
  );
}

function SectionForm(props: SectionFormProps) {
  const { document: doc, fields, values, errors, locked, onValidate, onSubmit } = props;
  const [step, setStep] = useState(0);
  // Steps ahead of this one stay locked, so the rail can never skip a question.
  const [furthest, setFurthest] = useState(0);
  const top = useRef<HTMLDivElement>(null);

  const byName = useMemo(() => new Map(fields.map((field) => [field.name, field])), [fields]);
  const sections = doc.formSchema.sections.length
    ? doc.formSchema.sections
    : [{ id: "all", title: doc.name, description: undefined, fields: doc.fieldNames }];

  const groups = useMemo(
    () =>
      sections.map((section) => ({
        section,
        fields: section.fields
          .map((name) => byName.get(name))
          .filter((field): field is FieldModel => Boolean(field) && !field?.hidden)
      })),
    [sections, byName]
  );

  if (!usesWizard(doc.formSchema, doc.fileType)) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        {groups.map(({ section, fields: sectionFields }) => (
          <Card key={section.id}>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">{section.title}</CardTitle>
              {section.description ? (
                <p className="text-xs text-muted-foreground">{section.description}</p>
              ) : null}
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-2">
              <SectionFields {...props} fields={sectionFields} />
            </CardContent>
          </Card>
        ))}
      </div>
    );
  }

  // A section with nothing left to ask would be a step the candidate could only
  // click past, so it is not a step at all.
  const steps = groups.filter((group) => group.fields.length > 0);
  if (!steps.length) {
    return (
      <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
        Nothing left to answer in this document.
      </p>
    );
  }

  const index = Math.min(step, steps.length - 1);
  const active = steps[index];
  const last = index === steps.length - 1;

  function goTo(target: number) {
    setStep(target);
    setFurthest((current) => Math.max(current, target));
    top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function next() {
    if (!onValidate(active.fields.map((field) => field.name))) return;
    goTo(Math.min(index + 1, steps.length - 1));
  }

  const descriptors = steps.map((group) => ({
    id: group.section.id,
    title: group.section.title,
    complete: group.fields.every(
      (field) => !field.required || (values[field.name] ?? "").trim().length > 0
    ),
    invalid: group.fields.some((field) => Boolean(errors[field.name]))
  }));

  return (
    <div ref={top} className="mx-auto max-w-3xl space-y-4 scroll-mt-4">
      <Stepper
        steps={descriptors}
        current={index}
        furthest={Math.min(furthest, steps.length - 1)}
        onSelect={goTo}
      />

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">{active.section.title}</CardTitle>
          {active.section.description ? (
            <p className="text-xs text-muted-foreground">{active.section.description}</p>
          ) : null}
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <SectionFields {...props} fields={active.fields} />
        </CardContent>
      </Card>

      <div className="flex items-center justify-between gap-3">
        <Button variant="outline" disabled={index === 0} onClick={() => goTo(index - 1)}>
          <ArrowLeft className="size-4" />
          Back
        </Button>
        <span className="mono text-2xs text-muted-foreground">
          {index + 1} / {steps.length}
        </span>
        {last ? (
          <Button disabled={locked} onClick={onSubmit}>
            <Send className="size-4" />
            {props.submitLabel}
          </Button>
        ) : (
          <Button onClick={next}>
            Continue
            <ArrowRight className="size-4" />
          </Button>
        )}
      </div>
    </div>
  );
}
