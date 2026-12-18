/**
 * The tournament's SCORING and the rounds' TYPES, disagreeing.
 *
 * Two settings, in two places:
 *
 *   `Event.format`   "match" or "stroke": "Overall result" on Event set-up.
 *   `Stage.type`     Round Robin, Stroke Play Round, Bracket… Set on Rounds &
 *                    formats. This decides whether anybody is playing anybody.
 *
 * SINCE 14 DEC 2026 THE SETTING DECIDES NO RESULT. The rounds say which of
 * them count and whether cards or match points decide (`overallRounds`,
 * `decidedBy`), so set to opposite answers the board, the report and the
 * winner are the same; only an event completed before 12 Dec 2026 keeps the
 * table it was published on. The warning is that the name of the setting does
 * not match what is being played.
 *
 * WHAT IT DID UNTIL THEN, measured and not reasoned about. On 2026-09-09 a single-round tournament was
 * built through the ordinary flow — four players, two flights, one Stroke Play
 * Round, four cards returned at 71, 72, 74 and 76. `Event.format` was still
 * "match", because it is a column default and no part of adding a round
 * touches it. The leaderboard rendered its match-points table: P, W, L, ½,
 * HOLES ±, PTS, every cell zero, the field in seed order, and the player who
 * actually shot 71 in second place. Nothing anywhere said why.
 *
 * SO WHY WARN RATHER THAN FIX IT AUTOMATICALLY. Scoring is a real control an
 * organizer sets on purpose, and a mixed tournament — a round robin that feeds
 * a stroke-play final — is a thing clubs run. Rewriting the column whenever a
 * round changed would flip it back and forth under somebody who meant it. The
 * app's job here is to stop a contradiction shipping SILENTLY, which is the
 * part that was missing.
 *
 * Pure, so the same sentence can be shown where the mismatch is created
 * (Rounds & formats) and where it does the damage (the leaderboard) without
 * the two coming to describe it differently.
 */

/** The rounds this cares about: the ones the field actually plays. */
export interface ScoredRound {
  /** `Stage.type` — Round Robin, Stroke Play Round, and so on. */
  type: string;
  /** Whether that type pits somebody against somebody. From `isHeadToHead`. */
  headToHead: boolean;
}

export interface ScoringMismatch {
  /** What the event is set to score by. */
  scoring: "match" | "stroke";
  /** The sentence to show, naming the disagreement and the remedy. */
  message: string;
}

/**
 * Whether the event's Scoring can rank anything the rounds produce.
 *
 * Null when it can, which is the ordinary case and the answer for anything
 * this cannot be sure about — no rounds yet, or a tournament holding both
 * kinds, where "match" and "stroke" are each defensible and the organizer is
 * the one who knows which.
 */
export function scoringMismatch(
  eventFormat: string,
  rounds: readonly ScoredRound[],
): ScoringMismatch | null {
  // Nothing to disagree with yet. A tournament with no rounds is mid-setup,
  // and the rail already says so.
  if (rounds.length === 0) return null;

  const scoring: "match" | "stroke" = eventFormat === "stroke" ? "stroke" : "match";
  const anyHeadToHead = rounds.some((r) => r.headToHead);
  const allHeadToHead = rounds.every((r) => r.headToHead);

  /**
   * A MIXED tournament is not a mismatch, and it FALLS OUT of the two tests
   * below rather than being excluded by a line of its own.
   *
   * A round robin that feeds a stroke-play final has rounds of both kinds, and
   * neither setting names them both. The rounds decide it either way, so there
   * is nothing for the organizer to put right on a tournament that is set up
   * correctly.
   *
   * There WAS an `if (anyHeadToHead && !allHeadToHead) return null` here, and
   * the mutation test said it was decoration: deleting it left every case
   * green, because a mixed set satisfies neither `!anyHeadToHead` nor
   * `allHeadToHead`. It is gone rather than kept as belt and braces — a
   * redundant guard is a second place for this rule to live, and the two would
   * eventually disagree. The behaviour is still pinned by its own test.
   */
  /**
   * WHAT THE MISMATCH STILL BREAKS, said as that (2026-10-08).
   *
   * These messages were written when every board ranked by this setting, so a
   * mismatch really did empty the leaderboard. Boards rank each round by its
   * OWN format now (`boardIsStroke`), and walked as the tournament grid's
   * round robin the banner read "Nothing here can be ranked" above a table
   * ranking all four players correctly. What still reads the setting is
   * whatever is DECIDED from the standings — the players a knockout is seeded
   * from and a cut is made on (`liveQualifiers`, the cut candidates) — so that
   * is what the organizer is told.
   *
   * AND THEN NOT EVEN THAT, FOR A CUT (J31, 2026-11-07). A cut is taken on a
   * card or a table by `cutFeederOf`'s kind; neither engine ever read the
   * setting, and since J31 the board does not either
   * (`one-reading-of-a-cut.test.ts`). A knockout fed by a round is seeded on
   * that round's own format (`qualifiesOnCards`). So the words no longer warn
   * of a cut "made on stroke totals" — they say the rounds are ranked and cut
   * on their own results, and the setting should be put right to match.
   */
  if (scoring === "match" && !anyHeadToHead) {
    return {
      scoring,
      message:
        "This tournament is set to Match play, but no round in it is played head to head. Each round is still ranked and cut on its own scores. Set Scoring to Stroke play on Event details so the setting matches the rounds.",
    };
  }

  if (scoring === "stroke" && allHeadToHead) {
    return {
      scoring,
      message:
        "This tournament is set to Stroke play, but every round in it is played head to head. Each round is still ranked and cut on its own results. Set Scoring to Match play on Event details so the setting matches the rounds.",
    };
  }

  return null;
}
