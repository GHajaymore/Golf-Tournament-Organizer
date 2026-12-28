/**
 * EVERY FIGURE EXPLAINS ITSELF (2026-10-24) — the panel's first item before
 * launch, ranked first by all five of them: a player or a secretary taps a
 * figure and is told, in one sentence, how it was worked out and which Rule it
 * follows.
 *
 * ONE RULE, ONE PLACE is the whole design. Every function here either computes
 * the figure itself and hands back the sentence beside it — `strokesOnHole`
 * calls `holeStrokesReceived`, `cardFigures` is the card's own totals,
 * `pointsOnHole` calls the very per-hole tables `cardPoints` adds up — or it
 * words a result another function already decided and returns (a countback's
 * `CountbackDecision`, a round's handicap parts from
 * `playingHandicapPartsInRound`). Nothing here works a figure out a second way,
 * so the sentence cannot disagree with the number beside it: they are one call.
 *
 * `figure-working.test.ts` reads every sentence back as a golfer would — takes
 * the numbers out of the words and does the arithmetic by the Rule — and holds
 * it to the figure on the screen.
 *
 * The citation is said in words beside the sentence, never linked: a figure is
 * read on a tee, and the Rules are a long way from there.
 */
import { holeStrokesReceived, stablefordPointsForHole, modifiedStablefordForHole, toParText, pickedUpPoints, MODIFIED_STABLEFORD_WORST } from "./stroke";
import { holesPlayed, wholeStrokes } from "./handicap";
import type { CountbackDecision } from "./stroke-countback";
import type { HandicapSource } from "./round-handicap";
import { cardPoints, cardBlanksCharged, type PointsTable } from "./card-points";
import { holeNumber } from "./hole-number";
import { holeOnCard, strokesOnCardHole } from "./hole-on-card";
import { DEFAULT_LOCALE } from "./locale-base";

/** One sentence of working, and the Rule it follows. */
export interface Working {
  says: string;
  cite: string;
}

/** The Rules the figures follow, in the words a sentence ends with. */
export const CITE = {
  allocation: "Rules of Handicapping, Appendix E",
  playing: "Rules of Handicapping, Rule 6.2a and Appendix C",
  playingWithPars: "Rules of Handicapping, Rules 6.2a and 6.2b, Appendix C",
  stableford: "Rules of Golf, Rule 21.1b",
  modified: "the tournament's Modified Stableford table",
  countback: "Committee Procedures, Section 5A",
  disqualified: "Rules of Golf, Rule 1.3c",
  noReturn: "Rules of Golf, Rule 3.3b",
  stoppedShort: "Rules of Golf, Rule 3.2a(3)",
  terms: "the terms of the competition",
} as const;

/** A handicap as golf writes one: a plus handicap is "+2", never "-2". */
export function handicapText(n: number): string {
  return n < 0 ? `+${-n}` : `${n}`;
}

/**
 * A figure that is not a whole number, to two places, in the club's own way of
 * writing a decimal — and CUT, never rounded, toward minus infinity.
 *
 * Cut so that the reader's own rounding of the printed figure lands where the
 * app's rounding of the exact one did: a figure of 13.4999… printed "13.50"
 * would be read as 14 by anybody checking, where the Rule (and the app) said 13.
 * Every half-way point is a whole number of hundredths, so a figure cut to two
 * places is on the same side of it as the figure itself. The sliver is
 * `wholeStrokes`'s: a figure that is exactly a half in arithmetic and arrives a
 * hair under it is a half.
 */
export function twoPlaces(n: number, locale: string = DEFAULT_LOCALE): string {
  const whole = Math.round(n);
  if (Math.abs(n - whole) < 1e-9) return handicapText(whole);
  const cut = Math.floor((n + 1e-9) * 100) / 100;
  // One place where the second is a nought ("24.6", not "24.60"): the same
  // figure, so the reader's rounding of it is unchanged.
  const text = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 2,
    useGrouping: false,
  }).format(Math.abs(cut));
  return cut < 0 ? `+${text}` : text;
}

