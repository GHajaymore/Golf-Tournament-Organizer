import { holesPlayed } from "./handicap";
import { holeNumber } from "./hole-number";
// Stroke-play scoring: gross/net/to-par from per-hole gross strokes.

export interface StrokeCard {
  gross: number;
  front: number;
  back: number;
  played: number;
  /** Gross minus handicap strokes received on the holes played so far. */
  net: number;
  /** Gross minus par of holes played (e.g. -2, +3, 0 = level). */
  toPar: number;
  /** Stableford points earned on the holes played so far (higher is better). */
  points: number;
}

/**
 * Standard USGA/R&A stroke allocation for a single hole: one stroke per full
 * lap of the card in the course handicap, plus one more on the hardest
 * `h % holeCount` holes by stroke index (1 = hardest).
 *
 * `holeCount` is the number of holes strokes are being spread across — 18 for
 * a full round, 9 for a nine-hole one. It was hardcoded to 18, which quietly
 * swallowed strokes in nine-hole rounds: a nine-hole course handicap of 10
 * allocated only 9 (SI 1–9 once each, the tenth lost) instead of a second
 * stroke landing on SI 1. Exactly the players the allowance exists for.
 */
export function holeStrokesReceived(courseHandicap: number, strokeIndex: number, holeCount = 18): number {
  const h = Math.round(courseHandicap);
  const n = holesPlayed(holeCount);

  // NO STROKE INDEX, NO STROKES (Rules of Handicapping 6.2: strokes go on holes by stroke index). A card that has
  // pars and no index stores 0 for every hole; 0 <= h % n would give EVERY hole a stroke (a scratch player 18).
  // 0 is the "missing" marker (`needsStrokeIndex`), so it receives nothing; the round-card status stops a net round
  // on such a card. Any other index outside 1..n (a hole the card does not have, the `?? 18` default of a reader
  // whose strokes outrun a nine-hole card, a fraction, NaN) is not an index either: it receives nothing, never a guess.
  // This is a READER of every screen, so it must not throw (a 500 on 60 routes, 5 Dec): a card is refused where a
  // committee SAVES it (`cardProblems`), and a net round on an index-less card is stopped by `roundCardStatus`.
  if (!Number.isInteger(strokeIndex) || strokeIndex < 1 || strokeIndex > n) return 0;

  /**
   * A PLUS HANDICAP GIVES STROKES BACK, and the arithmetic above cannot say so.
   *
   * Two pieces of JavaScript conspire. `Math.floor` rounds toward negative
   * infinity, so `Math.floor(-2 / 18)` is -1 rather than 0 — a stroke handed
   * back on EVERY hole. And `%` keeps the sign of the left operand, so
   * `-2 % 18` is -2, and no stroke index in 1..18 is ever `<= -2`, so the
   * second term never fires to correct it.
   *
   * The result was that a plus-2 gave back EIGHTEEN strokes instead of two —
   * and so did a plus-1 and a plus-5, because the magnitude was discarded
   * entirely. The best player in the field was scored about sixteen shots
   * worse than they played, in net stroke play, Stableford points, team cards,
   * net skins and every settle-up that reads them.
   *
   * The correct allocation is the mirror of receiving: strokes come back on
   * the EASIEST holes first (highest stroke index), where a receiving player
   * would be given them last. WHS puts a plus-2's two strokes on SI 18 and 17.
   */
  if (h < 0) {
    const given = -h;
    const back = Math.floor(given / n) + (strokeIndex > n - (given % n) ? 1 : 0);
    // Negating zero yields -0, which is not 0 to Object.is, renders as "-0" on
    // a scorecard, and survives arithmetic into a net total.
    return back === 0 ? 0 : -back;
  }

  return Math.floor(h / n) + (strokeIndex <= h % n ? 1 : 0);
}

/**
 * THE STROKES A BALL HAS RECEIVED ON THE HOLES IT HAS PLAYED, so far.
 *
 * Its playing handicap allocated by stroke index (Rule 6.2), counted only on a
 * hole with a score on it — so a net figure part-way round is the gross so far
 * less the strokes on those holes, never less the whole handicap. A hole with
 * no score (not reached, or nothing entered) counts for nothing.
 *
 * One function since 2026-10-23: the cup's stroke-card line (`cardLine`) and
 * the low-net pot each wrote this loop for themselves, the same way.
 */
