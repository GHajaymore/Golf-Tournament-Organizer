/**
 * What number a round is, answered once.
 *
 * "Round 3" was built by hand in about twenty places, off two different
 * counts, and the two disagree the moment a tournament has a cut in it.
 *
 *   `stage.position + 1`        counts EVERY stage, including a Qualification
 *                               stage — which is a cut, and is the one stage
 *                               type with `isPlayingRound: false`.
 *   index within playing rounds counts only the rounds the field tees off in.
 *
 * Round Robin, cut, Bracket is an ordinary shape for a club championship, and
 * it made the bracket "Round 3" on the Stages screen, on the Teams screen and
 * in the flight name the matches were filed under, while the prizes screen,
 * group games, score entry and the player's own dashboard all called the same
 * round "Round 2". Nothing was wrong with either count in isolation, which is
 * why it survived: each screen was self-consistent and no screen showed both.
 *
 * A CUT IS NOT A ROUND OF GOLF. Nobody plays it, nobody returns a card for it,
 * and a club that plays two rounds either side of a cut has played two rounds.
 * So the count here is over playing rounds, and a stage that is not one has no
 * number at all rather than a misleading one.
 *
 * Takes the stage LIST rather than a stage, deliberately. The number is a fact
 * about where a round sits among the others, so it cannot be read off the round
 * alone — and passing `position + 1` is exactly the shortcut that produced the
 * second answer.
 */

import { isPlayingRound, type StageTypeKey } from "@/lib/stage-types";
import { firstHoleForRound } from "./hole-number";

/** All this needs of a round: which one it is, and whether it is played. */
export interface NumberedStage {
  id: string;
  type: string;
  /**
   * Where the round sits in the tournament. When the stages carry it, they are
   * counted in THIS order rather than the order they arrived in — see
   * `inPlayOrder`.
   */
  position?: number;
}

/**
 * THE LIST IN THE ORDER IT IS PLAYED, whatever order it was handed over in.
 *
 * The count below is a count down a list, so it is only as right as the list's
 * order. Prisma returns an `include` with no `orderBy` in the database's
 * PHYSICAL order, and Postgres moves a row when it is updated — so closing
 * Round 1 of the seeded championship (stamping `closedAt`) sent it to the back,
 * and the member's calendar printed "Sat 22 Aug · Round 2" above "Sun 23 Aug ·
 * Round 1". Nothing about the rounds had changed but a timestamp.
 *
 * Every caller could remember to order its query, and one did not. So the
 * order is settled here, where the number is made: a caller written later is
 * right without knowing the rule — the same reason `standingRows` checks a
 * manual format on its own first line. A list with no positions is taken as
 * given, which is every caller that already built its own playing order; the
 * sort is stable, so equal positions keep the order they came in.
 */
function inPlayOrder<T extends NumberedStage>(stages: readonly T[]): readonly T[] {
  if (!stages.some((s) => typeof s.position === "number")) return stages;
  return [...stages].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
}

/**
 * Which round of golf this is, 1-based. Zero when it is not one.
 *
 * Safe to hand either the full stage list or one already filtered to playing
 * rounds — filtering twice changes nothing — so a caller that happens to have
 * only `playingStages` in scope cannot get a different answer from one that
 * has them all. What is NOT safe is handing it some other subset (the team
 * rounds, the Round Robins), because a subset is not the tournament; there is
 * a test for both halves of that.
 */
export function roundNumber(stages: readonly NumberedStage[], stageId: string): number {
  if (!stageId) return 0;
  let n = 0;
  for (const s of inPlayOrder(stages)) {
    if (!isPlayingRound(s.type)) continue;
    n += 1;
    if (s.id === stageId) return n;
  }
  return 0;
}

/**
 * "Round 3", or empty for a stage the field does not play.
 *
 * Empty rather than "Round 0" or a throw: the caller knows what to say about a
 * cut on its own screen, and this does not.
 */
export function roundLabel(stages: readonly NumberedStage[], stageId: string): string {
  const n = roundNumber(stages, stageId);
  return n > 0 ? `Round ${n}` : "";
}

/**
 * A ROUND'S NAME IN ITS OWN EVENT'S WORD: a club league's rounds are weeks, so
 * "Week 3"; a cup's are sessions, "Session 2"; everything else "Round 3". The same count as `roundLabel` (and so the
 * same number the league's own screens show), only the word differs. Empty for a
 * stage the field does not play, as `roundLabel` is.
 */
export function roundOrWeekLabel(stages: readonly NumberedStage[], stageId: string, league: boolean): string {
  const n = roundNumber(stages, stageId);
  return n > 0 ? `${roundWordFor(stages, league)} ${n}` : "";
}

/** The word a round goes by: a league closes a Week, a cup a Session, everything else a Round. */
export type RoundWord = "Round" | "Week" | "Session";

/** The stage type a team cup's rounds are (`TEAM_SESSION` in `services/cup.ts`; a literal here to keep the domain free of services). */
const CUP_STAGE_TYPE: StageTypeKey = "Team Session";

/**
 * WHAT THIS EVENT CALLS ITS ROUNDS, answered once (GPL ruling 1, 9 Dec 2026): a league (`leagueOf`, handed in as
 * `league`) says "Week", a cup (EVERY playing round is a Team Session) says "Session", everything else "Round". A league
 * wins over a cup, as the league's own screens already read. A cup with a stroke-play round added is MIXED and keeps "Round":
 * one word per event, and the number (a count of every playing round) then agrees with it. Both arguments are REQUIRED: a caller that has not asked
 * the event cannot get the word by default.
 */
