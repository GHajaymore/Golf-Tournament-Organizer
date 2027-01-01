"use client";
import { useLayoutEffect, useRef, type ReactNode } from "react";

/**
 * WHAT IS INSIDE STAYS UNDER THE THUMB when something above it on the card grows or shrinks: as `when` changes, the page is scrolled by as
 * much as this moved, before anything is painted.
 */
export function StandsStill({ when, children }: { when: number; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const last = useRef(when);
  // Read while the page is still as it was; compared once it has been drawn again.
  const stood = when === last.current ? undefined : box.current?.getBoundingClientRect().top;
  useLayoutEffect(() => {
    last.current = when;
    const moved = stood === undefined || !box.current ? 0 : box.current.getBoundingClientRect().top - stood;
    if (moved) window.scrollBy(0, moved);
  });
  return <div ref={box}>{children}</div>;
}
