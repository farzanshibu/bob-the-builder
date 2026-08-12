"use client";

import { useEffect, useImperativeHandle, useRef, forwardRef, type MouseEvent } from "react";
import { linkSlotHighlights, type SlotHint } from "@/lib/slot-highlight";

/** What the caret is sitting in, which is what names a field. */
export interface SelectionContext {
  /** The selected text, often a rule of underscores standing in for a blank. */
  text: string;
  /** Up to 120 characters of the paragraph before the selection. */
  before: string;
  /** Up to 120 characters of the paragraph after it. */
  after: string;
  /** True when nothing is selected and the caret is simply parked somewhere. */
  collapsed: boolean;
  /** False when the caret is not in the document at all. */
  inDocument: boolean;
  /** Top-level blocks the selection covers, which is what a region would wrap. */
  paragraphs: number;
}

export interface EditorCanvasHandle {
  /** Current document HTML, with placeholder chips normalised back to tags. */
  getHtml: () => string;
  focus: () => void;
  exec: (command: string, value?: string) => void;
  insertHtml: (html: string) => void;
  /** Wraps the paragraphs the cursor touches in a new region. */
  wrapSelectionInBlock: (name: string, inverted: boolean) => boolean;
  unwrapBlock: (name: string) => void;
  /** Reads the selection and the words either side of it. */
  selectionContext: () => SelectionContext;
  /**
   * Remembers where the caret is. A dialog takes focus the moment it opens and
   * the browser throws the range away with it, so anything that opens a panel
   * before touching the document has to bank the caret first; every write below
   * falls back to it.
   */
  saveSelection: () => void;
  element: () => HTMLDivElement | null;
}

const CONTEXT_CHARS = 120;

/**
 * The characters a printed form uses to rule a blank. Nobody selects the whole
 * run before asking for a field — they click in the middle of it — so a caret
 * sitting inside one is treated as meaning the blank entire.
 */
const RULE_CHAR = new RegExp("[_.\u2010-\u2015-]");

/**
 * The editable page.
 *
 * Placeholders are `contenteditable="false"` chips so a caret can never land
 * inside `{{full_name}}` and break it in half — the one failure mode that would
 * silently corrupt a template. Conditional regions keep their wrapper element,
 * which is what draws the bracket out in the margin.
 */
const EditorCanvas = forwardRef<
  EditorCanvasHandle,
  {
    html: string;
    editable: boolean;
    labelFor: (name: string) => string;
    /** What the hover hint says about one placeholder. */
    describeSlot?: (name: string) => SlotHint | null;
    onInput: () => void;
    onSelectionChange: () => void;
    onSlotClick: (name: string) => void;
    onBlockClick: (name: string) => void;
    selectedVariable: string | null;
    selectedBlock: string | null;
  }