const strokesWord = (n: number) => (n === 1 ? "a stroke" : `${n} strokes`);
const times = (n: number) => (n === 1 ? "one" : n === 2 ? "two" : n === 3 ? "three" : `${n}`);

/** Where a playing handicap's strokes go, in a clause. */
function spreadOf(playing: number, n: 9 | 18): string {
  if (playing === 0) return "a playing handicap of 0 receives no strokes";
  const nine = n === 9 ? " of these nine holes" : "";
  if (playing > 0) {
    const laps = Math.floor(playing / n);
    const rest = playing % n;
    const span = rest === 1 ? "stroke index 1" : `stroke index 1 to ${rest}`;
    if (laps === 0) return `its ${playing} ${playing === 1 ? "stroke goes" : "strokes go one a hole"} on ${span}${nine}`;
    if (rest === 0) return `its ${playing} strokes are ${times(laps)} on every hole${nine}`;
    return `its ${playing} strokes are ${times(laps)} on every hole${nine} and one more on ${span}`;
  }
  const given = -playing;
  const laps = Math.floor(given / n);
  const rest = given % n;
  const span = rest === 1 ? `stroke index ${n}` : `stroke index ${n - rest + 1} to ${n}`;
  const back = `a plus handicap gives ${given === 1 ? "its stroke" : `its ${given} strokes`} back from the easiest hole`;
  if (laps === 0) return `${back}, on ${span}${nine}`;
  if (rest === 0) return `${back}, ${times(laps)} on every hole${nine}`;
  return `${back}, ${times(laps)} on every hole${nine} and one more on ${span}`;
}

/**
 * THE STROKES A PLAYER RECEIVES ON ONE HOLE — the dot in the score box — and
 * why.
 *
 * `holes` is the round's length: nine-hole rounds spread a nine-hole playing
 * handicap over nine stroke indexes, 1 to 9 (`allocationHoles`). The card's
 * dots are drawn from `shots` here, and the server allocates them through this
 * function, so a dot and its sentence are one call.
 */
export function strokesOnHole(playing: number, strokeIndex: number, holes: number): { shots: number } & Working {
  const n = holesPlayed(holes);
  const p = Math.round(playing);
  const shots = holeStrokesReceived(p, strokeIndex, n);
  const lead =
    shots > 0
      ? `You get ${strokesWord(shots)} here`
      : shots < 0
        ? `You give ${strokesWord(-shots)} back here`
        : "No stroke here";
  return {
    shots,
    says: `${lead}: your playing handicap is ${handicapText(p)} and this hole is stroke index ${strokeIndex}${
      n === 9 ? " of nine" : ""
    }, and ${spreadOf(p, n)}.`,
    cite: CITE.allocation,
  };
}

/** What a round's playing handicap was priced from — `playingHandicapPartsInRound`. */
export interface HandicapParts {
  /** The figure before the allowance was taken (`resolved.exact`). */
  courseExact: number;
  /** Where that figure came from. */
  source: HandicapSource;
  /** The allowance in force, as a percentage. */
  allowance: number;
  /** Strokes for playing tees of a higher par (Rule 6.2b), or nought. */
  parStrokes: number;
  /** The playing handicap those make. */
  playing: number;
}

/**
 * HOW A ROUND'S PLAYING HANDICAP WAS WORKED OUT, from the parts the round was
 * priced with. The arithmetic is the Rule's — the allowance of the unrounded
 * figure, rounded once, then the strokes for the pars — and every number in the
 * sentence is one of the parts, so the sentence's own arithmetic gives `playing`.
 */
