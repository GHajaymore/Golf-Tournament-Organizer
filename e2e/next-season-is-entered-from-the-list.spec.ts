import { test, expect, closeAll, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signInWith, sessionOf, addDays, dayIn } from "./rounds-fixture";
import { defaultClubZone } from "./club-zone";
import { pageSidewaysPx } from "./overflow";
import { live } from "./live";
import { expectAtLeastPx } from "./at-least-px";

/**
 * NEXT SEASON'S EVENT IS ENTERED FROM THE LIST, WITH NO LINE TO OPEN FIRST (the Golf Product Lead, 18 Dec 2026).
 *
 * The Events tab folded every season but this one, so in late December next January's medal, entries open, was behind a
 * closed line and its Enter button with it. The dates here are worked out from today (next season is next year, for a club
 * that has set no season), so this proves the rule on any day of the year, not only in December.
 *
 *   the member opens Events → next season's open event is there with its places left; nothing was pressed to see it
 *   CONTROL                 → next season's shut event is behind "1 more in <next year>", and opens when that is pressed
 *   presses Enter once      → "You're in"; the line opened stays open; still there after a reload
 *   "Opening soon", a search → every match is drawn, no line
 *
 * Its own club for each screen size (`zz-nextseason-…`, invented names, `@example.invalid`), dropped in a `finally`.
 *
 * WHAT IT CANNOT SEE: the other cases of the rule (a winter league, an April club, no dates yet), which are worked through in
 * `season-sections.test.ts`.
 */

