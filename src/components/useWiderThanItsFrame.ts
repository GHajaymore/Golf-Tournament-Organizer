"use client";
import { useEffect, useState, type RefObject } from "react";

/**
 * IS WHAT THIS FRAME HOLDS WIDER THAN THE FRAME? For a table that scrolls inside its card, so the screen can say that it does only where it
 * does: at one width, or for one club, every column is there. Measured where it is drawn, and again whenever either of them changes size.
 */
export function useWiderThanItsFrame(frame: RefObject<HTMLElement | null>): boolean {
  const [wider, setWider] = useState(false);
  useEffect(() => {
    const el = frame.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() => setWider(el.scrollWidth > el.clientWidth + 1));
    watch.observe(el);
    if (el.firstElementChild) watch.observe(el.firstElementChild);
    return () => watch.disconnect();
  }, [frame]);
  return wider;
}
