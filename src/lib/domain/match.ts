// Match-play resolution: everything about a match derives from its `holes[]` array.
// Reproduces the "Standings Logic" section of the handoff README exactly.

import type { HoleResult } from "./types";
import { holeStrokesReceived , allocationHoles } from "./stroke";
import { playOrder, playOrderStart } from "./next-hole";

export interface MatchResolution {
  /** Holes with a non-null value. */
  played: number;
  /** totalHoles - played. */
  remaining: number;
  /** holesWonByA - holesWonByB (positive = A leads). */
  lead: number;
  holesWonA: number;
  holesWonB: number;
  /** True once the match can no longer change hands (dormie/closed out or all holes played). */
  complete: boolean;
  /** 'A' | 'B' winner, 'H' halved; null while still in progress. */
  winner: "A" | "B" | "H" | null;
  /** Standard match-play result string: "3&2", "2 UP", "AS", or "" while in progress. */
  resultText: string;
}

/**
 * A match card in the order its holes were PLAYED (QS1, 2026-12-09).
 *
 * A card is stored in hole-NUMBER order: index 0 is the 1st. A match sent off
 * the 10th tee on a two-tee start, or off any hole in a shotgun, plays 10–18
 * and then 1–9, and Rule 3.2a(3) — a match ends when one side leads by more
 * holes than remain to be played — counts "remain" in that order. A hole's
 * number is only its label. Read in number order, a match won 3&2 on the 7th
 * green went on to be scored as the 8th and 9th were walked in, and closed
 * out, dormie and "holes to play" were all counted from the wrong hole.
 *
 * `startHole` is the POSITION on the card the match went off, 1..holes, as
 * the tee sheet stores it — never the number on the course
 * (`startHoleNumber`): a back-nine card sent off "3" went off the 12th, and
 * 12 is outside a nine-hole card, so it would be read as 1. It is OPTIONAL and
 * defaults to 1 so that no caller had to change when the domain learnt it; a
 * reader that knows the group's start passes it, and
 * `match-start-hole-is-passed.test.ts` lists every reader that does not yet.
 * The order itself is ONE rule, `playOrder` / `playOrderStart` in
 * next-hole.ts, which `nextHoleToPlay` reads too.
 */
function holesInPlayOrder(holes: HoleResult[], startHole: number): HoleResult[] {
  if (playOrderStart(startHole, holes.length) === 1) return holes;
  return playOrder(holes.length, startHole).map((n) => holes[n - 1]);
}

/**
 * Find the hole at which the match was decided, if it was.
 *
 * Rule 3.2a(3): a match ends when one side leads by more holes than remain.
 * That is a moment DURING the round, not a property of the final card — and
 * reading only the final state is how a match that ended 3&2 came to be
 * reported as "1 UP" because the players carried on and lost 17 and 18.
 *
 * The scan runs over the contiguous run of decided holes from the first one
 * PLAYED. It stops at the first undecided hole on purpose: nothing past a hole
 * with no result is known, so a match cannot be proven closed out beyond it.
 * `atIndex` is a position in PLAY order (see `holesInPlayOrder`).
 */
function closeoutOf(holes: HoleResult[], startHole = 1): { atIndex: number; remaining: number } | null {
  const played = holesInPlayOrder(holes, startHole);
  const total = played.length;
  let a = 0;
  let b = 0;
  for (let i = 0; i < total; i += 1) {
    const h = played[i];
    if (h === null) return null;
    if (h === "A") a += 1;
    else if (h === "B") b += 1;
    const remaining = total - (i + 1);
    if (Math.abs(a - b) > remaining) return { atIndex: i, remaining };
  }
  return null;
}

