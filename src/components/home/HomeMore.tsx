"use client";
import { useId, useState } from "react";
import Link from "@/components/RoomLink";
import { Icon } from "@/components/Icon";
import type { HomeMore as HomeMoreAnswer } from "@/lib/domain/home-dock";
import { END_EARLY, END_EARLY_SAYS } from "@/lib/domain/lifecycle-track";
import type { NextAction } from "@/lib/domain/tournament-status";
import { useStatusMoves, type StatusMoveFacts } from "../launch/useStatusMoves";
import { themed } from "../next/NowPress";

/**
 * MORE, AT THE FOOT OF HOME'S CARD (K7 piece H4; block F of the Home design of 27 Dec 2026): the two status moves that are never
 * the day's job. "Reopen tournament" on a finished event, and "End this event early…" while golf remains. They were the status
 * card's; on the new Home that card presses nothing.
 *
 * IT DECIDES NOTHING. Which of the two is offered is the rule's answer (`homeMore`, worked on the server and handed in). Each is
 * pressed with the one path every status move takes (`useStatusMoves`), so ending early asks exactly what completing asks: the
 * round nobody played, the free plan's terms, the confirmation.
 *
 * QUIET: one outlined "More", shut until pressed. Nothing here is ever filled; the one filled press is the Dock's.
 * A MOVE THE MACHINE REFUSES IS WORDS, NEVER A BUTTON THAT REFUSES: its name, the machine's sentence and the way out.
 * WHAT THE SERVER REFUSES AFTER A PRESS IS SAID HERE, beside the item that was pressed (the design's 3.3), never at the top of
 * the page.
 *
 * THE BOXES ARE NOT IN HERE. Home's room is a size container, so a fixed box inside it would be placed against the room: they are
 * mounted where the club's colours are set (`themed`), as the Publish box is. Loaded late, with the Dock (`HomeDockLazy`).
 */
export function HomeMore({ more, facts }: { more: HomeMoreAnswer; facts: StatusMoveFacts }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const moves = useStatusMoves(facts, themed);
  const item = (a: NextAction, says: string, about: string | null) => (
    <li key={says} data-home-more-item={a.kind}>
      {a.enabled ? (
        <button type="button" className="r-second" disabled={moves.pending} onClick={() => moves.press(a)}>
          {says}
        </button>
      ) : (
        <p className="h-more-held" data-home-more-held="">
          <b>{says}</b> <Icon name="warning-circle" /> <span>{a.disabledBecause ?? ""}</span>{" "}
          {a.wayOut && <Link href={a.wayOut.href}>{a.wayOut.says}</Link>}
        </p>
      )}
      {about !== null && <p>{about}</p>}
    </li>
  );
  return (
    <div className="h-more" data-home-more="">
      <button
        type="button"
        className="r-second h-more-press"
        aria-expanded={open}
        aria-controls={id}
        // Named apart from the explanations elsewhere on the page (each a button named "More"), and starting with the words it shows.
        aria-label="More actions"
        onClick={() => setOpen((o) => !o)}
      >
        More <Icon name="caret-down" />
      </button>
      {open && (
        <ul id={id} className="h-more-sheet" aria-label="More actions for this event">
          {more.reopen && item(more.reopen, more.reopen.label, null)}
          {more.early && item(more.early, END_EARLY, END_EARLY_SAYS)}
          {moves.refused !== "" && (
            <li>
              <p className="h-more-held" role="alert" data-home-more-refused="">
                <Icon name="warning-circle" /> <span>{moves.refused}</span>
              </p>
            </li>
          )}
        </ul>
      )}
      {moves.boxes}
    </div>
  );
}
