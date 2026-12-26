// Nassau: three matches played on one card — front nine, back nine, and the
// full eighteen. Each is worth the same, so a player who loses the front can
// still take the day by winning the back and the overall.
//
// This is not a new scoring engine so much as three views of one. The hole
// results come from the existing match engine; Nassau just slices them and
// resolves each slice independently.

import { resolveMatch, type MatchResolution } from "./match";
import { playOrderStart } from "./next-hole";
import type { LegsEnding } from "./match-ending";
import type { HoleResult } from "./types";
import { ninesKnown, type NineResult, type ResultOnly } from "./result-only";

export interface NassauSegment {
  key: "front" | "back" | "overall";
  label: string;
  /** Null when the segment has no completed holes yet. */
  result: MatchResolution | null;
  /** Holes belonging to this segment that have a result. */
  played: number;
  /**
   * Where this segment's answer comes from (QS2, 8 Dec 2026):
   *   card     the holes as tapped
   *   given    a match phoned in as a Final result, and its caller said who won this nine, or the result proves it (`ninesKnown`)
   *   waiting  phoned in, and nobody has said: held, never paid, shown as waiting
   *   level    phoned in HALVED with no nines given: the two nines were both halved
   *            or one each, and net to nothing either way. Settled, nobody to name
   *   conceded the other side conceded the match with this one still to be decided (`nassauWithEndings`)
   *   halved   its nine was never finished and the round is closed: the match was won and the players walked in
   */
  source: "card" | "given" | "waiting" | "level" | "conceded" | "halved";
  /** The eighteen, halved in a round whose level match goes to extra holes: said beside it, because no play-off changes it. */
  playsOn?: true;
}

export interface NassauOutcome {
  segments: NassauSegment[];
  /** Net points: +1 per segment A leads or has won, -1 per segment for B. */
  balance: number;
  /** Segments decided so far, out of three. */
  decided: number;
}

/**
 * Resolve a Nassau from the full hole-by-hole result of one match.
 *
 * A nine-hole round yields a single segment. Slicing nine holes into "front"
 * and "overall" would report the same match twice under two names, and there
 * is no back nine to report — a Nassau needs eighteen holes to be three bets.
 *
 * `startHole` (optional, 1 by default) is the position the match went off. The
 * nines keep their numbers: the front nine is holes 1-9 wherever the group
 * started. What the start changes is the ORDER the holes of each were played
 * in, and so how many are left (Rule 3.2a(3)). Off the 14th in a shotgun the
 * back nine is 14-18 and then 10-13, and the front nine, played whole in
 * between, runs 1-9.
 *
 * `resultOnly` says the match came in as a Final result (`readResultOnly`): its
 * holes are a margin written out as a card, so the nines are the ones its caller
 * GAVE, or they wait. Never read off the invented card: "2 UP" is sixteen halves
 * and two wins on 17 and 18, which paid a back nine and halved a front nobody
 * reported. The overall is the result itself, written out from the 1st, so it is
 * read from the 1st wherever the group went off. A nine the result PROVES is as good as given (`ninesKnown`), here for the points and the
 * money alike, but in a tournament made final before that rule began: `asPublished` reads the nines given and no more.
 */
export function playNassau(holes: HoleResult[], startHole = 1, resultOnly: ResultOnly | null = null, asPublished = false): NassauOutcome {
  const start = resultOnly ? 1 : playOrderStart(startHole, holes.length);
  const segment = (key: NassauSegment["key"], label: string, slice: HoleResult[], from = 1): NassauSegment => {
    const played = slice.filter((h) => h !== null).length;
    // Where in this slice play began: its own first hole, unless the group went off from inside it.
    return { key, label, result: played > 0 ? resolveMatch(slice, playOrderStart(start - from + 1, slice.length)) : null, played, source: "card" };
  };

  const overall = segment("overall", "Overall 18", holes);
  const phoned = resultOnly && overall.result?.complete ? overall.result.winner : null;
  const nines = !resultOnly || phoned === null ? null : asPublished ? resultOnly : ninesKnown(phoned, resultOnly);
  const nine = (key: "front" | "back", label: string, from: number): NassauSegment => {
    if (!nines) return segment(key, label, holes.slice(from - 1, from + 8), from);
    // A halved match with no nines given: both halved or one each, and either
    // way the two nines net to nothing. Settled, with nobody to name.
    if (phoned === "H" && nines.front === null && nines.back === null) {
      return { key, label, result: null, played: 0, source: "level" };
    }
    const given = nines[key];
    if (given === null) return { key, label, result: null, played: 0, source: "waiting" };
    return { key, label, result: givenNine(given), played: 0, source: "given" };
  };

  const segments: NassauSegment[] =
    holes.length > 9
      ? [nine("front", "Front nine", 1), nine("back", "Back nine", 10), overall]
      : [segment("overall", "Overall", holes)];

  return totalled(segments);
}

