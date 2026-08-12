"use client";

import { useEffect, useRef, useState } from "react";
import {
  Download,
  Eraser,
  FileText,
  ImagePlus,
  Maximize2,
  Paperclip,
  Type,
  Upload,
  X
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { DatePicker } from "@/components/ui/date-picker";
import { NumberInput } from "@/components/ui/number-input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue
} from "@/components/ui/select";
import { InlineLongTextValue, LongTextValue, isLongValue } from "@/components/LongTextValue";
import {
  acceptHint,
  fileMatchesAccept,
  formatBytes,
  maxBytesFor,
  parseAttachments
} from "@/lib/attachments";
import { cn } from "@/lib/utils";
import type { FieldModel } from "@/lib/types";

export interface FieldInputProps {
  field: FieldModel;
  value: string;
  error?: string | null;
  inline?: boolean;
  disabled?: boolean;
  /**
   * Where a FILE field posts its documents, i.e.
   * `/api/submissions/<id>/files`. Without it the field is still drawn, but
   * says so — a template preview has no submission to attach anything to.
   */
  uploadUrl?: string;
  onChange: (value: string) => void;
}

/** Inline inputs size to their content so the sentence keeps its rhythm. */
function widthFor(field: FieldModel, value: string) {
  const base = Math.max(value.length, (field.properties.placeholder ?? field.label).length, 8);
  return `${Math.min(base + 2, 48)}ch`;
}

export function SignaturePad({
  value,
  disabled,
  onChange
}: {
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [typed, setTyped] = useState("");

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (value?.startsWith("data:image/")) {
      const img = new Image();
      img.onload = () => ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      img.src = value;
    }
  }, [value]);

  function point(event: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * canvas.height
    };
  }

  function start(event: React.PointerEvent<HTMLCanvasElement>) {
    if (disabled) return;
    drawing.current = true;
    const ctx = canvasRef.current!.getContext("2d")!;
    const { x, y } = point(event);
    ctx.beginPath();
    ctx.moveTo(x, y);
  }

  function move(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current || disabled) return;
    const ctx = canvasRef.current!.getContext("2d")!;
    const { x, y } = point(event);
    ctx.strokeStyle = "#09090b";
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineTo(x, y);
    ctx.stroke();
  }

  function end() {
    if (!drawing.current) return;
    drawing.current = false;
    onChange(canvasRef.current!.toDataURL("image/png"));
  }

  function applyTyped() {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#09090b";
    ctx.font = 'italic 40px "Inter Tight", Inter, serif';
    ctx.fillText(typed, 16, 68);
    onChange(canvas.toDataURL("image/png"));
  }

  function clear() {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    onChange("");
  }

  return (
    <span className="inline-block w-full max-w-[360px] align-bottom">
      {/* The 360x100 attributes are the drawing buffer, not the size on screen.
          CSS shrinks the element to whatever the cell allows — two signature
          pads side by side in a table would otherwise need 720px of a page that
          has 534px to give, and push the whole table off the paper. point()
          already maps pointer coordinates through getBoundingClientRect, so a
          scaled canvas still draws where the pen is. */}
      <canvas
        ref={canvasRef}
        width={360}
        height={100}
        aria-label="Signature area. Draw with a pointer, or type your name below."
        className="h-[100px] w-full touch-none rounded-md border bg-white"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerLeave={end}
      />
      {!disabled ? (
        <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <Input
            className="h-8 max-w-[180px] text-xs"
            placeholder="or type your name"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
          <Button variant="outline" size="sm" onClick={applyTyped} disabled={!typed}>
            <Type className="size-3.5" />
            Use typed
          </Button>
          <Button variant="ghost" size="sm" onClick={clear}>
            <Eraser className="size-3.5" />
            Clear
          </Button>
        </span>
      ) : null}
    </span>
  );
}