/**
 * The holes that COUNT: everything up to and including the closeout.
 *
 * Holes played after the match was already won are not part of the result, and
 * must not be part of the record either — a player beaten 3&2 was being
 * credited the 17th and 18th, which fed `holes-won-ratio` and
 * `fewest-holes-lost` in the standings.
 *
 * Exported because that fix was applied inside `resolveMatch` and one reader
 * was missed: `holesDiffOn`, which powers the toughest-N tiebreakers, walked
 * the raw card. So the same two extra holes were excluded from the record and
 * counted on the six hardest holes of the course — and a tiebreaker reading a
 * card differently from the result it is breaking a tie about is a tie decided
 * on a match that did not happen that way.
 *
 * A whole-card match (nobody closed out) returns the card unchanged.
 *
 * The list is in PLAY order: entry i is the (i+1)th hole played, hole number
 * `((startHole - 1 + i) % holes.length) + 1`. From the 1st tee (the default)
 * that is hole-number order, as it always was. A reader that indexes the
 * result by hole NUMBER (`holesDiffOn`'s stroke-index lookup) asks
 * `countedOnTheCard`, which lays it back.
 */
export function countedHoles(holes: HoleResult[], startHole = 1): HoleResult[] {
  const played = holesInPlayOrder(holes, startHole);
  const closeout = closeoutOf(holes, startHole);
  return closeout ? played.slice(0, closeout.atIndex + 1) : played;
}

/**
 * The same holes laid back on the CARD: entry i is hole i + 1, null where the hole was not played or came after the
 * match was won. For a reader that looks a hole up by its number, as the toughest-N steps do by stroke index.
 */
export function countedOnTheCard(holes: HoleResult[], startHole = 1): HoleResult[] {
  const order = playOrder(holes.length, startHole);
  const card: HoleResult[] = new Array(holes.length).fill(null);
  countedHoles(holes, startHole).forEach((h, i) => {
    card[order[i] - 1] = h;
  });
  return card;
}

/**
 * Whether a match is OVER — decided, not merely started.
 *
 * The distinction this exists for: `matchSettled` in services/tournament.ts
 * answers a different question with a very similar name. It is satisfied by a
 * match with ONE hole on it, which is exactly right for "which round is the
 * tournament on" — a round somebody has begun scoring is the round being
 * played — and exactly wrong for anything that pays out. A match one hole old
 * is not a result.
 *
 * That gap was load-bearing. `roundMoneyFor` fed `matchSettled` into
 * `roundMoneyIsFinal`, so a match round flipped to "final" the moment every
 * pairing had a single hole entered, and the player's EXPOSURE line — which is
 * computed only while a round is unfinished — vanished from their screen
 * mid-round. No money leaked, because every pot family refuses a provisional
 * result for its own reasons, so the screen simply went silent: no stake, no
 * standing, nothing. An empty screen reads as "nothing to report" rather than
 * as a fault, which is why it went unnoticed.
 *
 * A closeout counts, so 5&4 is over with four holes unplayed — that is what
 * `resolveMatch` already means by `complete`, and a rule that demanded
 * eighteen returned holes would refuse most real match play.
 *
 * The empty card is the trap and is guarded explicitly. `resolveMatch([])` is
 * COMPLETE: nothing is left to play, so `remaining` is zero. A scheduled match
 * nobody has touched is stored as `"[]"`, so without this line a round of
 * matches that had never been started would read as finished.
 *
 * `startHole` (optional, 1 by default) is the hole the match went off; the
 * closeout is counted in the order the holes were played (`holesInPlayOrder`).
 */
export function matchIsOver(holes: HoleResult[], startHole = 1): boolean {
  if (!holes.some((h) => h !== null)) return false;
  return resolveMatch(holes, startHole).complete;
}

/**
 * The same question of a list that may be SHORTER than the round — a card a
 * screen is still filling in. Padded to the round's length first, because a
 * short list reads as fewer holes left: five wins in a list of five would be a
 * match won 5 up with nothing to play.
 */
export function matchIsOverAfter(holes: readonly HoleResult[], holeCount: number, startHole = 1): boolean {
  return matchIsOver(Array.from({ length: holeCount }, (_, i) => holes[i] ?? null), startHole);
}

/**
 * The same question, asked of a STORED match row.
 *
 * `matchIsOver` takes parsed holes; every caller that has a database row
 * instead needs the same three lines around it — parse, treat a forfeit as
 * decided, and refuse to read a parse error as a finished match. Written once
 * because it was already written twice: `expenses.ts` has had a private copy
 * since the money gate was fixed, and `live-board.ts` grew a second one on
 * 2026-09-16 when the public board stopped calling a match final on one hole.
 *
 * Two copies of a rule this easy to get subtly wrong is how the loose and
 * strict tests came to be confused three times in the first place — see
 * `match-settled-source.test.ts`. A caller written later should not have to
 * know that a forfeit counts.
 *
 * `startHole` (optional, 1 by default): the position the match went off, as
 * for `matchIsOver`.
 */
