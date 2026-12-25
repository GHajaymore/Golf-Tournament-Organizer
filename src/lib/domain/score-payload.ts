/**
 * The boundary for scores arriving from a browser.
 *
 * Every score-writing action is typed — `Array<"A" | "B" | "H" | null>`,
 * `(number | null)[]` — and every one of those types is ERASED at runtime. A
 * server action is a public HTTP endpoint, so the argument that arrives is
 * whatever the caller sent, not whatever the signature claims.
 *
 * That mattered more than "somebody could store junk", because the stored
 * value is not inert. Its LENGTH drives scoring:
 *
 *   domain/match.ts        total = holes.length
 *   domain/nassau.ts       segments front/back on holes.length > 9
 *   domain/match-tiebreak  picks tiebreak holes from holes.length
 *
 * So an array of the wrong length does not merely sit in a column — it changes
 * how a match is segmented and ranked. A round-code holder could post forty
 * entries and produce a Nassau result the course cannot generate.
 *
 * Same discipline as card-reading.ts, which already treats model output as
 * hostile: parse rather than trust, and return null rather than coerce, so a
 * caller has to decide what a bad payload means instead of silently saving a
 * repaired version of it.
 */

export type HoleResult = "A" | "B" | "H" | null;

/** Nobody plays more than this in one round; a sane ceiling for any card. */
export const MAX_HOLES = 18;

/** The most strokes a single hole may record before it is obviously not real. */
export const MAX_STROKES_PER_HOLE = 30;

/**
 * Cap and pad to the round's own hole count.
 *
 * TOO LONG is refused, because that is the whole finding: extra entries are
 * read by nassau segmentation and by the tiebreakers, so a longer array
 * changes the result rather than the row.
 *
 * TOO SHORT is padded with nulls, not refused — and getting this wrong once
 * already broke something. Requiring an exact length looks stricter and is
 * simply incorrect, because short cards legitimately exist: a CSV imported
 * with nine columns, and more commonly a round set to nine holes, scored, and
 * then changed to eighteen. Every one of those cards is loaded into the editor
 * exactly as stored (see strokesFor in the entry page, which does not pad), so
 * an exact-length rule would make them permanently unsaveable — an organizer
 * hitting Save on a real card and being told it "doesn't match this round",
 * with no way to fix it.
 *
 * Padding also normalises storage, which is better than merely tolerating the
 * short array: the card comes back the right length for its round.
 */
function fit<T>(raw: unknown[], expected: number, pad: T): unknown[] {
  const want = Math.min(MAX_HOLES, Math.max(1, Math.round(expected)));
  const out = raw.slice(0, want);
  while (out.length < want) out.push(pad);
  return out;
}

/**
 * A hole-by-hole match result, or null when the payload is not one.
 *
 * Null means "this is not a card": a non-array, or an entry that is not a
 * result. A wrong length is a shape problem and is corrected; a wrong VALUE is
 * a content problem and is refused, because there is no honest way to guess
 * what "X" on the seventh was meant to be.
 */
export function cleanHoleResults(raw: unknown, expected: number): HoleResult[] | null {
  if (!Array.isArray(raw)) return null;
  const sized = fit<HoleResult>(raw, expected, null);
  const out: HoleResult[] = [];
  for (const v of sized) {
    if (v === null || v === undefined) {
      out.push(null);
      continue;
    }
    if (v !== "A" && v !== "B" && v !== "H") return null;
    out.push(v);
  }
  return out;
}

/**
 * The cards a match save says it may have STARTED FROM (`overwritesUnseenFromAll`),
 * or null when the payload is not that: an array of one to `maxCards` hole-result
 * cards, each cleaned to the round's length by `cleanHoleResults`, and nothing
 * else. A single card sent bare, an empty list, a list past the cap, or one bad
 * card in it is refused whole — the caller's starting point is unknown, so its
 * write is not safe to take.
 */
export function cleanStartingCards(raw: unknown, expected: number, maxCards: number): HoleResult[][] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > maxCards) return null;
  const out: HoleResult[][] = [];
  for (const card of raw) {
    if (!Array.isArray(card)) return null;
    const clean = cleanHoleResults(card, expected);
    if (!clean) return null;
    out.push(clean);
  }
  return out;
}

/**
 * A stroke-play card, or null when the payload is not one.
 *
 * Rejects rather than clamps. A 0 or a negative is not a score somebody meant
 * to enter, and quietly turning it into a 1 would put a number on a
 * leaderboard that no player wrote on a card.
 */
export function cleanStrokes(raw: unknown, expected: number): (number | null)[] | null {
  if (!Array.isArray(raw)) return null;
  const sized = fit<number | null>(raw, expected, null);
  const out: (number | null)[] = [];
  for (const v of sized) {
    if (v === null || v === undefined) {
      out.push(null);
      continue;
    }
    if (!isStroke(v)) return null;
    out.push(v);
  }
  return out;
}

