import { test, expect, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, type Club } from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { pageSidewaysPx } from "./overflow";
import { WHOLE_ROSTER_AFTER_PUBLISH, wholeRosterChanged } from "../src/lib/domain/roster-entry";

/**
 * THE WHOLE ROSTER IN ONE PRESS, AND A NEW TOURNAMENT FROM HOME (journey decision row 5, 20 Dec 2026).
 *
 * Journey: set up an event, as the club's secretary. Just before, the tournament was made and she landed on Entries; just after, she
 * draws the tee sheet. At a small club the roster IS the field, so one press on Entries puts everybody in.
 *
 *   1. Entries says how many one press puts in, how many wait, and who is left out, all before it. With no signal the press says nobody
 *      was added and keeps the screen, and so does the ticks' own press, with the tick still there. Published while the screen was open,
 *      it says nobody was added and to tick them, and on a fresh load the card is there without it. With one member swapped for another while
 *      it was open, the number the same, it adds nobody and says the roster changed. Otherwise it adds exactly the people it showed,
 *      names who was left out with the reason, sends no message, and on a fresh load is gone: nobody is left to add, and who is not in
 *      the field is one press away. A second member of the same name is then on the list, with what to check before ticking them.
 *   2. With a tournament already on, Home's "Create tournament" goes to the form on Events, where a single round is already chosen: a
 *      name and one press make it, and it ends on that tournament's Entries.
 *
 * (Home drawing the form itself, while nothing is on, is walked by `standard-setup-under-ten.spec.ts` with the redesign shown.)
 *
 * Every project: a secretary does this on a phone too, 320 px included. Invented names, `@example.invalid`, a `zz-oneroster-*` club
 * dropped in a `finally`. Memory: one browser context and one page, about 150 MB.
 *
 * WHAT IT CANNOT SEE: two presses at once, a press that fails part way or waits while it is published, an answer that is lost, and every reason somebody is left out (those are asked of real
 * rows in `the-whole-roster-in-one-press.audit.test.ts`).
 */

// A save on WebKit is not always seen through the service worker (docs/claude/e2e-traps.md).
test.use({ serviceWorkers: "block" });

const MARK = "zz-oneroster";

/** In name order, the order the roster is kept in: the first three fill a field of three, the fourth waits. */
const GOES = ["Aldous Finnemore", "Bettina Crake", "Corwin Ashby-Lund", "Delphine Orrick"];
const WITHDREW = "Edmund Trevalyan";
const WAITS_FOR_AN_ANSWER = "Florian Meikle";
/** Joins the club while her screen is open, as the fourth of the four goes inactive: four again, and not the four she was shown. */
const JOINED_SINCE = "Gideon Harle";

test.afterAll(async () => {
  await prisma.$disconnect();
});

const rosterCard = (page: Page) =>
  page
    .locator(".card-title", { hasText: /^Add from the club roster$/ })
    .locator("xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' card ')][1]");

/** Six members: four to go in, one who withdrew from this tournament, and one whose entry waits for her answer. */
async function sixOnTheRoster(club: Club, eventId: string, mark: string) {
  for (const [i, name] of [...GOES, WITHDREW, WAITS_FOR_AN_ANSWER].entries()) {
    const email = `${mark}-m${i}@example.invalid`;
    const member = await prisma.member.create({
      data: { organizationId: club.orgId, name, email, handicap: 7.5 + i, handicapType: "18", handicapSource: "manual", status: "active" },
    });
    const status = name === WITHDREW ? "withdrawn" : name === WAITS_FOR_AN_ANSWER ? "pending" : null;
    if (status) await prisma.player.create({ data: { eventId, memberId: member.id, name, email, handicap: 7.5 + i, seed: i + 1, status } });
  }
}

const field = async (eventId: string) =>
  (await prisma.player.findMany({ where: { eventId }, orderBy: { name: "asc" }, select: { name: true, status: true } })).map((p) => `${p.name}: ${p.status}`);

