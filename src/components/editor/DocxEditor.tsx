"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Braces,
  Check,
  CircleAlert,
  Eye,
  FileWarning,
  GitBranch,
  Hash,
  ListTree,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Save,
  Send,
  ZoomIn,
  ZoomOut
} from "lucide-react";
import DocumentCanvas from "@/components/DocumentCanvas";
import RunningMatter from "@/components/RunningMatter";
import FieldInput from "@/components/FieldInput";
import EditorCanvas, {
  type EditorCanvasHandle,
  type SelectionContext
} from "./EditorCanvas";
import EditorToolbar, { type FormatState } from "./EditorToolbar";
import ConditionBuilder from "./ConditionBuilder";
import FieldDialog, { type FieldChoice } from "./FieldDialog";
import RegionDialog from "./RegionDialog";
import VariableInspector from "./VariableInspector";
import type { EditorVariable } from "./types";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { EmptyState, SectionTitle } from "@/components/ui/misc";
import {
  defaultRuleFor,
  describeRule,
  evaluateConditions,
  parseConditions,
  regionKind,
  suppressedFields,
  type ConditionRule,
  type RegionKind
} from "@/lib/conditions";
import {
  VARIABLE_TYPE_LABELS,
  type DocxDefinition,
  type FieldModel,
  type InstanceOverrides
} from "@/lib/types";
import { summarise, type SlotHint } from "@/lib/slot-highlight";
import { cn } from "@/lib/utils";

interface Props {
  templateId: string;
  groupId: string;
  templateName: string;
  isPublished: boolean;
  version: number;
  definition: DocxDefinition;
  conditions: string;
  variables: EditorVariable[];
  groupVariables: { id: string; name: string; label: string }[];
}

type Mode = "edit" | "preview";
type Panel = "fields" | "conditions" | "outline";

const AUTOSAVE_MS = 2500;

/**
 * A4 at 96dpi. The page on screen has to be the page that comes out: the
 * `sectPr` written by `html-to-docx.ts` is 11906 × 16838 twips, which is A4, so
 * a Letter-width canvas would have been quietly lying about where lines break.
 */
const PAGE_WIDTH_PX = 794;

function toFieldModel(variable: EditorVariable, value: string): FieldModel {
  return {
    variableId: variable.id,
    name: variable.name,
    label: variable.overrides.label ?? variable.label,
    type: variable.type,
    properties: variable.properties,
    readOnly: variable.overrides.readOnly ?? variable.properties.readOnly ?? false,
    hidden: variable.overrides.hidden ?? variable.properties.hidden ?? variable.type === "HIDDEN",
    required: variable.overrides.required ?? variable.properties.required ?? false,
    value,
    status: "PENDING",
    comments: []
  };
}