export function storedMatchIsOver(m: { holes: string; forfeitedBy?: string | null }, startHole = 1): boolean {
  if (m.forfeitedBy) return true;
  try {
    return matchIsOver(JSON.parse(m.holes) as HoleResult[], startHole);
  } catch {
    // An unreadable card is not a finished match. Reading it as one would
    // settle a round, and money, on a parse error.
    return false;
  }
}

/**
 * WHY A CONCESSION CANNOT BE RECORDED HERE, or null (G4, ruled 12 Dec 2026). A match may be conceded only before it is
 * decided (Rule 3.2b(1)), and one won on its card is. Recorded all the same, the side bet paid the card's winner and the
 * standings the other one. A match level after its last hole is not won, so it may still be conceded in a play-off.
 * `holes` and `startHole` as `resolveMatch` takes them; the action and the screen that offers it both ask here.
 */
export const CONCESSION_AFTER_THE_MATCH =
  "This match is already won on its card, so it can't be conceded (Rule 3.2b(1)). If the card is wrong, correct the card.";
export function concessionRefusal(holes: HoleResult[], startHole: number): string | null {
  return matchIsOver(holes, startHole) && resolveMatch(holes, startHole).winner !== "H" ? CONCESSION_AFTER_THE_MATCH : null;
}

/**
 * WHICH SIDE CONCEDED OR WITHDREW, or null: `Match.forfeitedBy` holds that side's id, the player's in a singles match and
 * the team's where two sides meet. The other side won, whatever the holes on the card say (Rule 3.2b(1): a concession is
 * final), so a reader asks this before it resolves the holes.
 */
export function sideThatConceded(m: {
  forfeitedBy?: string | null;
  playerAId?: string | null;
  playerBId?: string | null;
  teamAId?: string | null;
  teamBId?: string | null;
}): "A" | "B" | null {
  const by = (m.forfeitedBy ?? "").trim();
  if (!by) return null;
  if (by === m.playerAId || by === m.teamAId) return "A";
  if (by === m.playerBId || by === m.teamBId) return "B";
  return null;
}

/**
 * `startHole` (optional, 1 by default) is the hole the match went off. The
 * closeout, `remaining` and therefore dormie are counted in PLAY order — off
 * the 10th that is 10–18 then 1–9 — because Rule 3.2a(3) counts the holes that
 * remain to be PLAYED, not the ones with higher numbers.
 */
export function resolveMatch(holes: HoleResult[], startHole = 1): MatchResolution {
  const total = holes.length;

  // `remaining` and `complete` below need the closeout itself, not only the
  // holes it selects — see the two reads further down.
  const closeout = closeoutOf(holes, startHole);
  const counted = countedHoles(holes, startHole);

  let holesWonA = 0;
  let holesWonB = 0;
  let played = 0;

  for (const h of counted) {
    if (h === null) continue;
    played += 1;
    if (h === "A") holesWonA += 1;
    else if (h === "B") holesWonB += 1;
    // 'H' (halved) counts as played but awards no hole to either side.
  }

  const remaining = closeout ? closeout.remaining : total - played;
  const lead = holesWonA - holesWonB;
  const absLead = Math.abs(lead);

  // Complete when closed out early, or when every hole has been played.
  const complete = closeout !== null || remaining === 0;

  let winner: MatchResolution["winner"] = null;
  let resultText = "";

  if (complete) {
    if (lead > 0) winner = "A";
    else if (lead < 0) winner = "B";
    else winner = "H";

    if (remaining === 0) {
      resultText = lead === 0 ? "AS" : `${absLead} UP`;
    } else {
      // Closed out early, e.g. 3 up with 2 to play -> "3&2".
      resultText = `${absLead}&${remaining}`;
    }
  }

  return { played, remaining, lead, holesWonA, holesWonB, complete, winner, resultText };
}

