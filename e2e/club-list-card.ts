import { expect, type Page } from "./coverage";

/**
 * ONE TOURNAMENT'S CARD ON A MEMBER'S LIST OF WHAT THEIR CLUB IS RUNNING (`/me/events`), ON ANY DAY OF THE YEAR.
 *
 * The list is grouped by season and only the season holding TODAY is open; every other one, a coming one
 * included, is a closed line ("2027 · 1 tournament"). A spec that dates its tournament a fortnight ahead is
 * therefore in an open group for most of the year and in a closed one from 18 December, when every branch
 * went red at once (18 Dec 2026). So this does what the member does: if the tournament is under a closed
 * line, press that line. The claim is not loosened: the card must be on the list, and must be SEEN.
 *
 * Only the group holding this card is opened, so a card that is missing, or hidden by anything else, still fails.
 *
 * FOR A TOURNAMENT WITH A DAY. "No dates yet" is a closed line too, and a dated tournament filed there is a fault in
 * the app, so it is refused before the line is pressed and not opened like a season.
 */
export async function cardOnClubList(page: Page, name: string, missing: string) {
  await page.goto(`/me/events?bust=${Date.now()}`);
  const cards = page.locator("article", { hasText: name });
  await expect(cards.first(), missing).toBeAttached();
  const closed = page.locator("details:not([open])", { has: page.locator("article", { hasText: name }) });
  if (await closed.count()) {
    const line = closed.first().locator("summary").first();
    await expect(line, "a tournament with a day is filed under No dates yet").not.toContainText("No dates yet");
    await line.click();
  }
  await expect(cards.first(), missing).toBeVisible();
  return cards.first();
}
