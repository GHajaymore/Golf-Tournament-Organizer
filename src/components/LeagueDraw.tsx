"use client";

import { useState, useTransition } from "react";
import { drawLeagueWeek } from "@/app/actions/league";
import { Icon } from "@/components/Icon";
import { ScopeLockMark } from "@/components/ScopeLockBanner";
import { useCaughtUp } from "@/components/useAction";
import { bringIntoView } from "@/lib/bring-into-view";
import { sitsOutWords } from "@/lib/domain/league-draw";

/** Said on the question and after the draw (ruling 8: the question is asked of the meeting). */
const SCORED_MEETINGS_STAND = "A meeting with a score, or with a pair recorded as not turning up, keeps its matches.";

/**
 * DRAW THIS WEEK: which clubs meet, and pair against pair.
 *
 * Sits between the team sheets and the meetings because that is the order of
 * the night: captains nominate, the organizer draws, the meetings appear.
 *
 * Replacing a drawn week asks first, like the generic draw does. A meeting with
 * a score keeps its matches and the others are drawn again; the server refuses
 * outright once every meeting has one.
 *
 * AND DRAWING THE PLAY-OFFS OFF A SEASON WITH A HOLE IN IT ASKS TOO
 * (2026-10-13). The two questions are separate and can both be put to one
 * press — a play-off round already drawn, off a season a week short — so what
 * has been agreed to is remembered across them rather than held as one flag.
 */
export function LeagueDraw({ stageId, drawn, locked }: { stageId: string; drawn: number; locked: boolean }) {
  const caughtUp = useCaughtUp();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  /** The question on the screen, if there is one. */
  const [asked, setAsked] = useState<{ kind: "replace"; existing: number; kept: number } | { kind: "short"; missing: number } | null>(null);
  /** What has been said yes to so far in this press. */
  const [agreed, setAgreed] = useState({ replace: false, shortSeason: false });
  const [note, setNote] = useState("");

  const run = (yes: { replace: boolean; shortSeason: boolean }) => {
    setError("");
    setNote("");
    setAgreed(yes);
    startTransition(async () => {
      const res = caughtUp(await drawLeagueWeek(stageId, yes.replace, yes.shortSeason));
      if (!res.ok) {
        if (res.needsConfirm) {
          setAsked(res.missing ? { kind: "short", missing: res.missing } : { kind: "replace", existing: res.existing ?? drawn, kept: res.kept ?? 0 });
        } else {
          setAsked(null);
          setError(res.error);
        }
        return;
      }
      setAsked(null);
      setAgreed({ replace: false, shortSeason: false });
      const parts = [`${res.matches} ${res.matches === 1 ? "four-ball" : "four-balls"} drawn.`];
      if (res.kept) parts.push(SCORED_MEETINGS_STAND);
      if (res.byeClub) parts.push(`${sitsOutWords(res.byeClub)}.`);
      // Where the league says how many pairs a club puts up, a pair with nobody to play wins its match and is named.
      if (res.short) parts.push(...res.short.said);
      const idle = res.unmatched - (res.short?.wins ?? 0);
      if (idle > 0) {
        parts.push(
          `${idle} ${idle === 1 ? "pair has" : "pairs have"} no opponent — the other club put up fewer.`,
        );
      }
      setNote(parts.join(" "));
    });
  };
  const decline = () => {
    setAsked(null);
    setAgreed({ replace: false, shortSeason: false });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 16 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        {locked && <ScopeLockMark />}
        <button
          type="button"
          className="btn btn-primary"
          disabled={pending || locked}
          onClick={() => run({ replace: false, shortSeason: false })}
        >
          <Icon name="shuffle" /> {drawn > 0 ? "Redraw this week" : "Draw this week"}
        </button>
      </div>
      <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.55 }}>
        Clubs meet on a round-robin rotation across the weeks, and pairs play in the order each
        club nominated them — first pair against first pair.
      </p>

      {asked?.kind === "replace" && (
        <div className="card elev-sm" style={{ gap: 8, borderLeft: "3px solid var(--color-accent)" }}>
          <span className="card-title" style={{ fontSize: 14 }}>Replace this week&apos;s draw?</span>
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            {asked.kept > 0 ? (
              <>
                {SCORED_MEETINGS_STAND} Drawing again discards the other {asked.existing === 1 ? "match" : `${asked.existing} matches`} and
                pairs the nominated pairs again.
              </>
            ) : (
              <>
                This week already has {asked.existing} {asked.existing === 1 ? "match" : "matches"}. Drawing again discards
                them and pairs the nominated pairs again.
              </>
            )}
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-primary" disabled={pending} onClick={() => run({ ...agreed, replace: true })}>
              Replace them
            </button>
            <button type="button" className="btn btn-secondary" onClick={decline}>
              Keep them
            </button>
          </div>
        </div>
      )}

      {asked?.kind === "short" && (
        <div className="card elev-sm" style={{ gap: 8, borderLeft: "3px solid var(--color-accent)" }}>
          <span className="card-title" style={{ fontSize: 14 }}>Draw the play-offs before the season is finished?</span>
          <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.55 }}>
            {asked.missing === 1
              ? "One season meeting was never played"
              : `${asked.missing} season meetings were never played`}{" "}
            — a week that was not drawn, or a club that put up no pair. The play-offs would be seeded
            from the table as it stands today.
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-primary" disabled={pending} onClick={() => run({ ...agreed, shortSeason: true })}>
              Draw the play-offs
            </button>
            <button type="button" className="btn btn-secondary" onClick={decline}>
              Not yet
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" ref={bringIntoView} style={{ margin: 0, fontSize: 13, color: "var(--color-danger)" }}>
          {error}
        </p>
      )}
      {note && (
        <p className="text-muted" style={{ margin: 0, fontSize: 13 }}>
          {note}
        </p>
      )}
    </div>
  );
}
