"use client";
import { useState } from "react";
import Link from "next/link";
import FieldInfo from "@/components/FieldInfo";
import { useAction } from "@/components/useAction";
import { setEventScoreKeeping } from "@/app/actions/tournament";
import { SCORE_KEEPING, eventScoring, isRoundException, isScoreKeeping, keepingShown, roundScoring, type ScoreKeeping } from "@/lib/domain/round-scoring";
import { SCORE_ENTRY_BY_LABEL } from "@/lib/tournament-settings";

/**
 * THE EVENT'S SCORING, ONCE, ABOVE THE ROUNDS (R4, R4c): who may enter scores, who keeps the card for the event, and which
 * rounds keep it differently. It computes no rule of its own: the event's answer is `eventScoring`'s, a round that differs is
 * `isRoundException`'s ("This round only", never a comparison written here), and the committee's words are `keepingShown`'s
 * (the display twin of the score gate, so the tile cannot say "one scorer per group" where the committee keeps every card).
 *
 * Change presses `setEventScoreKeeping`: the event's answer, and each round that still held the old one and has no result.
 * The action says only how many moved, so the rounds that STAY are named here, from what the screen is drawn from after the
 * press (a round that followed and now differs), with the reason the round gives (a card, or players who entered their own).
 */
export interface ScoringTileRound {
  id: string;
  label: string;
  scoreKeeping: string | null;
  endCheck: string | null;
  /** The round holds a card, a hole, a forfeit or a recorded winner (`roundsWithResults`). */
  hasResult?: boolean;
}

export interface ScoringTileEvent {
  /** The event's own answer, "" when never said. */
  scoreKeeping: string | null;
  shape: string | null | undefined;
}

/**
 * THE EVENT'S ANSWER AS THE TILE SAYS IT. An event made after migration A050 holds "" until somebody presses Change, while
 * its rounds may all have been set to one value on the old screen: "One scorer per group" over rounds that all say another
 * would call every round an exception. So an unsaid answer over rounds that all agree reads as the value they agree on;
 * otherwise it is `eventScoring`'s (the shape's default). Pure; the stored column is never written by a read.
 */
export function eventAnswerShown(event: ScoringTileEvent, rounds: ReadonlyArray<{ scoreKeeping: string | null; endCheck: string | null }>): ScoreKeeping {
  if (isScoreKeeping((event.scoreKeeping ?? "").trim())) return eventScoring({ scoreKeeping: event.scoreKeeping, shape: event.shape });
  const own = rounds.map((r) => roundScoring(r).scoreKeeping);
  if (own.length > 0 && own.every((k) => k === own[0])) return own[0];
  return eventScoring({ scoreKeeping: event.scoreKeeping, shape: event.shape });
}

const wordsOf = (key: string) => SCORE_KEEPING.find((k) => k.key === key)?.label ?? "";

