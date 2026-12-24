import type { HoleResult } from "./types";
import { storedMatchIsOver } from "./match";
import { NO_NINES, readResultOnly, resultOnlyColumn } from "./result-only";

/**
 * A PAIR THAT DID NOT TURN UP, in a league of clubs (ruling 7, 14 Dec 2026).
 *
 * The standard is the Rules': not starting at your time is disqualification, which in match play is the loss of the
 * match (Rule 5.3a). So the pair that does not come to the tee loses, and the match is worth what one conceded before
 * play is worth (`forfeitPoints`). Two other answers are club practice and not the Rules, and a league may choose one.
 *
 * WHAT IT IS WORTH IS STORED AS THE RESULT IT IS, so every reader of a match already knows it and none can forget:
 *
 *   loses   the concession (`Match.forfeitedBy`), which stands until the match is decided on its card;
 *   halve   a Final result, halved: no hole was played, so nothing reads one out of it (`readResultOnly`);
 *   later   nothing: the match is still to be played;
 *   both    nothing, and nothing is owed: neither pair came, so it is played by neither (`bothPairsAbsent`).
 *
 * `Match.absentSide` keeps WHY: the absent side's id, or "both". It is read only beside the result it was written
 * with, so a match somebody has since scored is simply the match that was played.
 *
 * Pure.
 */

export const ABSENT_PAIR_ANSWERS = ["loses", "halve", "later"] as const;
export type AbsentPairAnswer = (typeof ABSENT_PAIR_ANSWERS)[number];

/** What a league that has never been asked plays by. */
export const ABSENT_PAIR_STANDARD: AbsentPairAnswer = "loses";

/** The setting's name and its three answers, as the form prints them. */
export const ABSENT_PAIR_SETTING = "A pair that does not turn up";
export const ABSENT_PAIR_LABEL: Record<AbsentPairAnswer, string> = {
  loses: "Loses the match · standard",
  halve: "The match is halved",
  later: "No points. Play it later",
};
export const ABSENT_PAIR_HELP: Record<AbsentPairAnswer, string> = {
  loses: "The Rules: a pair that does not start at its time loses. It is worth a match conceded before play.",
  halve: "Club practice, not the Rules. Each side takes half of what the match is worth.",
  later: "Club practice, not the Rules. Nothing goes in the table until the match is played.",
};

/** `Match.absentSide` when neither pair came. A Team id is a cuid, so it can never be this word. */
export const BOTH_ABSENT = "both";

export function isAbsentPairAnswer(v: unknown): v is AbsentPairAnswer {
  return (ABSENT_PAIR_ANSWERS as readonly unknown[]).includes(v);
}

/* ── The league's setting, and the weeks before it was changed ───────────── */

interface AbsentPairSetting {
  now: AbsentPairAnswer;
  /** The weeks that were over when the answer was last changed, each with the answer it was played under. */
  kept: Record<string, AbsentPairAnswer>;
}

/** `Event.leagueAbsentPair`. Empty, or anything that cannot be read, is the standard. */
function readSetting(column: string): AbsentPairSetting {
  const standard: AbsentPairSetting = { now: ABSENT_PAIR_STANDARD, kept: {} };
  if (!column) return standard;
  try {
    const raw = JSON.parse(column) as { now?: unknown; kept?: unknown } | null;
    if (!raw || !isAbsentPairAnswer(raw.now)) return standard;
    const kept = raw.kept && typeof raw.kept === "object" ? Object.entries(raw.kept as Record<string, unknown>) : [];
    return { now: raw.now, kept: Object.fromEntries(kept.filter((e): e is [string, AbsentPairAnswer] => isAbsentPairAnswer(e[1]))) };
  } catch {
    return standard;
  }
}

/** The answer the league gives now, for the form. */
export const absentPairNow = (column: string): AbsentPairAnswer => readSetting(column).now;

/** The answer ONE week is played under: the one it had when it was over, or today's. */
export function absentPairAnswerFor(column: string, stageId: string): AbsentPairAnswer {
  const { now, kept } = readSetting(column);
  return Object.hasOwn(kept, stageId) ? kept[stageId] : now;
}

/**
 * CHANGED MID-SEASON, IT APPLIES FROM THAT WEEK ON. Every week already over keeps the answer it was played under, so a
 * pair marked late for week two is not judged by a rule the league made in week five. `weeksOver` are those weeks.
 */
export function absentPairChanged(column: string, next: AbsentPairAnswer, weeksOver: readonly string[]): string {
  const { now, kept } = readSetting(column);
  if (next === now) return column;
  const pinned = { ...kept };
  for (const id of weeksOver) if (!Object.hasOwn(pinned, id)) pinned[id] = now;
  if (next === ABSENT_PAIR_STANDARD && Object.values(pinned).every((a) => a === ABSENT_PAIR_STANDARD)) return "";
  return JSON.stringify({ now: next, kept: pinned });
}

/**
 * The weeks up to and including the last one that is over, in the order they are played. A week rained off in between
 * goes with them: it was the old rule's week.
 */
export function weeksUpToTheLastOver(weeks: readonly { id: string; over: boolean }[]): string[] {
  const last = weeks.map((w) => w.over).lastIndexOf(true);
  return weeks.slice(0, last + 1).map((w) => w.id);
}

