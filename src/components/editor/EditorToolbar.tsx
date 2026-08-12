"use client";

import { useState } from "react";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Braces,
  GitBranch,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Plus,
  Redo2,
  RemoveFormatting,
  Repeat,
  Strikethrough,
  Table as TableIcon,
  Underline,
  Undo2
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Kbd, NativeSelect } from "@/components/ui/misc";
import { cn } from "@/lib/utils";

export interface FormatState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  ul: boolean;
  ol: boolean;
  align: "left" | "center" | "right" | "justify";
  block: string;
}

const BLOCK_OPTIONS = [
  { value: "p", label: "Body text" },
  { value: "h1", label: "Title" },
  { value: "h2", label: "Heading 1" },
  { value: "h3", label: "Heading 2" },
  { value: "h4", label: "Heading 3" },
  { value: "blockquote", label: "Quote" }
];

function ToolButton({
  label,
  active,
  onClick,
  children,
  disabled
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="toolbar-btn"
          data-active={active ? "true" : undefined}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onClick}
          disabled={disabled}
          aria-label={label}
          aria-pressed={active}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export default function EditorToolbar({
  format,
  disabled,
  variables,
  packVariables,
  onCommand,
  onBlockChange,
  onMakeField,
  onInsertVariable,
  onInsertCondition,
  onInsertRepeat,
  onInsertTable,
  onInsertLink
}: {
  format: FormatState;
  disabled: boolean;
  /** Fields this document already uses. */
  variables: { name: string; label: string }[];
  /** Fields the rest of the pack knows about, which this document may share. */
  packVariables: { name: string; label: string }[];
  onCommand: (command: string, value?: string) => void;
  onBlockChange: (tag: string) => void;
  onMakeField: () => void;
  onInsertVariable: (name: string) => void;
  onInsertCondition: () => void;
  onInsertRepeat: () => void;
  onInsertTable: (rows: number, columns: number) => void;
  onInsertLink: () => void;
}) {
  const [tableHover, setTableHover] = useState({ rows: 0, columns: 0 });

  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-0.5 border-b bg-background px-3 py-1.5",
        disabled && "pointer-events-none opacity-50"
      )}
      role="toolbar"
      aria-label="Formatting"
    >
      <ToolButton label="Undo" onClick={() => onCommand("undo")}>
        <Undo2 className="size-4" />
      </ToolButton>
      <ToolButton label="Redo" onClick={() => onCommand("redo")}>
        <Redo2 className="size-4" />
      </ToolButton>

      <span className="toolbar-sep" />

      <NativeSelect
        className="h-8 w-[132px]"
        value={format.block}
        onChange={(event) => onBlockChange(event.target.value)}
        aria-label="Paragraph style"
      >
        {BLOCK_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </NativeSelect>

      <span className="toolbar-sep" />

      <ToolButton label="Bold" active={format.bold} onClick={() => onCommand("bold")}>
        <Bold className="size-4" />
      </ToolButton>
      <ToolButton label="Italic" active={format.italic} onClick={() => onCommand("italic")}>
        <Italic className="size-4" />
      </ToolButton>
      <ToolButton
        label="Underline"
        active={format.underline}
        onClick={() => onCommand("underline")}
      >
        <Underline className="size-4" />
      </ToolButton>
      <ToolButton
        label="Strikethrough"
        active={format.strike}
        onClick={() => onCommand("strikeThrough")}
      >
        <Strikethrough className="size-4" />
      </ToolButton>

      <span className="toolbar-sep" />

      <ToolButton
        label="Align left"
        active={format.align === "left"}
        onClick={() => onCommand("justifyLeft")}
      >
        <AlignLeft className="size-4" />
      </ToolButton>
      <ToolButton
        label="Align centre"
        active={format.align === "center"}
        onClick={() => onCommand("justifyCenter")}
      >
        <AlignCenter className="size-4" />
      </ToolButton>
      <ToolButton
        label="Align right"
        active={format.align === "right"}
        onClick={() => onCommand("justifyRight")}
      >
        <AlignRight className="size-4" />
      </ToolButton>
      <ToolButton
        label="Justify"
        active={format.align === "justify"}
        onClick={() => onCommand("justifyFull")}
      >
        <AlignJustify className="size-4" />
      </ToolButton>

      <span className="toolbar-sep" />

      <ToolButton
        label="Bulleted list"
        active={format.ul}
        onClick={() => onCommand("insertUnorderedList")}
      >
        <List className="size-4" />
      </ToolButton>
      <ToolButton
        label="Numbered list"
        active={format.ol}
        onClick={() => onCommand("insertOrderedList")}
      >
        <ListOrdered className="size-4" />
      </ToolButton>
      <ToolButton label="Link" onClick={onInsertLink}>
        <Link2 className="size-4" />
      </ToolButton>
      <ToolButton label="Divider" onClick={() => onCommand("insertHorizontalRule")}>
        <Minus className="size-4" />
      </ToolButton>

      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <button type="button" className="toolbar-btn" aria-label="Insert table">
                <TableIcon className="size-4" />
              </button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>Table</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="start" className="w-auto p-3">
          <p className="mb-2 text-xs text-muted-foreground">
            {tableHover.rows > 0
              ? `${tableHover.rows} × ${tableHover.columns}`
              : "Pick a size"}
          </p>
          <div
            className="grid grid-cols-6 gap-1"
            onMouseLeave={() => setTableHover({ rows: 0, columns: 0 })}
          >
            {Array.from({ length: 30 }).map((_cell, index) => {
              const row = Math.floor(index / 6) + 1;
              const column = (index % 6) + 1;
              const lit = row <= tableHover.rows && column <= tableHover.columns;
              return (
                <button
                  key={index}
                  type="button"
                  aria-label={`${row} by ${column} table`}
                  className={cn(
                    "size-4 rounded-[2px] border transition-colors",
                    lit ? "border-primary bg-primary" : "bg-muted"
                  )}
                  onMouseEnter={() => setTableHover({ rows: row, columns: column })}
                  onClick={() => onInsertTable(row, column)}
                />
              );
            })}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>

      <ToolButton label="Clear formatting" onClick={() => onCommand("removeFormat")}>
        <RemoveFormatting className="size-4" />
      </ToolButton>

      <span className="toolbar-sep" />

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="h-8 gap-1.5">
            <Braces className="size-3.5" />
            Insert field
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-80 w-72 overflow-y-auto">
          {/* First, because a contract full of ruled blanks has no fields to
              list yet — the whole job is making them. */}
          <DropdownMenuItem onSelect={onMakeField} className="gap-2">
            <Plus className="size-3.5" />
            <span className="flex-1 text-sm">New field from selection…</span>
            <Kbd>⌘E</Kbd>
          </DropdownMenuItem>

          {variables.length ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>In this document</DropdownMenuLabel>
              {variables.map((variable) => (
                <DropdownMenuItem
                  key={variable.name}
                  onSelect={() => onInsertVariable(variable.name)}
                  className="flex-col items-start gap-0"
                >
                  <span className="text-sm">{variable.label}</span>
                  <span className="mono text-2xs text-muted-foreground">{`{{${variable.name}}}`}</span>
                </DropdownMenuItem>
              ))}
            </>
          ) : null}

          {packVariables.length ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Elsewhere in this pack</DropdownMenuLabel>
              {packVariables.map((variable) => (
                <DropdownMenuItem
                  key={variable.name}
                  onSelect={() => onInsertVariable(variable.name)}
                  className="flex-col items-start gap-0"
                >
                  <span className="text-sm">{variable.label}</span>
                  <span className="mono text-2xs text-muted-foreground">{`{{${variable.name}}}`}</span>
                </DropdownMenuItem>
              ))}
            </>
          ) : null}

          {!variables.length && !packVariables.length ? (
            <p className="px-2 py-3 text-xs text-muted-foreground">
              No fields yet. Select a blank in the document and make the first one, or type a
              placeholder like {"{{full_name}}"} straight into the page.
            </p>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      {/* One trigger rather than two buttons: a third top-level control tips the
          toolbar onto a second row at every width the inspector leaves it. */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="h-8 gap-1.5">
            <GitBranch className="size-3.5" />
            Region
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-72">
          <DropdownMenuLabel>Wrap the selected paragraphs</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onInsertCondition} className="gap-2">
            <GitBranch className="mt-0.5 size-3.5 self-start" />
            <span className="flex-col items-start gap-0">
              <span className="block text-sm">Add condition</span>
              <span className="block text-2xs text-muted-foreground">
                Prints only when a rule holds.
              </span>
            </span>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onInsertRepeat} className="gap-2">
            <Repeat className="mt-0.5 size-3.5 self-start" />
            <span className="flex-col items-start gap-0">
              <span className="block text-sm">Repeat</span>
              <span className="block text-2xs text-muted-foreground">
                Prints once for every entry.
              </span>
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
