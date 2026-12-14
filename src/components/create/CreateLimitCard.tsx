"use client";
import { useTransition, type CSSProperties } from "react";
import { enterTournament } from "@/app/actions/auth";
import { limitFace, type CreateLimit } from "@/lib/domain/create-rows";
import { Dock } from "../room/Dock";
import { RoomCard } from "../room/RoomCard";
import { RoomState } from "../room/RoomState";
import { SetupRow } from "../room/SetupRow";

/**
 * THE PLAN'S ONE-EVENT LIMIT, SAID BEFORE ANY BOX (RD-06; RD-01 section 4): "One event at a time" over what is running and where
 * the plans are, and the way to the event in the way. The server's own refusal (`createWithinLimit`, in `createTournament`) stays as
 * the second lock.
 *
 * On the Par terms that way is the card's one button and there is nothing under it: the terms run no event over weeks, so it names
 * none that could be started (ruling 13, 14 Dec 2026). Where the club may run one, a knockout or a league is never refused by this
 * limit (ruling 6), so the card says so and the create stays open under it for those two alone (`longOptions`); this card then has
 * no dock, because the one filled button of the page is the create's, below.
 */
export function CreateLimitCard({ limit, level = 1 }: { limit: CreateLimit; level?: 1 | 2 }) {
  const face = limitFace(limit);
  const [pending, startTransition] = useTransition();
  const none = { mark: null, dflt: null, asks: false, editor: null, onUseStandard: null } as const;
  // Opens the event as its own link in the events list does: the one door that checks the person may.
  const go = () => startTransition(async () => void (await enterTournament(limit.running.id)));
  const busy = pending ? "Opening…" : null;
  return (
    // --r-above: a room fills a phone so its dock is at the thumb (`room.css`). With the create under it this one has no dock.
    <div data-create-limit="" style={face.below ? ({ "--r-above": "100dvh", marginBottom: 18 } as CSSProperties) : undefined}>
      <RoomCard
        kicker={face.kicker}
        title={face.title}
        level={level}
        state={null}
        saves={{}}
        dock={face.below ? null : <Dock line={{ says: face.line }} press={{ label: face.button, busy, onPress: go }} />}
      >
        <SetupRow id="running" label={face.running.label} value={face.running.answer} detail={face.running.detail} {...none} />
        <SetupRow id="plans" label={face.plans.label} value={face.plans.answer} {...none} press={{ word: face.plans.press, href: face.plans.href }} />
        {face.below && (
          <>
            <div className="cr-way">
              <RoomState kind="empty" says={face.line} wayOut={{ says: busy ?? face.button, onPress: () => { if (!busy) go(); } }} />
            </div>
            <p className="cr-below">{face.below}</p>
          </>
        )}
      </RoomCard>
    </div>
  );
}