export function strokesReceivedOnHolesPlayed(
  playing: number,
  strokes: ReadonlyArray<number | null>,
  strokeIndex: ReadonlyArray<number>,
  holeCount: number,
): number {
  let received = 0;
  for (let h = 0; h < holeCount; h += 1) {
    const s = strokes[h];
    if (typeof s !== "number" || !Number.isFinite(s) || s <= 0) continue;
    received += holeStrokesReceived(playing, strokeIndex[h] ?? 18, holeCount);
  }
  return received;
}

/**
 * The wrap base for a round, from its stroke-index array.
 *
 * Snapped to the only cards golf is played on: nine holes or eighteen. Callers
 * pass the round's own SI array, which the app slices to the round length — so
 * nine means a nine-hole round, and anything else (including the short arrays
 * tests use as shorthand) allocates on the standard eighteen. Inferring the
 * base from the raw length made a one-hole fixture hand out eighteen strokes
 * on one hole, which is not a competition anyone has played.
 */
export function allocationHoles(strokeIndexLength: number): 9 | 18 {
  return holesPlayed(strokeIndexLength);
}

/**
 * Standard Stableford points for one hole: 2 for a net par, +1 per stroke
 * better (birdie 3, eagle 4, ...), -1 per stroke worse, floored at 0 for a
 * net double-bogey or worse (a hole that bad simply scores nothing, rather
 * than going negative).
 */
export function stablefordPointsForHole(grossOnHole: number, par: number, strokesOnHole: number): number {
  const net = grossOnHole - strokesOnHole;
  return Math.max(0, 2 - (net - par));
}

/** The worst band of the Modified Stableford table: a net double bogey or worse. */
export const MODIFIED_STABLEFORD_WORST = -3;

/**
 * WHAT A HOLE PICKED UP IS WORTH on each Stableford table, whatever figure stands beside it: the worst result the
 * table can give (Rules 21.1b, 21.1c). The figure is net double bogey off the handicap of the day; corrected since,
 * it could read as a point nobody played for, so a pick-up is never priced from its figure.
 */
export const pickedUpPoints = (table: "standard" | "modified"): number => (table === "modified" ? MODIFIED_STABLEFORD_WORST : 0);

/**
 * Modified Stableford points for one hole.
 *
 * The point of the variant is that it changes how you play rather than just
 * how you count: birdies and eagles are worth enough to justify going for a
 * green, and a bogey costs you, so laying up all day loses. The scale below is
 * the widely used one (albatross 8, eagle 5, birdie 2, par 0, bogey -1, worse
 * -3); tours and clubs run their own variants, so this is a default rather
 * than a rule.
 *
 * Unlike standard Stableford there is no floor at zero — a blow-up hole is
 * meant to hurt.
 */
export function modifiedStablefordForHole(
  grossOnHole: number,
  par: number,
  strokesOnHole: number,
): number {
  const net = grossOnHole - strokesOnHole;
  const diff = net - par;
  if (diff <= -3) return 8; // albatross or better
  if (diff === -2) return 5; // eagle
  if (diff === -1) return 2; // birdie
  if (diff === 0) return 0; // par
  if (diff === 1) return -1; // bogey
  return MODIFIED_STABLEFORD_WORST; // double bogey or worse
}

/**
 * WHAT A STABLEFORD HOLE WITH NO SCORE ON IT IS WORTH (Golf Pro, 8 Dec 2026), or null where it adds nothing. The one
 * answer `cardPoints`, `aggregateStroke`, `computeStrokeCard` and `modifiedStablefordBoard` ask.
 *
 * A player who does not hole out gets the WORST result the form can give, never a better one (Rules 21.1b, 21.1c).
 * On the standard table that is zero, which a blank already adds. On the Modified table it is -3: read as 0, a blank
 * was PAR, and blanking a disaster hole beat holing out for a double bogey.
 *
 *   - `table`: the Stableford table the round is scored on, or null for none.
 *   - `over`: no more holes are coming for this card: the round is closed (`skinsRoundClosed`), or the card is
 *     finished. While a round is live a blank is a hole still to come ("thru 12"), so it stays null.
 *   - `begun`: the card holds a score on at least one hole. No card at all is not a round of -3s (`returnedRound`).
 */
