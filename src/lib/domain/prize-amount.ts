import { MAX_EXPENSE_CENTS } from "./expenses";

/**
 * WHAT A PRIZE LINE MAY HOLD — one answer for `addPrize`, `updatePrize` and the
 * boxes on Prizes (the text-box crawl, 2026-10-21).
 *
 * The amount box made "-1" and "1e9" into no prize at all and said nothing, and
 * an empty Category made "Add" do nothing and say nothing. A prize's amount is in
 * whole units of the club's currency (not minor units, unlike a stake), held to
 * the same ceiling every money action uses.
 */
export const PRIZE_AMOUNT_MAX = MAX_EXPENSE_CENTS / 100;
export const PRIZE_CATEGORY_MAX = 80;
export const PRIZE_DETAIL_MAX = 120;

/** A blank Category, said beside Add. */
export const PRIZE_CATEGORY_BLANK = "Name the prize first, like Flight 1 — Winner.";

/** Null when this amount will do; otherwise what to say. NaN is a box with no figure in it. */
export function prizeAmountRefusal(amount: number): string | null {
  if (Number.isNaN(amount)) return "Enter the amount as a figure, like 50.";
  if (amount < 0) return "A prize can't be less than nothing.";
  if (!Number.isFinite(amount) || amount > PRIZE_AMOUNT_MAX) return "That amount is too large to record.";
  return null;
}

/**
 * DOES A TYPED AMOUNT NEED SAVING (walk A, WA-4 gate fix). Compared with what the row last had SENT while a save is on its way
 * (`saving`), and with the stored figure when nothing was sent. Compared with the stored figure alone, "type 50, Tab, type the
 * old value back, Tab" sent nothing for the second entry while 50 was still landing: 50 was stored and the box showed the old value.
 *
 * Between the two, saved but not shown yet, the stored figure on the screen may be the old one: an amount is left unsent only
 * when both agree with it. Sent once too often costs nothing; not sent leaves the box showing an amount nobody stored.
 */
export function amountNeedsSaving(typed: number, stored: number, sent: number | undefined, saving: boolean): boolean {
  if (sent === undefined) return typed !== stored;
  if (saving) return typed !== sent;
  return typed !== sent || typed !== stored;
}

/** May what a row sent be forgotten: the screen shows it as the stored figure, and nothing of that row is still saving. */
export function sentAmountIsShown(sent: number | undefined, stored: number, saving: boolean): boolean {
  return sent !== undefined && sent === stored && !saving;
}