export function playingHandicapWorking(parts: HandicapParts, locale: string = DEFAULT_LOCALE): Working {
  const base =
    parts.source === "override"
      ? `the committee's figure of ${handicapText(Math.round(parts.courseExact))} for this round`
      : parts.source === "frozen"
        ? `your course handicap of ${twoPlaces(parts.courseExact, locale)}, as it stood when this round's first card came in`
        : `your course handicap of ${twoPlaces(parts.courseExact, locale)}`;
  const share = (parts.courseExact * parts.allowance) / 100;
  const whole = wholeStrokes(share);
  const pars =
    parts.parStrokes !== 0
      ? `, and ${parts.parStrokes} more for playing tees of a higher par than the lowest in the field`
      : "";
  const priced =
    parts.allowance === 100
      ? Number.isInteger(parts.courseExact)
        ? `${base}`
        : `${base}, rounded once to ${handicapText(whole)}`
      : `${parts.allowance}% of ${base}: ${twoPlaces(share, locale)}, rounded once to ${handicapText(whole)}`;
  return {
    says: `Your playing handicap of ${handicapText(parts.playing)} is ${priced}${pars}.`,
    cite: parts.parStrokes !== 0 ? CITE.playingWithPars : CITE.playing,
  };
}

/** A card's figures over the holes PLAYED — the totals every card prints. */
export interface CardFigures {
  gross: number;
  played: number;
  /** Par for the holes played that the card HAS a par for (see `parKnown`). */
  parThru: number;
  /**
   * False when a hole was played that the card holds no par for (P44-B1). Then
   * `parThru` is short of the holes played and `gross - parThru` is not a
   * to-par; a screen shows "–" for it, as the board does on `parKnown`.
   */
  parKnown: boolean;
  /** Strokes received on the holes played (negative for a plus handicap). */
  received: number;
  /**
   * The net, when it can be worked (`netKnown`). When it cannot, it is the
   * gross less the strokes the caller drew, and must not be shown: a screen
   * shows "–" and the working (`cardWorking`'s `net`) says why.
   */
  net: number;
  /**
   * False when a hole was played on which the round's strokes cannot be placed:
   * the card has no stroke index there and the playing handicap is not 0
   * (P44-B1). A FINISHED round is the exception: its strokes add up to the
   * playing handicap whichever holes they fall on (Rules of Handicapping 6.2,
   * Appendix E), so its net is the gross less the playing handicap.
   */
  netKnown: boolean;
  /** Played holes (0-based) the card has no par for. */
  noPar: number[];
  /** Played holes (0-based) whose strokes the card cannot place (no index). */
  noIndex: number[];
}

/**
 * THE CARD'S TOTALS — gross, par, strokes received and net over the holes
 * actually played, the rule the board totals by (`aggregateStroke`): net is the
 * gross less the strokes received on the holes played, rounded once.
 *
 * This is the one place the card works it out; the scorecard's totals row and
 * the running strip above the hole both print these figures, and the net
 * sentence is worded from the same object.
 *
 * Fails closed (P44-B1), never a default: a played hole with no par on the card
 * adds nothing to `parThru` and turns `parKnown` off, never a par of 0; a played
 * hole with no index, on a round that gives strokes, turns `netKnown` off
 * unless the round is finished (`holeOnCard`, `strokesOnCardHole`).
 * `playingHandicap` null is a card priced by nobody: the caller's strokes stand.
 */