/** The three bets added up: who is ahead, and how many are decided. */
function totalled(segments: NassauSegment[]): NassauOutcome {
  let balance = 0;
  let decided = 0;
  for (const s of segments) {
    if (s.source === "level") decided += 1;
    if (!s.result) continue;
    if (s.result.complete) decided += 1;
    // Counts a lead, not only a finished segment, so the running state of the
    // bet is visible mid-round — which is the whole appeal of a Nassau.
    if (s.result.lead > 0) balance += 1;
    else if (s.result.lead < 0) balance -= 1;
  }

  return { segments, balance, decided };
}

/**
 * THE NASSAU ONCE THE MATCH HAS ENDED, the holes nobody played included (M4, 12 Dec 2026; the league's rule of 8 Dec, for
 * the money). A leg decided on its card stands whatever came after.
 *
 *   - CONCEDED: the side that conceded loses every leg not yet decided, one nobody had started included. A nine already won
 *     is not given away. The EIGHTEEN is the match itself, and a match may be conceded only before it is decided (Rule
 *     3.2b(1)): where the side that conceded has since won it on the card, those scores came after, and it has lost it. LEVEL
 *     on a full card (Golf Pro, 25 Dec 2026), it was conceded in a play-off where the round has one, and the eighteen was halved:
 *     holes 1 to 18 have no 19th. Where a level match stays level nobody plays on, so the last holes came after, and it has lost it.
 *   - NOT THERE: the pair lost before a hole was played, so none on the card is read, and it loses every leg. A BLANK card of the
 *     same length is read in its place: an empty one is one leg long, and three would pay as one.
 *   - WALKED IN: the match was won with a nine unfinished and the round is closed. That nine is halved. Where the match
 *     itself has no result, a close decides nothing: that is for the committee.
 *
 * A Final result's nines were played and not reported, so they wait for "Add the nines" and a concession takes neither. The
 * eighteen it does: in a team cup a result is stored beside the concession, which decides. The result no longer holds there, so it
 * proves no nine either (`ninesKnown`).
 *
 * A tournament completed before this rule began was paid by its card: there a leg over on the card stands (`cardStands`), and a nine
 * the result only proves was paid to nobody.
 */
export function nassauWithEndings(holes: HoleResult[], startHole: number, resultOnly: ResultOnly | null, ending: LegsEnding): NassauOutcome {
  if (ending.absent) return nassauWithEndings(holes.map(() => null), startHole, null, { ...ending, absent: false });
  const outcome = besideAPlayOff(playNassau(holes, startHole, resultOnly, ending.cardStands), ending.levelPlaysOn);
  const won = outcome.segments.some((s) => s.key === "overall" && s.result?.complete);
  const to = ending.concededBy === "A" ? "B" : ending.concededBy === "B" ? "A" : null;
  const lostSince = (s: NassauSegment) => to !== null && !ending.cardStands && s.key === "overall" && s.result?.complete === true && (s.result.winner === ending.concededBy || (s.result.winner === "H" && !ending.levelPlaysOn));
  if (resultOnly ? !outcome.segments.some(lostSince) : !to && !(ending.roundClosed && won)) return outcome;
  return totalled(
    (resultOnly ? playNassau(holes, startHole, resultOnly, true) : outcome).segments.map((s) =>
      !lostSince(s) && (resultOnly || s.result?.complete) ? s : { ...s, result: givenNine(to ?? "H"), source: to ? ("conceded" as const) : ("halved" as const) },
    ),
  );
}

/** The eighteen marked where it is halved and the match itself goes on (`NassauSegment.playsOn`). It moves no money. */
function besideAPlayOff(outcome: NassauOutcome, levelPlaysOn: boolean): NassauOutcome {
  if (!levelPlaysOn) return outcome;
  const halved = (s: NassauSegment) => s.key === "overall" && s.result?.complete === true && s.result.winner === "H";
  return { ...outcome, segments: outcome.segments.map((s) => (halved(s) ? { ...s, playsOn: true as const } : s)) };
}

