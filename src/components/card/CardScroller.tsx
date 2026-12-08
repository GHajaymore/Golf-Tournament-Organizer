"use client";
import { useEffect, useRef, type ReactNode } from "react";

/**
 * The card at 320px: a named, focusable region that scrolls sideways by hole
 * while the PAGE never does. The name column inside is `position: sticky; left:
 * 0` (card.css). On first draw it brings the current hole (an element marked
 * `aria-current="step"` or `[data-now]`) to the middle, without a smooth scroll
 * under `prefers-reduced-motion`.
 */
export function CardScroller({
  children,
  label = "Scorecard, holes 1 to 18, scrolls sideways",
}: {
  children: ReactNode;
  label?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    const now = el?.querySelector<HTMLElement>('[aria-current="step"], [data-now]');
    if (!el || !now) return;
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    now.scrollIntoView({ inline: "center", block: "nearest", behavior: calm ? "auto" : "smooth" });
  }, []);
  return (
    <div ref={ref} className="c-scroll" role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  );
}
