"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { linkSlotHighlights, type SlotHint } from "@/lib/slot-highlight";

interface Slot {
  key: string;
  name: string;
  occurrence: number;
  block?: string;
  el: HTMLElement;
}

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * The parsed template HTML carries `<span class="df-slot" data-variable="...">`
 * markers. We render the HTML once and portal a live React widget into each
 * marker, so the document keeps its own layout and line flow.
 *
 * Conditional regions arrive as `.df-block` wrappers. Their state is applied to
 * the DOM rather than to the HTML string, so switching a region on and off
 * never remounts the inputs a candidate is typing into.
 */
export default function DocumentCanvas({
  html,
  renderSlot,
  className = "",
  blockState,
  blockLabels,
  blockKinds,
  hideInactive = false,
  describeSlot
}: {
  html: string;
  renderSlot: (name: string, occurrence: number) => ReactNode;
  className?: string;
  /** region name -> whether it is currently part of the document. */
  blockState?: Record<string, boolean>;
  /** region name -> the sentence drawn in the margin. */
  blockLabels?: Record<string, string>;
  /** region name -> "condition" or "repeat", which decides the bracket shape. */
  blockKinds?: Record<string, string>;
  /** Candidate and preview views drop an inactive region entirely. */
  hideInactive?: boolean;
  /**
   * What the hover hint says about one placeholder. Omit it and slots still
   * light up together on hover; they simply say nothing about themselves.
   */
  describeSlot?: (name: string) => SlotHint | null;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [slots, setSlots] = useState<Slot[]>([]);

  useIsomorphicLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    container.innerHTML = html;

    // The wide left margin exists to hold conditional-region brackets and their
    // labels. A document with no regions has nothing to put there, and the rail
    // then just pushes the text off-centre on the page — so it collapses and the
    // page gets even margins, the way a page should read.
    container.dataset.rail = container.querySelector(".df-block") ? "true" : "false";

    const found = Array.from(container.querySelectorAll<HTMLElement>("[data-variable]")).map(
      (el, index) => ({
        key: `${el.dataset.variable}-${el.dataset.occurrence}-${index}`,
        name: el.dataset.variable ?? "",
        occurrence: Number(el.dataset.occurrence ?? 1),
        block: el.dataset.block,
        el
      })
    );
    setSlots(found);
  }, [html]);

  // Delegated to the container, so slots replaced by a re-render need no
  // re-binding. `describeSlot` is read through a ref for the same reason: a new
  // closure on every keystroke must not tear the listeners down and back up.
  const describeRef = useRef(describeSlot);
  describeRef.current = describeSlot;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    return linkSlotHighlights(container, {
      describe: (name) => describeRef.current?.(name) ?? null
    });
  }, []);

  useIsomorphicLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || !blockState) return;
    container.querySelectorAll<HTMLElement>(".df-block").forEach((element) => {
      const name = element.dataset.block;
      if (!name) return;
      const on = blockState[name] !== false;
      element.dataset.active = String(on);
      element.dataset.hide = hideInactive && !on ? "true" : "false";
      const label = blockLabels?.[name];
      if (label) element.dataset.condition = label;
      element.dataset.kind = blockKinds?.[name] ?? "condition";
    });
  }, [blockState, blockLabels, blockKinds, hideInactive, html, slots.length]);

  return (
    <>
      <div ref={containerRef} className={`doc-page ${className}`} />
      {slots.map((slot) =>
        // A slot inside a switched-off region has nothing to ask for.
        hideInactive && slot.block && blockState?.[slot.block] === false
          ? null
          : createPortal(renderSlot(slot.name, slot.occurrence), slot.el, slot.key)
      )}
    </>
  );
}
