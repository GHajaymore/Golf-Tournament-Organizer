import type { Locator, Page } from "@playwright/test";
import { expect } from "./coverage";
import { innerTextsOf } from "./firefox-two-worlds";

/**
 * READING THE BOARDS A FINAL MOVES, as the person who opens them reads them (`a-play-off-for-first.spec.ts`,
 * `each-flight-has-its-own-final.spec.ts`).
 *
 * Four screens draw a place four ways: the organizer's table (a "#" cell, "—" where nobody holds a place), the
 * public and the player's board (a list of rows, "–" where nobody holds one), the player's Today (a scoreboard of
 * surnames in capitals, said aloud as "Position 1, you, …"), and the prize picker. One reader for each, here, so a
 * spec says what it expects and not how a screen is drawn.
 */

/** What the organizer's table prints for a row that holds no place. */
export const NO_PLACE_ON_THE_TABLE = "—";
/** What the public and the player's boards print for one. */
export const NO_PLACE_ON_THE_LIST = "–";

export type TableRow = { name: string; place: string; gross: string };

/** One of the organizer's leaderboard tables, top to bottom. Empty while it is not drawn, so a poll waits. */
export async function readTable(table: Locator): Promise<TableRow[]> {
  try {
    const heads = await innerTextsOf(table.locator("thead th"));
    // Headers may be drawn in capitals: the column is found by its word, not its case.
    const grossAt = heads.findIndex((h) => h.trim().toLowerCase() === "gross");
    const rows = table.locator("tbody tr");
    const n = await rows.count();
    const out: TableRow[] = [];
    for (let i = 0; i < n; i++) {
      const cells = rows.nth(i).locator("td");
      out.push({
        name: (await cells.nth(1).innerText()).split("\n")[0].trim(),
        place: (await cells.nth(0).innerText()).trim(),
        gross: grossAt >= 0 ? (await cells.nth(grossAt).innerText()).trim() : "",
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** The organizer's leaderboard as it opens: every player, one table. */
export const staffBoard = (page: Page): Promise<TableRow[]> => readTable(page.locator("table.table").first());

/** One flight's table, under its own title, once "By flight" is pressed. */
export const staffFlight = (page: Page, flight: string): Promise<TableRow[]> =>
  readTable(page.locator(`xpath=//div[normalize-space(.)="${flight}"]/following-sibling::div[contains(@class,"table-scroll")][1]//table`));

/** The public board's and the player's Board: [name, place] for every row, top to bottom. */
export async function readList(page: Page): Promise<Array<[string, string]>> {
  try {
    const rows = page.locator("li[data-flip-key]");
    const n = await rows.count();
    const out: Array<[string, string]> = [];
    for (let i = 0; i < n; i++) {
      const row = rows.nth(i);
      // The first span of the row is the place, and the first span inside the middle one is the name.
      out.push([(await row.locator("div > span > span").first().innerText()).trim(), (await row.locator("div > span").first().innerText()).trim()]);
    }
    return out;
  } catch {
    return [];
  }
}

/** The board's own note under the table: who won the final, or why nobody is first. */
export const totalNote = (page: Page, containing: string): Locator => page.locator("[data-total-note]").filter({ hasText: containing }).first();

/** A name as Today's scoreboard prints it: the surname, in capitals (`boardNames` in `domain/scoreboard.ts`). */
export const onTheScoreboard = (name: string): string => name.trim().split(/\s+/).pop()!.toUpperCase();

/**
 * Today's Leaders, opened. A player who has a card of their own reads one line of their place on Today and finds the table
 * under the "More: …" line; somebody without one has it on the screen. Either way this returns the table.
 */
export async function leadersOnToday(page: Page): Promise<Locator> {
  const leaders = page.getByRole("region", { name: "Leaders", exact: true });
  const more = page.locator("summary", { hasText: /^More:.*Leaders/ });
  await expect
    .poll(async () => (await leaders.isVisible()) || (await more.isVisible()), { timeout: 30_000, message: "Today draws neither the Leaders board nor the line that holds it" })
    .toBe(true);
  if (!(await leaders.isVisible())) await more.click();
  await expect(leaders, "the Leaders board did not open").toBeVisible();
  return leaders;
}
