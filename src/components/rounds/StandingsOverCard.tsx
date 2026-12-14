"use client";
import { useState, useTransition } from "react";
import { setStandingsOver } from "@/app/actions/tournament";
import { StandingsOverPick } from "@/components/rounds/StandingsOverPick";

/**
 * THE SAVED ANSWER, SHOWN AND CHANGED ON ROUNDS (B152-c, QA ruling of 30 Nov 2026): "Overall result", one competition or a
 * season. Drawn by the Rounds page where it changes the result (`standingsOverMatters`: several rounds with Stableford among
 * them, or matches and cards), so the choice made on the add-rounds form (or prefilled from the cadence) is never hidden once it is saved. `locked` is the `rounds` scope's lock:
 * the control is drawn but cannot be pressed, and a press made on a screen drawn before the lock is refused in words here.
 *
 * `someRoundClosed`: changing it re-ranks the board for a closed round, and it says so in words before the press, not after.
 */
export function StandingsOverCard({
  saved,
  mixed,
  seasonOnly,
  locked,
  someRoundClosed,
}: {
  saved: string;
  /** The rounds are matches and cards together (`matchesAndCards`): the answer says which of them decides who wins. */
  mixed: boolean;
  seasonOnly: boolean;
  locked: boolean;
  someRoundClosed: boolean;
}) {
  const [value, setValue] = useState(saved);
  const [refused, setRefused] = useState("");
  const [pending, startTransition] = useTransition();
  return (
    <div className="card elev-sm" style={{ gap: 8 }} data-standings-over={value || "unasked"}>
      <StandingsOverPick
        name="standings-over-saved"
        value={value}
        mixed={mixed}
        seasonOnly={seasonOnly}
        disabled={locked || pending}
        onChange={(v) => {
          setRefused("");
          const before = value;
          setValue(v);
          startTransition(async () => {
            const res = await setStandingsOver(v);
            if (!res.ok) {
              setValue(before);
              setRefused(res.error ?? "That could not be saved.");
            }
          });
        }}
      />
      {someRoundClosed && (
        <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
          A round is finished, so changing this re-ranks the board: a player with no card for it gains or loses an overall place.
        </p>
      )}
      {refused && (
        <p role="alert" style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
          {refused}
        </p>
      )}
    </div>
  );
}
