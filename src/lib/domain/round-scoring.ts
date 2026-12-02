/**
 * WHO KEEPS A ROUND'S CARD, AND WHO CHECKS IT (2026-11-04, sprint 2 part B).
 *
 * At a real team cup (2026-10-18) round-code scorers tapped an opponent's name
 * on /play, every phone in a four-ball could write the match, and a board
 * showed results the wrong way round. Ajay approved two per-round settings:
 *
 *   Who keeps the card   one scorer per group (`group`), each player their own
 *                        (`each` — every round before this existed), or the
 *                        organizer from paper cards (`organizer`).
 *   End-of-round check   on: the other side confirms a match result, each
 *                        player confirms their own card in stroke play, and a
 *                        disputed one is held off the board; off: as before.
 *
 * THE ONE READER of `Stage.scoreKeeping` and `Stage.endCheck`. A stored value
 * the app does not know reads as the column's default — the round behaves as it
 * did before the setting existed — the way `matchKeptBy` reads an unknown
 * value as "not chosen". A `"use server"` export is called with whatever the
 * caller likes, so the column can hold anything.
 *
 * Pure.
 */
import { signsCards } from "@/lib/tournament-shape";

export type ScoreKeeping = "group" | "each" | "organizer";
export type EndCheck = "on" | "off";

export interface RoundScoring {
  scoreKeeping: ScoreKeeping;
  endCheck: EndCheck;
}

/** The choices, in a golfer's words, US first and sentence case. */
export const SCORE_KEEPING: Array<{ key: ScoreKeeping; label: string; detail: string }> = [
  {
    key: "group",
    label: "One scorer per group",
    detail:
      "One player in each group keeps the group's card on their phone. Anyone in the group can take over, and the change is logged.",
  },
  {
    key: "each",
    label: "Each player enters their own",
    detail: "Every player enters their own score (or their own side's match) on their own phone.",
  },
  {
    key: "organizer",
    label: "Organizer only (paper cards)",
    detail: "Players hand in paper cards and the organizer enters them. Players can't enter scores for this round.",
  },
];

/** The end-of-round check's two choices; the "on" words depend on the round's kind. */
export function endCheckLabel(check: EndCheck, matchPlay: boolean): string {
  if (check === "off") return "Off";
  return matchPlay ? "The other side confirms" : "Each player confirms their own card";
}

export function isScoreKeeping(v: unknown): v is ScoreKeeping {
  return v === "group" || v === "each" || v === "organizer";
}

export function isEndCheck(v: unknown): v is EndCheck {
  return v === "on" || v === "off";
}

/**
 * How this round is kept and checked. Both fields REQUIRED on the argument: a
 * reader that forgot to select one would answer for a different round than the
 * one on the screen.
 */
export function roundScoring(stage: { scoreKeeping: string | null; endCheck: string | null }): RoundScoring {
  const keeping = (stage.scoreKeeping ?? "").trim();
  const check = (stage.endCheck ?? "").trim();
  return {
    scoreKeeping: isScoreKeeping(keeping) ? keeping : "each",
    endCheck: isEndCheck(check) ? check : "off",
  };
}

/**
 * WHAT A NEW ROUND STARTS WITH: one scorer per group, and the end-of-round
 * check on for a tournament — off for a casual round, which signs nothing
 * (`signsCards`: "no certification for casual card", Ajay 2026-10-07).
 *
 * Every place a Stage is created spreads this (`every-stage-create-says-its-
 * scoring.test.ts` holds them to it); the column defaults are for rounds that
 * existed before, which keep today's behaviour.
 */
export function scoringDefaults(shape: string | null | undefined): RoundScoring {
  return { scoreKeeping: "group", endCheck: signsCards(shape) ? "on" : "off" };
}

/**
 * WHO KEEPS THE CARD, AS THE EVENT HAS SAID IT (R4b-2) — the ONE reader of `Event.scoreKeeping`.
 *
 * The event's answer is what a NEW round starts with. It is never read for a round that exists: every round holds
 * its own (`roundScoring`), so changing the event's answer cannot move a round under way. A value the app does not
 * know, or "" (never said), reads as what a new round of this shape starts with (`scoringDefaults`). Both fields
 * REQUIRED.
 */
export function eventScoring(event: { scoreKeeping: string | null; shape: string | null | undefined }): ScoreKeeping {
  const stored = (event.scoreKeeping ?? "").trim();
  return isScoreKeeping(stored) ? stored : scoringDefaults(event.shape).scoreKeeping;
}

/**
 * THE EVENT'S ANSWER AS IT STANDS NOW — the ONE reading the Scoring tile says and `setEventScoreKeeping` moves rounds from (R4c).
 * A stored answer wins. An event that never said (`""`, as every event made after migration A050 starts) over rounds that ALL
 * agree on one value reads as that value, so the tile's words and the press's "rounds that followed the old answer" are
 * the same rounds; otherwise it is `eventScoring`'s (the shape's default). Pure; a read never writes the column.
 */
export function eventAnswerNow(
  event: { scoreKeeping: string | null; shape: string | null | undefined },
  rounds: ReadonlyArray<{ scoreKeeping: string | null; endCheck: string | null }>,
): ScoreKeeping {
  if (isScoreKeeping((event.scoreKeeping ?? "").trim())) return eventScoring(event);
  const own = rounds.map((r) => roundScoring(r).scoreKeeping);
  if (own.length > 0 && own.every((k) => k === own[0])) return own[0];
  return eventScoring(event);
}