/**
 * Why a winner-and-margin result cannot be recorded as typed, or null when it can.
 *
 * ONE RULE FOR EVERY DOOR. A result reaches `marginToHoles` from the player's
 * screen, the console, a dictated line and an imported file, and each of those
 * had its own copy of half of this — the shape of "N&M" — and none of the
 * other half: is there a margin at all. So a named winner with an empty box
 * was stored as a halved match (see `marginToHoles`), and "won on the 19th"
 * was stored as 1 UP without a word.
 *
 * A match is won by a number of holes (Rule 3.2a(3)), and a club's result
 * sheet says which. The app does not guess it.
 *
 * Halved carries no margin: whatever is left in the box is not read.
 */
export function marginRefusal(winner: "A" | "B" | "H", margin: string, totalHoles: number): string | null {
  if (winner === "H") return null;
  const typed = (margin ?? "").trim();
  const raw = typed.toUpperCase();
  if (raw === "") return 'Say by how much — "2&1", or "1 UP" if it went to the last hole.';
  if (raw === "AS") return "All square means nobody won — choose Halved, or give the winner's margin.";

  const amp = /^(\d+)\s*&\s*(\d+)$/.exec(raw);
  if (amp) {
    const lead = parseInt(amp[1], 10);
    const toPlay = parseInt(amp[2], 10);
    // "2&3" — up two with three to play — is not a closed-out match; nine
    // times in ten it is "3&2" transposed, and stored as typed it is a card
    // the standings read as still in progress, forever.
    if (lead <= toPlay) {
      return `"${typed}" isn't a possible result — ${lead} up with ${toPlay} to play isn't a closed-out match. Did you mean "${toPlay}&${lead}"?`;
    }
    /**
     * AND ONLY A MARGIN A MATCH CAN FINISH ON (2026-10-23, found by a property
     * test). A match ends the moment one side is up by more holes than are left,
     * so it ends one or two holes clear of the holes remaining: 3&2 (the 16th
     * won from 2 up with 3 to play), 3&1 (the 17th won from dormie 2), never
     * 6&3 — that match was over at 5&4. Each of these was accepted, and stored
     * as the card `marginToHoles` builds, which `resolveMatch` then reads as
     * the result it really is: "6&3" typed, "5&4" on the board.
     */
    if (toPlay === 0) return `"${typed}" is a match that went the distance — write it "${lead} UP".`;
    if (lead + toPlay > totalHoles) return `"${typed}" can't happen over ${totalHoles} holes.`;
    if (lead > toPlay + 2) {
      return `"${typed}" can't happen — a match ${toPlay + 2} up with ${toPlay + 1} to play is already over.`;
    }
    return null;
  }
  const up = /^([1-9]\d*)\s*UP$/.exec(raw);
  if (up) {
    // Through the round a match is won 1 up or 2 up: 2 up with one to play is
    // already over, 2&1, so nothing finishes 3 up on the last green.
    if (parseInt(up[1], 10) > 2) return `"${typed}" can't happen — a match two up with one to play is over (2&1).`;
    return null;
  }
  return `"${typed}" isn't a margin — write it like "2&1" or "1 UP".`;
}

/**
 * Convert a "match result" entry (winner + margin string) into an equivalent
 * `holes[]` array so it feeds the same standings math as hole-by-hole entry.
 *
 * Accepts "N&M" (won by N with M to play), "N UP" (through the round, won by N),
 * and "AS" (all square). This is lossy — it records the net result only, not the
 * specific holes won/lost along the way (see handoff README, "Match Result Entry").
 */
