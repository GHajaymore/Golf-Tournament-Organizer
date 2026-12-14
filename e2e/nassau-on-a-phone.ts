import { expect, type Page } from "@playwright/test";
import { watchPageErrors } from "./page-errors";

/**
 * A NASSAU BETWEEN TWO, SET UP AND TAPPED HOLE BY HOLE as the scorer does it, on the casual fixture
 * (`casual-fixture.mjs`). Used by `nassau-by-the-rules.spec.ts` and `reads-per-draw.spec.ts`.
 */
export const ANN = "Ann Zed";
export const BEA = "Bea Zed";

/** A casual round from the empty set-up screen to the round's own screen. `format` and `game` as their buttons say them. */
export async function startCasual(page: Page, round: { format: string; game: string; stake: string; names: readonly string[] }) {
  const errors: string[] = [];
  watchPageErrors(page, errors);
  await page.goto("/match/new");
  await page.getByRole("button", { name: new RegExp(`^${round.format}\\b`) }).click();
  await page.getByRole("button", { name: /play level \(gross\)/ }).click();
  await page.getByRole("button", { name: round.game, exact: true }).click();
  await page.getByLabel("Stake per player").fill(round.stake);
  for (const [i, name] of round.names.entries()) {
    const box = page.getByRole("combobox", { name: `Player ${i + 1} name` });
    if (!(await box.count())) await page.getByRole("button", { name: /Add a player/ }).click();
    await box.fill(name);
  }
  const course = page.getByRole("combobox", { name: "Where are you playing?" });
  await course.click();
  await course.fill("Fairway Meadows");
  const option = page.locator('#course-picker-list [role="option"]', { hasText: "Fairway Meadows" }).first();
  await expect(option, "the course search found nothing").toBeVisible({ timeout: 20_000 });
  await option.click();
  const start = page.getByRole("button", { name: /Start the (round|match)/ });
  await expect(start).toBeEnabled();
  await start.click();
  await page.waitForURL((u) => !u.pathname.startsWith("/match/new"), { timeout: 30_000 });
  expect(errors, "the setup screen threw").toEqual([]);
  await page.goto(`/entry?bust=${Date.now()}`);
}

export const startNassau = (page: Page, stake: string) => startCasual(page, { format: "Match Play", game: "Nassau", stake, names: [ANN, BEA] });

/** Holes in `winners` go to that name; any other hole in range is halved. */
export async function play(page: Page, winners: Record<number, string>, from: number, to: number) {
  for (let h = from; h <= to; h += 1) {
    const w = winners[h];
    const answer = page.getByRole("button", { name: w ? `Hole ${h} to ${w}` : `Hole ${h} halved` });
    await expect(answer).toBeVisible();
    // Wait until the button is ENABLED (it is aria-disabled while the previous hole saves), THEN centre it, and
    // instantly: globals.css has `html { scroll-behavior: smooth }`, which animates a plain scrollIntoView, and a
    // centring done while the save was still landing ended up back under the sticky `.m-topbar` at 320 px, so
    // Playwright backed off 100 ms then 500 ms, twice a tap (traces of run 47807229208).
    await expect(answer).toBeEnabled();
    await answer.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await answer.click();
    await expect(page.getByRole("button", { name: `Hole ${h}, ${w ? `won by ${w}` : "halved"}` })).toBeVisible();
  }
  await expect(page.getByText("Saving…")).toHaveCount(0, { timeout: 30_000 });
}