/**
 * WHAT A STROKE ON ONE HOLE CAN BE: a whole number from 1 to
 * MAX_STROKES_PER_HOLE. The one test of it — the typed card, a score box, a
 * spoken score and a file of cards all ask this, so a card the app stores can
 * only ever hold such a number or nothing (`a-stroke-is-one-test.test.ts`).
 * A file of cards had the range written out twice with its own 30.
 */
export function isStroke(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= MAX_STROKES_PER_HOLE;
}

/**
 * ONE HOLE'S WORTH OF TYPING, TURNED INTO A SCORE — for the browser, so that
 * the number a person can put in a box and the number this file will accept
 * are the same number.
 *
 * They were not. `cleanStrokes` above has refused anything over
 * MAX_STROKES_PER_HOLE since it was written, and it refuses the WHOLE CARD
 * rather than the hole — while every score box in the app parsed its own text
 * with its own copy of `parseInt(...) > 0`, four of them, none aware of a
 * ceiling. So a mis-keyed 99 was accepted into the card, added into the gross
 * shown on screen (measured on 2026-09-13: a demo card reading GROSS 302), and
 * then refused at the save, as a card.
 *
 * A rule enforced where the data is BUILT cannot be forgotten by a caller,
 * which is this codebase's own conclusion about `isManualFormat` and the one
 * it reaches again here. The bound now lives at the keystroke and at the
 * boundary, and both read this file.
 *
 * Returns null for "not a score", which is what an empty box is. The caller
 * decides what null means; nothing here invents a number.
 */
export function parseStroke(text: string): number | null {
  const n = parseInt(text, 10);
  return isStroke(n) ? n : null;
}

/**
 * WHAT WAS JUST TYPED INTO A BOX THAT HELD A SCORE, wherever the caret was.
 * Selecting the score first is not enough: WebKit puts the caret back as the
 * finger lifts, so a 9 typed over a 6 arrived as "69" (12 Dec 2026).
 *
 * The browser says what was typed (`data`), except on a keyboard that composes,
 * which sends the whole word: then it is what stands beside the held score. A
 * deletion answers "", all of it: a 10 with its 0 deleted is not an ace.
 *
 * Where nothing says what was typed (a paste with no `data`, a box filled in by a
 * script) the whole box is read first: a 12 put in over a 1 read as a 2.
 */
export function typedInto(text: string, held: string, how?: { inputType?: string; data?: string | null; isComposing?: boolean }): string {
  if (how?.inputType?.startsWith("delete")) return "";
  if (how?.data && !how.isComposing) return how.data;
  if (!how?.data && parseStroke(text) !== null) return text;
  if (text.length <= held.length) return text;
  for (let i = 0; i <= held.length; i += 1) {
    const after = held.slice(i);
    if (text.startsWith(held.slice(0, i)) && text.endsWith(after)) return text.slice(i, text.length - after.length);
  }
  return text;
}

/** What a person said in a score box. "nothing" is no score at all ("0", "99", a letter, a space), and it never clears one. */
export type TypedScore = { kind: "score"; strokes: number } | { kind: "cleared" } | { kind: "picked-up" } | { kind: "nothing" };

/**
 * A SCORE BOX, READ (C0, 12 Dec 2026): the pad's one box and every box of the full card, so the two cannot differ.
 * `follows`: what the box shows was typed since it was opened (`useTypedScore`), so a 0 after a 1 is a 10. Otherwise it
 * is a score held, and what was typed replaces it. An X is the pick-up of a paper card; only figures are a score, so
 * a letter typed beside a held 6 is not that 6 said again.
 */
export function readTypedScore(input: {
  text: string;
  shown: string;
  follows: boolean;
  how?: { inputType?: string; data?: string | null; isComposing?: boolean };
}): TypedScore {
  const put = input.follows ? input.text : typedInto(input.text, input.shown, input.how);
  // Emptied, or a deletion. A space typed over a score is not that.
  if (put === "") return { kind: "cleared" };
  const said = put.trim();
  if (/^\d*x$/i.test(said)) return { kind: "picked-up" };
  const strokes = /^\d+$/.test(said) ? parseStroke(said) : null;
  return strokes === null ? { kind: "nothing" } : { kind: "score", strokes };
}

