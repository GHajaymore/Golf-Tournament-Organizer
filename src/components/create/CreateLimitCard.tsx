"use client";
import { useTransition, type CSSProperties } from "react";
import { enterTournament } from "@/app/actions/auth";
import { limitFace, type CreateLimit } from "@/lib/domain/create-rows";
import { RoomCard } from "../room/RoomCard";
import { RoomState } from "../room/RoomState";
import { SetupRow } from "../room/SetupRow";

/**
 * THE PLAN'S ONE-EVENT LIMIT, SAID BEFORE ANY BOX (RD-06; RD-01 section 4): "One event at a time" over what is running and where
 * the plans are, the way to the event in the way, and what does not count. A knockout or a league runs over weeks and is never
 * refused by this limit (ruling 6, 14 Dec 2026), so the create stays open under this card for those two alone (`longOptions`).
 * The server's own refusal (`createWithinLimit`, in `createTournament`) stays as the second lock.
 *
 * It has no dock: the one filled button of the page is the create's, below.
 */
export function CreateLimitCard({ limit, level = 1 }: { limit: CreateLimit; level?: 1 | 2 }) {
  const face = limitFace(limit);
  const [pending, startTransition] = useTransition();
  const none = { mark: null, dflt: null, asks: false, editor: null, onUseStandard: null } as const;
  return (
    // --r-above: a room fills a phone so its dock is at the thumb (`room.css`). This one has no dock and the create is under it.
    <div data-create-limit="" style={{ "--r-above": "100dvh", marginBottom: 18 } as CSSProperties}>
      <RoomCard kicker={face.kicker} title={face.title} level={level} state={null} saves={{}}>
        <SetupRow id="running" label={face.running.label} value={face.running.answer} detail={face.running.detail} {...none} />
        <SetupRow id="plans" label={face.plans.label} value={face.plans.answer} {...none} press={{ word: face.plans.press, href: face.plans.href }} />
        <div className="cr-way">
          <RoomState
            kind="empty"
            says={face.line}
            wayOut={{
              says: pending ? "Opening…" : face.button,
              // Opens the event as its own link in the events list does: the one door that checks the person may.
              onPress: () => {
                if (!pending) startTransition(async () => void (await enterTournament(limit.running.id)));
              },
            }}
          />
        </div>
        <p className="cr-below">{face.below}</p>
      </RoomCard>
    </div>
  );
}
