import { expect, type Page } from "@playwright/test";

/**
 * THE PAGE'S DATE, HELD (27 Dec 2026). A press within half a second of another person's score being drawn is a press made before it was read. A row about
 * that half second must not depend on how fast the machine is, so the page's date stands still from just before the score is drawn: whatever the
 * machine takes, the press is made at once. Its timers and its frames run on, so nothing else in the page waits.
 *
 *   await page.clock.install();                    before the page is opened
 *   const date = await holdTheDate(page);          just before the answer is let go
 *   await date.on(500);                            the same moment, half a second later
 *   await date.runsAgain();                        before a save is waited for: the phone counts by this date how long one has been out
 */
export interface HeldDate {
  /** The moment it stands at, in ms. */
  at: () => number;
  /** So many ms later, and still held. */
  on: (ms: number) => Promise<void>;
  runsAgain: () => Promise<void>;
}

/** Her last tap was longer ago than this, by the held date: two taps close together are one press to a card that drops a double tap. */
const SINCE_HER_LAST_TAP = 1_000;

export async function holdTheDate(page: Page): Promise<HeldDate> {
  const readNow = () => page.evaluate(() => Date.now());
  let at = (await readNow()) + SINCE_HER_LAST_TAP;
  await page.clock.setFixedTime(at);
  // Read twice, 600 ms apart by a clock outside the page.
  const first = await readNow();
  await new Promise((later) => setTimeout(later, 600));
  expect([first, await readNow()], "CONTROL: the page's date does not stand still").toEqual([at, at]);
  return {
    at: () => at,
    on: async (ms) => {
      at += ms;
      await page.clock.setFixedTime(at);
    },
    runsAgain: () => page.clock.setSystemTime(at),
  };
}