export function blankHolePoints(table: "standard" | "modified" | null, over: boolean, begun: boolean): number | null {
  return table === "modified" && over && begun ? MODIFIED_STABLEFORD_WORST : null;
}

/** The holes of one round not holed out: which table prices them, which were picked up, and whether more are coming. */
export interface Unholed {
  table: "standard" | "modified" | null;
  /** The round is over for this card, so a blank is a hole not holed out (`blankHolePoints`). */
  over: boolean;
  /** The holes picked up, per hole (`cardPickUps`). */
  pickedUp: readonly boolean[];
}

export function computeStrokeCard(
  strokes: (number | null)[],
  pars: number[],
  handicap: number,
  /**
   * The card's stroke index for the holes in `strokes`. REQUIRED (2026-11-09):
   * without one this used to spread the handicap evenly, a fraction of a
   * stroke a hole, and a Stableford hole then scored 1.44 points — no hole in
   * golf scores a fraction of a point (Rule 21.1b). Strokes are given by the
   * stroke index (Rules of Handicapping 6.2) or not at all; `opts.shotsPerHole`
   * still wins over it where the caller already holds the round's allocation.
   */
  strokeIndex: readonly number[],
  /**
   * What the ROUND says, where the caller knows it better than this function can.
   *
   * Both of these were faults on the one screen that calls this. The entry card
   * printed a net total and a Stableford total derived from the raw Handicap
   * INDEX passed as `handicap`, while the dots printed beside them came from the
   * server-resolved Playing Handicap — three to five strokes apart on the same
   * screen, and one stroke apart at minimum, since Stroke Play carries a 95%
   * allowance and needs no course ratings to diverge. And it scored a Modified
   * Stableford round on the STANDARD table: two eagles and sixteen pars read 40
   * on the card and 10 on the board.
   *
   * Both are answered by letting the caller supply the truth it already holds,
   * rather than by this function guessing from an index.
   */
  opts?: {
    /**
     * Per-hole strokes received, resolved on the server.
     *
     * Wins over `handicap` outright when present. `PlayerCard.tsx` was fixed
     * this way already and its comment names this defect by location; this is
     * the same fix on the screen that comment points at.
     */
    shotsPerHole?: number[];
    /**
     * The points table this format is played on.
     *
     * Defaults to standard Stableford, which is what every existing caller
     * means. The services pick their table with `stablefordTableFor`, which
     * keys by stage because points accumulate across rounds; a screen scoring
     * one round already knows its format and asks `boardKind` directly. Either
     * way the choice is made by the caller, which is the only place that can
     * make it — this function has never been told which competition it is in.
     */
    pointsForHole?: (grossOnHole: number, par: number, strokesOnHole: number) => number;
    /** The holes not holed out, and how many holes the round has. Absent: every figure is a score and a blank adds nothing. */
    unholed?: Unholed & { holes: number };
  },
): StrokeCard {
  const pointsForHole = opts?.pointsForHole ?? stablefordPointsForHole;
  let gross = 0;
  let front = 0;
  let back = 0;
  let played = 0;
  let parPlayed = 0;
  let strokesReceived = 0;
  let points = 0;
  for (let i = 0; i < strokes.length; i += 1) {
    const s = strokes[i];
    if (s == null || !Number.isFinite(s)) continue;
    gross += s;
    played += 1;
    parPlayed += pars[i] ?? 0;
    if (i < 9) front += s;
    else back += s;
    // Allocate strokes per hole actually played, so net is accurate mid-round
    // (not the full handicap subtracted against a partial gross). Always a
    // whole number of strokes on a hole: there is no even-split fallback.
    /**
     * The round's own allocation first, then this function's best guess.
     *
     * A caller that already knows what the server allocated must not have it
     * recomputed from an index here — that is precisely how the totals and the
     * dots on the entry card came to disagree.
     */
    const holeStrokes = opts?.shotsPerHole
      ? (opts.shotsPerHole[i] ?? 0)
      : holeStrokesReceived(handicap, strokeIndex[i] ?? 18, allocationHoles(strokeIndex.length));
    strokesReceived += holeStrokes;
    const unholed = opts?.unholed;
    points += unholed?.table && unholed.pickedUp[i] ? pickedUpPoints(unholed.table) : pointsForHole(s, pars[i] ?? 0, holeStrokes);
  }
  if (opts?.unholed) {
    const { table, over, holes } = opts.unholed;
    const blank = blankHolePoints(table, over, played > 0);
    for (let i = 0; blank !== null && i < holes; i += 1) {
      const s = strokes[i];
      if (s == null || !Number.isFinite(s)) points += blank;
    }
  }
  return {
    gross,
    front,
    back,
    played,
    net: gross - strokesReceived,
    toPar: gross - parPlayed,
    points,
  };
}

