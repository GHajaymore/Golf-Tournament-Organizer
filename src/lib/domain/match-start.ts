import { matchIsOver, resolveMatch, storedMatchStart } from "./match";
import { completedBefore, MATCH_PLAY_ORDER_FROM, type CompletedOn } from "./rule-dates";
import { parseTeeSheet, startHoleOfMatch } from "./tee-sheet";
import type { HoleResult } from "./types";

/**
 * THE HOLE EVERY MATCH OF A TOURNAMENT IS READ FROM (12 Dec 2026): one answer, for the boards, the table, the words
 * on a phone, the closing of a round and the money.
 *
 * Rule 3.2a(3): a match is over when one side leads by more holes than are LEFT TO PLAY. A group sent off the 10th,
 * or off any hole in a shotgun, plays 10 to 18 and then 1 to 9, and only the round's tee sheet knows it. Read from the
 * 1st, a match won 5&4 on the 5th green was still being played on every board, and once the last four holes were
 * walked in it was closed out on the wrong green, by the wrong margin, with holes counted that came after it was won.
 *
 * Two starts, because a match has two kinds of reader:
 *   `wentOff`    where the sheet says the group went off: for a pad, which is about to be given the holes.
 *   `startHole`  where the holes it HOLDS are read from. The same, but for a result typed as a winner and a margin,
 *                which is written out from the 1st whatever tee was used (`storedMatchStart`).
 * Both are positions on the card, 1 to its number of holes, never a hole's number on the course.
 *
 * A tournament COMPLETED before `MATCH_PLAY_ORDER_FROM` is read from the 1st throughout, as its table was published.
 *
 * Pure. `services/match-start.ts` reads the rows.
 */
export interface MatchOfTheSheet {
  stageId: string;
  holes: string;
  playerAId?: string | null;
  playerBId?: string | null;
  teamAId?: string | null;
  teamBId?: string | null;
}

export interface MatchStart {
  startHole: number;
  wentOff: number;
}

/** Whether any round of these sends a group off anything but the 1st: if none does, every match starts there. */
export function anyStartOffTheFirst(event: CompletedOn, rounds: ReadonlyArray<{ teeSheet?: string | null }>): boolean {
  if (completedBefore(event, MATCH_PLAY_ORDER_FROM)) return false;
  return rounds.some((r) => parseTeeSheet(r.teeSheet ?? "")?.groups.some((g) => g.startHole !== 1) ?? false);
}

/**
 * The reader for one tournament's matches. `membersOf` says who is on a side: a fixture between sides names no player
 * of its own. `holes` is for a save, which asks of the card it is about to store.
 */
export function matchStartsIn(
  event: CompletedOn,
  rounds: ReadonlyArray<{ id: string; teeSheet?: string | null }>,
  membersOf: (teamId: string) => readonly string[],
): (m: MatchOfTheSheet, holes?: readonly HoleResult[]) => MatchStart {
  if (!anyStartOffTheFirst(event, rounds)) return () => ({ startHole: 1, wentOff: 1 });
  const sheets = new Map(rounds.map((r) => [r.id, parseTeeSheet(r.teeSheet ?? "")]));
  return (m, holes) => {
    const onIt = [m.playerAId, m.playerBId, ...membersOf(m.teamAId ?? ""), ...membersOf(m.teamBId ?? "")];
    const wentOff = startHoleOfMatch(
      sheets.get(m.stageId) ?? null,
      onIt.filter((id): id is string => !!id),
    );
    return { wentOff, startHole: storedMatchStart(holes ? [...holes] : parsedHoles(m.holes), wentOff) };
  };
}

/** The correction in a club's words, under a league's table and a match table alike. */
export const PLAY_ORDER_CORRECTED = "a match is over when the lead is more than the holes its group had left to play";

/**
 * The line under a match table whose figures moved when matches began to be read from the hole they started on, or null.
 * Said where a tournament begun before that day holds a match that reads differently from the 1st; one begun since never
 * showed the old figures, and one completed before keeps them.
 */
export function playOrderCorrected(
  event: { createdAt: Date },
  matches: ReadonlyArray<{ holes: HoleResult[]; startHole?: number; forfeitedBy?: string }>,
): string | null {
  if (event.createdAt.getTime() >= MATCH_PLAY_ORDER_FROM.getTime()) return null;
  const read = (holes: HoleResult[], start: number) => {
    const r = resolveMatch(holes, start);
    return [matchIsOver(holes, start), r.winner, r.holesWonA, r.holesWonB].join();
  };
  const moved = matches.some((m) => !m.forfeitedBy && read(m.holes, m.startHole ?? 1) !== read(m.holes, 1));
  return moved ? `Points corrected: ${PLAY_ORDER_CORRECTED}.` : null;
}

function parsedHoles(json: string): HoleResult[] {
  try {
    const holes: unknown = JSON.parse(json);
    return Array.isArray(holes) ? (holes as HoleResult[]) : [];
  } catch {
    return [];
  }
}
