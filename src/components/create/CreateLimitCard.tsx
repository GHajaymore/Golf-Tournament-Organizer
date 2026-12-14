"use client";
import { useTransition } from "react";
import { enterTournament } from "@/app/actions/auth";
import { limitFace, type CreateLimit } from "@/lib/domain/create-rows";
import { Dock } from "../room/Dock";
import { RoomCard } from "../room/RoomCard";
import { SetupRow } from "../room/SetupRow";

/**
 * THE PLAN'S ONE-EVENT LIMIT, SAID BEFORE ANY BOX (RD-06; RD-01 section 4): "One event at a time" over what is running, what does
 * not count against it, and where the plans are. One button: open the event that is in the way. No form is drawn, so nothing is
 * typed and lost. The server's own refusal (`limitRefusal`, in `createTournament`) stays as the second lock for anybody who
 * reaches it another way.
 *
 * "Not counted" is what the gate counts (`runsOverWeeks`): a knockout, or a league that runs over weeks, beside the one event. It
 * does not offer a "Start" for one, because the gate counts the club's running tournaments when a new one is made, of whatever
 * shape, and would refuse it.
 */
export function CreateLimitCard({ limit }: { limit: CreateLimit }) {
  const face = limitFace(limit);
  const [pending, startTransition] = useTransition();
  const none = { mark: null, dflt: null, asks: false, editor: null, onUseStandard: null } as const;
  return (
    <RoomCard
      kicker={face.kicker}
      title={face.title}
      state={null}
      saves={{}}
      dock={
        <Dock
          line={{ says: face.line }}
          press={{
            label: face.button,
            busy: pending ? "Opening…" : null,
            // Opens the event as its own link in the events list does: the one door that checks the person may.
            onPress: () => startTransition(async () => void (await enterTournament(limit.running.id))),
          }}
        />
      }
    >
      <SetupRow id="running" label={face.running.label} value={face.running.answer} detail={face.running.detail} {...none} />
      <SetupRow id="not-counted" label={face.notCounted.label} value={face.notCounted.answer} detail={face.notCounted.detail} {...none} />
      <SetupRow id="plans" label={face.plans.label} value={face.plans.answer} {...none} press={{ word: face.plans.press, href: face.plans.href }} />
    </RoomCard>
  );
}