export function toParText(toPar: number): string {
  if (toPar === 0) return "E";
  return toPar > 0 ? `+${toPar}` : `${toPar}`;
}

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};

/** Why a spoken reading stopped. `at`: the words as the microphone wrote them. `why` "word": one it does not know, which may be a score misheard. */
export type SpokenStop = { at: string; why: "word" | "picked-up" | "no-score" | "hole-named" | "two-of-that-name" };

/**
 * Parse a spoken sequence of hole scores — digits, number words ("four"),
 * or par/birdie/eagle/bogey/double/triple relative to each hole's par — into
 * gross strokes, starting at `startIndex` and advancing one hole per
 * recognized token. IT STOPS AT THE FIRST WORD IT CANNOT READ (26 Dec 2026):
 * see `readACard`. What came before is on its own hole and stays.
 * `firstHole`: the course's own number of the first, for "on the 11th".
 */
export function parseStrokesTranscript(transcript: string, pars: number[], startIndex: number, firstHole = 1): number[] {
  return readACard(transcript, pars, startIndex, firstHole).figures;
}

/** Where the reader above stopped, for `cardStoppedWords`: null where it read everything, or where there was no score to be heard in it. */
export function strokesStop(transcript: string, pars: number[], startIndex: number, firstHole: number): SpokenStop | null {
  return readACard(transcript, pars, startIndex, firstHole).stop;
}

/** A word that is no score, with no score anywhere in the sentence, is a sentence that held none. */
export function stopOf(why: SpokenStop["why"], at: string, words: readonly string[]): SpokenStop | null {
  return why === "word" && !words.some((_, k) => readScoreToken(words, k, 4)) ? null : { at, why };
}

/**
 * THE WORDS PASSED OVER, AND THERE ARE NO OTHERS (Golf Product Lead, 26 Dec 2026): "and", "then", "had", "got" and "made a", each with
 * or without "I". "To", "too", "for", "on" and "a" by themselves are not here, for a microphone writes them for two, four, one and eight.
 */
const JOINING = /^(?:and|then|(?:i )?(?:(?:had|got)(?: an?)?|made an?))(?= |$)/;
/** How many words of a join are said at `j`; 0 where the word there is not one. */
export function joiningWords(words: readonly string[], j: number): number {
  return JOINING.exec(words.slice(j, j + 3).join(" "))?.[0].split(" ").length ?? 0;
}

const ORDINALS = "first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth".split(" ");
/** The hole a word names, 1st to 18th in figures or words; 0 for any other. */
const holeNamedBy = (word: string | undefined): number => {
  const hole = Number(/^(\d+)(?:st|nd|rd|th)$/.exec(word ?? "")?.[1] ?? ORDINALS.indexOf(word ?? "") + 1);
  return hole <= 18 ? hole : 0;
};
/** "On the 7th", straight after the score that went on the 7th, says nothing new. */
export const onTheHole = (words: readonly string[], j: number, hole: number): boolean => words[j] === "on" && words[j + 1] === "the" && holeNamedBy(words[j + 2]) === hole;
const holeInOne = (words: readonly string[], j: number): boolean => words[j] === "hole" && words[j + 1] === "in" && /^(?:1|one)$/.test(words[j + 2] ?? "");
/** The microphone takes scores, never a hole: "five six on the 8th" from the 2nd is somebody counting from elsewhere. "Hole in one" is a score. */
export const namesAHole = (words: readonly string[], j: number): boolean => (/^holes?$/.test(words[j]) && !holeInOne(words, j)) || holeNamedBy(words[j]) > 0;