function ImageField({
  value,
  disabled,
  onChange
}: {
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  function handleFile(file: File | undefined | null) {
    if (!file) return;
    setBusy(true);
    const reader = new FileReader();
    reader.onload = () => {
      onChange(String(reader.result));
      setBusy(false);
    };
    reader.readAsDataURL(file);
  }

  return (
    <span className="inline-flex items-center gap-2 align-middle">
      {value ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={value} alt="" className="max-h-24 rounded-md border" />
      ) : null}
      {!disabled ? (
        <>
          <Button variant="outline" size="sm" onClick={() => inputRef.current?.click()}>
            <ImagePlus className="size-3.5" />
            {busy ? "Reading…" : value ? "Replace" : "Upload image"}
          </Button>
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg"
            className="sr-only"
            onChange={(event) => handleFile(event.target.files?.[0])}
          />
        </>
      ) : null}
    </span>
  );
}

/**
 * Documents the candidate attaches. The answer is a list, so the field owns an
 * upload endpoint rather than a text box: each file goes to storage as it is
 * chosen, and the value the form autosaves is the manifest that comes back.
 */
function DocumentUpload({
  field,
  value,
  uploadUrl,
  disabled,
  compact,
  invalid,
  onChange
}: {
  field: FieldModel;
  value: string;
  uploadUrl?: string;
  disabled?: boolean;
  compact?: boolean;
  invalid?: boolean;
  onChange: (value: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const files = parseAttachments(value);
  const multiple = field.properties.multiple ?? false;
  const accept = field.properties.accept || undefined;
  const limit = maxBytesFor(field.properties);
  // One document means one slot: it is replaced, not added to.
  const canAdd = !disabled && (multiple || files.length === 0);

  async function send(chosen: File[]) {
    if (!chosen.length) return;
    if (!uploadUrl) {
      setProblem("Uploads start working once this pack reaches a candidate.");
      return;
    }
    if (!multiple && chosen.length > 1) {
      setProblem("This field takes a single document.");
      return;
    }
    const oversize = chosen.find((file) => file.size > limit);
    if (oversize) {
      setProblem(
        `${oversize.name} is ${formatBytes(oversize.size)} — the limit is ${formatBytes(limit)}.`
      );
      return;
    }
    const wrongType = chosen.find((file) => !fileMatchesAccept(accept, file));
    if (wrongType) {
      setProblem(`${wrongType.name} is not a ${acceptHint(accept)} file.`);
      return;
    }

    setProblem(null);
    setBusy(true);
    const form = new FormData();
    form.append("field", field.name);
    chosen.forEach((file) => form.append("files", file));
    const response = await fetch(uploadUrl, { method: "POST", body: form }).catch(() => null);
    const data = await response?.json().catch(() => ({}));
    setBusy(false);

    if (!response?.ok) {
      setProblem(data?.error ?? "The upload did not go through.");
      return;
    }
    onChange(data.value ?? "");
  }

  async function remove(key: string) {
    if (!uploadUrl) return;
    setBusy(true);
    const response = await fetch(
      `${uploadUrl}?field=${encodeURIComponent(field.name)}&key=${encodeURIComponent(key)}`,
      { method: "DELETE" }
    ).catch(() => null);
    const data = await response?.json().catch(() => ({}));
    setBusy(false);
    if (!response?.ok) {
      setProblem(data?.error ?? "The document could not be removed.");
      return;
    }
    onChange(data.value ?? "");
  }

  const picker = (
    <input
      ref={inputRef}
      type="file"
      accept={accept}
      multiple={multiple}
      className="sr-only"
      tabIndex={-1}
      onChange={(event) => {
        const chosen = Array.from(event.target.files ?? []);
        // Clearing lets the same file be picked again after a failed attempt.
        event.target.value = "";
        void send(chosen);
      }}
    />
  );

  /** One attached document, with the two things you can do to it. */
  function row(file: (typeof files)[number]) {
    return (
      <>
        <FileText className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span className="block max-w-[22ch] truncate text-xs font-medium">{file.name}</span>
          {!compact ? (
            <span className="mono block text-2xs text-muted-foreground">
              {formatBytes(file.size)}
            </span>
          ) : null}
        </span>
        {uploadUrl ? (
          <Button variant="ghost" size="icon-xs" asChild>
            <a
              href={`${uploadUrl}?key=${encodeURIComponent(file.key)}`}
              aria-label={`Download ${file.name}`}
            >
              <Download className="size-3" />
            </a>
          </Button>
        ) : null}
        {!disabled ? (
          <Button
            variant="ghost"
            size="icon-xs"
            className="text-critical hover:bg-critical-subtle hover:text-critical"
            disabled={busy}
            aria-label={`Remove ${file.name}`}
            onClick={() => void remove(file.key)}
          >
            <X className="size-3" />
          </Button>
        ) : null}
      </>
    );
  }

  // Inline in a sentence the whole field must stay phrasing content, so the
  // list is drawn with spans rather than a <ul>.
  const list = files.length
    ? files.map((file) =>
        compact ? (
          <span
            key={file.key}
            className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2 py-0.5 align-middle"
          >
            {row(file)}
          </span>
        ) : (
          <li
            key={file.key}
            className="flex items-center gap-2 rounded-md border bg-background px-2.5 py-1.5"
          >
            {row(file)}
          </li>
        )
      )
    : null;

  if (compact) {
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5 align-middle">
        {list}
        {canAdd ? (
          <>
            <Button variant="outline" size="xs" disabled={busy} onClick={() => inputRef.current?.click()}>
              <Paperclip className="size-3" />
              {busy ? "Uploading…" : files.length ? "Add" : "Attach"}
            </Button>
            {picker}
          </>
        ) : null}
        {problem ? <span className="text-2xs font-medium text-critical">{problem}</span> : null}
      </span>
    );
  }

  return (
    <div className="space-y-2">
      {list ? <ul className="space-y-1.5">{list}</ul> : null}
      {canAdd ? (
        <div
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            void send(Array.from(event.dataTransfer.files ?? []));
          }}
          className={cn(
            "flex flex-col items-center rounded-lg border border-dashed px-4 py-4 text-center transition-colors",
            dragging ? "border-foreground bg-muted" : "bg-muted/30",
            invalid && "border-critical-border bg-critical-subtle"
          )}
        >
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
          >
            <Upload className="size-3.5" />
            {busy ? "Uploading…" : files.length ? "Add another" : "Choose a document"}
          </Button>
          <p className="mt-1.5 text-2xs text-muted-foreground">
            or drop {multiple ? "files" : "one"} here · {acceptHint(accept)} · up to{" "}
            {formatBytes(limit)}
            {multiple ? " each" : ""}
          </p>
          {picker}
        </div>
      ) : null}
      {problem ? <p className="text-xs font-medium text-critical">{problem}</p> : null}
      {!uploadUrl && !files.length ? (
        <p className="text-2xs text-muted-foreground">
          Preview only — a candidate attaches the real document here.
        </p>
      ) : null}
    </div>
  );
}

