"use client";
import { useEffect, useId, useState, useTransition } from "react";
import type { ReactNode } from "react";
import { usePendingCard } from "./usePendingCard";
import { recoveredMatchCard, RECOVERED_MATCH_SUPERSEDED } from "@/lib/domain/pending-card";
import type { HoleResult } from "@/lib/domain/types";
import { countedHoles, marginRefusal, matchIsOverAfter, matchStandingText, resolveMatch, storedMatchStart } from "@/lib/domain/match";
import { holesSkipped } from "@/lib/domain/next-hole";
import { holeNumber } from "@/lib/domain/hole-number";
import { Icon } from "./Icon";
import { HoleResultCard } from "./HoleResultCard";
import { firstName } from "@/lib/format";
import { matchSideLabels, sideMarks, wonBy } from "@/lib/domain/match-sides";
import type { KeptMatch } from "@/lib/services/match-card";
import { NassauNinesField } from "./NassauNinesField";
import { NO_NINES, RESULT_ONLY_NO_CARD, ninesRefusal, savedWithNinesWords, type ResultOnly } from "@/lib/domain/result-only";

/** A save's answer: its refusal in words, and the holes the row holds after it (A-relative) — the read-back. */
type Saved = { ok: boolean; error?: string; holes?: HoleResult[] };

export interface MatchKeeperProps {
  match: KeptMatch;
  /** How many holes THIS ROUND is played over — see `PlayClient`'s `holes`. */
  holes?: number;
  pars?: number[];
  yards?: number[];
  strokeIndex?: number[];
  /** The club card's own stroke index for these holes, to print in place of the 1–9 ranking on a nine. */
  cardStrokeIndex?: number[];
  /** The course's number for the card's first hole — 10 on a back nine. */
  firstHole?: number;
  /** A net match's shots per hole, side A's and side B's. */
  matchShots?: { a: number[]; b: number[] } | null;
  /** The tournament takes the whole round at the end. */
  submitWhole?: boolean;
  /** The round, for keeping the holes on the phone while they are sent. */
  stageId?: string;
  roundLabel?: string;
  eventName?: string;
  /** The holder's other matches in this round, as links. */
  otherMatches?: { href: string; label: string }[];
  /** Saves the holes, A-relative. Returns its refusal in words rather than throwing. */
  saveHoles: (matchId: string, holes: Array<"A" | "B" | "H" | null>) => Promise<Saved>;
  /** Saves a finished match phoned in as a result ("3&2"), with the Nassau's nines where it asks them (QS2). */
  saveResult: (matchId: string, winner: "A" | "B" | "H", margin: string, nines?: ResultOnly | null) => Promise<Saved>;
  /** What the "Match over" box offers next — another round's code, or the way back to Today. */
  next?: ReactNode;
  /** Under the card: who is keeping it, and how to leave. */
  footer?: ReactNode;
}

/**
 * ONE MATCH, KEPT HOLE BY HOLE: who won each hole, one at a time (2026-10-18).
 *
 * This is the card a round-code holder keeps their match on, lifted out of
 * `PlayClient` unchanged so the player app can draw the very same one. At the
 * first real cup it was praised for being simple, and Ajay asked for it in the
 * player app too: "keep it in player app … it was very simple today and I want
 * to keep it that way". One card, so the two cannot drift; each page says how
 * it saves (`saveHoles`, `saveResult`) and what comes after (`next`).
 *
 * Side A is the match's A side in draw order, whoever holds the phone
 * (`matchCardFor`), and every answer names who won the hole — "Oaks won",
 * "Sam & Alex won" — never "Us" or "Me" (`matchSideLabels`). The card
 * never turns round, so what is tapped is what is stored: no flip on the way
 * in or out.
 */
