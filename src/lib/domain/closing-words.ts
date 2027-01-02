import { standingsUnit } from "../format-chain";
import { isKnockoutRound } from "../stage-types";
import { matchKeptBy } from "./match-kept-by";
import { isStablefordRound } from "./week-basis";

/** What a round's close section talks about: strokes and places, points, or matches (B113); or a casual round's money, which only its own screen asks for. */
export type ClosingKind = "stroke" | "points" | "match" | "casual";

/** Said to a friend beside a casual round's waiting money: who can finish it. No name, no hole, no figure (2 Jan 2027). */
export const HOST_CAN_FINISH = "When nobody is playing on, whoever set the round up can finish it.";

/** A casual round's question before it is finished: its name, and its two answers. Never "closed"; "Not yet" is true whether they play on or a score is owed. */
export const CASUAL_ASK = { label: "Finish the round anyway?", yes: "Finish anyway", no: "Not yet" };

/**
 * IS THIS ROUND PLAYED AS MATCHES: the one answer (B142, B148), asked of the STAGE and never of whether fixtures are
 * drawn yet (arranged is not happened; the kind of a round is how it is played). A knockout is match play though
 * `matchKeptBy` answers null for it; any other round is asked of `matchKeptBy`, whose null-or-not depends on the type
 * and format alone. The status track (`StatusRound.kind`) and `closingKind` both call this.
 */
export function playedAsMatches(stage: { type: string; format: string }): boolean {
  return (
    isKnockoutRound(stage.type) ||
    matchKeptBy({ type: stage.type, format: stage.format, scoreInput: null, matchKeptBy: null }) !== null
  );
}

/**
 * WHICH WORDS A ROUND'S CLOSE SECTION SPEAKS — decided from how the round is PLAYED, never from the format's engine.
 * Four-Ball's engine is `team-aggregate`, which `standingsUnit` calls "strokes", but a four-ball cup session is a set of
 * matches with no scorecard and no place, tapped or kept on cards (B113). `matchKeptBy` is the one answer to "is this
 * round played as matches" (a medal four-ball is not: it answers null and keeps the stroke words).
 */
export function closingKind(stage: {
  type: string;
  format: string;
  scoringBasis: string;
  scoreInput: string | null;
  matchKeptBy: string | null;
}): ClosingKind {
  // A knockout is match play too, but `matchKeptBy` answers null for it (its draw files a winner per tie, nobody keeps a
  // match), so it is asked here. Its close words are drawn only once completing the tournament has closed it
  // (`closingTickShown`); its scoring window is drawn open or closed, and must not wait for a card (B132).
  if (playedAsMatches(stage)) return "match";
  return isStablefordRound(stage.scoringBasis, stage.format) ? "points" : "stroke";
}

/** The match round's folded line: how many of its matches are over (`storedMatchIsOver`, counted by the caller). */
export function matchesState(closed: boolean, finished: number, total: number, round: string): string {
  if (closed) return `${round} is closed`;
  if (total === 0) return "Open";
  if (finished >= total) return total === 1 ? "The match is finished" : `All ${total} matches finished`;
  return `${finished} of ${total} ${total === 1 ? "match" : "matches"} finished`;
}

/**
 * A LEAGUE HELD ON ITS ROUND (the rulings of 18 Dec 2026), by a match still to finish, or by the next round's own day once
 * every match is over: how many are in, and what opens the next round. The one sentence the event home, the status card, the
 * step bar and Score entry say; staff only.
 * `nextDay` is the next round's own day in the club's words, or "" where nobody dated it: only a match out holds it then.
 */
export function heldRoundWords(r: { round: string; finished: number; total: number; next: string; nextDay: string }): string {
  const left = r.total - r.finished;
  const opens = r.nextDay
    ? `on ${r.nextDay}, or sooner if you close ${r.round}`
    : `when ${left === 1 ? "the last one is in" : `the last ${left} are in`}, or when you close ${r.round}`;
  const state = matchesState(false, r.finished, r.total, r.round);
  return `${r.round}: ${state[0].toLowerCase()}${state.slice(1)}. ${r.next} opens ${opens}.`;
}

/** What a round waits for before it can be closed: a card round its last card, a match round (knockout too) its last match (B132, B139). */
export function lastToComeIn(kind: ClosingKind): string {
  return kind === "match" ? "the last match is finished" : "the last card is in";
}

/**
 * WHAT THE SCORING WINDOW SAYS ABOUT STAYING OPEN (B132): the sentence under the window's three buttons names what is
 * still to come in. A card round waits for its last card; a match round has no card, so it waits for its last match to
 * be finished (`matchesState`'s own word). One place, so the control never retypes it.
 */