export function cardFigures(
  strokes: readonly (number | null)[],
  pars: readonly number[],
  strokeIndex: readonly number[],
  shotsPerHole: readonly number[],
  playingHandicap: number | null,
  holes: number,
): CardFigures {
  const card = { pars, strokeIndex };
  let gross = 0;
  let played = 0;
  let parThru = 0;
  let received = 0;
  const noPar: number[] = [];
  const noIndex: number[] = [];
  for (let i = 0; i < holes; i += 1) {
    const s = strokes[i];
    if (typeof s !== "number" || !Number.isFinite(s) || s <= 0) continue;
    gross += s;
    played += 1;
    const { par } = holeOnCard(card, i, holes);
    if (par === null) noPar.push(i);
    else parThru += par;
    const here = strokesOnCardHole(card, i, holes, playingHandicap, shotsPerHole);
    if (here === null) noIndex.push(i);
    else received += here;
  }
  const finished = played >= holes;
  if (noIndex.length > 0 && finished && playingHandicap !== null) {
    // The whole round's strokes are the playing handicap, wherever they fall.
    received = Math.round(playingHandicap);
  } else if (noIndex.length > 0) {
    // Not a figure to show (`netKnown` false): the strokes the caller drew.
    received = noIndex.reduce((sum, i) => sum + (shotsPerHole[i] ?? 0), received);
  }
  return {
    gross,
    played,
    parThru,
    parKnown: noPar.length === 0,
    received,
    net: gross - Math.round(received),
    netKnown: noIndex.length === 0 || finished,
    noPar,
    noIndex,
  };
}

/**
 * THE NET SCORE, AND HOW IT WAS REACHED: the gross less the strokes received,
 * and — where the round's parts are known — how the playing handicap those
 * strokes come from was worked out. Null with nothing played.
 */
export function netWorking(
  fig: CardFigures,
  holes: number,
  playing: number,
  parts?: HandicapParts | null,
  locale: string = DEFAULT_LOCALE,
): Working | null {
  if (fig.played === 0) return null;
  const received = Math.round(fig.received);
  const all = fig.played >= holes && received === playing;
  const sum = all
    ? playing >= 0
      ? `Gross ${fig.gross} − playing handicap ${playing} = net ${fig.net}.`
      : `Gross ${fig.gross} + ${-playing} for a playing handicap of ${handicapText(playing)} = net ${fig.net}.`
    : received >= 0
      ? `Gross ${fig.gross} − the ${received} ${received === 1 ? "stroke" : "strokes"} you receive on the ${fig.played} ${
          fig.played === 1 ? "hole" : "holes"
        } played = net ${fig.net}.`
      : `Gross ${fig.gross} + the ${-received} ${-received === 1 ? "stroke" : "strokes"} you give back on the ${fig.played} ${
          fig.played === 1 ? "hole" : "holes"
        } played = net ${fig.net}.`;
  if (!parts) return { says: sum, cite: CITE.allocation };
  const ph = playingHandicapWorking(parts, locale);
  return { says: `${sum} ${ph.says}`, cite: ph.cite };
}

/**
 * STABLEFORD POINTS ON ONE HOLE, through the same per-hole tables
 * `cardPoints` adds up, with the net they were scored off.
 */
export function pointsOnHole(
  gross: number,
  par: number,
  shots: number,
  table: PointsTable,
): { points: number; net: number } & Working {
  const net = gross - shots;
  const points =
    table === "modified" ? modifiedStablefordForHole(gross, par, shots) : stablefordPointsForHole(gross, par, shots);
  const from =
    shots === 0
      ? `Net ${net} on a par ${par}`
      : shots > 0
        ? `${gross} less ${strokesWord(shots)} received is net ${net} on a par ${par}`
        : `${gross} and ${strokesWord(-shots)} given back is net ${net} on a par ${par}`;
  const pts = `${points} ${Math.abs(points) === 1 ? "point" : "points"}`;
  if (table === "modified") {
    return {
      points,
      net,
      says: `${from}: ${pts}, on the scale of 8 for an albatross, 5 an eagle, 2 a birdie, 0 a par, −1 a bogey and −3 anything worse.`,
      cite: CITE.modified,
    };
  }
  const why =
    points === 0
      ? " — a net double bogey or worse scores nothing"
      : `: 2 for a net par, ${net < par ? "one more for each stroke under" : net > par ? "one fewer for the stroke over" : "and this is one"}`;
  return { points, net, says: `${from}: ${pts}${why}.`, cite: CITE.stableford };
}

