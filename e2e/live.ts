import type { Locator } from "@playwright/test";
import { expect } from "@playwright/test";

/**
 * WAIT UNTIL A CONTROL IS LIVE: React has taken it over (it holds its props).
 *
 * A dropdown or tick-box changed before that is put back BY DESIGN (`TypedBeforeLoad.tsx` hands the typed value
 * to React and, for a select or a checkbox, restores what React last drew), so a spec that presses one straight
 * after a `goto` or `reload` is a race (nightly G117-1: "9" chosen at the instant of hydration read "18" again).
 * Call this before the FIRST `selectOption` / `check` / `uncheck` on a control after a page load. A press that
 * follows an earlier press on the same loaded page has proof of life already and does not need it.
 *
 * Several elements match: the first is asked (the poll is about the page being live, not about which control).
 */
export async function live(control: Locator, what?: string): Promise<void> {
  await expect
    .poll(() => control.first().evaluate((el) => Object.keys(el).some((k) => k.startsWith("__reactProps$"))), {
      timeout: 20_000,
      message: `${what ?? String(control)} never went live (React did not take it over)`,
    })
    .toBe(true);
}