/* ── One match ───────────────────────────────────────────────────────────── */

interface StoredAbsence {
  holes: string;
  forfeitedBy?: string | null;
  resultOnly?: string | null;
  absentSide?: string | null;
}

function holesOf(json: string): HoleResult[] {
  try {
    const raw: unknown = JSON.parse(json);
    return Array.isArray(raw) ? raw.map((h) => (h === "A" || h === "B" || h === "H" ? h : null)) : [];
  } catch {
    return [];
  }
}
const nothingOn = (json: string) => holesOf(json).every((h) => h === null);

/**
 * NEITHER PAIR CAME, and nobody has scored it since. Such a match is played by neither and owed by neither, so a round
 * counting what is left to play leaves it out, and a meeting is complete without it.
 */
export function bothPairsAbsent(m: StoredAbsence): boolean {
  return m.absentSide === BOTH_ABSENT && !m.forfeitedBy && nothingOn(m.holes);
}

/** Whether a match is done with: over (`storedMatchIsOver`), or one neither pair came to, which nobody is waiting for. */
export function matchIsDone(m: StoredAbsence, startHole: number): boolean {
  return storedMatchIsOver(m, startHole) || bothPairsAbsent(m);
}

/** What was recorded, while it is still the match's result: who did not come, and what the league does about it. */
export type Absence = { who: "both" } | { who: "A" | "B"; answer: AbsentPairAnswer };

export function absenceOf(m: StoredAbsence & { teamAId: string; teamBId: string }): Absence | null {
  if (!m.absentSide) return null;
  if (m.absentSide === BOTH_ABSENT) return bothPairsAbsent(m) ? { who: "both" } : null;
  const who = m.absentSide === m.teamAId ? "A" : m.absentSide === m.teamBId ? "B" : null;
  if (!who) return null;
  if (m.forfeitedBy) return m.forfeitedBy === m.absentSide ? { who, answer: "loses" } : null;
  if (nothingOn(m.holes)) return { who, answer: "later" };
  return readResultOnly({ holes: m.holes, resultOnly: m.resultOnly }) && holesOf(m.holes).every((h) => h === "H") ? { who, answer: "halve" } : null;
}

/**
 * THE LEAGUE HALVED IT BECAUSE A PAIR DID NOT COME. It is stored as a Final result and is nobody's: the pair that plays after all
 * puts its strokes in over it (decision of 19 Dec 2026), and what those write takes the absence off (`clearsConcession`).
 */
export function halvedByAbsence(m: StoredAbsence & { teamAId: string; teamBId: string }): boolean {
  const absence = absenceOf(m);
  return absence !== null && absence.who !== "both" && absence.answer === "halve";
}

/**
 * Somebody has put a hole on it, so the match was started: a result recorded over it would wipe what was played. The
 * halves of a match halved by absence are the league's answer and nobody's hole.
 */
export function holesWerePlayed(m: StoredAbsence & { teamAId: string; teamBId: string }): boolean {
  return !nothingOn(m.holes) && !halvedByAbsence(m);
}

/** What is written on the match, whole, over `weekHoles` holes. `absent` is the side's id, or `BOTH_ABSENT`. */
export function absenceWritten(
  absent: string,
  answer: AbsentPairAnswer,
  weekHoles: number,
): { absentSide: string; forfeitedBy: string; holes: string; resultOnly: string; under: string } {
  const blank = JSON.stringify(new Array<HoleResult>(weekHoles).fill(null));
  const nothing = { absentSide: absent, forfeitedBy: "", holes: blank, resultOnly: "", under: "" };
  if (absent === BOTH_ABSENT || answer === "later") return nothing;
  if (answer === "loses") return { ...nothing, forfeitedBy: absent };
  const halved = new Array<HoleResult>(weekHoles).fill("H");
  return { ...nothing, holes: JSON.stringify(halved), resultOnly: resultOnlyColumn(halved, NO_NINES) };
}

/* ── The words ───────────────────────────────────────────────────────────── */

export const NOT_PLAYED = "Not played";
export const DID_NOT_TURN_UP = "Didn't turn up";
export const BOTH_DID_NOT = "Neither pair";
export const PUT_IT_BACK = "Put it back";
/** New holes for a week with an absence that left no result (played later, or neither pair came): what is recorded is taken off first. */
export const PUT_IT_BACK_BEFORE_NEW_HOLES =
  `A pair is recorded as not turning up for one of its matches. Press ${PUT_IT_BACK} on that match, under This week's meetings, then change the holes.`;

/** Under the match, on the meeting: who did not come, and what came of it. Pairs are two people, so they "win". */
export function absenceWords(absence: Absence, names: { a: string; b: string }): string {
  if (absence.who === "both") return NOT_PLAYED;
  const [gone, here] = absence.who === "A" ? [names.a, names.b] : [names.b, names.a];
  const came = `${gone} did not turn up.`;
  if (absence.answer === "loses") return `${came} ${here} win.`;
  return absence.answer === "halve" ? `${came} The match is halved.` : `${came} No points until it is played.`;
}
