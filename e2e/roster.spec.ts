import { test, expect } from "./coverage";
import { expectButtonInsideTheEdge, overflowing } from "./overflow";
import { live } from "./live";
import { prisma, makeClub, dropClub, makeEvent, signIn } from "./rounds-fixture";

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
 * READ-ONLY on the shared fixture. Three viewport projects share it; nothing here edits a
 * member. The last test has a club of its own, for a tournament with a long name.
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
 * "ADD 2 TO <TOURNAMENT>" ON A SCREEN 320 WIDE (QA, 23 Dec 2026). The button carries the tournament's whole name, which may be
 * 100 characters (`TITLE_MAX`), on a plain `.btn` that never wraps. The secretary ticks two members of her own club and the button
 * is measured; nothing is pressed after the tick, so nobody is added. The club is its own (`zz-wide-roster`), dropped in the `finally`.
 */
test("the button that adds the ticked members to a tournament with a long name stays on a screen 320 wide", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "small-phone", "one width is the question: 320");
  test.setTimeout(120_000);
  const mark = "zz-wide-roster";
  const club = await makeClub(mark);
  const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] } });
  try {
    const { event } = await makeEvent(club, "The Captain's Day Invitational 2026", { stages: [{}], players: 0 });
    for (const [i, name] of ["Zz Orla Pentreath", "Zz Idris Farrow"].entries()) {
      await prisma.member.create({ data: { organizationId: club.orgId, name, email: `${mark}-m${i}@example.invalid`, handicap: 12 + i } });
    }
    await signIn(ctx, baseURL!, club, event.id);
    const page = await ctx.newPage();
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto(`/roster?bust=${Date.now()}`);
    const all = page.locator('input[aria-label="Select all"]');
    await live(all);
    await all.check();
    await expect(page.getByText("2 selected"), "the ticked members are not counted").toBeVisible();
    await expect(page.getByRole("button", { name: `Add 2 to ${event.name}` }), "the button does not name the tournament").toBeVisible();
    await expectButtonInsideTheEdge(page, `Add 2 to ${event.name}`, "Members, two ticked");
  } finally {
    await ctx.close();
    await dropClub(mark);
  }
});

test.afterAll(async () => {
  await prisma.$disconnect();
});
