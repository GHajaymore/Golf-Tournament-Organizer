"use client";

import { useState, useTransition } from "react";
import { markAbsentPair } from "@/app/actions/league";
import { ScopeLockMark } from "@/components/ScopeLockBanner";
import { useCaughtUp } from "@/components/useAction";
import { useSecondTap } from "@/components/useSecondTap";
import { bringIntoView } from "@/lib/bring-into-view";
import { BOTH_ABSENT, BOTH_DID_NOT, DID_NOT_TURN_UP, PUT_IT_BACK } from "@/lib/domain/absent-pair";

/**
 * A PAIR DID NOT TURN UP, said on its match by whoever is running the night (ruling 7, 14 Dec 2026).
 *
 * Two presses: that somebody is missing, then who. What it costs them is the league's setting, not a question here. Said
 * by mistake, or they walk on to the tee after all, and the match is put back. A match already started is refused by the
 * server in words, under the button that was pressed.
 */
export function AbsentPair({
  matchId,
  pairs,
  recorded,
  locked,
}: {
  matchId: string;
  /** The two pairs of the match, in the order the meeting prints them. */
  pairs: readonly [{ id: string; name: string }, { id: string; name: string }];
  /** Somebody is already recorded as not turning up: the press offered is the way back. */
  recorded: boolean;
  /** The tournament is completed (the sides' lock read completion-only): shut and marked, as the rest of the league is. */
  locked: boolean;
}) {
  const caughtUp = useCaughtUp();
  const [asking, setAsking] = useState(false);
  // A double tap must not say who was missing, nor put back what it has just said.
  const unread = useSecondTap([String(asking), String(recorded)]);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  /** Which match a button is on, for somebody who hears the card rather than sees it. */
  const match = `${pairs[0].name} v ${pairs[1].name}`;
  const say = (absent: string) =>
    startTransition(async () => {
      setError("");
      const res = caughtUp(await markAbsentPair(matchId, absent));
      if (res.ok) setAsking(false);
      else setError(res.error);
    });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        {locked && <ScopeLockMark />}
        {recorded ? (
          <button type="button" className="btn btn-ghost" aria-label={`${PUT_IT_BACK}: ${match}`} disabled={pending || locked} {...unread} onClick={() => say("")}>
            {PUT_IT_BACK}
          </button>
        ) : !asking ? (
          <button
            type="button"
            className="btn btn-ghost"
            aria-label={`${DID_NOT_TURN_UP}: ${match}`}
            disabled={locked}
            onClick={() => setAsking(true)}
          >
            {DID_NOT_TURN_UP}
          </button>
        ) : (
          <>
            <span className="text-muted" style={{ fontSize: 13 }}>
              Who did not turn up?
            </span>
            {[...pairs.map((p) => [p.id, p.name] as const), [BOTH_ABSENT, BOTH_DID_NOT] as const].map(([id, label]) => (
              <button key={id} type="button" className="btn btn-secondary" disabled={pending || locked} {...unread} onClick={() => say(id)}>
                {label}
              </button>
            ))}
            <button
              type="button"
              className="btn btn-ghost"
              disabled={pending}
              onClick={() => {
                setAsking(false);
                setError("");
              }}
            >
              Cancel
            </button>
          </>
        )}
      </div>
      {error && (
        <p role="alert" ref={bringIntoView} style={{ margin: 0, fontSize: 13, color: "var(--color-danger)" }}>
          {error}
        </p>
      )}
    </div>
  );
}
