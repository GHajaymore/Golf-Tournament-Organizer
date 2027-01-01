import type { Locator } from "@playwright/test";

/** Longer than `SECOND_TAP_MS` (src/components/SecondTapGuard.tsx), with a frame or two to spare. */
const SPOT_TAKES_A_PRESS_AGAIN_MS = 700;

/**
 * A press on something that has just come to stand where the last press was: the yes of a question, the next line of a list.
 * The app takes no repeat tap on a spot for 0.6 s after it changed, so a test reads the new press first, as a person does.
 */
export async function pressSettled(press: Locator): Promise<void> {
  await press.waitFor({ state: "visible", timeout: 20_000 });
  await press.page().waitForTimeout(SPOT_TAKES_A_PRESS_AGAIN_MS);
  await press.click();
}