export function roundWordFor(stages: readonly NumberedStage[], league: boolean): RoundWord {
  if (league) return "Week";
  const played = stages.filter((s) => isPlayingRound(s.type));
  return played.length > 0 && played.every((s) => s.type === CUP_STAGE_TYPE) ? "Session" : "Round";
}

/** Whether the word an event's rounds go by (`roundWordFor`, handed down as text) is a cup's "Session". */
export function isSessionWord(word: string): boolean {
  return word === "Session";
}

/**
 * "Round 3 — Match Play", with whatever the screen wants after the number.
 *
 * The suffix is dropped when it is empty, so a round with no format set reads
 * "Round 3" rather than "Round 3 — ". Several screens were assembling this by
 * hand and each had its own separator.
 */
export function roundLabelWith(
  stages: readonly NumberedStage[],
  stageId: string,
  suffix: string,
  separator = " · ",
): string {
  const base = roundLabel(stages, stageId);
  const tail = suffix.trim();
  if (!base) return tail;
  return tail ? `${base}${separator}${tail}` : base;
}

/**
 * WHAT A ROUND IS CALLED: "Round 1 · Scramble".
 *
 * The number, then the FORMAT — what the golfers are playing — falling back to
 * the stage type only where no format is set. The type ("Stroke Play Round",
 * "Round Robin") is how the app stores a round's shape, and it is internal
 * vocabulary to anybody who did not build the Rounds screen.
 *
 * One function because three screens name the same round side by side and
 * spelt it two ways: the console heading said "Round 1 · Scramble", the
 * dashboard's Current round card under it said "Stroke Play Round", and the
 * public board a club sends its members said "Stroke Play Round · 18 Oct
 * 2026". Found 2026-09-26 running a scramble from scratch.
 */
export function roundNameFor(
  stages: readonly NumberedStage[],
  stage: NumberedStage & { format?: string | null },
): string {
  return roundLabelWith(stages, stage.id, stage.format?.trim() || stage.type);
}

/**
 * A ROUND CODE'S ROUND, named so two codes cannot be swapped: the format, and
 * for a nine which holes — "Round 1 · Four-Ball · holes 10–18".
 *
 * A two-session cup read "Round 1 · Team Session" and "Round 2 · Team
 * Session" beside its two codes, so an organizer reading them out at the turn
 * had nothing to tell them apart by (the cup's UI review, 2026-10-17). The
 * same name goes on the player's screen after the code, where it confirms
 * they typed the right one.
 *
 * Its length and its nine are asked for, both, as `firstHoleForRound` asks: a round read without them was named with no holes at all.
 */
export function roundCodeName(
  stages: readonly NumberedStage[],
  stage: NumberedStage & { format?: string | null; holes: number | null; nine: string | null },
): string {
  const name = roundNameFor(stages, stage);
  if (stage.holes !== 9) return name;
  const first = firstHoleForRound(stage);
  return `${name} · holes ${first}–${first + 8}`;
}

/**
 * A round's description where it is a NAME, at any length; the fallback where it is blank or a sentence.
 *
 * THE FULL STOP TELLS THEM APART, NOT THE LENGTH (23 Dec 2026). Every round added on Rounds & formats carries its type's own
 * sentence here, and every sentence the app writes into this field ends in a full stop; a person's name for a round does not
 * (`nameCupSession` takes a closing one off before it saves). So "Saturday morning foursomes" is said whole in a sentence,
 * where there is room for it. A label slot has less room: ask `roundKicker` there.
 */
export function roundNameInWords(description: string | null | undefined, fallback: string): string {
  const text = (description ?? "").trim();
  if (!text || /[.!?]$/.test(text)) return fallback;
  return text;
}

/** The round as a sentence names it: its own name, or "Round 2", or "a round" for one that has gone. Hand it EVERY stage, as `roundLabel`. */
export function roundInWords(stages: readonly (NumberedStage & { description?: string | null })[], stageId: string): string {
  const stage = stages.find((s) => s.id === stageId);
  return roundNameInWords(stage?.description, roundLabel(stages, stageId) || "a round");
}

/**
 * The longest a round's own description may be and still work as a KICKER.
 *
 * A kicker is the small, upper-cased, letter-spaced line above a heading. It
 * is a label slot: "ROUND 2 · BLUE ASH". Twenty-four characters is about where
 * one stops being a label at that size — "Semi-finals", "Match 3 of 5" and
 * "Final round" all fit comfortably; a sentence does not.
 */
const KICKER_MAX = 24;

/**
 * A round's name for a LABEL SLOT, which is not the same as its name in prose
 * or its name in a heading.
 *
 * The description is the organizer's own words for the round, and where those
 * words are a name they beat any number the app can generate: "Semi-finals"
 * tells a player far more than "Round 3". But the same field holds whatever
 * they typed, and a template writes a whole sentence into it — the seeded
 * round robin's is "Every player meets every other in their group over 3
 * rounds."
 *
 * Rendered in an 11px upper-cased, letter-spaced kicker, that came out as
 *
 *   EVERY PLAYER MEETS EVERY OTHER IN THEIR GROUP OVER 3 ROUNDS.
 *
 * across two lines above a heading reading "Board", on both player screens.
 * The comment beside one of them claimed the kicker "already names the round";
 * it was reciting the round's blurb.
 *
 * Two tests, and the punctuation one is the sharper: a label does not end in a
 * full stop. That one is `roundNameInWords`, asked first. The length cap is the
 * slot's own: it catches the description that rambles without ever
 * reaching one. Where the description fails both, the caller's own fallback —
 * "Round 3", the stage type — takes over, which is what the slot was built for.
 */
export function roundKicker(description: string | null | undefined, fallback: string): string {
  const name = roundNameInWords(description, "");
  return name && name.length <= KICKER_MAX ? name : fallback;
}