/** A hole picked up, in a sentence: the points it scores and why, whatever figure is recorded for it. */
export function pickedUpOnHole(gross: number, table: PointsTable): Working {
  return table === "modified"
    ? {
        says: `Picked up: −${-pickedUpPoints(table)} points, the worst score on the scale, because the hole was not holed out. ${gross} is recorded for the handicap.`,
        cite: CITE.modified,
      }
    : {
        says: `Picked up: 0 points, because the hole was not holed out. ${gross}, a net double bogey, is recorded for the handicap.`,
        cite: CITE.stableford,
      };
}

/** "1st", "2nd", "3rd", "4th" — a place, as a results sheet says it. */
export function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const s = teen ? "th" : n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th";
  return `${n}${s}`;
}

const stepWords = (n: number) => (n === 1 ? "the last hole" : `the last ${n} holes`);

function listSteps(steps: readonly number[]): string {
  const words = steps.map((n) => (n === 1 ? "the last hole" : `the last ${n}`));
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** One row's tie with a neighbour on the board, as the rank pass decided it. */
export interface TieWith {
  /** Who they are level with. */
  name: string;
  /** What the countback found, from THIS row's side (`a` is this row). */
  decision: CountbackDecision;
  /** The round whose card the countback read, where the board holds more than one; "" otherwise. */
  round?: string;
  /** Decided on that round's own score, the first step over several rounds, rather than on holes at the end of it. */
  wholeRound?: boolean;
  /** A play-off parted these two, and no countback did (`settleFirstPlaces`): what it was for this row. */
  playoff?: "won" | "lost";
}

/**
 * A PLACE THAT SHARES A SCORE, AND WHAT DECIDED IT — worded from the countback
 * the rank pass ran (`countbackBetween`), never from a second comparison.
 *
 * `score` is the figure the board prints for the row; `points` says the
 * countback's totals are points (most wins) rather than strokes.
 */
export function tieWorking(
  ties: readonly TieWith[],
  score: string,
  place: number,
  opts: { points: boolean },
): Working | null {
  if (ties.length === 0) return null;
  const unit = (n: number) => (opts.points ? `${n} ${n === 1 ? "point" : "points"}` : `${n}`);
  const parts = ties.map((t) => {
    if (t.playoff) return `Level with ${t.name} on ${score}; ${t.playoff} the play-off.`;
    const d = t.decision;
    const of = t.round ? ` of ${t.round}` : "";
    if (d.decidedBy) {
      const ahead = d.order < 0;
      if (t.wholeRound) {
        return `Level with ${t.name} on ${score}; ${ahead ? "ahead" : "behind"} on the last round${t.round ? `, ${t.round}` : ""}: ${unit(
          d.decidedBy.a,
        )} to ${unit(d.decidedBy.b)}.`;
      }
      return `Level with ${t.name} on ${score}; ${ahead ? "ahead" : "behind"} on the countback over ${stepWords(d.decidedBy.holes)}${of}: ${unit(
        d.decidedBy.a,
      )} to ${unit(d.decidedBy.b)}.`;
    }
    if (d.incomplete) {
      return `Shares ${ordinal(place)} with ${t.name} for now: level on ${score}, and a countback is read off finished cards.`;
    }
    if (d.levelOn.length === 0) {
      return `Shares ${ordinal(place)} with ${t.name}: level on ${score}, and a round this short has no countback.`;
    }
    return `Shares ${ordinal(place)} with ${t.name}: level on ${score}, and level on ${listSteps(d.levelOn)}${of} too, so nothing separates them.`;
  });
  return { says: parts.join(" "), cite: CITE.countback };
}

/** What a row with no place carries, for the sentence that says why. */
export interface UnplacedRow {
  ranked: boolean;
  thru: number;
  disqualified?: boolean;
  withdrew?: boolean;
  missedCut?: string;
  missedRound?: string;
  absent?: boolean;
}

/**
 * WHY A ROW ON THE BOARD HOLDS NO PLACE — DQ, WD, a missed cut, no return for a
 * closed round, or a card that stopped short — from what is stored on the row,
 * in the same order of questions `cardState` asks (so the word on the row and
 * the sentence behind it are about one fact). Null for a row with a place, or
 * one that has simply not started.
 */
export function unplacedWorking(r: UnplacedRow): Working | null {
  if (r.ranked || r.absent) return null;
  if (r.thru <= 0) {
    return r.missedRound
      ? {
          says: `No card was returned for ${r.missedRound}, and the committee has closed it, so there is no score for it (no return).`,
          cite: CITE.noReturn,
        }
      : null;
  }
  if (r.disqualified) {
    return {
      says: "Disqualified by the committee, so there is no score for the competition and no place. The cards returned are kept on the record.",
      cite: CITE.disqualified,
    };
  }
  if (r.withdrew) {
    return {
      says: "Withdrew after starting. What was returned stays on the sheet, beneath the field and without a place.",
      cite: CITE.terms,
    };
  }
  if (r.missedCut) {
    return {
      says: `Outside the cut made after ${r.missedCut}: only the players inside it play on, so this score stands without a place.`,
      cite: CITE.terms,
    };
  }
  if (r.missedRound) {
    return {
      says: `No card was returned for ${r.missedRound}, which the committee has closed (no return), so there is no total to place.`,
      cite: CITE.noReturn,
    };
  }
  return {
    says: `This card stops after ${r.thru} ${r.thru === 1 ? "hole" : "holes"} because the match ended there. A hole nobody played has no score, so the card is shown without a place.`,
    cite: CITE.stoppedShort,
  };
}

/**
 * A NET BOARD'S FIGURE: the net to-par a row prints, from the row's own gross,
 * net and par for the holes played. `toPar` is what the board prints; the
 * sentence's arithmetic (net − par) gives it, and `figure-working.test.ts`
 * holds it there.
 */
export function boardNetWorking(r: { gross: number; net: number; parThru: number; thru: number; toPar: number }): Working | null {
  if (r.thru <= 0 || r.parThru <= 0) return null;
  const received = r.gross - r.net;
  const holes = `${r.thru} ${r.thru === 1 ? "hole" : "holes"}`;
  const strokes =
    received >= 0
      ? `${r.gross} gross, less ${received} ${received === 1 ? "stroke" : "strokes"} received, is net ${r.net}`
      : `${r.gross} gross, and ${-received} ${-received === 1 ? "stroke" : "strokes"} given back, is net ${r.net}`;
  return {
    says: `${toParText(r.toPar)}: ${strokes}, against a par of ${r.parThru} for the ${holes} played.`,
    cite: CITE.allocation,
  };
}

/**
 * WHAT A CARD SAYS ABOUT A HOLE IT HOLDS NO FIGURE FOR (P44-B1) — the "why"
 * behind a hole that is not scored, in place of a figure worked off a par or
 * an index nobody entered.
 */
export const NOT_ON_CARD = {
  index: "No stroke index for this hole on the round's card, so no strokes are given here until the committee adds it.",
  par: "No par for this hole on the round's card, so it scores no points until the committee adds it.",
  indexPoints: "No stroke index for this hole on the round's card, so its strokes cannot be placed and it scores no points until the committee adds it.",
} as const;

/**
 * BEHIND THE DASH WHERE A CARD HAS NO POINTS TO SHOW (golf ruling of 24 Dec 2026, no. 7): the card holds no stroke index and
 * the player receives strokes, so `cardPoints` answers null. To the player, on their own card. Said here and not with the
 * board's sentences (`board-without-an-index.ts`), which the player's card does not load.
 */
export function noPointsYet(course: string): Working {
  return {
    says: `No points yet. ${course ? `The card for ${course}` : "The round's card"} has no stroke index, so nobody can say which holes your strokes fall on. Your scores are kept.`,
    cite: CITE.allocation,
  };
}

/** What a card is drawn from — the scorecard's own props. */
export interface CardWorkingInput {
  holes: number;
  pars: readonly number[];
  strokeIndex: readonly number[];
  strokes: readonly (number | null)[];
  shotsPerHole: readonly number[];
  playingHandicap?: number | null;
  handicapParts?: HandicapParts | null;
  pointsTable?: PointsTable | null;
  /** The holes picked up, per hole (`cardPickUps`). REQUIRED: each scores as a pick-up whatever its figure. */
  pickedUp: readonly boolean[];
  /** No more holes are coming for this card (the round is closed): a blank then scores as `cardPoints` says. REQUIRED. */
  roundOver: boolean;
  firstHole?: number;
  locale?: string;
  /** The course the card is for, named where the card has no points to show (`noPointsYet`). */
  courseName?: string;
}

/**
 * EVERY FIGURE ON A CARD AND ITS WORKING, from the card's own props — what the
 * scorecard and the running strip above the hole print, and the sentence each
 * one opens. One function so the screen has nothing to work out for itself:
 * the totals ARE `figures`, the points total is `points`' own figure, and a
 * hole's sentence is never one whose strokes disagree with the dot drawn.
 * `points` is null where nobody can say (`cardPoints`): the screen shows its dash, and `pointsWhy` says why.
 */
export function cardWorking(c: CardWorkingInput): {
  figures: CardFigures;
  points: number | null;
  hole: (i: number) => string;
  net: Working | null;
  pointsWhy: Working | null;
} {
  const playing = c.playingHandicap ?? null;
  const figures = cardFigures(c.strokes, c.pars, c.strokeIndex, c.shotsPerHole, playing, c.holes);
  const onCard = [c.strokes.slice(0, c.holes), c.pars, c.strokeIndex, c.shotsPerHole, playing, c.holes] as const;
  const unholed = { pickedUp: c.pickedUp, over: c.roundOver };
  const points = c.pointsTable ? cardPoints(...onCard, c.pointsTable, unholed) : 0;
  const blanks = c.pointsTable ? cardBlanksCharged(...onCard, c.pointsTable, unholed) : 0;
  const hasSi = c.strokeIndex.some((n) => typeof n === "number" && n > 0);
  const hole = (i: number): string => {
    const lines: string[] = [];
    const shots = c.shotsPerHole[i] ?? 0;
    // What the card holds for this hole, or that it holds nothing (P44-B1):
    // never an index of 18 or a par of 0 put in its place.
    const onCard = holeOnCard(c, i, c.holes);
    if (hasSi && playing !== null && c.shotsPerHole.length > 0) {
      if (onCard.strokeIndex !== null) {
        const w = strokesOnHole(playing, onCard.strokeIndex, c.holes);
        if (w.shots === shots) lines.push(`${w.says} (${w.cite})`);
      } else if (shots === 0) {
        // Only beside an empty box: a sentence never contradicts the dot drawn.
        lines.push(`${NOT_ON_CARD.index} (${CITE.allocation})`);
      }
    }
    const g = c.strokes[i];
    if (c.pointsTable && typeof g === "number" && g > 0 && c.pars.length > 0) {
      const cite = c.pointsTable === "modified" ? CITE.modified : CITE.stableford;
      const here = strokesOnCardHole(c, i, c.holes, playing, c.shotsPerHole);
      if (onCard.par === null) {
        lines.push(`${NOT_ON_CARD.par} (${cite})`);
      } else if (here === null) {
        lines.push(`${NOT_ON_CARD.indexPoints} (${cite})`);
      } else {
        const p = c.pickedUp[i] ? pickedUpOnHole(g, c.pointsTable) : pointsOnHole(g, onCard.par, here, c.pointsTable);
        lines.push(`${p.says} (${p.cite})`);
      }
    }
    return lines.length ? `Hole ${holeNumber(i, c.firstHole ?? 1)}: ${lines.join(" ")}` : "";
  };
  const first = c.firstHole ?? 1;
  return {
    figures,
    points,
    hole,
    net:
      playing === null
        ? null
        : figures.netKnown
          ? netWorking(figures, c.holes, playing, c.handicapParts, c.locale)
          : noNetWorking(figures, first),
    pointsWhy:
      c.pointsTable && c.pars.length > 0
        ? points === null
          ? noPointsYet(c.courseName ?? "")
          : figures.noPar.length === 0 && figures.noIndex.length === 0
            ? pointsTotalWorking(points, figures.played, c.pointsTable, blanks)
            : pointsShortWorking(points, figures, first, c.pointsTable, blanks)
        : null,
  };
}

/** "Hole 12 has" / "Holes 10, 11 and 12 have", from 0-based positions. */
function holesHave(positions: readonly number[], first: number): string {
  const n = positions.map((i) => holeNumber(i, first));
  return n.length === 1 ? `Hole ${n[0]} has` : `Holes ${n.join(", ")} have`;
}

/**
 * NO NET YET (P44-B1): a hole was played on which the round's strokes cannot be
 * placed, and the round is not finished, so the strokes received so far are
 * not known. Shown in place of a net, never beside one.
 */
function noNetWorking(fig: CardFigures, first: number): Working {
  return {
    says: `No net yet. ${holesHave(fig.noIndex, first)} no stroke index on the round's card, so the strokes received there cannot be placed until the committee adds it. Once every hole is in, the net is the gross less the whole playing handicap.`,
    cite: CITE.allocation,
  };
}

/**
 * A POINTS TOTAL ON A CARD SHORT OF A PAR OR AN INDEX: what it counts, and which
 * played holes it cannot count. The total is `cardPoints`' own figure, which
 * adds nothing on such a hole.
 */
function pointsShortWorking(points: number, fig: CardFigures, first: number, table: PointsTable, blanks: number): Working {
  const short = [...new Set([...fig.noPar, ...fig.noIndex])].sort((a, b) => a - b);
  const scored = fig.played - short.length;
  const what =
    fig.noIndex.length === 0 ? "no par" : fig.noPar.length === 0 ? "no stroke index" : "no par or no stroke index";
  return {
    says: `${points} ${points === 1 ? "point" : "points"} over the ${scored} ${scored === 1 ? "hole" : "holes"} the round's card can score${blanksCharged(blanks)}. ${holesHave(short, first)} ${what} on it, so ${
      short.length === 1 ? "it scores" : "they score"
    } nothing until the committee adds ${fig.noIndex.length === 0 ? "the par" : fig.noPar.length === 0 ? "the index" : "them"} from the club's scorecard.`,
    cite: table === "modified" ? CITE.modified : CITE.stableford,
  };
}

/**
 * THE BLANK HOLES A TOTAL CHARGED (Golf Pro, 8 Dec 2026): on a closed Modified
 * round each is -3 (`blankHolePoints`), so the sentence says the total holds them.
 */
function blanksCharged(blanks: number): string {
  if (blanks === 0) return "";
  return `, and −${-MODIFIED_STABLEFORD_WORST} for ${blanks === 1 ? "the hole" : `each of the ${blanks} holes`} left blank, as a hole not holed out once the round is closed`;
}

/**
 * A POINTS TOTAL — what the figure counts. The per-hole points are each
 * explained on the card; this says what the total is a total of.
 */
export function pointsTotalWorking(points: number, played: number, table: PointsTable, blanks: number): Working | null {
  if (played === 0) return null;
  const holes = `${played} ${played === 1 ? "hole" : "holes"}`;
  return table === "modified"
    ? {
        says: `${points} points over the ${holes} played, each hole scored on the Modified Stableford scale against its net score${blanksCharged(blanks)}. Tap a hole on the full card to see its points.`,
        cite: CITE.modified,
      }
    : {
        says: `${points} points over the ${holes} played: 2 for a net par on each hole, one more for each stroke under, one fewer for each over, and none for a net double bogey or worse. Tap a hole on the full card to see its points.`,
        cite: CITE.stableford,
      };
}
