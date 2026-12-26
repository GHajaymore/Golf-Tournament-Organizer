import { PUT_IT_BACK } from "./absent-pair";
import { concessionStands, lostByAbsence, type WhosePress } from "./concession-stands";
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
 *   the card is won       by the committee, from a screen that showed the concession: the card decides, for a true card corrects
 *                         one given to the wrong name. The concession is kept beneath it (`Match.under`, `domain/entry-under.ts`),
 *                         and both sides' cards and the desk say so
 *                         by anybody else (a player, a file, a page that did not show it, a course put right): the concession
 *                         decides, the scores are on the card, and where they make the side that conceded the winner it is said
 *
 * WHO IS ASKED OF `concessionStands` (Golf's ruling, 24 Dec 2026): a concession cannot be withdrawn between the players (Rule 3.2b),
 * so a phone that found signal on the way to the car turned no result round. The committee corrects its own record, and only it can.
 *
 * Won, not only played out: a match level after its last hole may still be conceded in a play-off. It is the question a
 * concession is refused by (`concessionRefusal`), so the two cannot disagree.
 *
 * ONE KEPT BENEATH ENDS with Undo concession, another concession, a result entered, a Clear, or the result being approved, by a
 * person or by the clock (`approved`). Each of those writes `under: ""`. A dispute, a signature that is not the last, and a
 * course change do not end it. A match drawn again is another pair's, and has none.
 *
 * NOT IN A CUP, where a concession is the organizer's and outlives the cards. Nor is a pair that did not turn up a concession,
 * though a league stores it as a loss (`absentSide`): the pair whose card is won did turn up, and it goes for good as before, by the
 * same press and no other.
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

/** Whether these holes make a winner over a concession that is on the row: a write asks `concessionStands` of it. */
const wonOver = (row: { forfeitedBy: string }, holes: HoleResult[], startHole: number): boolean => row.forfeitedBy !== "" && concessionRefusal(holes, startHole) !== null;

/**
 * Whether a concession on the row stands against a card that is WON, by this press. False where the card is not won: it stands there
 * whoever pressed, and there is nothing to say. Asked by a file, which leaves such a row out; the writes ask `scoreOverConcession`.
 */
export const standsOverAWonCard = (input: { row: ConcessionRow; holes: HoleResult[]; startHole: number; cup: boolean } & WhosePress): boolean =>
  !input.cup && wonOver(input.row, input.holes, input.startHole) && concessionStands({ ...input, beneath: false }) !== "may-go";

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
} & WhosePress): OverTheConcession {
  const { row, holes, startHole, entryUnder, cup, approved, now } = input;
  const won = concessionRefusal(holes, startHole) !== null;
  // On the row, it stands with the day it was settled until the card is won.
  if (row.forfeitedBy && !won) return { under: entryUnder };
  // And against a won card, but for the committee's own from a screen that drew it.
  if (standsOverAWonCard(input)) return { under: entryUnder };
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

/** Whose screen a line is for: `desk` is an organizer's, who has Undo concession, or the league's own way to put a pair's match back. Every other screen is a `phone`. */
export type LineReader = "desk" | "phone";

/** The side that conceded, where the match's own card makes that same side the winner and the concession decides all the same. */
function wonByWhoeverConceded(match: Named & { holes: string }, startHole: number): { side: "A" | "B"; margin: string } | null {
  const side = sideThatConceded(match);
  const won = side === null ? null : wonOnTheCard(match.holes, startHole);
  return won !== null && won.winner === side ? { side, margin: won.margin } : null;
}

/** Who gave the match up and who won it, whatever the card says: for a screen that shows no more of the match than its cards. Null where nobody did. */
export function concededWords(match: Named & { absentSide?: string | null }, names: { a: string; b: string }): string | null {
  const side = sideThatConceded(match);
  if (side === null) return null;
  const [gone, winner] = side === "A" ? [names.a, names.b] : [names.b, names.a];
  return `${gone} ${lostByAbsence(match) ? "did not turn up for" : "conceded"} this match, so ${winner} is the winner.`;
}

/**
 * THE OTHER LINE (Golf's words, 24 Dec 2026): the concession stands, and the card is won by the side that conceded. Without it that
 * player's phone shows a card he has won under a match he has lost. Null where the card's winner is the side the concession makes
 * the winner already, and in a cup, which is the caller's to ask (`concessionLine`).
 */
export function concessionStandsWords(match: Named & ConcessionRow, startHole: number, names: { a: string; b: string }, reader: LineReader): string | null {
  const over = wonByWhoeverConceded(match, startHole);
  const first = concededWords(match, names);
  if (over === null || first === null) return null;
  const gone = over.side === "A" ? names.a : names.b;
  const absent = lostByAbsence(match);
  return reader === "desk"
    ? `${first} The card has ${gone} winning ${over.margin}. If the card is right, press ${absent ? `${PUT_IT_BACK} on this match in the league` : "Undo concession"}.`
    : `${first} The scores on this card make ${gone} the winner, ${over.margin}, but ${absent ? "that" : "the concession"} stands. If that is wrong, tell the organizer.`;
}

/** What a file of stroke cards says of a match it worked out to a win for the side that conceded, in the import's own list. */
export function cardsInOverConcessionWords(match: Named & ConcessionRow, startHole: number, names: { a: string; b: string }): string | null {
  const over = wonByWhoeverConceded(match, startHole);
  if (over === null) return null;
  const [gone, winner] = over.side === "A" ? [names.a, names.b] : [names.b, names.a];
  const [what, how] = lostByAbsence(match) ? ["did not turn up for", "clear the match and import again"] : ["conceded", "undo the concession"];
  return `${names.a} v ${names.b}: the cards are in. ${gone} ${what} this match, so ${winner} is still the winner. If the cards are right, ${how}.`;
}

/**
 * Whether that line is true of the holes a screen is showing. The club worked it out for the holes it sent beside it, and a phone
 * or the desk shows a tap before the club has it: with 18 changed to a half the match is level, and with 18 given to the other
 * side it has another winner. So: the holes the club sent, and a match won on them.
 */
export function concessionLineHolds(sent: { holes: HoleResult[]; startHole?: number }, onScreen: readonly HoleResult[]): boolean {
  const holes = [...onScreen];
  const asSent = Array.from({ length: Math.max(holes.length, sent.holes.length) }).every((_, i) => (holes[i] ?? null) === (sent.holes[i] ?? null));
  return asSent && concessionRefusal(holes, storedMatchStart(holes, sent.startHole ?? 1)) !== null;
}

/** The history's three lines: set aside by a won card, standing again, and standing over a card the side that conceded has won. */
export const CONCESSION_BENEATH = "match.concession.beneath";
export const CONCESSION_AGAIN = "match.concession.again";
export const CONCESSION_STANDS = "match.concession.stands";

/** Whether a write set a concession aside or brought one back. `wrote` is what it put on the row; a column left out is as it was. */
export function concessionMoved(was: { forfeitedBy: string }, wrote: { forfeitedBy?: string; absentSide?: string; under?: string }): "beneath" | "again" | null {
  const now = wrote.forfeitedBy ?? was.forfeitedBy;
  // An entry put back may be a league's no-show, which nobody conceded.
  if (was.forfeitedBy === "" && now !== "") return wrote.absentSide ? null : "again";
  return was.forfeitedBy !== "" && now === "" && wrote.under?.includes('"conceded"') ? "beneath" : null;
}

/**
 * The history's line where a write leaves the concession on a card the side that conceded has now won, and it was not so before:
 * once, however often the same card is sent. Null for any other write. `was` is the row as it was read, its holes included.
 */
export function concessionStoodOver(
  was: Named & { holes: string; forfeitedBy: string; absentSide?: string },
  wrote: { holes: string; forfeitedBy?: string },
  /** Where each card is read from: a result written out reads from the 1st, whatever tee they went off. */
  starts: { was: number; now: number },
): { action: string; detail: string } | null {
  if (wrote.forfeitedBy !== undefined && wrote.forfeitedBy !== was.forfeitedBy) return null;
  const over = wonByWhoeverConceded({ ...was, holes: wrote.holes }, starts.now);
  if (over === null || wonByWhoeverConceded(was, starts.was) !== null) return null;
  const other = over.side === "A" ? was.playerBId || was.teamBId : was.playerAId || was.teamAId;
  const why = lostByAbsence(was) ? `${was.forfeitedBy} did not turn up for the match` : `The match had been conceded by ${was.forfeitedBy}`;
  return { action: CONCESSION_STANDS, detail: `The card has ${was.forfeitedBy} winning, ${over.margin}. ${why}, so ${other} is still the winner` };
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
