"use client";
import { useEffect, useState } from "react";
import { DELETED_COOKIE } from "@/lib/domain/deleted-words";

/**
 * WHAT THE LAST DELETE SAID, SAID ONCE (the Golf Product Lead, 11 Dec 2026).
 *
 * `deleteEvent` leaves one line in a short-lived cookie and sends the secretary to the Events list (or, with no event left, the
 * first-tournament screen). The server draws the line it read; this clears the cookie in the browser, so the next visit has nothing to say.
 * The line is held in state from the first render, so the refresh clearing the cookie causes does not take it off the screen the secretary
 * is reading. Nothing here is read from the clock or the browser before it draws: the server's first paint and the client's are the same.
 */
export function DeletedNotice({ line }: { line: string }) {
  const [said, setSaid] = useState(line);
  if (line && line !== said) setSaid(line); // a later delete on the same list: the new line replaces the old one
  useEffect(() => {
    if (line) document.cookie = `${DELETED_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax`;
  }, [line]);
  if (!said) return null;
  return (
    <p role="status" data-deleted-notice="" className="text-muted" style={{ margin: "0 0 14px", fontSize: 14, lineHeight: 1.5 }}>
      {said}
    </p>
  );
}
