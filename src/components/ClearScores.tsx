"use client";
import { useState, useTransition } from "react";
import { clearRoundScores } from "@/app/actions/tournament";
import {
  CLEAR_SCORES_EXPLAINED,
  clearedWords,
  keptWords,
  paymentsLine,
  playoffsLine,
  resultsUnderLine,
  selectionLines,
  sideCardsLine,
  type ClearSide,
  type ClearTeamMatch,
} from "@/lib/domain/clear-scores";
import { CorrectionButton } from "./CommitteeCorrection";
import { Icon } from "./Icon";
import { inWords } from "@/lib/press-in-words";
import { useCaughtUp } from "./useAction";
import { useSecondTap } from "./useSecondTap";

/**
 * Clear a round's scores — a selection, or all of them.
 *
 * Deliberately not a row of delete buttons. Wiping scores is the one action
 * on this screen with no undo, and the thing that makes it safe is not a
 * confirmation dialog — people dismiss those — but saying precisely what is
 * about to go and what is not.
 *
 * What survives is the part organizers actually fear losing: entries,
 * flights, sides, pairings and tee times. A round can be re-scored from scratch
 * without rebuilding the draw, and the panel says so before anyone commits.
 *
 * On a team round (N4, 11 Dec 2026) the confirm also says what goes beyond the
 * ticked names: how many side cards a whole round holds, and which side's one
 * card or which match a ticked player takes with him (`domain/clear-scores.ts`,
 * the words the server refuses in too).
 *
 * The press names the scores the screen was opened with (`scoresShown`, 19 Dec 2026), and the server takes no other: one saved
 * since, here or on another phone, stays. The cards on an open page do not change with it, so the way on is the page opened again,
 * with the score on it: the panel says so and has the button.
 */