const NUMBER = `(?:\\d+|${Object.keys(NUMBER_WORDS).join("|")})`;
const NOT_A_SCORE = new RegExp(`^(?:(?:pick|picked) up|double eagle|(?:plus|minus) ${NUMBER}|[+-]\\d+|${NUMBER} (?:over|under|up|down|putts?))(?= |$)`);
/**
 * WHAT HAS A NUMBER IN IT AND IS NO SCORE: "one over" may be the hole or the round so far, "two putts" is neither, "double eagle" is an
 * albatross to some and two scores to others. The reading stops before it, in every reader.
 */
export function notAScore(words: readonly string[], j: number): { words: number; why: "picked-up" | "no-score" } | null {
  const said = NOT_A_SCORE.exec(words.slice(j, j + 2).join(" "))?.[0];
  if (said) return { words: said.split(" ").length, why: said.startsWith("pick") ? "picked-up" : "no-score" };
  return words[j] !== undefined && expandDigitRuns([words[j]]).length === 0 ? { words: 1, why: "no-score" } : null;
}

/**
 * AN UNREAD WORD MAY BE A SCORE, so nothing after it can be put on a hole. It used to be passed over: "five to six" (five, two, six)
 * put the 6 on the hole the "to" was said for, and every later score one hole early, on a card somebody certifies. A hole named that is
 * not the one just scored puts nothing in, for then the scores before it are on the wrong holes too.
 */
function readACard(transcript: string, pars: number[], startIndex: number, firstHole: number): { figures: number[]; stop: SpokenStop | null } {
  const heard = wordsAsHeard(transcript);
  const words = transcriptTokens(transcript);
  const figures: number[] = [];
  let stop: SpokenStop | null = null;
  /** Where the reading stood just after a score. */
  let scored = -1;
  let j = 0;
  while (j < words.length) {
    if (scored === j && onTheHole(words, j, holeNumber(startIndex + figures.length - 1, firstHole))) {
      j += 3;
      continue;
    }
    if (namesAHole(words, j)) return { figures: [], stop: { at: heard[j], why: "hole-named" } };
    const full = startIndex + figures.length >= pars.length;
    // Read on, after a stop or past the last hole, only for a hole named: figures there are nobody's.
    if (stop || full) {
      j += 1;
      continue;
    }
    const no = notAScore(words, j);
    const run = no ? [] : expandDigitRuns([words[j]]);
    const read = no ? null : readScoreToken(words, j, pars[startIndex + figures.length] ?? 4);
    if (run.length > 1) {
      figures.push(...run.slice(0, pars.length - startIndex - figures.length).map(Number));
      scored = j += 1;
    } else if (read && read.value >= 1) {
      // Under 1 is no score: "zero", or an albatross heard on a par 3.
      figures.push(read.value);
      scored = j = read.next;
    } else if (!no && joiningWords(words, j) > 0) j += joiningWords(words, j);
    else {
      stop = stopOf(no?.why ?? "word", heard.slice(j, j + (no?.words ?? 1)).join(" "), words);
      // Nothing after it is read, whether or not it is said.
      if (!stop) return { figures, stop };
      j += 1;
    }
  }
  return { figures, stop };
}

/**
 * "4536" IS FOUR HOLES, NOT A SCORE OF FOUR THOUSAND.
 *
 * Speech recognition returns digits the way they were said. Read a card at
 * speed — "four five three six" — and the recogniser hands back the single
 * token `4536`, which `readScoreToken` matched with `/^\d+$/` and turned into
 * ONE hole scored 4536. A player reading their card straight off got one
 * absurd number and seventeen empty holes.
 *
 * Reported from the player app on 2026-09-21: dictation has to advance a hole
 * per figure the way typing "4 5 3 6" already does.
 *
 * TEN, ELEVEN AND TWELVE SURVIVE WHOLE, which is the only interesting part.
 * They are real scores on a hole — `NUMBER_WORDS` goes up to twelve for that
 * reason — so splitting them would turn a 10 into a 1 and a 0, and 0 is not a
 * score at all. Everything longer, or any other pair, is a run of single-figure
 * holes.
 *
 * A 13 or worse is not read at all (26 Dec 2026): it was two holes, and "4 13 5"
 * then put the 5 a hole late on a player's own card, which saves as it fills.
 *
 * Only the whole-card reader uses this. The one-hole, whole-group dictation in
 * `score-entry-input.ts` shares `readScoreToken` but not this: there a pair of
 * figures is two PLAYERS on one hole, and splitting would be right for the
 * wrong reason.
 */
