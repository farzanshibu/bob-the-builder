/**
 * Placeholder highlighting for the document canvases.
 *
 * Two behaviours, one pass, because they answer the same question — *what is
 * this word doing here?*
 *
 *  1. **Linked hover.** Pointing at one placeholder lights up every other
 *     placeholder bound to the same variable. A pack's whole point is that one
 *     answer reaches several places; this is where that becomes visible.
 *  2. **The hint.** A small tip naming the field, its tag, its type, whatever
 *     guidance the template author wrote, and how many places it appears.
 *
 * It works on the DOM rather than through React because the slots arrive three
 * different ways — portalled into by the fill view, written as chips by the
 * editor, printed as text by the witness view — and all three carry the same
 * `data-variable` marker. Matching on that is the one thing they agree on.
 *
 * The tip is appended to <body>, never to the canvas: the editor's canvas is
 * contenteditable and anything left inside it would be serialised into the
 * .docx on the next save.
 */

import { VARIABLE_TYPE_LABELS, type FieldModel } from "./types";

export interface SlotHint {
  label: string;
  /** The placeholder tag, without braces. */
  name: string;
  /** Human type name, e.g. "Date". */
  type?: string;
  /** The author's own guidance for this field. */
  tooltip?: string;
  /** One line each, e.g. "Required" or "Also in Bank mandate.xlsx". */
  notes?: string[];
}

/**
 * Keeps a list readable in a tip that is 300px wide. Six filenames is not a
 * hint, it is a paragraph — name the first couple and count the rest.
 */
export function summarise(items: string[], keep = 2): string {
  if (items.length <= keep) return items.join(", ");
  return `${items.slice(0, keep).join(", ")} and ${items.length - keep} more`;
}

const HINT_ID = "df-slot-hint";
const GAP = 10;

/**
 * The hint for a field as the fill, review and witness views know it. They all
 * hold the same FieldModel, so they should all say the same thing about it —
 * what it is called, what it is, what the author asked for, and why it is not
 * editable when it is not.
 */
export function hintForField(field: FieldModel): SlotHint {
  return {
    label: field.label,
    name: field.name,
    type: VARIABLE_TYPE_LABELS[field.type] ?? field.type,
    tooltip: field.properties.tooltip,
    notes: [
      field.required ? "Required" : null,
      field.properties.signer === "witness" ? "Signed by a witness, not by you" : null,
      field.properties.systemParam ? "Filled automatically" : null,
      field.readOnly && field.properties.signer !== "witness" ? "View only" : null
    ].filter(Boolean) as string[]
  };
}

function hintElement(): HTMLElement {
  let element = document.getElementById(HINT_ID);
  if (!element) {
    element = document.createElement("div");
    element.id = HINT_ID;
    element.className = "slot-hint";
    element.setAttribute("role", "tooltip");
    element.dataset.open = "false";
    document.body.appendChild(element);
  }
  return element;
}

function escape(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Places the tip above the slot, or below it when there is no room. Fixed
 * positioning keeps it out of the canvas's own scrolling and clipping.
 */
function place(tip: HTMLElement, slot: HTMLElement) {
  const anchor = slot.getBoundingClientRect();
  tip.style.left = "0px";
  tip.style.top = "0px";
  const size = tip.getBoundingClientRect();

  let left = anchor.left + anchor.width / 2 - size.width / 2;
  left = Math.max(8, Math.min(left, window.innerWidth - size.width - 8));

  const above = anchor.top - size.height - GAP;
  const below = anchor.bottom + GAP;
  const flip = above < 8;

  tip.dataset.side = flip ? "bottom" : "top";
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(flip ? below : above)}px`;
}

export interface SlotHighlightOptions {
  /** What to say about one variable. Return null to show no tip for it. */
  describe?: (name: string) => SlotHint | null;
  /** Off in the witness and generated views, where a tip would be noise. */
  hints?: boolean;
}

/**
 * Attaches the behaviour to one canvas. Returns the teardown, which every
 * caller runs from its effect cleanup — the listeners are delegated to the
 * container, so a re-render that replaces the slots needs no re-binding.
 */
export function linkSlotHighlights(
  container: HTMLElement,
  options: SlotHighlightOptions = {}
): () => void {
  const { describe, hints = true } = options;

  function slots(): HTMLElement[] {
    return Array.from(container.querySelectorAll<HTMLElement>("[data-variable]"));
  }

  function light(name: string | null) {
    slots().forEach((slot) => {
      if (name && slot.dataset.variable === name) slot.dataset.linked = "true";
      else delete slot.dataset.linked;
    });
  }

  function showHint(slot: HTMLElement, name: string) {
    if (!hints) return;
    const hint = describe?.(name);
    if (!hint) return;

    const count = slots().filter((other) => other.dataset.variable === name).length;
    const notes = [
      ...(hint.notes ?? []),
      count > 1 ? `Appears ${count} times on this page — all lit` : null
    ].filter(Boolean) as string[];

    const tip = hintElement();
    tip.innerHTML = [
      `<span class="slot-hint-label">${escape(hint.label)}</span>`,
      `<span class="slot-hint-tag">{{${escape(hint.name)}}}${
        hint.type ? ` · ${escape(hint.type)}` : ""
      }</span>`,
      hint.tooltip ? `<span class="slot-hint-text">${escape(hint.tooltip)}</span>` : "",
      ...notes.map((note) => `<span class="slot-hint-note">${escape(note)}</span>`)
    ]
      .filter(Boolean)
      .join("");
    tip.dataset.open = "true";
    place(tip, slot);
  }

  function hideHint() {
    const tip = document.getElementById(HINT_ID);
    if (tip) tip.dataset.open = "false";
  }

  function enter(event: Event) {
    const target = event.target as HTMLElement | null;
    const slot = target?.closest?.<HTMLElement>("[data-variable]") ?? null;
    const name = slot?.dataset.variable ?? null;

    if (!slot || !name) {
      light(null);
      hideHint();
      return;
    }
    light(name);
    showHint(slot, name);
  }

  function leave() {
    light(null);
    hideHint();
  }

  container.addEventListener("pointerover", enter);
  container.addEventListener("pointerleave", leave);
  // Keyboard users reach a slot by tabbing into its input, so focus lights it
  // up on the same terms as the pointer.
  container.addEventListener("focusin", enter);
  container.addEventListener("focusout", leave);
  // A tip anchored to an element that has moved is worse than no tip.
  window.addEventListener("scroll", hideHint, true);
  window.addEventListener("resize", hideHint);

  return () => {
    container.removeEventListener("pointerover", enter);
    container.removeEventListener("pointerleave", leave);
    container.removeEventListener("focusin", enter);
    container.removeEventListener("focusout", leave);
    window.removeEventListener("scroll", hideHint, true);
    window.removeEventListener("resize", hideHint);
    leave();
  };
}