export function marginToHoles(
  winner: "A" | "B" | "H",
  margin: string,
  totalHoles: number,
): HoleResult[] {
  const holes: HoleResult[] = new Array(totalHoles).fill(null);
  const raw = margin.trim().toUpperCase();

  // ONLY "HALVED" IS HALVED. This also returned every hole halved for a blank
  // margin or "AS" whoever had been named the winner — so "I won" with the
  // margin box left empty was stored as a halved match, through the player's
  // screen, the console and an imported file alike. A named winner with no
  // usable margin now falls to the minimal win below, as unreadable text
  // always has; `marginRefusal` is what stops it being asked in the first
  // place.
  if (winner === "H") {
    // All square: every hole played and halved.
    return holes.map(() => "H");
  }

  const winSym: HoleResult = winner === "A" ? "A" : "B";
  const loseSym: HoleResult = winner === "A" ? "B" : "A";

  const amp = raw.match(/^(\d+)\s*&\s*(\d+)$/);
  const up = raw.match(/^(\d+)\s*UP$/);

  let lead: number;
  let remaining: number;

  if (amp) {
    lead = parseInt(amp[1], 10);
    remaining = parseInt(amp[2], 10);
  } else if (up) {
    lead = parseInt(up[1], 10);
    remaining = 0;
  } else {
    // Unparseable margin: assume a minimal 1-up win through the round.
    lead = 1;
    remaining = 0;
  }

  const played = totalHoles - remaining;
  /**
   * The winner's holes go at the END of the played stretch, halved before.
   *
   * They used to go at the start, which reconstructed a card that contradicts
   * the result it was built from. "2 UP" over 18 became: win 1 and 2, halve
   * the rest — but that card is 2 up with one to play at the 17th, which is a
   * match that ENDED 2&1. The margin said one thing and the holes said
   * another, and resolveMatch now reads the holes.
   *
   * Building the lead as late as legally possible is the only reconstruction
   * consistent with the stated margin: the lead reaches `lead` exactly at the
   * final played hole, which is where a match that finished on that margin
   * actually reached it.
   */
  const firstWin = Math.max(0, played - lead);
  for (let i = 0; i < totalHoles; i += 1) {
    if (i >= played) holes[i] = null; // unplayed
    else if (i >= firstWin) holes[i] = winSym;
    else holes[i] = "H";
  }
  // `loseSym` is intentionally unused for played holes — the net margin is what
  // matters; halved filler preserves the correct lead without inventing losses.
  void loseSym;
  return holes;
}

/**
 * THE HOLE TO READ A STORED MATCH FROM, where the tee sheet says its group went off `startHole` (12 Dec 2026).
 *
 * The group's own start, but for a result that came in as a WINNER AND A MARGIN. `marginToHoles` writes that out as a
 * card from the 1st, wins last, whatever tee the group went off, and read from the 10th it is another match: "3&2"
 * never finishes (the two blanks fall in the middle) and "2 UP" reads 2&1. So a card that is over read from the 1st
 * goes back to the 1st when
 *   - it is not over from the group's start. No card really played from there can do that: up by more than 18 - j after
 *     holes 1 to j, with the holes from the start to the 18th already behind it, is up by more than the S - 1 - j left
 *     even if every one of those went the other way;
 *   - or it is exactly the card `marginToHoles` writes for its own result.
 */
export function storedMatchStart(holes: HoleResult[], startHole: number): number {
  if (startHole === 1 || !matchIsOver(holes, 1)) return startHole;
  if (!matchIsOver(holes, startHole)) return 1;
  const { winner, resultText } = resolveMatch(holes, 1);
  const writtenOut = winner === null ? null : marginToHoles(winner, resultText, holes.length);
  return writtenOut?.every((h, i) => h === holes[i]) ? 1 : startHole;
}

/*
 * NO SPOKEN MATCH RESULTS (Ajay, 2026-11-09). A match hole is one tap (A / Halved / B) and a
 * result is a winner and a margin; neither is dictated. The readers that turned a sentence into a
 * winner were wrong three different ways in turn (any halved word beat a named winner; then a
 * halve said with a name became that player's win; and the longer of two names took the match
 * whoever won it), and a tap cannot be misheard.
 * Strokes are still dictated (`parseStrokesTranscript`, stroke.ts): a card of numbers is many
 * presses, and "four, par, bogey" has no names in it to confuse.
 * `match-play-is-tapped-not-dictated.test.ts` holds this.
 */

/**
 * Standard handicap match-play allowance: the higher-handicap player receives
 * strokes equal to the full difference between the two players' course
 * handicaps, allocated to the hardest holes first by stroke index.
 */
