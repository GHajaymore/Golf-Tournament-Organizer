"use client";
import { useState, useTransition } from "react";
import { recordWinnerWithoutAMatch, takeBackWinnerWithoutAMatch } from "@/app/actions/knockout-results";
import { bringIntoView } from "@/lib/bring-into-view";
import {
  loneFlightWords,
  loneHasLeftWords,
  recordNote,
  recordPress,
  takeBackNote,
  takeBackPress,
  wonWithoutAMatch,
  type LoneChoices,
  type LoneFlight,
} from "@/lib/domain/flight-of-one";
import { inWords } from "@/lib/press-in-words";
import { ConfirmButton } from "./ConfirmButton";
import { useLastAnswer } from "./ReportAnswered";

/**
 * A FLIGHT THAT HOLDS ONE PLAYER, TOLD TO THE STAFF WITH ITS PRESS (ruling of 24 Dec 2026): on the flights panel, and on the Bracket
 * itself in Two flights by number, which has no panel. She has no match, and the app never makes her the winner: the committee
 * records her, or takes that back. Every sentence is `flight-of-one.ts`'s, and what may be done is the server's to refuse.
 */
export function LoneFlightNote({ lone, choices, finished }: { lone: LoneFlight; choices: LoneChoices; finished: boolean }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [drawSaid, setDrawSaid] = useState("");
  const last = useLastAnswer();
  const { flight, player } = lone;
  const run = (press: (key: string, playerId: string) => Promise<{ ok: boolean; error?: string; draw?: string }>, not: string) => {
    setError("");
    startTransition(async () => {
      const res = await inWords(() => press(lone.key, lone.playerId), { not, nothingTyped: true });
      last.answered("");
      if (!res.ok) setError(res.error ?? "Couldn't save that.");
      else if (res.draw) setDrawSaid(res.draw);
    });
  };
  // Once it is over there is nothing to choose: the report says who won the flight, or that nobody is recorded.
  if (finished && !lone.recorded && !lone.left) return null;
  const said = lone.left ? loneHasLeftWords(flight, player) : lone.recorded ? wonWithoutAMatch(flight, player) : loneFlightWords(flight, player, choices);
  return (
    <div data-flight-of-one="" style={{ display: "grid", gap: 8, minWidth: 0, marginBottom: 12 }}>
      <p role="note" style={{ fontSize: 14, lineHeight: 1.5, margin: 0, maxWidth: "62ch", overflowWrap: "anywhere" }}>
        {said}
      </p>
      {!finished && (lone.recorded || !lone.left) && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", minWidth: 0 }}>
          {lone.recorded ? (
            <ConfirmButton
              key="take-back"
              onConfirm={() => run(takeBackWinnerWithoutAMatch, "Not taken back")}
              label={takeBackPress(player)}
              title={takeBackPress(player)}
              confirmLabel={takeBackPress(player)}
              icon="arrows-clockwise"
              note={takeBackNote(flight)}
              saysAName
              className="btn btn-secondary"
              disabled={pending}
            />
          ) : (
            <ConfirmButton
              key="record"
              onConfirm={() => run(recordWinnerWithoutAMatch, "Not recorded")}
              label={recordPress(player)}
              title={recordPress(player)}
              confirmLabel={recordPress(player)}
              icon="trophy"
              note={recordNote(flight, player)}
              saysAName
              className="btn btn-secondary"
              disabled={pending}
            />
          )}
        </div>
      )}
      {drawSaid && (
        <p role="status" data-draw-said="" style={{ margin: 0, fontSize: 14, lineHeight: 1.5, overflowWrap: "anywhere" }} ref={bringIntoView}>
          {drawSaid}
        </p>
      )}
      {error && (
        <p className="form-error" role="alert" style={{ margin: 0 }} ref={bringIntoView}>
          {error}
        </p>
      )}
    </div>
  );
}
