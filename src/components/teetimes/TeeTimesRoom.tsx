"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { MessagesDock as RoomDock, type DockWork } from "../messages-dock";
import { usePublishPress } from "../next/NowPress";
import { useNowFacts } from "../next/now-facts";
import { Dock, type DockLine, type DockPress } from "../room/Dock";
import { RoomCard } from "../room/RoomCard";
import "../card/card.css";
import "../room/room.css";
import "./tee-times.css";

/**
 * TEE TIMES & DRAW IN THE NEW LOOK (S5; behind the room's switch): one card and one Dock. The groups inside are today's own
 * (`FoursomeMaker`), which hands its press up (`messages-dock.ts`): what is on the screen and not saved, or saved and not shown.
 * With nothing of its own waiting, the Dock holds the event's next press, as on Home.
 */
export function TeeTimesRoom({ round, state, next, children }: {
  /** "Round 1": the small caps of the band, and the round the Publish press names. */
  round: string;
  /** The saved sheet's state word, until the groups on the screen say another. */
  state: string;
  /** The event's next press. Null where nobody here may press anything: a lapsed club's event opens and reads. */
  next: { line: DockLine | null; press: DockPress | null } | null;
  children: ReactNode;
}) {
  const [work, hand] = useState<DockWork>({});
  const facts = useNowFacts();
  const { press, box } = usePublishPress(facts?.publish ?? null, facts?.previewMode ?? null);
  // One press for the whole visit, so what is inside is not drawn again each time this is.
  const latest = useRef(press);
  useEffect(() => {
    latest.current = press;
  });
  const offered = Boolean(facts?.publish);
  const dock = useMemo(() => ({ hand, archived: next === null, round, publish: offered ? () => latest.current() : null }), [next === null, round, offered]); // eslint-disable-line react-hooks/exhaustive-deps -- only whether there is a Dock
  const own = Boolean(work.line || work.press);
  return (
    // As wide as the Dock, which runs to the edge of a phone past the card.
    <div data-tee-times-room="" style={{ margin: "0 -14px", padding: "0 14px" }}>
      <RoomDock.Provider value={dock}>
        <RoomCard
          kicker={round}
          title="Tee times & draw"
          state={work.state ?? state}
          saves={{}}
          dock={
            next && (
              <div style={{ display: "contents" }} {...(work.publishes ? { "data-now-press": "", "data-act": "publish" } : {})}>
                <Dock line={(own ? work.line : next.line) ?? null} press={(own ? work.press : next.press) ?? null} second={work.second} />
              </div>
            )
          }
        >
          <div className="r-tee">{children}</div>
        </RoomCard>
      </RoomDock.Provider>
      {box}
    </div>
  );
}
