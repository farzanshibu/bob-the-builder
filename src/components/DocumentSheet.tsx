"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** A4 at 96dpi — the width `.doc-shell` and the generated sectPr agree on. */
const PAGE_WIDTH_PX = 794;

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * The paper, at paper size, on every screen. The sheet keeps its true 794px A4
 * geometry and, where the screen is narrower than the page, zooms down to fit
 * — the way a PDF viewer fits a page — instead of reflowing into something
 * that is no longer the document. A phone therefore shows the exact page that
 * prints: it scrolls vertically through it, and native pinch-zoom (which the
 * app never caps) brings the small text up to reading size.
 *
 * CSS `zoom` rather than `transform: scale()` because zoom takes part in
 * layout: the sheet's box shrinks with its content, so nothing below it has to
 * be told how tall the page now is.
 */
export default function DocumentSheet({ children }: { children: ReactNode }) {
  const frameRef = useRef<HTMLDivElement>(null);
  // The last widths measured, to recognise the classic-scrollbar cycle: the
  // page scaled to W is tall enough to summon a viewport scrollbar, W minus
  // the scrollbar is short enough to dismiss it, and the frame flips between
  // the two forever. When a width comes straight back, the narrower of the
  // pair wins and the layout settles.
  const recent = useRef<number[]>([]);
  const [scale, setScale] = useState(1);

  useIsomorphicLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const measure = () => {
      let width = frame.clientWidth;
      const seen = recent.current;
      if (seen.length >= 2 && seen[seen.length - 2] === width && seen[seen.length - 1] !== width) {
        width = Math.min(width, seen[seen.length - 1]);
      }
      seen.push(width);
      if (seen.length > 4) seen.shift();
      setScale(width > 0 && width < PAGE_WIDTH_PX ? width / PAGE_WIDTH_PX : 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  return (
    // `overflow-x-clip` only matters before hydration measures the frame: the
    // server always renders the sheet full-size, and clipping that first paint
    // beats handing a phone a sideways-scrolling page for a frame or two.
    <div ref={frameRef} className="overflow-x-clip">
      <div className="doc-shell" style={{ width: PAGE_WIDTH_PX, zoom: scale }}>
        {children}
      </div>
    </div>
  );
}