export function windowWords(kind: ClosingKind): { extended: string; keptOpen: string } {
  const last = lastToComeIn(kind);
  return {
    extended: `Scores are still being accepted even though the date has passed. Set it back to follow the date once ${last}.`,
    keptOpen: `Scoring will stay open after the Play by date passes. Set it back to follow the date once ${last}.`,
  };
}

/**
 * Whether a round has the "This round is finished" tick at all. An OPEN knockout and an OPEN cup session of match points have
 * none: there is no place for closing to take (the question `RoundOnTheDay` has always asked, said once for both screens).
 *
 * EVERY ROUND ROBIN HAS IT, match points included (18 Dec 2026): one match nobody will play holds an undated league on its
 * round, and closing the round is how the committee lets it go. Match Play and Nassau had no tick, so they had no way out.
 *
 * ANY CLOSED ROUND HAS IT, to be opened with. Completing the tournament closes every round still open, a knockout too, and
 * reopening the tournament leaves them closed. A refusal that says "untick This round is finished" must never ask for a tick the
 * round does not draw: it can name a cup's singles, and a knockout whose play-off for third has a score.
 *
 * Opening a knockout again moves nothing after it: its draw waits for the rounds BEFORE it (`drawIsPublished`), no cut is taken
 * out of it, and open is how every knockout is played. Only Make results final closes one.
 */
export function closingTickShown(stage: { type: string; format: string; scoringBasis: string; closed: boolean }): boolean {
  if (stage.closed || stage.type === "Round Robin") return true;
  return stage.type !== "Bracket Stage" && standingsUnit(stage.format, stage.scoringBasis) !== "match points";
}

/**
 * Whether unticking a closed round takes the tick away with it: the round has none while it is open, so it cannot be ticked
 * again by hand, and only Make results final closes it. The words beside the tick say so. Never a round robin, which keeps it.
 */
export function tickGoesWhenOpened(stage: { type: string; format: string; scoringBasis: string }): boolean {
  return !closingTickShown({ type: stage.type, format: stage.format, scoringBasis: stage.scoringBasis, closed: false });
}

/**
 * WHAT CLOSING A ROUND SAYS ABOUT ITSELF (R12), in one place with no directive so the old Rounds screen, the redesigned
 * Score entry and a test all read the same words.
 *
 * `whole` is the paragraph the tick has always carried (the old screen draws it as it is). `short` is the line the
 * redesigned Score entry keeps beside the tick, with `whole` one tap away behind its ⓘ: the ⓘ holds the explanation,
 * never the instruction (`FieldInfo`), and the line beside the tick still says what the tick is for.
 *
 * `tickGoes` (`tickGoesWhenOpened`) is REQUIRED: "nothing is lost either way" is true only of a round that can be ticked again.
 */
export function closingWords(kind: ClosingKind, tickGoes: boolean): { short: string; whole: string; closedNote: string | null } {
  const onceOpened = tickGoes
    ? ". The tick then goes and players can enter scores again, until Make results final closes the round."
    : " — nothing is lost either way.";
  if (kind === "casual") {
    // Two to eight friends: no board, no committee and no place to lose. Finishing pays the money on the holes played; a hole can still be corrected.
    const whole = "Nobody is playing any more holes. The money is worked out on the holes that were played.";
    return { short: whole, whole, closedNote: "Finished. Untick it and friends can score again, and the money waits again. Nothing is lost either way." };
  }
  if (kind === "match") {
    // A match has no scorecard and no place (Rule 3.2a; Rule 23 for four-ball): it is decided on holes won, and an
    // unfinished one is the committee's to settle (Committee Procedures, terms of the competition). No word "card" or
    // "place" belongs here, and nothing is said about taps after the close: that is not decided (B113 side finding A).
    return {
      short: "Tell the board this round's matches are over.",
      whole:
        "Tell the board this round's matches are over, which makes its results official. A match that isn't finished keeps the holes it has, and the committee decides it. Leave it unticked while matches are still on the course.",
      closedNote: `Closed. Untick it to correct a match${onceOpened}`,
    };
  }
  const pointsBoard = kind === "points";
  return pointsBoard
    ? {
        closedNote: null,
        short: "Marks the round as played.",
        // A missed week already costs a points player the points it was
        // worth, so nothing about the board changes here. Saying so is
        // better than a control whose effect is invisible.
        whole:
          "Marks the round as played. On a points round this changes nobody's position — a missed round already costs the points it was worth.",
      }
    : {
        closedNote: `Closed. Untick it to take a late card or correct one${onceOpened}`,
        short: "Tell the board the round is over.",
        whole:
          "Tell the board the round is over, which makes its result official — the public board reads Final rather than All in. Anybody without a complete card for it is then shown without a place, the same as a card that stopped short — they have not completed the competition. Leave it unticked while cards are still coming in.",
      };
}