test("one press puts the whole roster in: said before, done once, and whoever is left out is named", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const mark = `${MARK}-${testInfo.project.name}`;
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  try {
    const club = await makeClub(mark);
    const { event } = await makeEvent(club, "Opening Medal", { status: "draft", stages: [{}], players: 0, event: { capacity: 3 } });
    await sixOnTheRoster(club, event.id, mark);
    await signIn(context, baseURL!, club, event.id);
    const before = await field(event.id);
    expect(before, "the fixture is not the two entries nobody may put back").toEqual([`${WITHDREW}: withdrawn`, `${WAITS_FOR_AN_ANSWER}: pending`]);

    const card = rosterCard(page);
    const press = card.getByRole("button", { name: /^Add all 4 members to / });
    const tick = card.locator("label").filter({ hasText: GOES[0] }).getByRole("checkbox");
    const addTicked = card.getByRole("button", { name: /^Add 1 member to / });

    await test.step("before the press: how many, where, who is left out, and that nobody is told", async () => {
      await page.goto(`/registration?bust=${Date.now()}`);
      await expect(press, "the one press is not offered for the four who can go in").toBeVisible({ timeout: 30_000 });
      await live(press);
      await expect(card).toContainText("One press puts 3 members in the field and 1 on the waiting list, in name order.");
      await expect(card).toContainText("Nobody is sent a message.");
      await card.getByText("2 will be left out. See who, and why").click();
      await expect(card.getByText(`Withdrew from this tournament: ${WITHDREW}`)).toBeVisible();
      await expect(card.getByText(`Waiting for approval: ${WAITS_FOR_AN_ANSWER}`)).toBeVisible();
      expect(await pageSidewaysPx(page), "Entries scrolls sideways, by this many pixels").toBeLessThanOrEqual(0);
    });

    await test.step("with no signal it says nobody was added, and nobody was", async () => {
      await context.setOffline(true);
      await press.click();
      await expect(card.locator(".form-error").filter({ hasText: "Nobody was added, because there is no signal." })).toBeVisible({ timeout: 25_000 });
      await context.setOffline(false);
      expect(await field(event.id)).toEqual(before);
    });

    await test.step("a tick and its own press with no signal say the same, and the tick stays", async () => {
      await tick.check();
      await context.setOffline(true);
      await addTicked.click();
      // Its own answer, under the ticks: pressing it took the other one's answer away.
      const said = card.locator(".form-error").filter({ hasText: "Nobody was added, because there is no signal." });
      await expect(said).toHaveCount(1, { timeout: 25_000 });
      await expect.poll(async () => ((await said.boundingBox())?.y ?? 0) > ((await addTicked.boundingBox())?.y ?? Infinity), { message: "the answer is not under the press" }).toBe(true);
      await context.setOffline(false);
      await expect(tick, "the tick was lost").toBeChecked();
      expect(await field(event.id)).toEqual(before);
      await tick.uncheck();
    });

    await test.step("published while this screen was open: nobody goes in, and it says so beside the button", async () => {
      await prisma.event.update({ where: { id: event.id }, data: { status: "live" } });
      await press.click();
      await expect(card.locator(".form-error").filter({ hasText: WHOLE_ROSTER_AFTER_PUBLISH })).toBeVisible({ timeout: 30_000 });
      expect(await field(event.id)).toEqual(before);
      // A fresh load while it is published: the card is drawn, so the press that is not on it is not late.
      await page.goto(`/registration?bust=${Date.now()}`);
      await expect(card.getByText("Select all", { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("button", { name: /^Add all / }), "published, it still offers the whole roster in one press").toHaveCount(0);
      await prisma.event.update({ where: { id: event.id }, data: { status: "draft" } });
      await page.goto(`/registration?bust=${Date.now()}`);
      await expect(press).toBeVisible({ timeout: 30_000 });
      await live(press);
    });

    await test.step("one member swapped for another while this screen was open, the number the same: nobody goes in, and it says so", async () => {
      const gone = { organizationId: club.orgId, name: GOES[3] };
      await prisma.member.updateMany({ where: gone, data: { status: "inactive" } });
      await prisma.member.create({
        data: { organizationId: club.orgId, name: JOINED_SINCE, email: `${mark}-joined@example.invalid`, handicap: 9.1, handicapType: "18", handicapSource: "manual", status: "active" },
      });
      await press.click();
      await expect(card.locator(".form-error").filter({ hasText: wholeRosterChanged(4) })).toBeVisible({ timeout: 30_000 });
      expect(await field(event.id)).toEqual(before);
      // The club as it was, and a fresh load.
      await prisma.member.deleteMany({ where: { organizationId: club.orgId, name: JOINED_SINCE } });
      await prisma.member.updateMany({ where: gone, data: { status: "active" } });
      await page.goto(`/registration?bust=${Date.now()}`);
      await expect(press).toBeVisible({ timeout: 30_000 });
      await live(press);
    });

    await test.step("before publish one press adds exactly the four, and names the two", async () => {
      await press.click();
      await expect(card.getByText("Added 3 members to the field and 1 to the waiting list.")).toBeVisible({ timeout: 30_000 });
      await expect(card.getByText("Not added", { exact: true })).toBeVisible();
      // The last one: the list opened before the press may still be drawn for a moment above the answer.
      await expect(card.getByText(`Withdrew from this tournament: ${WITHDREW}`).last()).toBeVisible();
      expect(await field(event.id)).toEqual([
        `${GOES[0]}: confirmed`,
        `${GOES[1]}: confirmed`,
        `${GOES[2]}: confirmed`,
        `${GOES[3]}: waitlisted`,
        ...before,
      ]);
      // This server has no mail set up, so a message it tried to send would be kept as one that failed.
      expect(await prisma.emailFailure.count({ where: { organizationId: club.orgId } }), "somebody was sent a message").toBe(0);
    });

    await test.step("on a fresh load they are in the field, and the press is gone", async () => {
      await page.goto(`/registration?bust=${Date.now()}`);
      await expect(page.locator("main")).toContainText(GOES[3], { timeout: 30_000 });
      await expect(rosterCard(page)).toBeVisible();
      await expect(page.getByRole("button", { name: /^Add all / }), "it still offers to add people who are in").toHaveCount(0);
      await expect(card.getByText("Nobody is left to add from the roster.", { exact: true })).toBeVisible();
      await card.getByText("2 are not in the field. See who, and why").click();
      await expect(card.getByText(`Withdrew from this tournament: ${WITHDREW}`)).toBeVisible();
    });

    await test.step("a second member of that name is on the list, and the row says what to check before the tick", async () => {
      await prisma.member.create({
        data: { organizationId: club.orgId, name: GOES[0], email: "", handicap: 11.2, handicapType: "18", handicapSource: "manual", status: "active" },
      });
      await page.goto(`/registration?bust=${Date.now()}`);
      await expect(card.locator("label").filter({ hasText: GOES[0] })).toContainText("Same name as somebody already entered. Tick only if this is a different person.", { timeout: 30_000 });
      await expect(card.getByText("1 of these members shares a name with somebody else. Check the row before you select all.", { exact: true })).toBeVisible();
      expect(await pageSidewaysPx(page), "Entries scrolls sideways, by this many pixels").toBeLessThanOrEqual(0);
    });
  } finally {
    await context.setOffline(false);
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("Home's Create tournament opens the form on Events, with a single round already chosen", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const mark = `${MARK}h-${testInfo.project.name}`;
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  try {
    const club = await makeClub(mark);
    const { event } = await makeEvent(club, "Opening Medal", { status: "draft", stages: [{}], players: 2 });
    await signIn(context, baseURL!, club, event.id);

    await page.goto(`/dashboard?bust=${Date.now()}`);
    const create = page.locator("main").getByRole("link", { name: "Create tournament", exact: true });
    await expect(create, "Home offers no new tournament").toBeVisible({ timeout: 30_000 });
    await live(create);
    await create.click();
    await page.waitForURL((u) => u.pathname === "/tournaments", { timeout: 30_000 });

    const name = page.getByLabel("Create a new tournament", { exact: true });
    await expect(name).toBeVisible({ timeout: 30_000 });
    await live(name);
    await expect(page.getByLabel("How is it played?", { exact: true }), "a single round is not already chosen").toHaveValue("single");
    await name.fill(`${mark} Autumn Medal`);
    await page.getByRole("button", { name: "Create tournament", exact: true }).click();
    await page.waitForURL(/\/registration/, { timeout: 60_000 });

    const made = await prisma.event.findFirstOrThrow({ where: { organizationId: club.orgId, name: `${mark} Autumn Medal` }, select: { shape: true, status: true } });
    expect(made).toEqual({ shape: "single", status: "draft" });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
