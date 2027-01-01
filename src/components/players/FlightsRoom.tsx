"use client";
import { useMemo, useState, type ReactNode } from "react";
import type { FlightsWork } from "../FlightBoard";
import { MessagesDock as RoomDock } from "../messages-dock";
import { Dock, type DockLine, type DockPress } from "../room/Dock";
import { RoomCard } from "../room/RoomCard";
import { RoomNotices, type RoomNotice } from "./RoomNotices";
import "../card/card.css";
import "../room/room.css";
import "../teetimes/tee-times.css";
import "./entries.css";
import "./flights.css";

/**
 * THE FLIGHTS ROOM (page 81; the second tab of Players, behind the Players room's switch): one card and one Dock. The two parts inside
 * are today's own (`GroupingControls`, `FlightBoard`). Each has a hand of its own to the Dock (`messages-dock.ts`): the one that is
 * open or asking has it, and with nothing of theirs waiting it holds the event's next press, as on Home.
 */
export function FlightsRoom({ state, notices, next, rule, board, lock }: {
  /** A draw made by hand: "Draft" or "Confirmed". */
  state: string | null;
  /** What was owed when the page opened. One that comes later is said in the Dock, never over the list. */
  notices: readonly RoomNotice[];
  /** The event's next press. Null where nobody here may press anything: a lapsed club's event opens and reads. */
  next: { line: DockLine | null; press: DockPress | null } | null;
  rule: ReactNode;
  board: ReactNode;
  /** Under the rows: why nothing can be changed, with its way out. */
  lock: ReactNode;
}) {
  const [ruleWork, handRule] = useState<FlightsWork>({});
  const [boardWork, handBoard] = useState<FlightsWork>({});
  // One hand each for the whole visit, so what is inside is not drawn again each time this is.
  const hands = useMemo(() => [handRule, handBoard].map((hand) => ({ hand, archived: false })), []);
  const [openedWith] = useState(() => new Set(notices.map((n) => n.id)));
  const late = notices.find((n) => !openedWith.has(n.id));
  const own = ruleWork.press || ruleWork.line ? ruleWork : boardWork;
  // The event's press beside an outlined one is another act from the same press alone: the second tap of two on "Generate flights" goes nowhere.
  const press = own.press ?? (next?.press ? { ...next.press, act: own.second ? "beside" : "alone" } : null);
  return (
    // As wide as the Dock, which runs to the edge of a phone past the card.
    <div data-flights-room="" style={{ margin: "0 -14px", padding: "0 14px" }}>
      <RoomCard
        kicker="Set up"
        title="Flights"
        state={state}
        saves={ruleWork.save ? { how: ruleWork.save } : {}}
        dock={next && <Dock line={own.line ?? (late ? { says: late.says } : own.press ? null : next.line)} press={press} second={own.second} refused={ruleWork.refused || boardWork.refused || null} />}
      >
        <div className="r-tee fl-room">
          <RoomNotices now={notices} />
          <RoomDock.Provider value={hands[0]}>{rule}</RoomDock.Provider>
          <RoomDock.Provider value={hands[1]}>{board}</RoomDock.Provider>
          {lock}
        </div>
      </RoomCard>
    </div>
  );
}