export function expandDigitRuns(tokens: readonly string[]): string[] {
  const out: string[] = [];
  for (const t of tokens) {
    if (/^\d{2,}$/.test(t) && !["10", "11", "12"].includes(t)) {
      /**
       * A RUN CONTAINING A ZERO, OR A ONE, IS DROPPED WHOLE, not silently
       * repaired: "13" is a 13 as likely as a 1 and a 3.
       *
       * 0 is not a score, so "405" is not four, nothing, five — it is a run
       * this cannot read. A first version pushed the 4 and the 5 and skipped
       * the 0, which guesses, and a wrong guess here does not lose one hole:
       * every score after it moves up one.
       *
       * That rule is `parseTypedCard`'s, in its own words — "'4510' could be
       * 4,5,10 or 4,5,1,0; a card is not the place to guess" — and it is the
       * house rule rather than a new one. The readers stop where the run was
       * said (`notAScore`), so no score after it is put on a hole.
       */
      if (/[01]/.test(t)) continue;
      for (const d of t) out.push(d);
      continue;
    }
    out.push(t);
  }
  return out;
}

/** A spoken transcript as the words it is said back in. A hyphen joins two words ("double-bogey"); before a figure, on its own, it is a minus. */
export function wordsAsHeard(transcript: string): string[] {
  return transcript.replace(/([^\s,.])-/g, "$1 ").replace(/-(?!\d)/g, " ").split(/[\s,.]+/).filter(Boolean);
}

/** The same in lower case, as the readers walk it. */
export function transcriptTokens(transcript: string): string[] {
  return wordsAsHeard(transcript).map((word) => word.toLowerCase());
}

/**
 * One score read off the words at `j`, or null when they are not a score.
 *
 * The single reading of "double bogey", "par", "four", "5" — shared by the
 * whole-card dictation above and the one-hole, whole-group dictation in
 * `score-entry-input.ts`, so the two cannot come to disagree about what a
 * word means. `next` is where reading resumes: two words for "double bogey".
 */
export function readScoreToken(tokens: readonly string[], j: number, par: number): { value: number; next: number } | null {
  const t = tokens[j];
  if (t === undefined) return null;
  if (t === "double" && tokens[j + 1] === "bogey") return { value: par + 2, next: j + 2 };
  if (t === "triple" && tokens[j + 1] === "bogey") return { value: par + 3, next: j + 2 };
  if (t === "double") return { value: par + 2, next: j + 1 };
  if (t === "triple") return { value: par + 3, next: j + 1 };
  if (t === "bogey") return { value: par + 1, next: j + 1 };
  if (t === "par") return { value: par, next: j + 1 };
  if (t === "birdie") return { value: par - 1, next: j + 1 };
  if (t === "eagle") return { value: par - 2, next: j + 1 };
  if (t === "albatross") return { value: par - 3, next: j + 1 };
  if (holeInOne(tokens, j)) return { value: 1, next: j + 3 };
  if (/^\d+$/.test(t)) return { value: parseInt(t, 10), next: j + 1 };
  if (Object.prototype.hasOwnProperty.call(NUMBER_WORDS, t)) return { value: NUMBER_WORDS[t], next: j + 1 };
  return null;
}

/**
 * Re-rank a slice of a card's stroke index to 1..N for the holes being played.
 *
 * A stroke index is a ranking of eighteen holes against each other. Take nine
 * of them for a front- or back-nine game and the numbers that come with them
 * are still 1..18 — the front nine of a normal card carries the odd values
 * 1,3,5,…,17 — but the allocation has to compare them against 1..9.
 *
 * Left un-ranked, the comparison `strokeIndex <= handicap % 9` is false for
 * nearly every hole, so every player received exactly `floor(handicap / 9)`
 * strokes: a blanket one-a-hole for anyone from 9 to 17, and none at all below
 * 9. In a Thursday-night nine where the field is bunched, that hands the same
 * stroke to everybody, every hole halves, no skin is ever won outright, and
 * the pot refunds itself. It is the reason this was reported as "the pot never
 * pays".
 *
 * Ranking preserves the relative difficulty the club set, which is the only
 * thing the eighteen-hole numbers are really saying. It is `rankNine`
 * (hole-number.ts), the one ranking, under the name the pots ask for.
 */
export { rankNine as rankStrokeIndex } from "./hole-number";
