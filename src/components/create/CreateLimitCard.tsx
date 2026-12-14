"use client";
import { useTransition } from "react";
import { enterTournament } from "@/app/actions/auth";
import { limitFace, type CreateLimit } from "@/lib/domain/create-rows";
import { Dock } from "../room/Dock";
import { RoomCard } from "../room/RoomCard";
import { SetupRow } from "../room/SetupRow";

/**
 * THE PLAN'S ONE-EVENT LIMIT, SAID BEFORE ANY BOX (RD-06; RD-01 section 4): "One event at a time" over what is running and where
 * the plans are. One button: go to the event that is in the way. No form is drawn, so nothing is typed and lost. The server's own
 * refusal (`limitRefusal`, in `createTournament`) stays as the second lock for anybody who reaches it another way.
 *
 * It names no kind of event that could still be started: at the limit the gate refuses a new one of every shape.
 */
export function CreateLimitCard({ limit, level = 1 }: { limit: CreateLimit; level?: 1 | 2 }) {
  const face = limitFace(limit);
  const [pending, startTransition] = useTransition();
  const none = { mark: null, dflt: null, asks: false, editor: null, onUseStandard: null } as const;
  return (
    <RoomCard
      kicker={face.kicker}
      title={face.title}
      level={level}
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
      <SetupRow id="plans" label={face.plans.label} value={face.plans.answer} {...none} press={{ word: face.plans.press, href: face.plans.href }} />
    </RoomCard>
  );
}