const WALKED = ["desktop", "small-phone"];
const IN = /You(’|')re in/i;

const cardOf = (page: Page, name: string) => page.locator("article", { hasText: name });
/** How many closed or open season lines this card is inside: 0 is "drawn". */
const linesAround = (page: Page, name: string) => cardOf(page, name).locator("xpath=ancestor::details");

async function openEvents(page: Page) {
  await page.goto(`/me/events?bust=${Date.now()}`);
  await expect(page.getByRole("heading", { level: 1, name: "Events" }), "the Events tab did not draw").toBeVisible({ timeout: 30_000 });
}

test.describe.configure({ timeout: 150_000 });
test.use({ actionTimeout: 20_000 });

test("a member sees next season's open event with no press, enters it with one, and it stays drawn", async ({ browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at 320px and laptop size");
  const errors: string[] = [];
  const mark = `zz-nextseason-${testInfo.project.name}`;
  const club = await makeClub(mark);
  const today = dayIn(defaultClubZone());
  const year = Number(today.slice(0, 4));
  const next = String(year + 1);
  // Service workers blocked: a cached page would answer for the server this walk is asking.
  const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
  try {
    const on = (day: string) => ({ stages: [{ playedOn: day }], players: 0 });
    const finished = await makeEvent(club, "New Year Scramble", { status: "completed", ...on(`${year}-01-01`), event: { startOn: `${year}-01-01` } });
    const open = await makeEvent(club, "Frostbite Medal", {
      ...on(`${next}-02-14`),
      event: {
        startOn: `${next}-02-14`,
        capacity: 24,
        registrationOpen: true,
        registrationToken: `${mark}-open`,
        registrationApproval: "auto",
        regOpens: addDays(today, -7),
        regDeadline: `${next}-02-10`,
      },
    });
    // No sign-up link: members see it, and nobody can enter it yet.
    const shut = await makeEvent(club, "Harvest Foursomes", { ...on(`${next}-09-18`), event: { startOn: `${next}-09-18`, registrationOpen: false } });

    const email = `${mark}-member@example.invalid`;
    const user = await prisma.user.create({ data: { email, name: "Briony Halsall", password: "x:unusable" } });
    await prisma.organizationMember.create({ data: { organizationId: club.orgId, userId: user.id, role: "member" } });
    await prisma.member.create({ data: { organizationId: club.orgId, name: "Briony Halsall", email, phone: "5550142", handicap: 14.6 } });
    await signInWith(ctx, baseURL!, sessionOf(user.id), open.event.id);

    const page = await ctx.newPage();
    watchPageErrors(page, errors, "member");
    const card = cardOf(page, open.event.name);
    const enter = card.getByRole("button", { name: /^Enter this tournament/ });
    const line = page.getByText(`1 more in ${next}`, { exact: true });

    await test.step("next season's open event is on the screen, nothing pressed", async () => {
      await openEvents(page);
      await expect(enter, "next season's Enter button is behind a closed line").toBeVisible({ timeout: 20_000 });
      await expect(card).toContainText(/\d+ of \d+ places left/);
      await expect(linesAround(page, open.event.name)).toHaveCount(0);
      // It comes before this season, which holds nothing he can act on.
      const nextTop = (await page.getByRole("heading", { level: 2, name: next, exact: true }).boundingBox())!.y;
      const thisTop = (await page.getByRole("heading", { level: 2, name: `${year} · this season`, exact: true }).boundingBox())!.y;
      expect(nextTop, "this season, all finished, is drawn above the event he can enter").toBeLessThan(thisTop);
      await expect(cardOf(page, finished.event.name)).toBeVisible();
    });

    await test.step("CONTROL: the shut one is behind the line, and opens with it", async () => {
      // By its tag, not its name: Firefox 159 dies when one named element is read both ways (docs/claude/e2e-traps.md, B183).
      await live(card.locator("button").first(), "the Enter button");
      await expect(line, "next season's shut event has no line").toBeVisible();
      await expect(cardOf(page, shut.event.name), "an event nobody can enter is drawn out of its season").not.toBeVisible();
      expectAtLeastPx((await line.boundingBox())!.height, 44, "the closed line");
      await line.click();
      await expect(cardOf(page, shut.event.name)).toBeVisible();
      expect(await pageSidewaysPx(page), "the list scrolls sideways").toBeLessThanOrEqual(0);
    });

    await test.step("one press enters it, and it stays drawn", async () => {
      await enter.click();
      await expect(card, "the press did not say they are in").toContainText(IN, { timeout: 30_000 });
      await expect(cardOf(page, shut.event.name), "entering closed the line the member had opened").toBeVisible();
      expect(await prisma.player.findMany({ where: { eventId: open.event.id }, select: { email: true, status: true } })).toEqual([{ email, status: "confirmed" }]);

      await openEvents(page);
      await expect(card, "the event they entered is behind a closed line").toBeVisible({ timeout: 20_000 });
      await expect(card).toContainText(IN);
      await expect(enter, "somebody who is in is offered Enter again").toHaveCount(0);
      await expect(linesAround(page, open.event.name)).toHaveCount(0);
    });

    await test.step("a filter or a search that finds one behind a line draws it", async () => {
      const soon = await makeEvent(club, "Midsummer Greensomes", {
        ...on(`${next}-06-12`),
        event: { startOn: `${next}-06-12`, registrationOpen: true, registrationToken: `${mark}-soon`, regOpens: addDays(today, 5), regDeadline: `${next}-06-05` },
      });
      // Opens later too, with no day set: a second group, so "Opening soon" is asked to draw two. The fifth event, from which the filters are offered.
      const undated = await makeEvent(club, "Greenkeeper's Revenge", {
        ...on(""),
        event: { startOn: "", registrationOpen: true, registrationToken: `${mark}-undated`, regOpens: addDays(today, 5) },
      });
      await openEvents(page);
      const anyLine = page.getByText(/^\d+ more in /);
      await expect(anyLine).toHaveText(`2 more in ${next}`);
      await expect(page.getByText("No dates yet"), "an undated event has no line of its own").toBeVisible();
      await expect(cardOf(page, soon.event.name)).not.toBeVisible();
      await expect(cardOf(page, undated.event.name)).not.toBeVisible();

      const filters = page.getByRole("region", { name: "Filter tournaments" });
      const show = filters.locator("select").first();
      await live(show, "the Show filter");
      await show.selectOption({ label: "Opening soon" });
      await expect(cardOf(page, soon.event.name), "the filter found it and did not show it").toBeVisible();
      await expect(cardOf(page, undated.event.name), "the filter found the undated one and did not show it").toBeVisible();
      await filters.getByRole("button", { name: "Clear filters" }).click();
      await expect(anyLine).toBeVisible();
      await expect(cardOf(page, soon.event.name)).not.toBeVisible();

      // The club's own mark is in every name, so every season answers.
      await filters.getByRole("searchbox").fill(mark);
      await expect(cardOf(page, shut.event.name), "the search found it and did not show it").toBeVisible();
      await expect(cardOf(page, undated.event.name)).toBeVisible();
      await expect(anyLine).toHaveCount(0);
    });

    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await closeAll(ctx);
    await dropClub(mark);
  }
});