export function matchStrokesGiven(
  handicapA: number,
  handicapB: number,
  strokeIndex: number[],
): { toA: number[]; toB: number[] } {
  // diff > 0 means A has the HIGHER course handicap — the weaker player — so A
  // is the one who receives.
  //
  // This was inverted, and nothing tested it: the shots went to whoever had
  // the LOWER handicap, so a scratch golfer was given four shots against a
  // 4-handicapper. Net match play has been backwards, and the failure is
  // invisible on a card — the holes just go the wrong way.
  const diff = Math.round(handicapA) - Math.round(handicapB);
  const toA = strokeIndex.map((si) => (diff > 0 ? holeStrokesReceived(diff, si, allocationHoles(strokeIndex.length)) : 0));
  const toB = strokeIndex.map((si) => (diff < 0 ? holeStrokesReceived(-diff, si, allocationHoles(strokeIndex.length)) : 0));
  return { toA, toB };
}

/**
 * Derive per-hole match-play results net of handicap from two players' gross
 * strokes-per-hole cards. A hole stays null (not yet decided) until both
 * players have a gross score recorded for it.
 */
export function deriveNetHoles(
  strokesA: (number | null)[],
  strokesB: (number | null)[],
  handicapA: number,
  handicapB: number,
  strokeIndex: number[],
  /**
   * How many holes this match is played over. Pass it.
   *
   * Without it the length is taken from the longest of the two cards and the
   * stroke index — and a nine-hole match handed an eighteen-hole index came
   * back as an eighteen-hole match with nine holes unplayed. `remaining` never
   * fell below the lead, so `absLead > remaining` was never true and a
   * nine-hole match could NEVER be completed: no result, no standings, live
   * forever. That is what killed the nine-hole member-guest shape.
   *
   * Sizing from the cards alone would be worse: a part-entered card is short,
   * and a match would report itself complete at the turn.
   */
  holeCount?: number,
): HoleResult[] {
  const { toA, toB } = matchStrokesGiven(handicapA, handicapB, strokeIndex);
  const total =
    holeCount && holeCount > 0
      ? Math.round(holeCount)
      : Math.max(strokesA.length, strokesB.length, strokeIndex.length);
  const holes: HoleResult[] = new Array(total).fill(null);
  for (let i = 0; i < total; i += 1) {
    const a = strokesA[i];
    const b = strokesB[i];
    if (a == null || b == null) continue;
    const netA = a - (toA[i] ?? 0);
    const netB = b - (toB[i] ?? 0);
    if (netA < netB) holes[i] = "A";
    else if (netB < netA) holes[i] = "B";
    else holes[i] = "H";
  }
  return holes;
}

/**
 * Where a match stands, in the words a player standing on the tee would use.
 *
 * "Alex 2 up" is a fact and half a sentence. What a match-play player asks is
 * "how many holes are LEFT" — two up with two to play is a match somebody can
 * still save, two up with one to play is over bar the handshake, and the
 * number that separates them was not on the screen. Live scoring is exactly
 * where it matters: the card is being filled in as the round is played.
 *
 * DORMIE gets its name, because golf has one and it is the state everything
 * hinges on: leading by exactly as many holes as remain. Saying "3 up with 3
 * to play" is true and misses that the match cannot now be lost.
 *
 * A finished match says what it finished by — the standard notation, from
 * `resolveMatch`, which owns the closeout rule. Nothing here recomputes it.
 */
export function matchStandingText(
  r: Pick<MatchResolution, "complete" | "winner" | "resultText" | "lead" | "remaining" | "played">,
  /** What to call the two sides. A pair's name works as well as a person's. */
  aLabel: string,
  bLabel: string,
): string {
  if (r.complete) {
    if (r.winner === "H") return "Halved";
    return `${r.winner === "A" ? aLabel : bLabel} ${r.resultText}`;
  }
  if (r.played === 0) return "Not started";

  const leader = r.lead > 0 ? aLabel : bLabel;
  const by = Math.abs(r.lead);
  // All square is the one state with no leader to name, and "with N to play"
  // still belongs on it — level with two left is a different match from level
  // with fourteen.
  if (by === 0) return `All square with ${r.remaining} to play`;
  if (by === r.remaining) return `${leader} dormie ${by}`;
  return `${leader} ${by} up with ${r.remaining} to play`;
}
