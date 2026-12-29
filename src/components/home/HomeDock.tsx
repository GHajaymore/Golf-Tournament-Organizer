"use client";
import { useEffect, useRef, type ReactNode } from "react";
import Link from "@/components/RoomLink";
import { Dock, type DockPress } from "@/components/room/Dock";
import { RoomWithNoRows } from "@/components/room/RoomCard";
import type { HomeDock as HomeDockAnswer, HomeDockPress } from "@/lib/domain/home-dock";
import type { NextAction } from "@/lib/domain/tournament-status";
import { useStatusMoves, type StatusMoveFacts } from "../launch/useStatusMoves";
import { takeJobOffAddress } from "@/lib/job-on-arrival";
import { themed, usePublishPress } from "../next/NowPress";
import { useNowFacts } from "../next/now-facts";

/**
 * HOME'S DOCK (K7, H2 step 5): the one filled press on Home, above the tabs on a phone and at the card's foot on a computer.
 *
 * IT DECIDES NOTHING. Which press is filled, which are outlined beside it and what is said in place of a button are the rule's
 * answer (`homeDock`, worked on the server and handed in). This turns that answer into the room kit's own `Dock`, in a room with
 * no rows (`RoomWithNoRows`), and gives the two presses that are not links their hands:
 *
 *   Publish to players   opens the Publish box, mounted by the one piece of code every press calls (`usePublishPress`), from the
 *                        facts the layout handed down (`useNowFacts`). Filled or outlined, refused or not: refused, the box
 *                        opens with the reason first and its way out.
 *   Make results final   the one path every status move takes (`useStatusMoves`, H4): every question asked before a completion
 *                        (a round nobody played, the free plan's terms, the confirmation) is asked as the status card asks it,
 *                        because it is the same function. What the server refuses after the press is said in the Dock's own
 *                        line with its way out under it, over the button that was pressed (the design's 3.2 and 3.3), and the boxes stand where the Publish box does.
 *
 * SENT HERE TO PUBLISH OR TO MAKE THE RESULTS FINAL (`open`: she pressed it on another event's line, `/dashboard?job=publish` or
 * `?job=final`), the Dock presses its own once as it arrives, so the box is the one she would have opened here. Refused, nothing
 * opens: the card says why.
 *
 * NO BOX AROUND THE DOCK: it sticks only inside its parent, so the one wrapper has none (`display: contents`). The Publish box
 * is mounted in the theme's wrapper, never in here. Loaded late (`HomeDockLazy`): today's Home is sent none of this.
 */
export function HomeDock({
  dock,
  open,
  final,
  moves: moveFacts,
}: {
  dock: HomeDockAnswer;
  /** The press she was sent here to make, if any. */
  open: "publish" | "final" | null;
  /** The machine's completion while an Organizer may press it; null otherwise, and then no button that completes is drawn. */
  final: NextAction | null;
  /** What a completion is pressed with: the event, the free plan's terms, who was level for first place. */
  moves: StatusMoveFacts;
}) {
  const facts = useNowFacts();
  const moves = useStatusMoves(moveFacts, themed);
  const { press, box } = usePublishPress(facts?.publish ?? null, facts?.previewMode ?? null);
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current || open === null) return;
    arrived.current = true;
    // Off the address first: gone from it already (she came Back), the job was answered and nothing opens again.
    if (!takeJobOffAddress()) return;
    if (open === "publish" && facts?.publish?.enabled) press();
    if (open === "final" && final && [dock.filled, ...dock.second].some((p) => p?.kind === "final")) moves.press(final);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, []);
  // A press with no hands is not drawn: Publish with no box handed down (the layout hands it to an Organizer only), a completion
  // the machine is not offering.
  const drawn = (p: HomeDockPress) => (p.kind === "publish" ? !!facts?.publish : p.kind !== "final" || !!final);
  const pressFinal = () => {
    if (final) moves.press(final);
  };
  const onPress = (p: HomeDockPress) => (p.kind === "publish" ? press : pressFinal);
  /** The yes to a round nobody played shuts its box as it is pressed: until the club answers, this button is what says so, and takes no second press. */
  const atWork = (p: HomeDockPress) => (p.kind === "final" && moves.pending ? "Completing…" : null);

  const filled: DockPress | null =
    dock.filled && drawn(dock.filled) ? (dock.filled.kind === "link" ? { label: dock.filled.says, href: dock.filled.href } : { label: dock.filled.says, busy: atWork(dock.filled), onPress: onPress(dock.filled) }) : null;
  const second: ReactNode[] = dock.second.filter(drawn).map((p) => {
    const busy = atWork(p);
    return p.kind === "link" ? (
      <Link key={p.says} className="r-second" href={p.href}>
        {p.says}
      </Link>
    ) : (
      <button key={p.says} type="button" className="r-second" data-home-second={p.kind} aria-disabled={busy ? true : undefined} aria-busy={busy ? true : undefined} onClick={busy ? undefined : onPress(p)}>
        {busy ?? p.says}
      </button>
    );
  });
  const publishes = [dock.filled, ...dock.second].some((p) => p?.kind === "publish" && drawn(p));
  return (
    <div style={{ display: "contents" }} data-home-dock="" {...(publishes ? { "data-now-press": "", "data-act": "publish" } : {})}>
      <RoomWithNoRows>
        <Dock line={dock.line !== null ? { says: dock.line } : null} press={filled} second={second.length > 0 ? second : null} refused={moves.refused || null} refusedWayOut={moves.wayOut} />
      </RoomWithNoRows>
      {box}
      {moves.boxes}
    </div>
  );
}
