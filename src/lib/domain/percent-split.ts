import { decimalPoint } from "./decimal-text";
import { latinDigits } from "./money-format";

/**
 * A BILL SPLIT BY PERCENT IS SPLIT AS IT WAS TYPED (D19-BILL-SPLIT; Golf Product Lead, Q5 of 22 Dec 2026).
 *
 * The form rounded each box to a whole percent before adding them up or sending them, so 50.4 / 49.6 was stored as an even
 * split and 33.4 / 33.3 / 33.3 was refused as 99%. Rounding what a person typed without telling them is the fault, so
 * nothing here rounds:
 *   - a box is read as HUNDREDTHS of a percent, in whole numbers, so the weights of a bill add up to `PERCENT_WHOLE` and the
 *     cents are shared by largest remainder (`splitExactly`, `shareOf`), adding up to the bill exactly;
 *   - at most 2 decimal places; a third is REFUSED in words, never rounded ("Split evenly" is the press for equal thirds);
 *   - below 0 is REFUSED in words, never clamped to 0 unsaid;
 *   - a comma is the decimal point (`decimalPoint`), under the same 2-place rule;
 *   - an empty box, and 0, are 0%: on the trip, not on this bill.
 * The screen (`MoneyClient`) and the words under the boxes ask this one reader; the server takes the weights it sends.
 */
export const PERCENT_WHOLE = 10_000;

/** The ruled words, said under the boxes while Save stays off. */
export const THIRD_DECIMAL_PLACE = "Use up to 2 decimal places, like 33.33.";
export const BELOW_ZERO = "A percentage can’t be below 0.";

export type PercentBox = { kind: "hundredths"; value: number } | { kind: "refused"; says: string } | { kind: "unreadable" };

/** One percent box as typed. */
export function percentBox(text: string | null | undefined): PercentBox {
  const typed = decimalPoint(text);
  if (typed === "") return { kind: "hundredths", value: 0 };
  const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(typed);
  if (!m || `${m[2]}${m[3] ?? ""}` === "") return { kind: "unreadable" };
  const [, sign, whole, places = ""] = m;
  // Places past the second that are all noughts change nothing, so 33.330 is 33.33 as typed, not a third place.
  const kept = places.replace(/0+$/, "");
  const nought = /^0*$/.test(whole) && kept === "";
  if (sign === "-" && !nought) return { kind: "refused", says: BELOW_ZERO };
  if (kept.length > 2) return { kind: "refused", says: THIRD_DECIMAL_PLACE };
  return { kind: "hundredths", value: Number(whole || "0") * 100 + Number(kept.padEnd(2, "0")) };
}

/**
 * WAS A LINE SAVED BY PERCENT? What is stored says so: its weights are hundredths of a percent and add up to `PERCENT_WHOLE`,
 * which Save waits for. Shares are small whole numbers, and an even split is a weight of 1 each. Shares typed so
 * large that they add up to exactly 10,000 open as the percentages they are; nobody's part of the bill differs.
 *
 * AN OLDER LINE CANNOT BE TOLD. Before 22 Dec 2026 a percentage was stored as a whole number, so 60% and 40% are 60 and 40,
 * exactly what 60 shares and 40 shares are. Such a line goes on opening as shares, and divides as it always did.
 */
export function wasSplitByPercent(weights: readonly number[]): boolean {
  return weights.reduce((sum, w) => sum + w, 0) === PERCENT_WHOLE;
}

/** Hundredths as a person writes them in a percent box, in their own number style: 5040 is "50.4", or "50,4". `percentBox` reads it back. */
export function percentText(hundredths: number, locale: string): string {
  return new Intl.NumberFormat(locale, latinDigits({ minimumFractionDigits: 0, maximumFractionDigits: 2 })).format(hundredths / 100);
}

/**
 * HOW FAR A SPLIT IS FROM 100%, in the member's own number style, at most 2 places and no trailing noughts ("0.4% still to
 * allocate", "0.4% over 100", "0,4% still to allocate" for a comma-decimal member). `off` is in hundredths: what is still to
 * allocate is above 0, what is over is below it. "" at exactly 100%.
 */
export function percentOffWords(off: number, locale: string): string {
  if (off === 0) return "";
  const figure = percentText(Math.abs(off), locale);
  return off > 0 ? `${figure}% still to allocate` : `${figure}% over 100`;
}
