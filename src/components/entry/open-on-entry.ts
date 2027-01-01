import { useEffect } from "react";

/**
 * A LINE OF "CHECK CARDS & CLOSE" OPENS ITS CARD ON THIS PAGE. The card it opens is another part of the page, drawn by whichever view the
 * round has, so the line says which and the view that draws it answers.
 */
export interface AskedOnEntry {
  what: "card" | "side" | "match";
  id: string;
  stageId: string;
}

const ASKED = "entry-open";

/** True when a view on this page opened it. */
export const openOnEntry = (asked: AskedOnEntry): boolean => !window.dispatchEvent(new CustomEvent(ASKED, { detail: asked, cancelable: true }));

/** `open` answers whether it was this view's to open. */
export function useOpenedOnEntry(open: (asked: AskedOnEntry) => boolean): void {
  useEffect(() => {
    const hear = (e: Event) => {
      if (open((e as CustomEvent<AskedOnEntry>).detail)) e.preventDefault();
    };
    window.addEventListener(ASKED, hear);
    return () => window.removeEventListener(ASKED, hear);
  });
}

/** What was opened, at the top of the screen and with the keyboard on it: the press was at the foot of the page. */
export function bringToTop(find: () => HTMLElement | null | undefined): void {
  requestAnimationFrame(() => {
    const at = find();
    if (!at) return;
    at.tabIndex = -1;
    at.focus({ preventScroll: true });
    at.scrollIntoView({ block: "start" });
  });
}
