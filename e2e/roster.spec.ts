import { test, expect } from "./coverage";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expectFitsAt320, overflowing } from "./overflow";
import { expectAtLeastPx } from "./at-least-px";

/**
 * THE CLUB'S OWN LIST, IN A BROWSER.
 *
 * `/roster` has been swept by `layout.spec` at three viewports since that file
 * existed, against a club with NO MEMBERS — so the sweep measured an empty
 * screen and no browser had ever rendered a member row.
 *
 * The fixture has three now, and the third is the point: a member whose index
 * nobody has claimed (`handicapSource: "none"`). Every screen printed the
 * stored 0 beside such a row until 2026-09-18, which reads as a scratch
 * golfer — the outcome `handicap-policy.ts` opens by calling catastrophic:
 *
 *   "A 24-handicapper playing off scratch does not look like an outage; it
 *    looks like a competition, and it is settled and paid out before anybody
 *    works out why the results are absurd."
 *
 * Unit tests pin `indexLabel`. This pins that what the label says reaches the
 * screen a secretary actually reads — the gap `org-noun-reaches-the-screen`
 * was written for, one floor down.
 *
 * READ-ONLY. Three viewport projects share one fixture; nothing here edits a
 * member.
 */

test.use({ storageState: ".e2e/organizer.json" });

test("a member with no index does not read as a scratch golfer", async ({ page }) => {
  await page.goto("/roster");
  await expect(page.locator("tr", { hasText: "Ned Calloway" }).first()).toBeVisible();
  expect(new URL(page.url()).pathname, "/roster redirected away — not signed in?").toBe("/roster");
  await expect(page.locator("#__next_error__")).toHaveCount(0);

  // The list rendered at all — without this the assertions below pass on an
  // empty table, which is exactly the state this spec was written to end.
  const row = (name: string) => page.locator("tr", { hasText: name }).first();
  await expect(row("Ned Calloway")).toBeVisible();

  // A claimed figure prints.
  await expect(row("Ned Calloway")).toContainText("12.4");

  // A genuine scratch player still reads 0 — the direction a careless fix
  // breaks, told to the same secretary.
  await expect(row("Pat Scratch")).toContainText("0");
  await expect(row("Pat Scratch")).not.toContainText("no index");

  // And the one nobody has an index for says so.
  const unfinished = row("O’Donnell-Fitzgerald");
  await expect(unfinished).toBeVisible();
  await expect(unfinished, "a member with no claimed index is showing a number").toContainText("no index");

  const width = page.viewportSize()?.width ?? 0;
  const offenders = await overflowing(page);
  expect(
    offenders,
    `/roster: ${offenders.length} element(s) past the right edge — ${JSON.stringify(offenders.slice(0, 3))}`,
  ).toEqual([]);
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth, `/roster: body is ${scrollWidth}px in a ${width}px viewport`).toBeLessThanOrEqual(width + 1);
});

/**
 * THE NAME AND ITS PRESSES ARE ON THE SCREEN TOGETHER (UI/UX review, 23 Dec 2026). The table was 820px wide on a phone, so Edit
 * and Set inactive were a sideways scroll away, with no name on the screen when they were pressed. Below 641px a member is a card.
 * Looked at and never pressed. Each project is one width: 320, 393 and 1280. The picture is for a person to look at.
 */
test("a member's name and presses are on the screen together, 48px under a finger", async ({ page }) => {
  await page.goto("/roster");
  const ned = page.locator("tbody tr", { hasText: "Ned Calloway" }).first();
  const presses = ned.getByRole("button");
  await expect(presses, "the four presses of a member are not drawn").toHaveCount(4);
  const width = page.viewportSize()!.width;
  const phone = width <= 640;

  const list = (await page.locator(".table-scroll", { has: page.getByLabel("Select Ned Calloway") }).boundingBox())!;
  const right = Math.min(width, list.x + list.width) + 1;
  const name = (await ned.getByText("Ned Calloway").first().boundingBox())!;
  expect(name.x, "the member's name starts left of the list").toBeGreaterThanOrEqual(list.x - 1);
  expect(name.x + name.width, "the member's name runs past the list").toBeLessThanOrEqual(right);
  for (const press of await presses.all()) {
    const box = (await press.boundingBox())!;
    expect(box.x + box.width, `a press is cut at the edge of the list at ${width}px`).toBeLessThanOrEqual(right);
    if (phone) {
      expectAtLeastPx(box.width, 48, "a member's press, across");
      expectAtLeastPx(box.height, 48, "a member's press, down");
      expect(box.y, "the presses are not under the name").toBeGreaterThanOrEqual(name.y);
    }
  }
  const tiles = page.getByText("available for any tournament");
  if (phone) await expect(tiles, "the counting tiles come before the first member on a phone").toBeHidden();
  else await expect(tiles, "the counting tiles are gone at a desk").toBeVisible();

  const pictures = join("test-results", "standard-setup-under-ten-names");
  mkdirSync(pictures, { recursive: true });
  await page.screenshot({ path: join(pictures, `members-${width}.png`), fullPage: true, animations: "disabled" });
  if (width === 320) await expectFitsAt320(page, page.locator("main").first(), "Members", [ned.getByTitle("Edit"), ned.getByTitle("Set inactive")]);
});
