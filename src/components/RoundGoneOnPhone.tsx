"use client";
import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { holeNumber } from "@/lib/domain/hole-number";
import {
  GONE_ROUND_PREFIX,
  ROUND_GONE_EVENT,
  ROUND_DELETED_HEADING,
  ROUND_DELETED_LINE,
  ownsTheRound,
  readGoneRound,
  type GoneRound,
} from "@/lib/domain/round-gone";

/** Every deleted round this phone still holds scores for. */
function goneOnThisPhone(): GoneRound[] {
  const found: GoneRound[] = [];
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key?.startsWith(GONE_ROUND_PREFIX)) continue;
      const round = readGoneRound(window.localStorage.getItem(key));
      if (round) found.push(round);
    }
  } catch {
    /* a store that cannot be read holds nothing for us */
  }
  return found;
}

/** Done: every copy this phone holds of the round, the kept card and the queue's included, is forgotten. */
function forgetTheRound(stageId: string) {
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key && ownsTheRound(key, stageId)) keys.push(key);
    }
    for (const key of keys) window.localStorage.removeItem(key);
  } catch {
    /* nothing to take off a store that cannot be reached */
  }
}

/**
 * A ROUND THE SWEEP DELETED BEFORE THIS PHONE'S SCORE ARRIVED (Golf Product Lead, 22 Dec 2026, question 3).
 *
 * The club keeps nothing and does not bring the round back; the PHONE keeps the scores, and this says so, finally, with
 * what was typed still shown, until Done. Drawn from the phone's own store, not from the server (the round is gone
 * there), so it is the same card after a reload, on whichever screen the person lands: the round's own screen sends
 * them on once the round is gone. No retry and no "Saved": nothing will ever take these scores.
 */
export function RoundGoneOnPhone() {
  const [rounds, setRounds] = useState<GoneRound[]>([]);
  useEffect(() => {
    const look = () => setRounds(goneOnThisPhone());
    look();
    window.addEventListener(ROUND_GONE_EVENT, look);
    window.addEventListener("storage", look);
    return () => {
      window.removeEventListener(ROUND_GONE_EVENT, look);
      window.removeEventListener("storage", look);
    };
  }, []);
  if (rounds.length === 0) return null;
  return (
    <>
      {rounds.map((round) => (
        <section
          key={round.stageId}
          className="card elev-sm"
          aria-labelledby={`gone-${round.stageId}`}
          data-round-gone=""
          style={{ marginBottom: 16, borderColor: "var(--color-danger)" }}
        >
          <h2 id={`gone-${round.stageId}`} style={{ fontSize: 17, margin: 0 }}>
            <Icon name="warning-circle" style={{ color: "var(--color-danger)" }} /> {ROUND_DELETED_HEADING}
          </h2>
          <p style={{ fontSize: 14, lineHeight: 1.5, margin: "6px 0 10px" }}>{ROUND_DELETED_LINE}</p>
          {round.players.map((p, n) => {
            const holes = p.scores.map((score, i) => ({ score, i })).filter((h) => h.score !== null);
            if (holes.length === 0) return null;
            return (
              <div key={n} style={{ marginBottom: 8, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 14 }}>{p.name}</div>
                <div className="sc-tiles" style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
                  {holes.map(({ score, i }) => {
                    const holeNo = holeNumber(i, round.firstHole);
                    const par = round.pars[i];
                    return (
                      // The pad's own tile, read-only: what this phone holds for the hole, said as the pad says it.
                      <button
                        key={i}
                        type="button"
                        className="sc-tile"
                        disabled
                        aria-label={`${p.name}, hole ${holeNo}${par ? `, par ${par}` : ""}: ${score}`}
                      >
                        <span style={{ fontSize: 13 }}>{holeNo}</span> <strong>{score}</strong>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              forgetTheRound(round.stageId);
              setRounds(goneOnThisPhone());
            }}
          >
            Done
          </button>
        </section>
      ))}
    </>
  );
}
