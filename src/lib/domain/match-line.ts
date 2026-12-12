import { matchStandingText, resolveMatch } from "./match";
import { countbackDetail, countbackPassedOver } from "./match-tiebreak";
import { decidedOutcome, strokeIndexOfMatch, type MatchTiebreak } from "./standings";
import type { HoleResult, Match } from "./types";

/**
 * WHERE A ONE-OFF MATCH STANDS, IN THE WORDS TWO GOLFERS USE (2026-10-04).
 *
 * The casual match's summary screen drew the tournament standings table for
 * it: REC 1-0-0, HOLES ± +7, PTS 6.5. Every figure correct and none of them
 * what two people who have just played a match say to each other. A league's
 * points table exists to compare a field; a match between two people has one
 * answer, and golf already has the sentence for it — "Sam won 7&6", "Sam 2 up
 * through 9", "all square through 4".
 *
 * Built on `resolveMatch`, so the margin is the one every board prints — the
 * same "7&6" score entry shows above the card.
 */
export interface MatchLineInput {
  aId: string;
  bId: string;
  aName: string;
  bName: string;
  /** The stored card, one entry per hole: "A", "B", "H" or null. */
  holes: HoleResult[];
  /**
   * `Match.forfeitedBy`: the PLAYER ID of whoever conceded or withdrew, or ""
   * — the id, as `forfeitMatch` writes it and `single-match.ts` reads it, not
   * a side letter.
   */
  forfeitedBy?: string;
  /**
   * The round's all-square rule and card (QS5). Absent, or an empty sequence,
   * a level match is "Halved"; otherwise `decidedOutcome` (the table's one
   * reader) says who the countback gave it to.
   */
  tiebreak?: MatchTiebreak;
  /**
   * The position on the card the match is read from (`matchStartsIn`): the hole its group went off, 1 for the first
   * tee. Absent reads from the 1st, so a reader that has a stored match always hands it on.
   */
  startHole?: number;
}

export function matchLine({ aId, bId, aName, bName, holes, forfeitedBy = "", tiebreak, startHole }: MatchLineInput): string {
  if (forfeitedBy && (forfeitedBy === aId || forfeitedBy === bId)) {
    const aConceded = forfeitedBy === aId;
    return `${aConceded ? bName : aName} won — ${aConceded ? aName : bName} conceded`;
  }
  const r = resolveMatch(holes, startHole);
  if (r.played === 0) return "Not started — no holes on the card yet";
  if (r.complete) {
    const asMatch: Match = { id: "-", stageId: "-", groupId: "-", round: 0, playerAId: aId, playerBId: bId, holes, forfeitedBy: "", startHole };
    if (r.winner === "H" && tiebreak) {
      const outcome = decidedOutcome(asMatch, tiebreak);
      if (outcome === "A" || outcome === "B") {
        const detail = countbackDetail(holes, strokeIndexOfMatch(tiebreak.strokeIndex, asMatch), tiebreak.sequence);
        return `${outcome === "A" ? aName : bName} won on the countback${detail ? ` (${detail})` : ""}`;
      }
    }
    if (r.winner === "H") {
      const why = tiebreak ? countbackPassedOver(holes, strokeIndexOfMatch(tiebreak.strokeIndex, asMatch), tiebreak.sequence) : "";
      return `Halved — all square after ${r.played}${why ? ` (${why})` : ""}`;
    }
    return `${r.winner === "A" ? aName : bName} won ${r.resultText}`;
  }
  if (r.lead === 0) return `All square through ${r.played}`;
  return `${r.lead > 0 ? aName : bName} ${Math.abs(r.lead)} up through ${r.played}`;
}

/**
 * A STORED MATCH, SAID IN A LINE, FROM ITS COLUMN (2026-10-17, the cup
 * rehearsal) — "Blues 2 up with 4 to play", "Blues 5&4", or "" when nothing
 * has been kept.
 *
 * For a match the players kept hole by hole on a round code: it stores who won
 * each hole and no strokes, so Score entry, which totals strokes, said "No
 * score yet" beside a match three up on the board. "To play" rather than the
 * "through" above, because a cup session played on the back nine is "through
 * 12" after three holes, and this has no hole numbers to say that with. Junk
 * in the column reads as nothing kept.
 */
export function storedMatchLine(holesJson: string, aName: string, bName: string, startHole = 1): string {
  let holes: HoleResult[];
  try {
    holes = JSON.parse(holesJson) as HoleResult[];
  } catch {
    return "";
  }
  if (!Array.isArray(holes)) return "";
  const r = resolveMatch(holes, startHole);
  return r.played === 0 ? "" : matchStandingText(r, aName, bName);
}
