"use client";
import { useEffect, useRef } from "react";
import { useRoom } from "./RoomCard";

/**
 * A LINK TO A LINE OF THIS CARD OPENS THE LINE: arriving at an address that names one, and a press, while the card is on the screen, on
 * any link to a line of it. Drawn inside the card, because which line is open is the card's. `lineFor` says which line an address means,
 * or null, and the link is then an ordinary one. Arriving, only the address after `#` is asked: the rest was the server's to read.
 */
export function LinksOpenLines({ lineFor }: { lineFor: (to: URL) => string | null }) {
  const room = useRoom();
  const go = useRef<(to: URL) => boolean>(() => false);
  useEffect(() => {
    go.current = (to) => {
      const row = lineFor(to);
      if (row) room.openRow(row);
      return row !== null;
    };
  });
  useEffect(() => {
    const here = window.location;
    if (here?.hash) go.current(new URL(`${here.pathname}${here.hash}`, here.origin));
    const pressed = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || link.target === "_blank") return;
      const to = new URL(link.href, window.location.href);
      if (to.origin !== window.location.origin || to.pathname !== window.location.pathname) return;
      if (go.current(to)) e.preventDefault();
    };
    // Before the link's own press, which would load the page again over an open line.
    document.addEventListener("click", pressed, true);
    return () => document.removeEventListener("click", pressed, true);
  }, []);
  return null;
}