/**
 * WHAT A NEW ROUND STARTS WITH, GIVEN ITS EVENT: the event's answer to who keeps the card, and the end-of-round
 * check that follows the shape (`scoringDefaults`). Every place a Stage is created spreads this
 * (`every-stage-create-says-its-scoring.test.ts`); the casual round overrides `scoreKeeping` with its setup's line.
 */
export function scoringForNewRound(event: { scoreKeeping: string | null; shape: string | null | undefined }): RoundScoring {
  return { scoreKeeping: eventScoring(event), endCheck: scoringDefaults(event.shape).endCheck };
}

/** Whether a round keeps its card differently from the event's answer: "This round only" is drawn from it. Derived, never stored. */
export function isRoundException(
  event: { scoreKeeping: string | null; shape: string | null | undefined },
  stage: { scoreKeeping: string | null; endCheck: string | null },
): boolean {
  return roundScoring(stage).scoreKeeping !== eventScoring(event);
}

/**
 * WHICH ROUNDS THE EVENT'S NEW ANSWER MOVES: a round that held the event's previous answer and has no result.
 * A round with scores keeps its own (and then reads as "This round only", which is true); a round already set apart
 * stays as it was set. Pure; `setEventScoreKeeping` writes what this returns.
 */
export function roundsToMoveWith(
  event: { scoreKeeping: string | null; shape: string | null | undefined },
  rounds: ReadonlyArray<{ id: string; scoreKeeping: string | null; endCheck: string | null; hasResult: boolean }>,
): string[] {
  return rounds.filter((r) => !r.hasResult && !isRoundException(event, r)).map((r) => r.id);
}

/**
 * WHETHER A PLAYER MAY ENTER SCORES ON THIS ROUND — the one gate.
 *
 * The tournament's "staff" setting (`scoreEntryBy`) always wins: a committee-
 * scored tournament refuses every player whatever a round says. Then the round
 * itself: "Organizer only (paper cards)" refuses players on that round alone.
 *
 * `stage` is REQUIRED (null only where no round is in question — a
 * tournament-wide screen), so the day this rule grows the compiler lists every
 * caller. A bare `canEnterScores(settings, "player")` asked the tournament and
 * never the round; `every-score-gate-asks-the-round.test.ts` refuses one.
 */
export function playersMayEnter(
  settings: { scoreEntryBy: string },
  stage: { scoreKeeping: string | null; endCheck: string | null } | null,
): boolean {
  return playerEntryRefusal(settings, stage) === null;
}

/**
 * THE ONE CONDITION for "the committee keeps every card of this event": the tournament-wide
 * answer to "Can players enter scores?" is no. `playerEntryRefusal` refuses on it and
 * `keepingShown` prints it, so the gate and the words it is shown with cannot part.
 */
export function committeeKeepsEveryCard(settings: { scoreEntryBy: string }): boolean {
  return settings.scoreEntryBy !== "players";
}

/**
 * WHO KEEPS THE CARD, AS A SCREEN SAYS IT. The event's "Can players enter scores?" (`scoreEntryBy`)
 * decides first: when it is no, the committee keeps every card whatever the round stored, so the
 * word is "organizer". Otherwise it is the round's own `scoreKeeping`. Both arguments REQUIRED.
 * Display only: the gate is `playerEntryRefusal`, which asks the same condition.
 */
export function keepingShown(
  settings: { scoreEntryBy: string },
  stage: { scoreKeeping: string | null; endCheck: string | null },
): ScoreKeeping {
  if (committeeKeepsEveryCard(settings)) return "organizer";
  return roundScoring(stage).scoreKeeping;
}

/** Said to a player when the tournament's committee enters every score. */
export const ORGANIZER_KEEPS_THIS_TOURNAMENT = "Scores for this tournament are entered by the organizer.";

/** Said to a player on a round the organizer keeps from paper cards. */
export const ORGANIZER_KEEPS_THIS_ROUND =
  "The organizer enters this round's scores from paper cards, so there's nothing to enter here.";

/** The same gate, as the sentence a refused player reads — or null when they may enter. */
export function playerEntryRefusal(
  settings: { scoreEntryBy: string },
  stage: { scoreKeeping: string | null; endCheck: string | null } | null,
): string | null {
  if (committeeKeepsEveryCard(settings)) return ORGANIZER_KEEPS_THIS_TOURNAMENT;
  if (stage && roundScoring(stage).scoreKeeping === "organizer") return ORGANIZER_KEEPS_THIS_ROUND;
  return null;
}

/**
 * The same gate for somebody whose ROLE is in question: staff always enter
 * (entering the field's cards is their job, paper cards included); a player
 * goes through `playerEntryRefusal`. The sentence, or null when they may.
 */
export function entryRefusalFor(
  settings: { scoreEntryBy: string },
  role: string,
  stage: { scoreKeeping: string | null; endCheck: string | null } | null,
): string | null {
  if (role === "admin" || role === "assistant") return null;
  return playerEntryRefusal(settings, stage);
}

/** The one line on a round card, e.g. "One scorer per group · other side confirms". */
export function scoringSummary(scoring: RoundScoring, matchPlay: boolean): string {
  const who = SCORE_KEEPING.find((s) => s.key === scoring.scoreKeeping)?.label ?? "";
  if (scoring.endCheck === "off") return `${who} · no end-of-round check`;
  return `${who} · ${matchPlay ? "other side confirms" : "each player confirms their card"}`;
}