export function ScoringTile({
  rounds,
  settings,
  canChange,
  event = { scoreKeeping: "", shape: "single" },
}: {
  rounds: ScoringTileRound[];
  settings: { scoreEntryBy: string };
  canChange: boolean;
  event?: ScoringTileEvent;
}) {
  const players = settings.scoreEntryBy === "players";
  const answer = eventAnswerShown(event, rounds);
  const shownEvent = { scoreKeeping: answer, shape: event.shape };
  const apart = (r: ScoringTileRound) => isRoundException(shownEvent, r);
  const exceptions = rounds.filter(apart);
  const committeeWords = wordsOf(keepingShown(settings, { scoreKeeping: null, endCheck: null }));
  const { pending, error, setError, run } = useAction();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<ScoreKeeping>(answer);
  // The rounds that held the answer when Change was pressed: the ones that may have moved.
  const [followed, setFollowed] = useState<string[]>([]);
  const stayed = rounds.filter((r) => followed.includes(r.id) && apart(r));
  return (
    <section data-scoring-tile aria-label="Scoring" className="card elev-sm" style={{ minWidth: 0, gap: 8 }}>
      <span className="card-kicker">Scoring</span>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", minWidth: 0 }}>
        <div style={{ flex: "0 0 210px", maxWidth: "100%", minWidth: 0, fontWeight: 600 }}>
          Can players enter scores?
          <FieldInfo label="can players enter scores">
            <p>Organizers and assistants can always enter and correct scores. When players may not enter their own, the committee keeps every card, whatever a round says below.</p>
          </FieldInfo>
        </div>
        <div style={{ flex: "1 1 280px", minWidth: 0, overflowWrap: "anywhere" }}>
          {players ? SCORE_ENTRY_BY_LABEL.players : SCORE_ENTRY_BY_LABEL.staff}{" "}
          {canChange && (
            <Link href="/event" style={{ color: "var(--color-accent-200)" }}>
              Change
            </Link>
          )}
        </div>
      </div>
      {rounds.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", minWidth: 0 }}>
          <div style={{ flex: "0 0 210px", maxWidth: "100%", minWidth: 0, fontWeight: 600 }}>Who keeps the card</div>
          <div style={{ flex: "1 1 280px", minWidth: 0, overflowWrap: "anywhere" }}>
            {players ? (
              <span data-scoring-answer>
                {wordsOf(answer)}
                {exceptions.length === 0 ? ", every round" : ""}
              </span>
            ) : (
              <span data-scoring-answer>{committeeWords}, every round</span>
            )}{" "}
            {canChange && !open && (
              <button
                type="button"
                className="btn btn-ghost"
                data-scoring-change
                aria-label="Change who keeps the card"
                disabled={pending}
                onClick={() => {
                  setChoice(answer);
                  setError("");
                  setOpen(true);
                }}
                style={{ fontSize: 13 }}
              >
                Change
              </button>
            )}
            {!players && (
              <p className="text-muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
                New rounds start as: {wordsOf(answer)}.
              </p>
            )}
            {open && (
              <fieldset style={{ border: 0, margin: "8px 0 0", padding: 0, minWidth: 0 }}>
                <legend style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Who keeps the card for new rounds, and rounds that follow the event</legend>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {SCORE_KEEPING.map((k) => (
                    <label key={k.key} style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13 }}>
                      <input
                        type="radio"
                        name="event-score-keeping"
                        checked={choice === k.key}
                        disabled={pending}
                        onChange={() => setChoice(k.key)}
                        style={{ marginTop: 3 }}
                      />
                      <span>{k.label}</span>
                    </label>
                  ))}
                </div>
                <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    data-scoring-save
                    disabled={pending}
                    onClick={() => {
                      const before = rounds.filter((r) => !apart(r)).map((r) => r.id);
                      run(
                        () => setEventScoreKeeping(choice),
                        () => {
                          setFollowed(before);
                          setOpen(false);
                        },
                      );
                    }}
                    style={{ fontSize: 13 }}
                  >
                    Save
                  </button>
                  <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => { setError(""); setOpen(false); }} style={{ fontSize: 13 }}>
                    Cancel
                  </button>
                </div>
              </fieldset>
            )}
            {error && (
              <p role="alert" data-scoring-refusal className="form-error" style={{ margin: "6px 0 0", fontSize: 13 }}>
                {error}
              </p>
            )}
            {players && exceptions.length > 0 && (
              <ul data-scoring-exceptions style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                {exceptions.map((r) => (
                  <li key={r.id}>
                    {r.label}: This round only, {wordsOf(roundScoring(r).scoreKeeping)}
                  </li>
                ))}
              </ul>
            )}
            {stayed.length > 0 && (
              <ul data-scoring-stayed role="status" style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                {stayed.map((r) => (
                  <li key={r.id}>
                    {r.label} stays as it was ({wordsOf(roundScoring(r).scoreKeeping)}):{" "}
                    {r.hasResult ? "it already has scores." : "players have already entered their own scores there."}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