/**
 * How a score is marked against par — under par ringed, over par boxed, the
 * marking a printed card uses.
 *
 * Written FOUR times before this: `ScorecardTable.markOf`,
 * `ScoreEntryClient.scoreMark`, an inline ternary in `TeamEntryClient`, and
 * `HoleByHoleCard.markStyle`. All four agreed on the thresholds and two of
 * them had already drifted on the drawing — the over-par corner was 3px in
 * `design-system.css` and 4px in the inline copy — which is how four copies of
 * a rule always end, and why the count matters more than the current
 * agreement.
 *
 * Returns the CLASS SUFFIX rather than a style object, so `.sc-score.is-over`
 * in `design-system.css` stays the one place the marking is drawn.
 */
export function scoreMark(v: number | null | undefined, par: number | null | undefined): string {
  switch (scoreKind(v, par)) {
    case "albatross":
    case "eagle":
      return " is-eagle";
    case "birdie":
      return " is-under";
    case "bogey":
      return " is-over";
    case "double":
    case "worse":
      return " is-double";
    default:
      return "";
  }
}

/** What a hole's score is, against par. */
export type ScoreKind = "albatross" | "eagle" | "birdie" | "par" | "bogey" | "double" | "worse";

/**
 * THE one answer to "what is this score": strokes minus par, named. Every mark
 * (`scoreMark`, the report's `scoreShape`) and every word (`scoreWord`, the
 * pad's names, what a screen reader hears) is a projection of this, so a
 * threshold is written once. Null when there is no score or no par to
 * measure it against — nothing is invented.
 */
export function scoreKind(strokes: number | null | undefined, par: number | null | undefined): ScoreKind | null {
  if (strokes == null || !par) return null;
  const d = strokes - par;
  if (d <= -3) return "albatross";
  if (d === -2) return "eagle";
  if (d === -1) return "birdie";
  if (d === 0) return "par";
  if (d === 1) return "bogey";
  if (d === 2) return "double";
  return "worse";
}

/**
 * What a golfer calls it, in words: a 1 is an Ace whatever the par, then
 * Albatross, Eagle, Birdie, Par, Bogey, Double bogey, and "+N" beyond.
 * Empty when there is no score or par.
 */
export function scoreWord(strokes: number | null | undefined, par: number | null | undefined): string {
  const kind = scoreKind(strokes, par);
  if (kind === null || strokes == null || !par) return "";
  if (strokes === 1) return "Ace";
  switch (kind) {
    case "albatross": return "Albatross";
    case "eagle": return "Eagle";
    case "birdie": return "Birdie";
    case "par": return "Par";
    case "bogey": return "Bogey";
    case "double": return "Double bogey";
    default: return `+${strokes - par}`;
  }
}

/**
 * WHICH hole a refused card was refused for, in a sentence a scorer can act on.
 *
 * `cleanStrokes` returns null and says nothing else, and all three callers
 * turned that into "Those scores aren't valid. Reload the round and try
 * again." Reloading DISCARDS the card and does not help — the fault is one
 * number in one box, and the message named neither. Against this app's own
 * rule that a refusal "names what is outstanding and where to answer it".
 */
export function strokeFault(raw: unknown, expected: number): string {
  if (!Array.isArray(raw)) return "Those scores didn't arrive as a card. Reload the round and try again.";
  const sized = fit<number | null>(raw, expected, null);
  for (let i = 0; i < sized.length; i += 1) {
    const v = sized[i];
    if (v === null || v === undefined) continue;
    if (typeof v !== "number" || !Number.isInteger(v)) {
      return `Hole ${i + 1} doesn't have a whole number in it. Fix that hole and save again.`;
    }
    if (v < 1) {
      return `Hole ${i + 1} reads ${v}. A score has to be at least 1 — leave it empty if it wasn't played.`;
    }
    if (v > MAX_STROKES_PER_HOLE) {
      return `Hole ${i + 1} reads ${v}, and ${MAX_STROKES_PER_HOLE} is the most this will take on one hole. Fix that hole and save again.`;
    }
  }
  return "Those scores aren't valid. Reload the round and try again.";
}

/** Who won a match, or null. Narrow enough that a typo cannot become a result. */
export function cleanWinner(raw: unknown): "A" | "B" | "H" | null {
  return raw === "A" || raw === "B" || raw === "H" ? raw : null;
}

/**
 * A margin such as "3&2", "2 up", "1 up" — free text a committee may word its
 * own way, so this bounds it rather than enumerating it.
 *
 * Long enough for anything a scorer writes, short enough that the field cannot
 * be used to store something else.
 */
export const MAX_MARGIN = 24;

export function cleanMargin(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().slice(0, MAX_MARGIN) : "";
}

/**
 * A tie's margin as a sentence names it. None is "no margin" and never "no result": her win stands, and on a draw "no result" says it is
 * gone (Golf Product Lead, 24 Dec 2026, seventeenth sheet, 3b). For the refusal and the line beside the box alike.
 */
export const marginSaid = (margin: string): string => margin || "no margin";