>(function EditorCanvas(
  {
    html,
    editable,
    labelFor,
    describeSlot,
    onInput,
    onSelectionChange,
    onSlotClick,
    onBlockClick,
    selectedVariable,
    selectedBlock
  },
  ref
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const loadedHtml = useRef<string | null>(null);
  const savedRange = useRef<Range | null>(null);

  // Read through a ref so a new closure each render does not rebind the
  // delegated listeners underneath a caret that is mid-word.
  const describeRef = useRef(describeSlot);
  describeRef.current = describeSlot;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    return linkSlotHighlights(container, {
      describe: (name) => describeRef.current?.(name) ?? null
    });
  }, []);

  /** The live selection, but only when it is genuinely inside this document. */
  function currentRange(): Range | null {
    const container = containerRef.current;
    if (!container) return null;
    const selection = window.getSelection();
    if (!selection?.rangeCount) return null;
    const range = selection.getRangeAt(0);
    return container.contains(range.commonAncestorContainer) ? range : null;
  }

  function rememberSelection() {
    const range = currentRange();
    if (range) savedRange.current = range.cloneRange();
  }

  /**
   * Where the next insert goes.
   *
   * Deliberately does not touch focus. A dialog traps focus for as long as it
   * is mounted, and its closing animation keeps it mounted for a beat after the
   * admin presses the button — so anything that had to be focused to work would
   * be racing that animation. The remembered range is enough on its own.
   */
  function targetRange(): Range | null {
    const container = containerRef.current;
    if (!container) return null;
    const live = currentRange();
    if (live) return live;
    const saved = savedRange.current;
    if (saved && container.contains(saved.commonAncestorContainer)) return saved;
    // The caret has never been in the page at all; park it at the end rather
    // than dropping the insert on the floor.
    const end = document.createRange();
    end.selectNodeContents(container);
    end.collapse(false);
    return end;
  }

  /**
   * Grows a caret parked inside a ruled blank out to cover the whole rule.
   *
   * `I ______________(Prospective Employee)` is one text node, and an admin
   * clicks into the middle of the underscores rather than sweeping across them.
   * Without this the chip would land between two halves of the rule and the
   * label after it would never be read as the field's name.
   */
  function expandOverRule(range: Range): Range {
    if (!range.collapsed) return range;
    const node = range.startContainer;
    if (node.nodeType !== Node.TEXT_NODE) return range;

    const text = node.nodeValue ?? "";
    let start = range.startOffset;
    let end = range.startOffset;
    while (start > 0 && RULE_CHAR.test(text[start - 1])) start -= 1;
    while (end < text.length && RULE_CHAR.test(text[end])) end += 1;
    if (start === end) return range;

    const grown = document.createRange();
    grown.setStart(node, start);
    grown.setEnd(node, end);
    return grown;
  }

  /** Mirrors a range into the live selection, but only if we already hold focus. */
  function syncSelection(range: Range) {
    const container = containerRef.current;
    if (!container) return;
    const active = document.activeElement;
    if (active !== container && !container.contains(active)) return;
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }

  // Only write innerHTML when the document itself changed. Re-writing it on
  // every render would throw away the caret on each keystroke.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || loadedHtml.current === html) return;
    container.innerHTML = html;
    loadedHtml.current = html;
    hydrateChips(container, labelFor);
  }, [html, labelFor]);

  // Labels change as the admin renames a variable; repaint chips in place.
  useEffect(() => {
    const container = containerRef.current;
    if (container) hydrateChips(container, labelFor);
  }, [labelFor]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    container.querySelectorAll<HTMLElement>(".df-slot").forEach((slot) => {
      slot.dataset.selected = String(slot.dataset.variable === selectedVariable);
    });
    container.querySelectorAll<HTMLElement>(".df-block").forEach((block) => {
      block.dataset.selected = String(block.dataset.block === selectedBlock);
    });
  }, [selectedVariable, selectedBlock, html]);

  useImperativeHandle(ref, () => ({
    getHtml: () => {
      const container = containerRef.current;
      if (!container) return html;
      const clone = container.cloneNode(true) as HTMLElement;
      // Chips carry their tag in a data attribute; strip the pretty label so
      // the serialiser writes `{{name}}` and nothing else.
      clone.querySelectorAll<HTMLElement>(".df-slot").forEach((slot) => {
        slot.textContent = "";
        slot.removeAttribute("contenteditable");
        slot.removeAttribute("data-selected");
        // Hover state is nobody's document content.
        slot.removeAttribute("data-linked");
        slot.className = "df-slot";
      });
      // Everything painted from the condition rules is derived state, never the
      // document's own content, so none of it may reach the .docx.
      clone.querySelectorAll<HTMLElement>(".df-block").forEach((block) => {
        block.removeAttribute("data-selected");
        block.removeAttribute("data-active");
        block.removeAttribute("data-hide");
        block.removeAttribute("data-condition");
        block.removeAttribute("data-kind");
      });
      return clone.innerHTML;
    },
    focus: () => containerRef.current?.focus(),
    exec: (command, value) => {
      containerRef.current?.focus();
      document.execCommand(command, false, value);
      onInput();
    },
    insertHtml: (fragment) => {
      const found = targetRange();
      if (!found) return;
      // Clicking in a blank means "this blank", so the chip replaces the whole
      // rule rather than being dropped into the middle of it.
      const range = expandOverRule(found);

      // Written into the range directly rather than through execCommand, which
      // would need the page focused and so would lose the race with a dialog's
      // closing animation.
      const holder = document.createElement("template");
      holder.innerHTML = fragment;
      const inserted = Array.from(holder.content.childNodes);
      range.deleteContents();
      range.insertNode(holder.content);

      const last = inserted[inserted.length - 1];
      if (last) {
        const after = document.createRange();
        after.setStartAfter(last);
        after.collapse(true);
        // Leave the caret past what was just written, so inserting twice in a
        // row does not stack the second chip on top of the first.
        savedRange.current = after.cloneRange();
        syncSelection(after);
      } else {
        savedRange.current = null;
      }
      onInput();
    },
    selectionContext: () => {
      const container = containerRef.current;
      const found = currentRange() ?? savedRange.current;
      // Read the context around the whole blank, not around the caret, so the
      // label sitting after the rule is the very next thing the namer sees.
      const range = found ? expandOverRule(found) : null;
      if (!range || !container || !container.contains(range.commonAncestorContainer)) {
        return {
          text: "",
          before: "",
          after: "",
          collapsed: true,
          inDocument: false,
          paragraphs: 0
        };
      }

      const block =
        (range.startContainer.nodeType === Node.ELEMENT_NODE
          ? (range.startContainer as HTMLElement)
          : range.startContainer.parentElement
        )?.closest("p, li, td, th, h1, h2, h3, h4, h5, h6, div") ?? containerRef.current;

      const text = range.toString();
      let before = "";
      let after = "";
      if (block) {
        const leading = document.createRange();
        leading.selectNodeContents(block);
        try {
          leading.setEnd(range.startContainer, range.startOffset);
          before = leading.toString().slice(-CONTEXT_CHARS);
        } catch {
          before = "";
        }

        const trailing = document.createRange();
        trailing.selectNodeContents(block);
        try {
          trailing.setStart(range.endContainer, range.endOffset);
          after = trailing.toString().slice(0, CONTEXT_CHARS);
        } catch {
          after = "";
        }
      }

      // What "Add condition" would swallow: every top-level block the selection
      // touches, end to end.
      let paragraphs = 0;
      const first = topLevelAncestor(range.startContainer, container);
      const last = topLevelAncestor(range.endContainer, container);
      if (first && last) {
        paragraphs = 1;
        let node: ChildNode | null = first;
        while (node && node !== last) {
          node = node.nextSibling;
          if (node) paragraphs += 1;
        }
        if (!node) paragraphs = 1;
      }

      return { text, before, after, collapsed: range.collapsed, inDocument: true, paragraphs };
    },
    saveSelection: rememberSelection,
    wrapSelectionInBlock: (name, inverted) => {
      const container = containerRef.current;
      if (!container) return false;
      const range = targetRange();
      if (!range) return false;

      const start = topLevelAncestor(range.startContainer, container);
      const end = topLevelAncestor(range.endContainer, container);
      if (!start || !end) return false;

      const wrapper = document.createElement("div");
      wrapper.className = "df-block";
      wrapper.dataset.block = name;
      wrapper.dataset.inverted = String(inverted);

      start.parentNode?.insertBefore(wrapper, start);
      let node: ChildNode | null = start;
      while (node) {
        const next: ChildNode | null = node === end ? null : node.nextSibling;
        wrapper.appendChild(node);
        node = next;
      }
      // The nodes just moved, so the remembered range no longer means anything.
      savedRange.current = null;
      onInput();
      return true;
    },
    unwrapBlock: (name) => {
      const container = containerRef.current;
      if (!container) return;
      container.querySelectorAll<HTMLElement>(`.df-block[data-block="${name}"]`).forEach((block) => {
        const parent = block.parentNode;
        if (!parent) return;
        while (block.firstChild) parent.insertBefore(block.firstChild, block);
        parent.removeChild(block);
      });
      onInput();
    },
    element: () => containerRef.current
  }));

  function handleClick(event: MouseEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    const slot = target.closest<HTMLElement>(".df-slot");
    if (slot?.dataset.variable) {
      onSlotClick(slot.dataset.variable);
      return;
    }
    const block = target.closest<HTMLElement>(".df-block");
    if (block?.dataset.block) onBlockClick(block.dataset.block);
  }

  return (
    <div
      ref={containerRef}
      className="doc-page"
      contentEditable={editable}
      suppressContentEditableWarning
      spellCheck={editable}
      role={editable ? "textbox" : undefined}
      aria-multiline={editable ? true : undefined}
      aria-label={editable ? "Document body" : undefined}
      tabIndex={editable ? 0 : undefined}
      onInput={onInput}
      onKeyUp={() => {
        rememberSelection();
        onSelectionChange();
      }}
      onMouseUp={() => {
        rememberSelection();
        onSelectionChange();
      }}
      onBlur={rememberSelection}
      onClick={handleClick}
    />
  );
});

/** Fills empty `.df-slot` markers with a readable, uneditable chip. */
function hydrateChips(container: HTMLElement, labelFor: (name: string) => string) {
  container.querySelectorAll<HTMLElement>(".df-slot").forEach((slot) => {
    const name = slot.dataset.variable;
    if (!name) return;
    slot.setAttribute("contenteditable", "false");
    slot.classList.add("slot-token");
    const label = labelFor(name);
    if (slot.textContent !== label) slot.textContent = label;
  });
}

/** Walks up to the child of `container` that holds `node`. */
function topLevelAncestor(node: Node, container: HTMLElement): ChildNode | null {
  let current: Node | null = node;
  while (current && current.parentNode !== container) {
    current = current.parentNode;
    if (!current) return null;
  }
  return (current as ChildNode) ?? null;
}

export default EditorCanvas;