/**
 * Long text and long content while they are still being written.
 *
 * Two problems come with a long answer, and this is where both are answered.
 * The box grows with what is typed — `field-sizing-content` on Textarea — which
 * on a page of prose ends up taller than the screen, so it takes a ceiling and
 * scrolls past it. And a box four lines tall is the wrong place to write a
 * covering letter in, so the same answer opens in a dialog at a size worth
 * writing in. The dialog edits the value itself, not a copy: what is typed
 * there autosaves exactly as it does out here.
 */
function LongTextInput({
  field,
  value,
  placeholder,
  inline,
  invalid,
  onChange
}: {
  field: FieldModel;
  value: string;
  placeholder: string;
  inline: boolean;
  invalid: boolean;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  /** Long content is the message itself; long text is a few lines beside one. */
  const tall = field.type === "LONGCONTENT";
  const limit = field.properties.maxLength;

  const counter =
    limit || tall ? (
      <span
        className={cn(
          "mono text-2xs",
          limit && value.length > limit ? "font-semibold text-critical" : "text-muted-foreground"
        )}
      >
        {value.length}
        {limit ? `/${limit}` : ""} characters
      </span>
    ) : null;

  const expand = (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{field.label}</DialogTitle>
          {field.properties.tooltip ? (
            <DialogDescription>{field.properties.tooltip}</DialogDescription>
          ) : null}
        </DialogHeader>
        <Textarea
          autoFocus
          className="scroll-thin max-h-[60vh] min-h-[40vh] overflow-y-auto text-sm leading-relaxed"
          value={value}
          placeholder={placeholder}
          aria-invalid={invalid}
          aria-label={field.label}
          onChange={(event) => onChange(event.target.value)}
        />
        <DialogFooter showCloseButton>
          <span className="self-center sm:mr-auto">{counter}</span>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  if (inline) {
    // Sized like every other inline field rather than `width: 100%`, which
    // inside the inline-flex slot wrapper resolves against a container that is
    // itself content-sized — the browser then picks a width of its own and the
    // box lands wherever. Two rows keeps the line it sits on close to the lines
    // above and below it; long content gets three and the dialog for the rest.
    return (
      <span className="inline-flex max-w-full items-start gap-0.5 align-top">
        <textarea
          className="slot-input scroll-thin align-top"
          style={{
            width: widthFor(field, value),
            minHeight: tall ? "4rem" : "2.75rem",
            maxHeight: tall ? "9rem" : "6rem"
          }}
          rows={tall ? 3 : 2}
          value={value}
          placeholder={placeholder}
          title={field.properties.tooltip}
          aria-invalid={invalid}
          data-invalid={invalid}
          data-filled={Boolean(value)}
          onChange={(event) => onChange(event.target.value)}
        />
        <Button
          variant="ghost"
          size="icon-xs"
          className="print:hidden"
          aria-label={`Open ${field.label} in a larger box`}
          title="Open in a larger box"
          onClick={() => setOpen(true)}
        >
          <Maximize2 />
        </Button>
        {expand}
      </span>
    );
  }

  return (
    <div className="space-y-1">
      <Textarea
        rows={tall ? 8 : 3}
        // `field-sizing-content` on Textarea sizes to the text, so `rows` only
        // seeds it — the floor is what makes an empty long-content box look
        // like somewhere to write paragraphs, and the ceiling is what stops a
        // filled one from swallowing the page.
        className={cn(
          "scroll-thin overflow-y-auto",
          tall ? "min-h-40 max-h-72" : "max-h-40"
        )}
        value={value}
        placeholder={placeholder}
        aria-invalid={invalid}
        onChange={(event) => onChange(event.target.value)}
      />
      <div className="flex items-center justify-between gap-2 print:hidden">
        {counter ?? <span />}
        <Button variant="ghost" size="xs" onClick={() => setOpen(true)}>
          <Maximize2 />
          {tall ? "Write in a bigger box" : "Expand"}
        </Button>
      </div>
      {expand}
    </div>
  );
}

/** The underlined `.slot-input` look, for a Select that sits inside a sentence. */
function inlineTriggerClass(filled: boolean, invalid: boolean) {
  return cn(
    "h-auto w-auto min-w-[10ch] max-w-full rounded-none border-0 border-b-[1.5px] px-1 py-0 shadow-none data-[size=default]:h-auto focus-visible:ring-0",
    filled ? "border-b-border bg-transparent" : "border-b-ring bg-muted/60 hover:bg-muted",
    invalid && "border-b-critical bg-critical-subtle hover:bg-critical-subtle"
  );
}

/** Radix reserves the empty string, so clearing needs a value of its own. */
const CLEAR_OPTION = "__clear__";

export default function FieldInput({
  field,
  value,
  error,
  inline = false,
  disabled = false,
  uploadUrl,
  onChange
}: FieldInputProps) {
  const readOnly = disabled || field.readOnly;
  const placeholder = field.properties.placeholder ?? field.label;
  const invalid = Boolean(error);

  if (readOnly && field.type !== "IMAGE" && field.type !== "SIGNATURE" && field.type !== "FILE") {
    const shown = field.type === "CHECKBOX" ? (value === "true" ? "Yes" : "No") : value;

    // A view-only answer is there to be read, and a long one printed flat is
    // the case that fails: it either runs off the card or gets cut. Any long
    // value gets the reader, whatever type it was collected as — a witness
    // reading the candidate's declaration should not depend on which of the
    // text types an admin picked.
    if (isLongValue(shown)) {
      return inline ? (
        <InlineLongTextValue label={field.label} value={shown} className="slot-readonly" />
      ) : (
        <LongTextValue label={field.label} value={shown} />
      );
    }

    return (
      <span
        className={cn(
          inline ? "slot-readonly" : "block rounded-md border bg-muted px-3 py-2 text-sm"
        )}
        title={field.label}
      >
        {shown || "—"}
      </span>
    );
  }

  switch (field.type) {
    case "SIGNATURE":
      return <SignaturePad value={value} disabled={readOnly} onChange={onChange} />;

    case "IMAGE":
      return <ImageField value={value} disabled={readOnly} onChange={onChange} />;

    case "FILE":
      return (
        <DocumentUpload
          field={field}
          value={value}
          uploadUrl={uploadUrl}
          disabled={readOnly}
          compact={inline}
          invalid={invalid}
          onChange={onChange}
        />
      );

    case "TEXTAREA":
    case "LONGCONTENT":
      return (
        <LongTextInput
          field={field}
          value={value}
          placeholder={placeholder}
          inline={inline}
          invalid={invalid}
          onChange={onChange}
        />
      );

    case "DROPDOWN": {
      const options = (field.properties.options ?? []).filter(Boolean);
      return (
        <Select
          value={value}
          onValueChange={(next) => onChange(next === CLEAR_OPTION ? "" : next)}
        >
          <SelectTrigger
            title={field.properties.tooltip}
            aria-invalid={invalid}
            style={inline ? { font: "inherit" } : undefined}
            className={inline ? inlineTriggerClass(Boolean(value), invalid) : "w-full"}
          >
            <SelectValue placeholder={placeholder} />
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
            {/* Nothing to clear on a required field — it has to end up with an answer. */}
            {value && !field.required ? (
              <>
                <SelectSeparator />
                <SelectItem value={CLEAR_OPTION} className="text-muted-foreground">
                  Clear selection
                </SelectItem>
              </>
            ) : null}
          </SelectContent>
        </Select>
      );
    }

    case "CHECKBOX":
      return (
        <Checkbox
          className="align-middle"
          checked={value === "true"}
          title={field.properties.tooltip}
          onCheckedChange={(next) => onChange(String(next === true))}
        />
      );

    case "DATE":
      // One calendar, the same in every browser, reading day-first. The stored
      // value stays YYYY-MM-DD — see src/components/ui/date-picker.tsx.
      return (
        <DatePicker
          value={value}
          onValueChange={onChange}
          placeholder={placeholder}
          disabled={readOnly}
          invalid={invalid}
          inline={inline}
          title={field.properties.tooltip}
          className={inline ? undefined : "w-full"}
        />
      );

    case "NUMBER":
      // A stepper that exists on a touch screen, which the native one does not.
      return (
        <NumberInput
          value={value}
          onValueChange={onChange}
          placeholder={placeholder}
          disabled={readOnly}
          invalid={invalid}
          inline={inline}
          title={field.properties.tooltip}
          min={field.properties.min}
          max={field.properties.max}
          style={inline ? { width: widthFor(field, value) } : undefined}
        />
      );

    default: {
      const inputType = field.type === "EMAIL" ? "email" : "text";

      if (inline) {
        return (
          <input
            type={inputType}
            className="slot-input"
            style={{ width: widthFor(field, value) }}
            value={value}
            placeholder={placeholder}
            title={field.properties.tooltip}
            min={field.properties.min}
            max={field.properties.max}
            aria-invalid={invalid}
            data-invalid={invalid}
            data-filled={Boolean(value)}
            onChange={(event) => onChange(event.target.value)}
          />
        );
      }

      return (
        <Input
          type={inputType}
          value={value}
          placeholder={placeholder}
          min={field.properties.min}
          max={field.properties.max}
          aria-invalid={invalid}
          onChange={(event) => onChange(event.target.value)}
        />
      );
    }
  }
}
