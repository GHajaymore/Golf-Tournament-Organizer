import { expect, type Page } from "./coverage";

/**
 * ONE TOURNAMENT'S CARD ON A MEMBER'S LIST OF WHAT THEIR CLUB IS RUNNING (`/me/events`), ON ANY DAY OF THE YEAR.
 *
 * The list is grouped by season. One the member can enter, is in, is waiting for, or that is being played today is drawn
 * whatever season it belongs to, with no line to open first (`seasonSections` in `club-season.ts`, 18 Dec 2026). So
 * `cardOnClubList` PRESSES NOTHING: the card must be on the list and must be SEEN. If the app folds such a tournament
 * behind a closed season line again, every spec that uses this goes red.
 *
 * A tournament the member can do nothing with (entries closed, say) is rightly behind a closed line when it starts in
 * another season. A spec that looks at one takes `listedOnClubList` and opens the line itself, at that step only.
 *
 * FOR A TOURNAMENT WITH A DAY. "No dates yet" is a group of its own, and a dated tournament filed there is a fault in the
 * app, so it is refused, drawn or folded.
 */
export async function cardOnClubList(page: Page, name: string, missing: string) {
  const card = await listedOnClubList(page, name, missing);
  await expect(card, missing).toBeVisible();
  return card;
}

/** The same card, on the list but perhaps behind its season's closed line. The caller still has to see it. */
export async function listedOnClubList(page: Page, name: string, missing: string) {
  await page.goto(`/me/events?bust=${Date.now()}`);
  const cards = page.locator("article", { hasText: name });
  await expect(cards.first(), missing).toBeAttached();
  // The innermost box holding the card: its season's section, or the whole screen when the list is one season, drawn flat.
  const group = page.locator("main, section", { has: page.locator("article", { hasText: name }) }).last();
  await expect(group, "a tournament with a day is filed under No dates yet").not.toContainText(/no dates yet/i);
  return cards.first();
}