export function ClearScores({
  stageId,
  roundLabel,
  players,
  scoresShown,
  onClose,
  locked = false,
  sideCards = 0,
  playerCards = 0,
  playoffs = 0,
  committeeDecisions = 0,
  payments = 0,
  sides = [],
  matches = [],
  inSides,
  resultsUnder,
}: {
  stageId: string;
  roundLabel: string;
  players: Array<{ id: string; name: string }>;
  /** The marks of this round's scores as the screen's cards show them: as it was OPENED, never a later redraw's (`scoresShownByRound`). */
  scoresShown: readonly string[];
  /** Setup is locked, which `clearRoundScores` refuses. */
  locked?: boolean;
  /** Closes the panel; the entry screen owns whether it is shown. */
  onClose?: () => void;
  /** The round's side cards and players' cards: said above the whole-round confirm when there are side cards. */
  sideCards?: number;
  playerCards?: number;
  /** League play-off results settled on the round's scores, which go, and committee decisions that overturned one, which stay. */
  playoffs?: number;
  committeeDecisions?: number;
  /** Payments already recorded on the tournament: a clear leaves them, and the confirm says so when there are some. */
  payments?: number;
  /** A team round's sides and matches: what a ticked player's side takes with him. */
  sides?: ClearSide[];
  matches?: ClearTeamMatch[];
  /** The round is played in sides: a player's own card in it is on no screen, and the confirm says it. */
  inSides: boolean;
  /** For each match holding a result entered before the scores now on it, the players whose tick clears that match (`resultsUnderLine`). */
  resultsUnder: readonly (readonly string[])[];
}) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const unread = useSecondTap(String(confirming));
  // As they stood when the question was asked.
  const [askedOver, setAskedOver] = useState<readonly string[]>([]);
  // What went (cards, and league play-off results apart) and the committee decisions kept, as the server counted them.
  const [done, setDone] = useState<{ cards: number; playoffs: number; kept: number } | null>(null);
  const [error, setError] = useState("");
  // The club holds a score this page does not show. Pressing again here would be refused again.
  const [outOfDate, setOutOfDate] = useState(false);
  const [pending, startTransition] = useTransition();
  const caughtUp = useCaughtUp();

  const all = picked.size === 0;
  const nameOf = (id: string) => players.find((p) => p.id === id)?.name ?? "this player";
  // What the confirm says beyond the names ticked: a whole round's side cards and league play-off results, or
  // a selection's sides and matches (a selection leaves a play-off result alone). Either way, a result kept under scores.
  const under = all ? resultsUnder : resultsUnder.filter((ids) => ids.some((id) => picked.has(id)));
  const goesToo = (all
    ? [sideCardsLine(sideCards, playerCards, inSides), playoffsLine(playoffs, committeeDecisions)].filter((l): l is string => l !== null)
    : selectionLines([...picked], nameOf, sides, matches)
  ).concat(resultsUnderLine(under.length) ?? [], paymentsLine(payments) ?? []);
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /** A page load, at this round: the cards keep what they were opened with through anything less. Typing not saved is kept (`useKeptTyping`). */
  const openAgain = () => {
    const url = new URL(window.location.href);
    url.searchParams.set("round", stageId);
    url.hash = "";
    window.location.assign(url.toString());
  };

  const run = () => {
    setError("");
    setOutOfDate(false);
    startTransition(async () => {
      const res = await inWords(async () => caughtUp(await clearRoundScores(stageId, [...picked], askedOver)), { not: "Not cleared", nothingTyped: true });
      if (!res.ok) {
        setError(res.error ?? "Couldn't clear those scores.");
        // Changed since, or perhaps cleared already: either way the question is asked again, over what is there now.
        if ("failed" in res || res.changed) setConfirming(false);
        setOutOfDate(!("failed" in res) && res.changed === true);
        return;
      }
      const gone = res.playoffs ?? 0;
      setDone({ cards: res.cleared - gone, playoffs: gone, kept: res.kept ?? 0 });
      setPicked(new Set());
      setConfirming(false);
    });
  };

  return (
    <div className="card elev-sm" style={{ gap: 12 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <span className="card-title" style={{ fontSize: 15 }}>Clear scores — {roundLabel}</span>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ fontSize: 13, padding: "3px 9px" }}
          disabled={pending}
          onClick={() => {
            setConfirming(false);
            setPicked(new Set());
            onClose?.();
          }}
        >
          Close
        </button>
      </div>

      <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.5, maxWidth: "70ch" }}>
        {CLEAR_SCORES_EXPLAINED.goes} <strong>{CLEAR_SCORES_EXPLAINED.stays}</strong>
        {CLEAR_SCORES_EXPLAINED.after}
      </p>

      <div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 6 }}>
          <span className="text-muted" style={{ fontSize: 13 }}>
            {all ? "Everyone in the round" : `${picked.size} selected`}
          </span>
          {!all && (
            <button
              type="button"
              className="btn btn-secondary"
              style={{ fontSize: 13, padding: "2px 8px" }}
              disabled={pending}
              onClick={() => setPicked(new Set())}
            >
              Clear selection
            </button>
          )}
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
            gap: 4,
            maxHeight: 200,
            overflow: "auto",
            padding: 2,
          }}
        >
          {players.map((p) => (
            <label
              key={p.id}
              style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 13, cursor: "pointer" }}
            >
              <input
                type="checkbox"
                checked={picked.has(p.id)}
                disabled={pending}
                onChange={() => toggle(p.id)}
              />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}</span>
            </label>
          ))}
        </div>
        <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
          Select nobody to clear the whole round.
        </p>
      </div>

      {error && (
        <p style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
          <Icon name="warning-circle" /> {error}
        </p>
      )}
      {outOfDate && (
        <button type="button" className="btn btn-secondary" style={{ fontSize: 13, minHeight: 44, alignSelf: "flex-start" }} onClick={openAgain}>
          <Icon name="arrows-clockwise" /> Open this page again
        </button>
      )}
      {done !== null && (
        <p style={{ fontSize: 13, margin: 0, color: "var(--color-accent-2-200)" }}>
          <Icon name="check" /> {[clearedWords(done.cards, done.playoffs), keptWords(done.kept)].filter(Boolean).join(" ")}
        </p>
      )}

      {/* The second press is the confirmation. A dialog gets dismissed on
          reflex; a button that changes what it says has to be read.

          Not while the rounds are locked: `clearRoundScores` refuses a locked
          tournament — it threw, so "Yes — clear" took the page down to
          "Application error" (walked 2026-09-27); it answers in words now
          (PR 5b). Said instead of offered — with the way out in place: this
          panel is drawn for the Organizer only (EntryModes), so the correction
          button is theirs to press here, where the lock is said. */}
      {locked ? (
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <p style={{ fontSize: 13, margin: 0 }}>The rounds are locked, so scores can&apos;t be cleared. A committee correction to the rounds opens them.</p>
          <CorrectionButton scopes={["rounds"]} />
        </div>
      ) : confirming ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
        {goesToo.map((line) => (
          <p key={line} data-clear-goes-too style={{ fontSize: 13, margin: 0, maxWidth: "70ch" }}>
            {line}
          </p>
        ))}
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn"
            style={{
              fontSize: 13,
              color: "var(--color-danger)",
              borderColor: "color-mix(in srgb, var(--color-danger) 50%, transparent)",
            }}
            disabled={pending}
            {...unread}
            onClick={run}
          >
            <Icon name="trash" />{" "}
            {pending
              ? "Clearing…"
              : all
                ? `Yes — clear every score in ${roundLabel}`
                : `Yes — clear ${picked.size} player${picked.size === 1 ? "" : "s"}`}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ fontSize: 13 }}
            disabled={pending}
            onClick={() => setConfirming(false)}
          >
            Cancel
          </button>
        </div>
        </div>
      ) : (
        <button
          type="button"
          className="btn btn-secondary"
          style={{ fontSize: 13, alignSelf: "flex-start" }}
          disabled={pending || players.length === 0}
          onClick={() => {
            setDone(null);
            setError("");
            setOutOfDate(false);
            setAskedOver(scoresShown);
            setConfirming(true);
          }}
        >
          <Icon name="eraser" /> {all ? "Clear the whole round" : `Clear ${picked.size} selected`}
        </button>
      )}
    </div>
  );
}
