import { concessionUnder, withConcession } from "./entry-under";
import { concessionRefusal, matchIsOver, resolveMatch, sideThatConceded, storedMatchStart } from "./match";
import { holesIn } from "./match-started-from";
import type { HoleResult } from "./types";

/**
 * A CONCESSION IS NOT LOST TO ONE MISTAKEN SCORE (Golf's ruling, 20 Dec 2026; built 24 Dec 2026). The one rule, for every door
 * that saves a hole or a stroke of a match: the phones' taps, the desk's holes, a stroke card, a file, a course moved, chosen
 * or corrected.
 *
 * Ann was 2 up with 2 to play and Ben conceded. A wrong score on 17 won the card 3&1, so the concession came off; the score was
 * put right, and the match was under way with nobody's concession on it. A concession is final (Rule 3.2b(2)).
 *
 *   the card is not won   the concession decides. One kept beneath goes back on the match, scored now
 *   the card is won       the card decides, for a true card corrects a concession given to the wrong name. The concession is kept
 *                         beneath it (`Match.under`, `domain/entry-under.ts`), and both sides' cards and the desk say so
 *
 * Won, not only played out: a match level after its last hole may still be conceded in a play-off. It is the question a
 * concession is refused by (`concessionRefusal`), so the two cannot disagree.
 *
 * ONE KEPT BENEATH ENDS with Undo concession, another concession, a result entered, a Clear, or the result being approved, by a
 * person or by the clock (`approved`). Each of those writes `under: ""`. A dispute, a signature that is not the last, and a
 * course change do not end it. A match drawn again is another pair's, and has none.
 *
 * NOT IN A CUP, where a concession is the organizer's and outlives the cards. Nor is a pair that did not turn up a concession,
 * though a league stores it as a loss (`absentSide`): the pair whose card is won did turn up, and it goes for good as before.
 *
 * Pure. What the doors must know of the match beyond its row is in `services/concession-kept.ts`.
 */
export interface ConcessionRow {
  holes: string;
  forfeitedBy: string;
  absentSide: string;
  under: string;
}

/** What is written of a concession, of what is kept beneath the scores, and of when the match was scored. Spread into the write. */
export interface OverTheConcession {
  under: string;
  forfeitedBy?: string;
  absentSide?: string;
  scoredAt?: Date | null;
}

export function scoreOverConcession(input: {
  /** The row as it was read: the write must ask that it is still so, `under` included. */
  row: ConcessionRow;
  /** The holes about to be stored, and where they are read from. */
  holes: HoleResult[];
  startHole: number;
  /** The entry these scores keep under them, as the door ruled it, or "". */
  entryUnder: string;
  /** A match of a team cup. */
  cup: boolean;
  /** The result on the row is approved, so nothing beneath it comes back. */
  approved: boolean;
  now: Date;
}): OverTheConcession {
  const { row, holes, startHole, entryUnder, cup, approved, now } = input;
  const won = concessionRefusal(holes, startHole) !== null;
  // On the row, it stands with the day it was settled until the card is won.
  if (row.forfeitedBy && !won) return { under: entryUnder };
  const scoredAt = matchIsOver(holes, startHole) ? now : null;
  if (cup) return { under: entryUnder, scoredAt };
  const beneath = approved ? "" : concessionUnder(row);
  const conceded = row.forfeitedBy ? (row.absentSide ? "" : row.forfeitedBy) : beneath;
  if (conceded && !won) return { under: entryUnder, forfeitedBy: conceded, absentSide: "", scoredAt: now };
  return { under: withConcession(entryUnder, conceded, JSON.stringify(holes)), forfeitedBy: "", absentSide: "", scoredAt };
}

type Named = Parameters<typeof sideThatConceded>[0];

/** "3&1", or "1 up" in a sentence, and who won it. Null where the holes have no winner. */
function wonOnTheCard(holesJson: string, startHole: number): { winner: "A" | "B"; margin: string } | null {
  const { winner, resultText } = resolveMatch(holesIn(holesJson), startHole);
  return winner === "A" || winner === "B" ? { winner, margin: resultText.replace("UP", "up") } : null;
}

/**
 * THE LINE, on both sides' cards and at the desk, for as long as a concession is kept beneath a won card. Golf's words. Null where
 * none is. Whether the result is approved is the caller's to ask first (`concessionLine`).
 */
export function concessionBeneathWords(match: Named & ConcessionRow, startHole: number, names: { a: string; b: string }): string | null {
  const conceded = sideThatConceded({ ...match, forfeitedBy: concessionUnder(match) });
  const won = wonOnTheCard(match.holes, startHole);
  if (conceded === null || won === null) return null;
  const [gone, winner] = [conceded === "A" ? names.a : names.b, won.winner === "A" ? names.a : names.b];
  return `${gone} conceded this match. The scores now make ${winner} the winner, ${won.margin}, so the scores decide. If a score is wrong, put it right and the concession stands again.`;
}

/**
 * Whether that line is true of the holes a screen is showing. The club worked it out for the holes it sent beside it, and a phone
 * or the desk shows a tap before the club has it: with 18 changed to a half the match is level, and with 17 given to the other
 * side it has another winner. So: the holes the club sent, and a match won on them.
 */
export function concessionLineHolds(sent: { holes: HoleResult[]; startHole?: number }, onScreen: readonly HoleResult[]): boolean {
  const holes = [...onScreen];
  const asSent = Array.from({ length: Math.max(holes.length, sent.holes.length) }).every((_, i) => (holes[i] ?? null) === (sent.holes[i] ?? null));
  return asSent && concessionRefusal(holes, storedMatchStart(holes, sent.startHole ?? 1)) !== null;
}

/** The history's two lines: set aside by a won card, and standing again. */
export const CONCESSION_BENEATH = "match.concession.beneath";
export const CONCESSION_AGAIN = "match.concession.again";

/** Whether a write set a concession aside or brought one back. `wrote` is what it put on the row; a column left out is as it was. */
export function concessionMoved(was: { forfeitedBy: string }, wrote: { forfeitedBy?: string; absentSide?: string; under?: string }): "beneath" | "again" | null {
  const now = wrote.forfeitedBy ?? was.forfeitedBy;
  // An entry put back may be a league's no-show, which nobody conceded.
  if (was.forfeitedBy === "" && now !== "") return wrote.absentSide ? null : "again";
  return was.forfeitedBy !== "" && now === "" && wrote.under?.includes('"conceded"') ? "beneath" : null;
}

/** That line, for a write that moved one; null for any other. Players by id: Recent changes puts the names in. */
export function concessionOnRecord(
  was: Named & { forfeitedBy: string },
  wrote: { holes: string; forfeitedBy?: string; absentSide?: string; under?: string },
  startHole: number,
): { action: string; detail: string } | null {
  const moved = concessionMoved(was, wrote);
  if (moved === "again") return { action: CONCESSION_AGAIN, detail: `Conceded by ${wrote.forfeitedBy}. The scores no longer make a winner, so the concession decides the match again` };
  const won = wonOnTheCard(wrote.holes, startHole);
  if (moved === null || won === null) return null;
  const winner = won.winner === "A" ? was.playerAId || was.teamAId : was.playerBId || was.teamBId;
  return { action: CONCESSION_BENEATH, detail: `Conceded by ${was.forfeitedBy}. The scores now make ${winner} the winner, ${won.margin}, so the scores decide. The concession is kept` };
}
