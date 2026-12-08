import { decimalPoint } from "./decimal-text";

/**
 * A BILL SPLIT BY PERCENTAGES IS KEPT AS IT WAS TYPED (QA finding F5, 2026-12-07).
 *
 * The shared-costs form offers "By percent" for the corporate day where somebody
 * covers 60%. It read each box, ROUNDED it to a whole percent, and accepted the
 * split when the rounded figures came to 100. So 50.4 / 49.6 of $100.00 came to
 * 50 + 50 = 100, was accepted, and was recorded as $50.00 / $50.00 — forty cents
 * moved from one person to the other with nothing on screen to say so. 33.3 /
 * 33.3 / 33.4 was recorded as an even three-way split, and eight people at 12.5%
 * each were stored as eight weights of 13.
 *
 * THE RULE, in one place:
 *
 *  1. A percentage is read ONCE, here (`basisPointsFrom`), off the text, as an
 *     exact whole number of BASIS POINTS — hundredths of a percent, so 50.4% is
 *     5040 and 12.5% is 1250. Up to two decimal places; a third is refused in
 *     words, never rounded, because a rounded percentage is a different split.
 *     A decimal comma is the same figure ("12,5" is 12.5, `decimalPoint`).
 *  2. A percent line must come to EXACTLY 100% (10,000 basis points), or it is
 *     refused with what is left or over (`percentSplitRefusal`) — the same
 *     sentence on the form and from the server.
 *  3. It is STORED as those basis points in `ExpenseShare.weight`, the column the
 *     schema already has: a weight is relative, so 5040 : 4960 divides a bill
 *     exactly as 50.4% : 49.6% does, and nothing needed a migration.
 *  4. The cents are worked out ONCE, by the app's one divider, `splitExactly`
 *     (`domain/money.ts`, reached through `shareOf`): each person gets the whole
 *     cents of `total x basisPoints / 10,000`, and the cents left over go one at a
 *     time to the largest remainders, a dead heat to whoever is earlier on the
 *     line. The shares therefore always sum to the bill.
 *  5. A line is recognised as a percent line again (`isPercentLine`) so an edit
 *     reopens it as the percentages that were typed: a SHARES line never holds
 *     a weight above `MOST_SHARES` (the server refuses one), and a percent line
 *     always sums to 10,000, so a weight above 99 on a line summing to 10,000 can
 *     only have been typed as a percentage.
 *
 * Pure: no Prisma, no clock. Integer arithmetic only — the text is read digit by
 * digit, never through a float multiplied by a hundred.
 *
 * `percent-split.test.ts` works every rule above by hand, by a different route;
 * `a-percent-split-is-read-in-one-place.test.ts` refuses a second copy.
 */

/** 100%, in basis points. */
export const WHOLE_BILL_BASIS_POINTS = 10_000;

/** How many decimal places a typed percentage may carry: 33.33 is fine, 33.333 is not. */
export const PERCENT_DECIMAL_PLACES = 2;

/** The most shares one person may have on a "By shares" line. A percent line is the only line above it. */
export const MOST_SHARES = 99;

/** What one percent box holds. */
export type TypedPercent =
  | { kind: "blank" }
  | { kind: "percent"; basisPoints: number }
  | { kind: "refused"; words: string };

/** The words when a box holds what is not a percentage this form takes. */
export const PERCENT_BOX_WORDS = {
  unreadable: "is not a percentage — type a number like 50 or 33.33.",
  places: `takes at most ${PERCENT_DECIMAL_PLACES} decimal places, like 33.33.`,
  below: "cannot be below 0%.",
  above: "cannot be more than 100%.",
} as const;

/**
 * One typed percentage, as basis points — or blank, or refused in words.
 *
 * Blank is its own answer and the form decides what it means (on the line at
 * nothing). Trailing zeros are not places: "12.50" is 12.5.
 */
export function basisPointsFrom(text: string | null | undefined): TypedPercent {
  const typed = decimalPoint(text);
  if (typed === "") return { kind: "blank" };
  if (/^-/.test(typed) && /\d/.test(typed)) return { kind: "refused", words: PERCENT_BOX_WORDS.below };
  const parts = /^\+?(\d*)(?:\.(\d*))?%?$/.exec(typed);
  if (!parts || (parts[1] === "" && (parts[2] ?? "") === "")) {
    return { kind: "refused", words: PERCENT_BOX_WORDS.unreadable };
  }
  const whole = (parts[1] ?? "").replace(/^0+(?=\d)/, "");
  const places = (parts[2] ?? "").replace(/0+$/, "");
  if (places.length > PERCENT_DECIMAL_PLACES) return { kind: "refused", words: PERCENT_BOX_WORDS.places };
  // More than three digits before the point is more than 100% whatever follows,
  // and reading it as a number could lose digits; refuse it before it is one.
  if (whole.length > 3) return { kind: "refused", words: PERCENT_BOX_WORDS.above };
  const basisPoints = Number(whole || "0") * 100 + Number(places.padEnd(PERCENT_DECIMAL_PLACES, "0"));
  if (basisPoints > WHOLE_BILL_BASIS_POINTS) return { kind: "refused", words: PERCENT_BOX_WORDS.above };
  return { kind: "percent", basisPoints };
}

/**
 * A number of basis points as the percentage a person would type: 5040 is
 * "50.4", 10000 is "100", 1 is "0.01", -40 is "-0.4". Integer arithmetic, so it
 * never prints 50.400000000000006.
 */
export function percentText(basisPoints: number): string {
  const bp = Math.round(basisPoints);
  const sign = bp < 0 ? "-" : "";
  const size = Math.abs(bp);
  const whole = Math.floor(size / 100);
  const hundredths = size % 100;
  if (hundredths === 0) return `${sign}${whole}`;
  return `${sign}${whole}.${String(hundredths).padStart(2, "0").replace(/0$/, "")}`;
}

/**
 * Whether a percent line's basis points make a split the ledger may record —
 * null when they do, else the sentence that says what is wrong.
 *
 * Each figure a whole number of basis points from 0 to 10,000 (anything else was
 * not typed through `basisPointsFrom`: a hand-made request), and together exactly
 * 10,000. The form shows the same sentence while the boxes are being typed, so
 * the server never says anything the screen did not.
 */
export function percentSplitRefusal(basisPoints: readonly number[]): string | null {
  if (basisPoints.length === 0) return "Nobody to split this with.";
  if (basisPoints.some((bp) => !Number.isInteger(bp) || bp < 0 || bp > WHOLE_BILL_BASIS_POINTS)) {
    return `Each percentage is from 0 to 100, with at most ${PERCENT_DECIMAL_PLACES} decimal places.`;
  }
  const total = basisPoints.reduce((a, bp) => a + bp, 0);
  if (total === WHOLE_BILL_BASIS_POINTS) return null;
  const off = WHOLE_BILL_BASIS_POINTS - total;
  return off > 0
    ? `${percentText(off)}% still to allocate — the percentages come to ${percentText(total)}%.`
    : `${percentText(-off)}% over 100 — the percentages come to ${percentText(total)}%.`;
}

/**
 * Whether a weighted line was typed as percentages, so an edit reopens it in
 * them (rule 5 above). Arithmetic never asks this: a percent line divides the
 * bill as its weights, like any other.
 */
export function isPercentLine(weights: readonly number[]): boolean {
  const total = weights.reduce((a, w) => a + w, 0);
  return total === WHOLE_BILL_BASIS_POINTS && weights.some((w) => w > MOST_SHARES);
}
