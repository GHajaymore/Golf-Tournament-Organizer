"use client";
import { useEffect, useRef, type ReactNode } from "react";
import Link from "@/components/RoomLink";
import { Dock, type DockPress } from "@/components/room/Dock";
import { RoomWithNoRows } from "@/components/room/RoomCard";
import type { HomeDock as HomeDockAnswer, HomeDockPress } from "@/lib/domain/home-dock";
import { takeJobOffAddress } from "@/lib/job-on-arrival";
import { usePublishPress } from "../next/NowPress";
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
 *   Make results final   the status card's own press, left for it (`final.current`): every question asked before a completion
 *                        is asked as it is today, because it is the same function.
 *
 * SENT HERE TO PUBLISH (`openPublish`: she pressed Publish on another event's line, `/dashboard?job=publish`), the Dock presses its own
 * Publish once as it arrives, so the box is the one she would have opened here. Refused, nothing opens: the card says why.
 *
 * NO BOX AROUND THE DOCK: it sticks only inside its parent, so the one wrapper has none (`display: contents`). The Publish box
 * is mounted in the theme's wrapper, never in here. Loaded late (`HomeDockLazy`): today's Home is sent none of this.
 */
export function HomeDock({ dock, openPublish }: { dock: HomeDockAnswer; openPublish: boolean }) {
  const facts = useNowFacts();
  const { press, box } = usePublishPress(facts?.publish ?? null, facts?.previewMode ?? null);
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current || !openPublish) return;
    arrived.current = true;
    // Off the address first: gone from it already (she came Back), the job was answered and nothing opens again.
    if (!takeJobOffAddress()) return;
    if (facts?.publish?.enabled) press();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, []);
  // A press with no hands is not drawn: Publish with no box handed down (the layout hands it to an Organizer only).
  const drawn = (p: HomeDockPress) => p.kind !== "publish" || !!facts?.publish;
  const onPress = (p: HomeDockPress) => (p.kind === "publish" ? press : () => facts?.final.current?.());

  const filled: DockPress | null =
    dock.filled && drawn(dock.filled) ? (dock.filled.kind === "link" ? { label: dock.filled.says, href: dock.filled.href } : { label: dock.filled.says, onPress: onPress(dock.filled) }) : null;
  const second: ReactNode[] = dock.second.filter(drawn).map((p) =>
    p.kind === "link" ? (
      <Link key={p.says} className="r-second" href={p.href}>
        {p.says}
      </Link>
    ) : (
      <button key={p.says} type="button" className="r-second" data-home-second={p.kind} onClick={onPress(p)}>
        {p.says}
      </button>
    ),
  );
  const publishes = [dock.filled, ...dock.second].some((p) => p?.kind === "publish" && drawn(p));
  return (
    <div style={{ display: "contents" }} data-home-dock="" {...(publishes ? { "data-now-press": "", "data-act": "publish" } : {})}>
      <RoomWithNoRows>
        <Dock line={dock.line !== null ? { says: dock.line } : null} press={filled} second={second.length > 0 ? second : null} />
      </RoomWithNoRows>
      {box}
    </div>
  );
}
