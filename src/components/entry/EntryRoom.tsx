"use client";
import type { CSSProperties, ReactNode } from "react";
import { CardLook } from "@/components/CardLook";
import { Icon } from "@/components/Icon";
import { ClubBand } from "@/components/card/ClubBand";
import { RuledCard } from "@/components/card/RuledCard";
import { Dock, type DockLine, type DockPress } from "@/components/room/Dock";
import { RoomWithNoRows } from "@/components/room/RoomCard";
import type { LinkOut } from "@/components/room/RoomState";

/**
 * THE CARD SCORES ARE ENTERED ON, IN THE NEW LOOK (S8): whose card it is, large, in the band; what the round is won on; the card itself;
 * and one foot that says whose card it is again, how far it has got, and saves it. The name in the band and the name in the foot are handed
 * in by the one screen that holds the card, so a score, a save and a name can never be of two people.
 *
 * Only what is drawn is here. Its sheet is `check-cards.css`, which the page brings (`entry/lazy.tsx`).
 */
export function EntryRoom({ kicker, title, state, approved, figures, line, press, second = null, refused, refusedWayOut, children }: {
  /** "Round 1 · Stableford". */
  kicker: string;
  /** Whose card: the picker, or the match's two sides. */
  title: ReactNode;
  /** "14 of 18", or "Approved". */
  state: string | null;
  approved: boolean;
  /** What the round is won on. */
  figures: readonly { label: string; value: ReactNode }[];
  line: DockLine | null;
  press: DockPress | null;
  second?: ReactNode;
  /** Why the last press was refused, over the foot's button. */
  refused: string | null;
  refusedWayOut: LinkOut | null;
  children: ReactNode;
}) {
  return (
    <CardLook className="r-room">
      <RuledCard className="r-docked">
        <ClubBand club={kicker} level={2} title={title} right={state && <>{approved && <Icon name="check" weight="bold" />} {state}</>} />
        {figures.length > 0 && (
          <div className="c-facts er-facts" style={{ "--c-cols": figures.length } as CSSProperties}>
            {figures.map((f) => (
              <div key={f.label}>
                <span className="c-lab">{f.label}</span>
                <span className="c-fig">{f.value}</span>
              </div>
            ))}
          </div>
        )}
        <div className="er-body">{children}</div>
      </RuledCard>
      <RoomWithNoRows>
        <Dock line={line} press={press} second={second} refused={refused} refusedWayOut={refusedWayOut} />
      </RoomWithNoRows>
    </CardLook>
  );
}