export default function DocxEditor(props: Props) {
  const router = useRouter();
  const canvasRef = useRef<EditorCanvasHandle>(null);
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [mode, setMode] = useState<Mode>("edit");
  const [panel, setPanel] = useState<Panel>("fields");
  const [panelOpen, setPanelOpen] = useState(true);
  const [zoom, setZoom] = useState(100);

  const [html, setHtml] = useState(props.definition.html);
  const [variables, setVariables] = useState(props.variables);
  const [rules, setRules] = useState<ConditionRule[]>(() => parseConditions(props.conditions));
  const [selectedVariable, setSelectedVariable] = useState<string | null>(null);
  const [selectedBlock, setSelectedBlock] = useState<string | null>(null);

  // Fields the pack knows about. Held in state rather than read straight off
  // props so a field made from the page joins the menus before the save that
  // makes it real has come back.
  const [packFields, setPackFields] = useState(props.groupVariables);
  const [pendingLabels, setPendingLabels] = useState<Record<string, string>>({});

  const [fieldDialog, setFieldDialog] = useState<SelectionContext | null>(null);
  const [fieldBusy, setFieldBusy] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [regionDialog, setRegionDialog] = useState<{
    kind: RegionKind;
    paragraphs: number;
  } | null>(null);

  const [sample, setSample] = useState<Record<string, string>>(() =>
    Object.fromEntries(props.variables.map((v) => [v.name, v.properties.defaultValue ?? ""]))
  );

  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [format, setFormat] = useState<FormatState>({
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    ul: false,
    ol: false,
    align: "left",
    block: "p"
  });

  const byName = useMemo(
    () => new Map(variables.map((variable) => [variable.name, variable])),
    [variables]
  );

  // A field made a moment ago has no instance until the next save, so its label
  // comes from what the admin just typed rather than from the document's list.
  const labelFor = useCallback(
    (name: string) =>
      byName.get(name)?.overrides.label ?? byName.get(name)?.label ?? pendingLabels[name] ?? name,
    [byName, pendingLabels]
  );

  /**
   * What the hover hint says. Everything here is what an author would otherwise
   * have to open the inspector to learn — above all, where else this same
   * answer lands, which is the fact a pack is built around.
   */
  const describeSlot = useCallback(
    (name: string): SlotHint => {
      const variable = byName.get(name);
      if (!variable) {
        return {
          label: labelFor(name),
          name,
          notes: ["Not bound to a field yet — save to create it"]
        };
      }

      return {
        label: labelFor(name),
        name,
        type: VARIABLE_TYPE_LABELS[variable.type] ?? variable.type,
        tooltip: variable.overrides.placeholder ?? variable.properties.tooltip,
        notes: [
          variable.properties.systemParam ? "Filled automatically" : null,
          variable.properties.signer === "witness" ? "Signed by a witness" : null,
          variable.aliasOfId ? "Shares another field's value" : null,
          variable.isBlockFlag ? "Switches a conditional region" : null,
          variable.block ? `Inside {{#${variable.block}}}` : null,
          // A pack can run to a dozen documents; naming them all turns a hint
          // into a paragraph.
          variable.sharedWith.length
            ? `Also in ${summarise(variable.sharedWith.map((doc) => doc.name))}`
            : null
        ].filter(Boolean) as string[]
      };
    },
    [byName, labelFor]
  );

  // The server is the source of truth again as soon as a save lands.
  useEffect(() => {
    setPackFields(props.groupVariables);
  }, [props.groupVariables]);

  /**
   * A field made from the page only becomes a real instance when the save that
   * follows re-parses the document, so the panel has to pick the server's list
   * back up. Only when the *set* changes, though: adopting every refresh would
   * throw away a label someone is halfway through typing in the inspector.
   */
  const variableIds = props.variables.map((variable) => variable.id).join(",");
  useEffect(() => {
    setVariables((current) =>
      current.map((variable) => variable.id).join(",") === variableIds ? current : props.variables
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variableIds]);

  const blockState = useMemo(() => evaluateConditions(rules, sample), [rules, sample]);

  /** Fields that cannot be asked for right now, because every use is switched off. */
  const suppressed = useMemo(
    () => suppressedFields(props.definition.tokens ?? [], blockState),
    [props.definition.tokens, blockState]
  );

  const outline = useMemo(() => {
    if (typeof document === "undefined") return [] as { level: number; text: string; id: string }[];
    const holder = document.createElement("div");
    holder.innerHTML = html;
    return Array.from(holder.querySelectorAll("h1, h2, h3, h4")).map((node, index) => ({
      level: Number(node.tagName[1]),
      text: node.textContent?.trim() || "Untitled section",
      id: `outline-${index}`
    }));
  }, [html]);

  // --- Live region painting -------------------------------------------------
  // The margin bracket, its label, and whether a region is dimmed all follow
  // from the same evaluation the generator will run. Whether a region is a
  // condition or a repeat is painted here too rather than written into the
  // document, because the .docx has no way to record the difference — the tag
  // is `{{#name}}` either way, and the intent lives on the rule.
  useEffect(() => {
    const root = canvasRef.current?.element();
    if (!root) return;
    root.querySelectorAll<HTMLElement>(".df-block").forEach((element) => {
      const name = element.dataset.block;
      if (!name) return;
      const rule = rules.find((entry) => entry.block === name);
      const on = blockState[name] !== false;
      element.dataset.active = String(on);
      element.dataset.condition = rule ? describeRule(rule, labelFor) : name;
      element.dataset.kind = rule ? regionKind(rule) : "condition";
      element.dataset.hide = mode === "preview" && !on ? "true" : "false";
    });
  }, [rules, blockState, labelFor, mode, html]);

  // --- Saving ---------------------------------------------------------------
  const saveContent = useCallback(
    async (nextRules?: ConditionRule[]) => {
      const body = canvasRef.current?.getHtml();
      setSaveState("saving");
      setSaveError(null);
      try {
        const response = await fetch(`/api/templates/${props.templateId}/content`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ html: body, conditions: nextRules ?? rules })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? "Save failed");
        setSaveState("saved");
        setDirty(false);
        if (Array.isArray(data.conditions)) setRules(data.conditions);
        router.refresh();
      } catch (error) {
        setSaveState("error");
        setSaveError((error as Error).message);
      }
    },
    [props.templateId, rules, router]
  );

  function markDirty() {
    setDirty(true);
    setSaveState("idle");
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    autosaveTimer.current = setTimeout(() => void saveContent(), AUTOSAVE_MS);
  }

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (!dirty) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      if (event.key === "s") {
        event.preventDefault();
        void saveContent();
      }
      // ⌘E on a selected blank is the fastest path through a contract that is
      // nothing but blanks.
      if (event.key === "e" && mode === "edit") {
        event.preventDefault();
        openFieldDialog();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saveContent, mode]);

  // --- Formatting -----------------------------------------------------------
  function readFormatState() {
    if (typeof document === "undefined") return;
    const query = (command: string) => {
      try {
        return document.queryCommandState(command);
      } catch {
        return false;
      }
    };
    let blockTag = "p";
    try {
      const value = document.queryCommandValue("formatBlock");
      if (value) blockTag = String(value).toLowerCase().replace(/[<>]/g, "") || "p";
    } catch {
      blockTag = "p";
    }
    setFormat({
      bold: query("bold"),
      italic: query("italic"),
      underline: query("underline"),
      strike: query("strikeThrough"),
      ul: query("insertUnorderedList"),
      ol: query("insertOrderedList"),
      align: query("justifyCenter")
        ? "center"
        : query("justifyRight")
          ? "right"
          : query("justifyFull")
            ? "justify"
            : "left",
      block: ["h1", "h2", "h3", "h4", "blockquote"].includes(blockTag) ? blockTag : "p"
    });
  }

  function insertVariable(name: string, label = labelFor(name)) {
    canvasRef.current?.insertHtml(
      `<span class="df-slot slot-token" data-variable="${name}" contenteditable="false">${escapeHtml(
        label
      )}</span>&nbsp;`
    );
    markDirty();
  }

  /**
   * Opens the field dialog on whatever is selected.
   *
   * The caret has to be captured before the dialog mounts: the browser drops
   * the range as soon as focus moves, and the chip has to land back in the
   * blank the admin was pointing at, not wherever the page last had focus.
   */
  function openFieldDialog() {
    const context = canvasRef.current?.selectionContext() ?? null;
    canvasRef.current?.saveSelection();
    setFieldError(null);
    setFieldDialog(context);
  }

  async function chooseField(choice: FieldChoice) {
    if (choice.mode === "existing") {
      setFieldDialog(null);
      insertVariable(choice.name);
      return;
    }

    setFieldBusy(true);
    setFieldError(null);
    try {
      const response = await fetch(`/api/groups/${props.groupId}/variables`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: choice.name,
          label: choice.label,
          type: choice.type,
          properties: { required: choice.required }
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "The field could not be created.");

      const created = data.variable as { id: string; name: string; label: string };
      setPackFields((current) =>
        current.some((entry) => entry.id === created.id)
          ? current
          : [...current, { id: created.id, name: created.name, label: created.label }]
      );
      setPendingLabels((current) => ({ ...current, [created.name]: created.label }));
      setFieldDialog(null);
      insertVariable(created.name, created.label);
    } catch (error) {
      setFieldError((error as Error).message);
    } finally {
      setFieldBusy(false);
    }
  }

  function insertTable(rows: number, columns: number) {
    const header = `<tr>${Array.from({ length: columns })
      .map(() => "<th>&nbsp;</th>")
      .join("")}</tr>`;
    const body = Array.from({ length: Math.max(rows - 1, 0) })
      .map(
        () =>
          `<tr>${Array.from({ length: columns })
            .map(() => "<td>&nbsp;</td>")
            .join("")}</tr>`
      )
      .join("");
    canvasRef.current?.insertHtml(`<table><tbody>${header}${body}</tbody></table><p><br></p>`);
  }

  function insertLink() {
    const href = window.prompt("Link address");
    if (href) canvasRef.current?.exec("createLink", href);
  }

  function openRegionDialog(kind: RegionKind) {
    const context = canvasRef.current?.selectionContext() ?? null;
    canvasRef.current?.saveSelection();
    setRegionDialog({ kind, paragraphs: context?.paragraphs ?? 0 });
  }

  function addRegion(kind: RegionKind, name: string, itemLabel?: string) {
    setRegionDialog(null);
    // Moving nodes needs no focus, so this can run before the dialog has
    // finished unmounting — the remembered range is all it depends on.
    const wrapped = canvasRef.current?.wrapSelectionInBlock(name, false);
    if (!wrapped) return;

    const rule: ConditionRule = { ...defaultRuleFor(name, false, kind), itemLabel };
    setRules((current) => [...current, rule]);
    setSelectedBlock(name);
    setPanel("conditions");
    markDirty();
  }

  function removeCondition(name: string) {
    canvasRef.current?.unwrapBlock(name);
    setRules((current) => current.filter((rule) => rule.block !== name));
    setSelectedBlock(null);
    markDirty();
  }

  async function saveVariable(variable: EditorVariable, patch: Partial<EditorVariable>) {
    const next = { ...variable, ...patch };
    setVariables((current) =>
      current.map((entry) => (entry.id === variable.id ? next : entry))
    );
    await fetch(`/api/variables/${variable.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        label: next.label,
        type: next.type,
        aliasOfId: next.aliasOfId,
        properties: next.properties
      })
    });
    router.refresh();
  }

  async function saveOverrides(variable: EditorVariable, overrides: InstanceOverrides) {
    setVariables((current) =>
      current.map((entry) =>
        entry.id === variable.id
          ? { ...entry, overrides: { ...entry.overrides, ...overrides } }
          : entry
      )
    );
    await fetch(`/api/instances/${variable.instanceId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ overrides })
    });
    router.refresh();
  }

  async function togglePublish() {
    await fetch(`/api/templates/${props.templateId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isPublished: !props.isPublished })
    });
    router.refresh();
  }

  function renderPreviewSlot(name: string) {
    const variable = byName.get(name);
    if (!variable) {
      return <span className="slot-token" data-unbound="true">{`{{${name}}}`}</span>;
    }
    const field = toFieldModel(variable, sample[name] ?? "");
    if (field.hidden) {
      return (
        <span className="text-muted-foreground">
          {field.value || variable.properties.defaultValue || "—"}
        </span>
      );
    }
    return (
      <FieldInput
        field={field}
        inline
        value={sample[name] ?? ""}
        onChange={(value) => setSample((current) => ({ ...current, [name]: value }))}
      />
    );
  }

  const selected = variables.find((variable) => variable.id === selectedVariable) ?? null;
  const activeRegions = rules.filter((rule) => blockState[rule.block] !== false).length;
  const unbound = (props.definition.tokens ?? []).filter((token) => !byName.has(token.name));

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col">
      {/* Document bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b px-4 py-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-base font-semibold tracking-tight">
              {props.templateName}
            </h1>
            <Badge variant={props.isPublished ? ("positive" as never) : ("muted" as never)}>
              {props.isPublished ? "Live" : "Draft"}
            </Badge>
          </div>
          <p className="mt-0.5 flex items-center gap-2 text-2xs text-muted-foreground">
            <span>Version {props.version}</span>
            <span aria-hidden>·</span>
            <SaveIndicator state={saveState} dirty={dirty} />
          </p>
        </div>

        <div className="ml-auto flex items-center gap-2">
          <Tabs value={mode} onValueChange={(value) => setMode(value as Mode)}>
            <TabsList className="h-8">
              <TabsTrigger value="edit" className="gap-1.5 text-xs">
                <Pencil className="size-3.5" /> Edit
              </TabsTrigger>
              <TabsTrigger value="preview" className="gap-1.5 text-xs">
                <Eye className="size-3.5" /> Preview
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <div className="hidden items-center rounded-md border md:flex">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setZoom((z) => Math.max(50, z - 10))}
              aria-label="Zoom out"
            >
              <ZoomOut className="size-4" />
            </Button>
            <span className="mono w-11 text-center text-2xs">{zoom}%</span>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setZoom((z) => Math.min(200, z + 10))}
              aria-label="Zoom in"
            >
              <ZoomIn className="size-4" />
            </Button>
          </div>

          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            disabled={saveState === "saving"}
            onClick={() => void saveContent()}
          >
            <Save className="size-3.5" />
            Save
          </Button>
          <Button size="sm" className="gap-1.5" onClick={togglePublish}>
            <Send className="size-3.5" />
            {props.isPublished ? "Unpublish" : "Publish"}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => setPanelOpen((open) => !open)}
            aria-label={panelOpen ? "Hide panel" : "Show panel"}
          >
            {panelOpen ? (
              <PanelRightClose className="size-4" />
            ) : (
              <PanelRightOpen className="size-4" />
            )}
          </Button>
        </div>
      </div>

      {mode === "edit" ? (
        <EditorToolbar
          format={format}
          disabled={saveState === "saving"}
          variables={variables.map((variable) => ({
            name: variable.name,
            label: variable.overrides.label ?? variable.label
          }))}
          packVariables={packFields
            .filter((field) => !byName.has(field.name))
            .map((field) => ({ name: field.name, label: field.label }))}
          onCommand={(command, value) => {
            canvasRef.current?.exec(command, value);
            markDirty();
            readFormatState();
          }}
          onBlockChange={(tag) => {
            canvasRef.current?.exec("formatBlock", `<${tag}>`);
            markDirty();
            readFormatState();
          }}
          onMakeField={openFieldDialog}
          onInsertVariable={(name) => insertVariable(name)}
          onInsertCondition={() => openRegionDialog("condition")}
          onInsertRepeat={() => openRegionDialog("repeat")}
          onInsertTable={(rows, columns) => {
            insertTable(rows, columns);
            markDirty();
          }}
          onInsertLink={() => {
            insertLink();
            markDirty();
          }}
        />
      ) : null}

      <div className="flex min-h-0 flex-1">
        {/* Canvas */}
        <div className="doc-canvas-bg scroll-thin min-w-0 flex-1 overflow-auto px-4 py-8">
          <div
            className="mx-auto origin-top transition-transform"
            style={{ width: `${(PAGE_WIDTH_PX * zoom) / 100}px` }}
          >
            <div
              className="doc-shell"
              style={{
                transform: `scale(${zoom / 100})`,
                transformOrigin: "top left",
                width: `${PAGE_WIDTH_PX}px`
              }}
            >
              <RunningMatter html={props.definition.headerHtml} where="header" />
              {mode === "edit" ? (
                <EditorCanvas
                  ref={canvasRef}
                  html={html}
                  editable
                  labelFor={labelFor}
                  describeSlot={describeSlot}
                  onInput={markDirty}
                  onSelectionChange={readFormatState}
                  onSlotClick={(name) => {
                    setSelectedVariable(byName.get(name)?.id ?? null);
                    setPanel("fields");
                  }}
                  onBlockClick={(name) => {
                    setSelectedBlock(name);
                    setPanel("conditions");
                  }}
                  selectedVariable={selected?.name ?? null}
                  selectedBlock={selectedBlock}
                />
              ) : (
                <DocumentCanvas
                  html={html}
                  renderSlot={renderPreviewSlot}
                  describeSlot={describeSlot}
                  blockState={blockState}
                  blockLabels={Object.fromEntries(
                    rules.map((rule) => [rule.block, describeRule(rule, labelFor)])
                  )}
                  blockKinds={Object.fromEntries(
                    rules.map((rule) => [rule.block, regionKind(rule)])
                  )}
                  hideInactive
                />
              )}
              <RunningMatter html={props.definition.footerHtml} where="footer" />
            </div>
          </div>

          {props.definition.warnings.length ? (
            <div className="mx-auto mt-6" style={{ maxWidth: `${PAGE_WIDTH_PX}px` }}>
              <Alert>
                <FileWarning className="size-4" />
                <AlertTitle>Parser notes</AlertTitle>
                <AlertDescription>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
                    {props.definition.warnings.slice(0, 5).map((warning, index) => (
                      <li key={index}>{warning}</li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            </div>
          ) : null}
        </div>

        {/* Inspector */}
        {panelOpen ? (
          <aside className="hidden w-[360px] shrink-0 flex-col border-l bg-background xl:flex">
            <Tabs
              value={panel}
              onValueChange={(value) => setPanel(value as Panel)}
              className="flex min-h-0 flex-1 flex-col"
            >
              <div className="shrink-0 border-b p-2">
                <TabsList className="grid h-8 w-full grid-cols-3">
                  <TabsTrigger value="fields" className="gap-1.5 text-xs">
                    <Hash className="size-3.5" /> Fields
                  </TabsTrigger>
                  <TabsTrigger value="conditions" className="gap-1.5 text-xs">
                    <GitBranch className="size-3.5" /> Logic
                  </TabsTrigger>
                  <TabsTrigger value="outline" className="gap-1.5 text-xs">
                    <ListTree className="size-3.5" /> Outline
                  </TabsTrigger>
                </TabsList>
              </div>

              <ScrollArea className="min-h-0 flex-1">
                {panel === "fields" ? (
                  selected ? (
                    <VariableInspector
                      key={selected.id}
                      variable={selected}
                      groupVariables={props.groupVariables}
                      saving={saveState === "saving"}
                      onSave={(patch) => void saveVariable(selected, patch)}
                      onOverride={(overrides) => void saveOverrides(selected, overrides)}
                    />
                  ) : (
                    <div className="p-4">
                      {unbound.length ? (
                        <Alert variant="destructive" className="mb-4">
                          <CircleAlert className="size-4" />
                          <AlertTitle>
                            {unbound.length} placeholder{unbound.length === 1 ? "" : "s"} with no
                            field
                          </AlertTitle>
                          <AlertDescription className="mono text-xs">
                            {unbound.map((token) => token.name).join(", ")}
                          </AlertDescription>
                        </Alert>
                      ) : null}
                      <SectionTitle
                        description="Click any chip in the document to configure it."
                        action={
                          <Button
                            size="xs"
                            variant="outline"
                            className="shrink-0 gap-1"
                            onClick={openFieldDialog}
                          >
                            <Braces className="size-3" />
                            New
                          </Button>
                        }
                      >
                        Fields in this document
                      </SectionTitle>
                      <ul className="divide-y rounded-lg border">
                        {variables.map((variable) => {
                          const off = suppressed.has(variable.name);
                          return (
                            <li key={variable.id}>
                              <button
                                type="button"
                                className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-accent"
                                onClick={() => setSelectedVariable(variable.id)}
                              >
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-sm">
                                    {variable.overrides.label ?? variable.label}
                                  </span>
                                  <span className="mono block truncate text-2xs text-muted-foreground">
                                    {`{{${variable.name}}}`}
                                  </span>
                                </span>
                                {off ? (
                                  <Badge variant="muted" className="shrink-0 text-2xs">
                                    not asked
                                  </Badge>
                                ) : null}
                                {variable.occurrences > 1 ? (
                                  <span className="mono shrink-0 text-2xs text-muted-foreground">
                                    ×{variable.occurrences}
                                  </span>
                                ) : null}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )
                ) : null}

                {panel === "conditions" ? (
                  <div className="space-y-3 p-4">
                    <SectionTitle
                      description={
                        rules.length
                          ? `${activeRegions} of ${rules.length} would print with these values.`
                          : undefined
                      }
                    >
                      Regions
                    </SectionTitle>

                    {rules.length ? (
                      rules.map((rule) => (
                        <ConditionBuilder
                          key={rule.block}
                          rule={rule}
                          active={blockState[rule.block] !== false}
                          variables={variables.map((variable) => ({
                            name: variable.name,
                            label: variable.overrides.label ?? variable.label,
                            type: variable.type
                          }))}
                          onChange={(next) => {
                            setRules((current) =>
                              current.map((entry) => (entry.block === next.block ? next : entry))
                            );
                            markDirty();
                          }}
                          onRemove={() => removeCondition(rule.block)}
                          onFocusRegion={() => setSelectedBlock(rule.block)}
                        />
                      ))
                    ) : (
                      <EmptyState
                        icon={<GitBranch />}
                        title="No regions"
                        hint="Select a paragraph and press Add condition to make it optional, or Repeat to print it once per entry. Typing {{#name}} … {{/name}} around it in Word does the same."
                      />
                    )}

                    {rules.length ? (
                      <div className="rounded-lg border bg-muted/40 p-3">
                        <p className="text-xs font-medium">Try values</p>
                        <p className="mt-0.5 text-2xs text-muted-foreground">
                          These only test the logic. Nothing here reaches a candidate.
                        </p>
                        <div className="mt-2.5 space-y-2">
                          {Array.from(
                            new Set(rules.flatMap((rule) => rule.clauses.map((c) => c.variable)))
                          ).map((name) => (
                            <label key={name} className="block">
                              <span className="mb-1 block text-2xs font-medium">
                                {labelFor(name)}
                              </span>
                              <Input
                                className="h-8 text-xs"
                                value={sample[name] ?? ""}
                                placeholder={
                                  byName.get(name)?.type === "CHECKBOX" ? "true / empty" : "value"
                                }
                                onChange={(event) =>
                                  setSample((current) => ({
                                    ...current,
                                    [name]: event.target.value
                                  }))
                                }
                              />
                            </label>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {panel === "outline" ? (
                  <div className="p-4">
                    <SectionTitle description="Headings in this document.">Outline</SectionTitle>
                    {outline.length ? (
                      <ul className="space-y-0.5">
                        {outline.map((entry) => (
                          <li
                            key={entry.id}
                            className={cn(
                              "truncate rounded-md px-2 py-1.5 text-sm text-muted-foreground",
                              entry.level === 1 && "font-medium text-foreground",
                              entry.level === 2 && "pl-4",
                              entry.level >= 3 && "pl-7 text-xs"
                            )}
                          >
                            {entry.text}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <EmptyState
                        icon={<ListTree />}
                        title="No headings yet"
                        hint="Give a paragraph the Title or Heading style to build an outline."
                      />
                    )}
                  </div>
                ) : null}
              </ScrollArea>
            </Tabs>
          </aside>
        ) : null}
      </div>

      {saveError ? (
        <div className="shrink-0 border-t border-critical-border bg-critical-subtle px-4 py-2">
          <p className="text-xs font-semibold text-critical">
            {saveError} Your changes are still on screen — press Save to try again.
          </p>
        </div>
      ) : null}

      <FieldDialog
        open={fieldDialog !== null}
        onOpenChange={(open) => {
          if (!open) setFieldDialog(null);
        }}
        context={fieldDialog}
        packFields={packFields}
        documentFieldNames={new Set(variables.map((variable) => variable.name))}
        busy={fieldBusy}
        error={fieldError}
        onSubmit={(choice) => void chooseField(choice)}
      />

      <RegionDialog
        open={regionDialog !== null}
        kind={regionDialog?.kind ?? "condition"}
        paragraphCount={regionDialog?.paragraphs ?? 0}
        takenNames={rules.map((rule) => rule.block)}
        onOpenChange={(open) => {
          if (!open) setRegionDialog(null);
        }}
        onSubmit={({ name, itemLabel }) =>
          addRegion(regionDialog?.kind ?? "condition", name, itemLabel)
        }
      />
    </div>
  );
}

/** A label is free text; it must never be able to close the chip's own span. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function SaveIndicator({
  state,
  dirty
}: {
  state: "idle" | "saving" | "saved" | "error";
  dirty: boolean;
}) {
  if (state === "saving") {
    return (
      <span className="inline-flex items-center gap-1">
        <Loader2 className="size-3 animate-spin" /> Saving
      </span>
    );
  }
  if (state === "error") {
    return <span className="font-semibold text-critical">Not saved</span>;
  }
  if (dirty) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="cursor-default">Unsaved changes</span>
        </TooltipTrigger>
        <TooltipContent>Saves automatically, or press ⌘S</TooltipContent>
      </Tooltip>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-positive">
      <Check className="size-3" /> Saved
    </span>
  );
}