export function MatchKeeper(props: MatchKeeperProps) {
  const m = props.match;
  const fid = useId();
  // The round's own answer first. The card's length is a fallback for a caller
  // that has not been taught to send one, and 18 the last resort — but neither
  // of those is what decides how many holes a round is.
  const holeCount = props.holes || props.pars?.length || m.holes.length || 18;

  /**
   * A MATCH THAT CAME IN AS A FINAL RESULT HAS NO CARD (QS2). Its stored holes
   * are the result written out — sixteen halves and two wins for "2 UP" — so
   * the hole-by-hole card starts BLANK and says so, rather than drawing holes
   * nobody played for a scorer to tap on from. The form opens on the result.
   * Written out from the 1st, so it is read from the 1st whatever tee they went off.
   */
  const phoned = m.resultOnly ?? null;
  const stored = phoned ? resolveMatch(m.holes ?? [], 1) : null;
  /**
   * BUT THE RESULT IS STILL READ BACK. A Final result is a full and proper
   * result of the match (Rule 3.2a), so the card opened again says it is
   * over, in golf's words ("Match over: Wren 3&2"), where the player lands —
   * on the result form. Blanking the card took that line away with the holes:
   * a player who reopened their phoned-in match was shown the form again with
   * nothing to say it had been recorded (round-code-certify-and-result.spec).
   * Asked of the match as the SERVER holds it, each render, so a save that
   * lands is read back as soon as the page has it.
   */
  const storedCard = Array.from({ length: m.holes?.length || holeCount }, (_, i) => m.holes?.[i] ?? null);
  const phonedOver = phoned !== null && matchIsOverAfter(storedCard, storedCard.length, 1);
  // Local copy of the hole results, A-relative as stored.
  const [holes, setHoles] = useState<HoleResult[]>(phoned ? [] : m.holes ?? []);
  // Where the holes on the screen are read from: the hole this group went off, as every board reads the saved match.
  const readFrom = storedMatchStart(Array.from({ length: holeCount }, (_, i) => holes[i] ?? null), m.startHole ?? 1);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  // Two ways a finished match arrives: tapped hole by hole as it was played,
  // or phoned in from the green as "3&2". Both write the same record.
  const [entryMode, setEntryMode] = useState<"holes" | "result">(phoned ? "result" : "holes");
  const [resultWinner, setResultWinner] = useState<"A" | "H" | "B">(stored?.winner ?? "A");
  // The Final result's own "saved", apart from the hole-by-hole one: sharing it
  // read "Saved" on a result nobody had sent.
  const [resultSaved, setResultSaved] = useState(false);
  const [resultMargin, setResultMargin] = useState(stored && stored.resultText !== "AS" ? stored.resultText : "");
  // Who won each nine, where a Nassau reads this match: nothing chosen to
  // start, or what was given last time ("Add the nines" opens here).
  const [nines, setNines] = useState<ResultOnly>(phoned ?? NO_NINES);
  const [savedNote, setSavedNote] = useState("");

  /**
   * "SAVES AS YOU GO" (2026-09-19): each change is written to the phone FIRST,
   * then sent a moment later, retried when signal returns, and a refusal is
   * reported as a refusal rather than retried for ever — the queue the
   * signed-in stroke card uses too. Keyed by the match, so a phone keeping two
   * matches never mixes their copies.
   */
  // The match as the server held it when this card was drawn: every hole on it is "Sent".
  const [drawn] = useState<HoleResult[]>(() => Array.from({ length: holeCount }, (_, i) => m.holes?.[i] ?? null));
  const matchQueue = usePendingCard<HoleResult[]>({
    stageId: props.stageId ?? "play",
    // "match-a:", not the "match:" the card used while it turned round for a
    // holder on side B: a copy left on a phone under the old key holds that
    // holder's side first, and sending it now would give every hole on it to
    // the other side. Under a new key it is simply never picked up.
    playerId: `match-a:${m.id}`,
    drawnFrom: drawn,
    cells: (v) => Array.from({ length: holeCount }, (_, i) => v[i] ?? null),
    enabled: true,
    // Held until the MATCH is decided, not until every cell is filled: a match
    // won 5&4 is over with four holes nobody plays (Rule 3.2a(3)). Asked of the
    // round's length, since a short list would read as fewer holes left.
    holding: !!props.submitWhole && !matchIsOverAfter(holes, holeCount, readFrom),
    send: async (value) => {
      // What was tapped is what is stored: the card and the row are both A-relative.
      const res = await props.saveHoles(m.id, value as Array<"A" | "B" | "H" | null>);
      if (!res.ok) throw new Error(res.error ?? "Couldn't save.");
      // READ BACK: the match as the row now holds it.
      return res.holes ? { serverHolds: [...res.holes] } : "sent";
    },
  });
  /**
   * HOLES LEFT ON THE PHONE LAST TIME ARE TAKEN BACK UP AND SENT — when they
   * are holes the server does not have. A copy is also left when a save
   * LANDED and its answer did not (the page was left, the signal went), and by
   * the time this card is drawn again the committee may have corrected the
   * match: sending that copy whole put their 5&4 back to the phone's one hole
   * (2026-11-09, `stale-match-save.spec.ts`). So it is compared with the card
   * as drawn first (`recoveredMatchCard`): sent only when it adds holes and
   * changes none the server has; forgotten when the server already has all of
   * it; forgotten and SAID when the two disagree.
   */
  const { recovered, clearRecovered, push } = matchQueue;
  useEffect(() => {
    if (!recovered) return;
    const fate = recoveredMatchCard(recovered, drawn, holeCount);
    clearRecovered();
    if (fate === "send") {
      setHoles(recovered);
      push(recovered);
    } else if (fate === "conflict") {
      setError(RECOVERED_MATCH_SUPERSEDED);
    }
  }, [recovered, clearRecovered, push, drawn, holeCount]);

  const filled = holes.filter((h) => h !== null).length;

  const setHole = (i: number, value: HoleResult) => {
    const next = [...holes];
    while (next.length < holeCount) next.push(null);
    next[i] = next[i] === value ? null : value;
    setHoles(next);
    // Onto the phone now, to the server a moment later — see matchQueue.
    matchQueue.push(next);
  };

  // Try again THROUGH THE QUEUE, so it is kept, sent, read back and marked like any tap.
  const save = () => {
    setError("");
    matchQueue.push(Array.from({ length: holeCount }, (_, i) => holes[i] ?? null));
  };

  // The nines are asked where a Nassau reads this match, and never of a halve:
  // a halved match's two nines net to nothing whichever way they went.
  const asksNines = !!m.asksNines && resultWinner !== "H";

  const saveResult = () => {
    setError("");
    // A RESULT REPLACES THE CARD. Typed over holes already tapped, it used to
    // overwrite them without a word (the cup's UI review, 2026-10-17).
    const tapped = holes.filter((h) => h !== null).length;
    if (tapped > 0 && !window.confirm(`This replaces the ${tapped} hole${tapped === 1 ? "" : "s"} already entered with the result. Save it?`)) {
      return;
    }
    startTransition(async () => {
      // A-relative like everything stored, and the answers are A, Halved, B as drawn.
      const res = await props.saveResult(m.id, resultWinner, resultMargin, asksNines ? nines : null);
      if (!res.ok) {
        setError(res.error ?? "Couldn't save.");
        return;
      }
      setResultSaved(true);
      // What the Nassau now holds, in the words its line uses (QS2).
      setSavedNote(asksNines ? savedWithNinesWords(nines) : "");
    });
  };

  // Why this result cannot be sent as it stands — the rule the server asks too.
  // "I won" with this box empty used to be stored as a halved match.
  const resultRefusal = marginRefusal(resultWinner, resultMargin, holeCount);

  // Counted up to the closeout only: a hole tapped after the match was decided
  // does not count, and the tally said it did (the cup's UI review).
  const counted = countedHoles(Array.from({ length: holeCount }, (_, i) => holes[i] ?? null), readFrom);
  const aHoles = counted.filter((h) => h === "A").length;
  const bHoles = counted.filter((h) => h === "B").length;
  const halved = counted.filter((h) => h === "H").length;

  /**
   * EVERY ANSWER NAMES WHO WON THE HOLE (2026-10-18). They said "Us" and
   * "Them" on a four-ball, "Me" and the opponent's name in a single — words
   * that mean whoever's name was tapped on the list, and a scorer who taps
   * the wrong name gets a card from the other side. At the first real cup a
   * scorer did exactly that: tapped an opponent's name, then tapped "Us"
   * for his own pair's holes, and the four-ball was recorded the wrong way
   * round, every hole, on a card that looked right to him. The board showed
   * all five four-balls reversed.
   *
   * So the answers carry names, and so do the line saying how the match stands
   * and the tally. Names alone were not enough: the card still turned round to
   * face whichever name was tapped, and a scorer pressed the PLACE their own
   * side's button had been (2026-11-04). Now it never turns, and a cup's
   * answers are its teams — "Oaks won · Halved · Pines won" (`matchSideLabels`).
   */
  const [sideA, sideB] = matchSideLabels(m);
  const marks = sideMarks(sideA, sideB);
  // Three results that cannot all be true are refused where the press is.
  const ninesProblem = asksNines ? ninesRefusal(resultWinner, nines, { a: sideA, b: sideB }) : null;

  return (
    <>
      <div style={{ marginBottom: 14 }}>
        <div className="page-kicker">{props.roundLabel} · {props.eventName}</div>
        <h1 style={{ fontSize: 22, margin: "5px 0 0", fontFamily: "var(--font-heading)" }}>
          {m.aName} <span className="text-muted" style={{ fontSize: 15 }}>vs</span> {m.bName}
        </h1>
        {/* THE OTHER MATCHES THIS HOLDER HAS IN THE ROUND — a round robin
            has several, and only one was ever reachable. */}
        {props.otherMatches && props.otherMatches.length > 0 && (
          <nav aria-label="Your other matches" style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 10 }}>
            <span className="text-muted" style={{ fontSize: 13, alignSelf: "center" }}>
              Your other matches:
            </span>
            {props.otherMatches.map((o) => (
              <a key={o.href} href={o.href} className="btn btn-secondary" style={{ fontSize: 13, minHeight: 44 }}>
                {o.label}
              </a>
            ))}
          </nav>
        )}
        <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 13 }}>
          Tap who won each hole. {props.submitWhole
            ? "Your organizer wants the full round submitted at the end."
            : "Saves as you go."}
        </p>
      </div>

      <div className="seg" style={{ marginBottom: 10 }}>
        <label className="seg-opt">
          <input type="radio" name="playmode" checked={entryMode === "holes"} onChange={() => setEntryMode("holes")} />
          Hole by hole
        </label>
        <label className="seg-opt">
          <input type="radio" name="playmode" checked={entryMode === "result"} onChange={() => setEntryMode("result")} />
          Final result
        </label>
      </div>

      {entryMode === "result" && phonedOver && (
        <div className="card elev-sm" style={{ padding: "10px 12px", display: "flex", flexDirection: "column", gap: 8, marginBottom: 10 }}>
          <p role="status" style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
            Match over: {matchStandingText(resolveMatch(storedCard, 1), sideA, sideB)}. Nothing more to enter.
          </p>
          {props.next}
        </div>
      )}

      {entryMode === "result" && (
        <div className="card elev-sm" style={{ gap: 12 }}>
          <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
            The finished match, straight from the green. This replaces anything tapped hole by hole.
          </p>
          <div className="seg" style={{ width: "100%" }}>
            {(["A", "H", "B"] as const).map((w) => (
              <label key={w} className="seg-opt" style={{ flex: 1, justifyContent: "center" }}>
                <input type="radio" name="playwinner" checked={resultWinner === w} onChange={() => setResultWinner(w)} />
                {w === "A" ? wonBy(sideA) : w === "H" ? "Halved" : wonBy(sideB)}
              </label>
            ))}
          </div>
          {resultWinner !== "H" && (
            <div className="field">
              <label htmlFor={`${fid}-margin`}>By how much</label>
              <input
                id={`${fid}-margin`}
                className="input"
                value={resultMargin}
                onChange={(e) => setResultMargin(e.target.value)}
                placeholder={'e.g. "3&2", "2 UP", "1 UP"'}
                inputMode="text"
              />
            </div>
          )}
          {resultRefusal && (
            <p
              className={resultMargin.trim() ? undefined : "text-muted"}
              style={{ fontSize: 13, margin: 0, color: resultMargin.trim() ? "var(--color-danger)" : undefined }}
            >
              {resultRefusal}
            </p>
          )}
          {asksNines && (
            <NassauNinesField
              aLabel={sideA}
              bLabel={sideB}
              value={nines}
              onChange={(next) => {
                setNines(next);
                setResultSaved(false);
                setSavedNote("");
              }}
              problem={ninesProblem}
            />
          )}
          <button type="button" className="btn btn-primary" disabled={pending || !!resultRefusal || !!ninesProblem} onClick={saveResult}>
            {pending ? "Saving…" : resultSaved ? "Result saved" : "Save result"}
          </button>
          {resultSaved && savedNote && (
            <p role="status" style={{ fontSize: 13, margin: 0 }}>
              {savedNote}
            </p>
          )}
          {error && (
            <p role="alert" style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
              <Icon name="warning-circle" /> {error}
            </p>
          )}
        </div>
      )}

      {entryMode === "holes" && (
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "flex", gap: 14, fontSize: 13 }}>
          <span>{sideA} <b>{aHoles}</b></span>
          <span>Halved <b>{halved}</b></span>
          <span>{sideB} <b>{bHoles}</b></span>
          <span className="text-muted" style={{ marginLeft: "auto" }}>{filled}/{holeCount} holes</span>
        </div>
        {/* WHERE THE MATCH STANDS, in golf's words, and that it is OVER when
            it is (found in the 2026-10-16 rehearsal: a match won 2&1 still
            offered the 18th with nothing to say it was done). Holes tapped
            after the closeout do not count — `resolveMatch` stops at it — so
            the card stays open for correcting an earlier hole. */}
        {(() => {
          const padded = Array.from({ length: holeCount }, (_, i) => holes[i] ?? null);
          const r = resolveMatch(padded, readFrom);
          // A Final result is not a card: said, rather than drawn as holes (QS2).
          if (r.played === 0 && phoned) {
            return (
              <p role="status" style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
                {RESULT_ONLY_NO_CARD} Tap who won each hole to enter the card instead.
              </p>
            );
          }
          if (r.played === 0) return null;
          const text = matchStandingText(r, sideA, sideB);
          // A hole left EMPTY behind ones that have results — a second tap on
          // an answer clears it — is said, so a standing that counts it as
          // still to play is not read as the match (the cup's UI review).
          // Behind in the order they PLAY: off the 10th, the 1st is still to come after the 18th.
          const gaps = holesSkipped(padded, readFrom).map((h) => holeNumber(h - 1, props.firstHole ?? 1));
          if (gaps.length > 0) {
            return (
              <p role="status" style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
                <Icon name="warning-circle" /> No result yet on hole{gaps.length > 1 ? "s" : ""} {gaps.join(", ")}. Tap who won {gaps.length > 1 ? "them" : "it"}.
              </p>
            );
          }
          // The next step is said where the player is looking.
          return r.complete ? (
            <div className="card elev-sm" style={{ padding: "10px 12px", display: "flex", flexDirection: "column", gap: 8 }}>
              <p role="status" style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
                Match over: {text}. Nothing more to enter.
              </p>
              {props.next}
            </div>
          ) : (
            <p style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{text}</p>
          );
        })()}

        {/* ONE HOLE AT A TIME (2026-10-07). This was eighteen tiles of three
            13px buttons about 28px tall under the thumb of somebody walking
            off a green. Side A first, as drawn, whoever holds the phone. */}
        <HoleResultCard
          holes={Array.from({ length: holeCount }, (_, i) => holes[i] ?? null)}
          aName={m.aName}
          bName={m.bName}
          aLabel={wonBy(sideA)}
          bLabel={wonBy(sideB)}
          pars={props.pars ?? []}
          yards={props.yards ?? []}
          strokeIndex={props.strokeIndex ?? []}
          shownStrokeIndex={props.cardStrokeIndex}
          firstHole={props.firstHole ?? 1}
          startHole={m.startHole ?? 1}
          shotsOn={props.matchShots ? (h) => ({ a: props.matchShots?.a[h] ?? 0, b: props.matchShots?.b[h] ?? 0 }) : undefined}
          marks={marks}
          // Where each hole's result is — on this phone, sent, or not sent — from the queue itself.
          sync={matchQueue.holes}
          refusal={matchQueue.refusal}
          noteFor={
            m.sideShots
              ? (h) => {
                  const four = m.sideShots ?? [];
                  // First names, unless two of the four share one.
                  const firsts = four.map((p) => firstName(p.name) || p.name);
                  const called = (i: number) => (firsts.filter((f) => f === firsts[i]).length > 1 ? four[i].name : firsts[i]);
                  const getting = four
                    .map((p, i) => ({ p, i }))
                    .filter(({ p }) => (p.perHole[h] ?? 0) > 0)
                    .map(({ p, i }) => `${called(i)}${(p.perHole[h] ?? 0) > 1 ? ` (${p.perHole[h]})` : ""}`);
                  return getting.length ? `Shots here: ${getting.join(", ")}` : "No shots on this hole";
                }
              : undefined
          }
          onPick={(i, v) => setHole(i, v)}
        />

        {error && (
          <p style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
            <Icon name="warning-circle" /> {error}
          </p>
        )}

        {/* Where the holes are — saved as they are tapped, so there is no
            button to forget. Only a refusal offers one, to try by hand. */}
        <p role="status" style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
          {matchQueue.status.label}
        </p>
        {/* Counted out of the ROUND's holes — render.test pins nine for a nine. */}
        {props.submitWhole && !matchIsOverAfter(holes, holeCount, readFrom) && (
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            Fill in each hole until the match is decided, up to all {holeCount}. The card goes in when it is.
          </p>
        )}
        {matchQueue.status.tone === "warn" && (
          <button type="button" className="btn btn-secondary btn-block" disabled={pending} onClick={save}>
            Try saving again
          </button>
        )}
      </div>
      )}

      {props.footer}
    </>
  );
}