/**
 * EVERY BET IN THE NASSAU IS DECIDED — not just the match (2026-10-07).
 *
 * The overall match can be over long before the back nine is: Ann 5 up at
 * the turn and winning the 10th, 11th and 12th closes the match 8&6 with the
 * back-nine bet still live, and the players walk on to the 13th to play for
 * it. Read as "the match is over", the round's money was called final on the
 * 12th green and showed "Bea pays Ann $20.00" — then $10.00 after Bea won
 * the back. Measured on a casual round's screen.
 *
 * An untouched card is not decided, the same guard `matchIsOver` keeps. `asPublished` as `playNassau` reads it.
 */
export function nassauIsDecided(holes: HoleResult[], startHole = 1, resultOnly: ResultOnly | null = null, asPublished = false): boolean {
  if (!holes.some((h) => h !== null)) return false;
  const n = playNassau(holes, startHole, resultOnly, asPublished);
  return n.decided === n.segments.length;
}

/**
 * A nine its caller gave, as a decided segment. No holes: `played` is nought
 * and nothing is counted, only who won it. A nine pays the same at 1 up or
 * 5&4, so the margin is never asked.
 */
function givenNine(winner: NineResult): MatchResolution {
  const lead = winner === "A" ? 1 : winner === "B" ? -1 : 0;
  return { played: 0, remaining: 0, lead, holesWonA: 0, holesWonB: 0, complete: true, winner, resultText: winner === "H" ? "AS" : "" };
}

/**
 * WHAT A NASSAU PAYS CAN STILL CHANGE. While the round is open, until every leg is decided. Once it is closed no more
 * holes are coming, so only a nine that was played and never reported still waits; a leg with no result pays nobody.
 * Once the TOURNAMENT is completed nothing waits (G2, 13 Dec 2026): nobody can give a nine any more, so one nobody gave
 * pays nobody, and the settle-up is final without it. `completed` is REQUIRED, so no reader goes on waiting for good.
 */
export function nassauStillOpen(outcome: NassauOutcome, ended: { roundClosed: boolean; completed: boolean }): boolean {
  if (ended.completed) return false;
  return ended.roundClosed ? outcome.segments.some((s) => s.source === "waiting") : outcome.decided < outcome.segments.length;
}

/** The nines a Final result is still waiting on, for the words and the "Add the nines" job. */
export function ninesWaiting(outcome: NassauOutcome): { front: boolean; back: boolean } {
  const waits = (key: "front" | "back") => outcome.segments.some((s) => s.key === key && s.source === "waiting");
  return { front: waits("front"), back: waits("back") };
}

/**
 * WHAT A LEG SAYS, in the words the board has always used and the result file now copies from here (H14 F2). Who won it
 * and by what ("Bea 5&4"), "Halved", "Bea won it, conceded" for a leg the other side gave away, "Waiting" / "Not given"
 * for a nine a Final result never reported, that a play-off leaves a halved eighteen as it is (R4), and, for a leg still open, where it stands ("Bea 2 up", "All square"). The
 * board and the file both call this, so they cannot say two things. `completed` is REQUIRED: the tournament is over.
 */
export function legWords(s: NassauSegment, aName: string, bName: string, completed: boolean): string {
  const res = s.result;
  const nameOf = (w: "A" | "B") => (w === "A" ? aName : bName);
  if (s.source === "waiting") return completed ? "Not given" : "Waiting";
  if (s.source === "level") return "Square with the other nine";
  if (s.source === "given" && res) return res.winner === "H" ? "Halved" : `${nameOf(res.winner as "A" | "B")} won it`;
  if (s.source === "conceded" && res) return `${nameOf(res.winner as "A" | "B")} won it, conceded`;
  if (!res) return "Not started";
  if (s.playsOn) return "Halved. A play-off does not change a Nassau.";
  if (res.complete) return res.winner === "H" ? "Halved" : `${nameOf(res.winner as "A" | "B")} ${res.resultText}`;
  return res.lead === 0 ? "All square" : `${res.lead > 0 ? aName : bName} ${Math.abs(res.lead)} up`;
}

/** A leg still being played: the only one a file may call "in play". Decided, given, conceded, waiting and level are not. */
export function legIsOpen(s: NassauSegment): boolean {
  return s.source === "card" && !!s.result && !s.result.complete;
}

/** Whose favour the balance is in, in words: "Bea up 2", or "" when it is level (the board adds "· " itself). */
export function balanceWords(balance: number, aName: string, bName: string): string {
  return balance === 0 ? "" : `${balance > 0 ? aName : bName} up ${Math.abs(balance)}`;
}
