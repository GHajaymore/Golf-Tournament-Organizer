import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, signInWith, gotoStages, openRound, centre, addDays, dayIn } from "./rounds-fixture";
import * as events from "./console/events";
import { live } from "./live";
import { pressRadio } from "./press-radio";

/**
 * A CLUB THAT RUNS ONE TOURNAMENT AT A TIME, AS ITS SECRETARY (rulings 6, 13, 14 and 15 of 14 Dec 2026; written from the rulings,
 * not the code).
 *
 * The club is on the Par terms. FIRST TEST: its medal is live, so its one place is taken. The new create says so and offers no
 * event over weeks, because the plan runs none. A knockout made on the events screen is never refused, and a second medal is, in
 * the plan's words. His draft knockout takes a stroke round and loses its bracket, both without a word about the plan, because
 * nothing is published yet; Publish is where it is asked, and it says the bracket is missing. Control: with the medal finished,
 * the same press in the same dialog publishes it.
 * SECOND TEST: with nothing running, a league of eight weeks is refused on the line its weeks are chosen on, with the plans under
 * the words. Control: the same line takes two weeks, whose days are seven apart.
 *
 *   journey: set up an event. Who: the secretary. Just before: a medal is being played; just after: the knockout is live, and the
 *   players see it.
 *
 * Invented names, `@example.invalid`, one zz-marked club a test, dropped in a `finally`. Service workers blocked (a save spec's rule
 * on WebKit). Memory: one browser context and one page, about 150 MB.
 */
const WALKED = ["desktop", "phone"];
const PLAN = /runs one tournament at a time.*Complete or delete the one you have/;
const NO_BRACKET = "This knockout has no bracket yet. Add it, or finish your other tournament first.";
const SEVEN_DAYS = "On the Par plan a tournament's rounds fall within 7 days. A season needs a paid plan.";

test.use({ actionTimeout: 20_000, serviceWorkers: "block" });

test("with a medal live he makes a knockout and is refused a second medal, and a knockout with no bracket is refused at Publish", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  test.setTimeout(240_000);
  const mark = `zz-limit-long-${testInfo.project.name}`;
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  try {
    const club = await makeClub(mark, { plan: "free", planTermsApply: true });
    const medal = await makeEvent(club, "Spring Medal", { status: "live", stages: [{}], players: 2 });
    await signInWith(context, baseURL!, club.session, "");
    const count = () => prisma.event.count({ where: { organizationId: club.orgId } });

    await test.step("the new create says the limit and offers nothing the plan does not run", async () => {
      const create = await events.open(page, "new");
      await expect(create).toContainText("One event at a time");
      await expect(create, "it offers an event over weeks to a plan that runs none").not.toContainText(/knockout|league/i);
      await expect(events.row(create, "what"), "a form is drawn under the limit").toHaveCount(0);
    });

    const make = async (name: string, shape: RegExp) => {
      await page.goto(`/choose?stay=1&bust=${Date.now()}`);
      const another = page.getByRole("button", { name: /Create another tournament/ });
      await live(another);
      await another.click();
      await page.getByLabel("Tournament name").fill(name);
      await page.getByRole("button", { name: shape }).click();
      await page.getByRole("button", { name: /^Create tournament/ }).click();
    };

    await test.step("a second medal is refused in the plan's words, and nothing is made", async () => {
      await make(`${mark} Second Medal`, /^A single round/);
      await expect(page.locator('p[role="alert"]').filter({ hasText: PLAN })).toBeVisible({ timeout: 30_000 });
      expect(await count(), "the refused medal was made").toBe(1);
    });

    await test.step("CONTROL: the same press with a knockout chosen makes it", async () => {
      await make(`${mark} Autumn Knockout`, /^A knockout/);
      await expect.poll(count, { timeout: 60_000, message: "the knockout was not made" }).toBe(2);
      expect(await prisma.event.count({ where: { organizationId: club.orgId, shape: "knockout", status: "draft" } })).toBe(1);
      // The create sends him into the new tournament: left to finish, so the next page is not raced by it.
      await page.waitForURL((url) => !url.pathname.startsWith("/choose"), { timeout: 60_000 });
    });

    // A draft knockout with everything Publish asks for: its days, its course card and four entered.
    const today = dayIn("");
    const winter = await makeEvent(club, "Winter Knockout", {
      status: "draft",
      stages: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
      players: 4,
      event: { shape: "knockout", dates: "Soon", startOn: addDays(today, 2), endOn: addDays(today, 20), moneyMode: "none" },
    });
    const rounds = () => prisma.stage.findMany({ where: { eventId: winter.event.id }, orderBy: { position: "asc" }, select: { type: true } }).then((all) => all.map((s) => s.type));
    const status = async () => (await prisma.event.findUniqueOrThrow({ where: { id: winter.event.id }, select: { status: true } })).status;

    await test.step("his draft knockout takes a stroke round, and lets its bracket go, with no word about the plan", async () => {
      await signIn(context, baseURL!, club, winter.event.id);
      await gotoStages(page);
      const add = page.getByRole("button", { name: /^Add a round/ });
      await live(add);
      await add.click();
      await page.getByRole("button", { name: /^Stroke play round/ }).click();
      await page.getByRole("button", { name: "Add stroke play round", exact: true }).click();
      await expect.poll(rounds, { timeout: 30_000, message: "a stroke round beside the bracket was not added" }).toEqual(["Bracket Stage", "Stroke Play Round"]);

      await gotoStages(page);
      const bracket = await openRound(page, winter.stages[0].id);
      const remove = bracket.getByRole("button", { name: "Delete Round 1", exact: true });
      await centre(remove);
      await remove.click();
      await expect.poll(rounds, { timeout: 30_000, message: "the draft's bracket could not be deleted" }).toEqual(["Stroke Play Round"]);
    });

    await test.step("Publish says the bracket is missing, in the dialog, and nothing is published", async () => {
      await page.goto(`/dashboard?bust=${Date.now()}`);
      const publish = page.getByRole("button", { name: "Publish to players" }).first();
      await live(publish);
      await expect(publish).toBeEnabled({ timeout: 30_000 });
      await publish.click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "Publish to players" }).click();
      await expect(dialog.locator('p[role="alert"]').filter({ hasText: NO_BRACKET }), "Publish does not say what is missing").toBeVisible({ timeout: 30_000 });
      expect(await status(), "the refused knockout was published").toBe("draft");

      // CONTROL: the medal finished, the same press in the same dialog goes through.
      await prisma.event.update({ where: { id: medal.event.id }, data: { status: "completed", completedAt: new Date() } });
      await dialog.getByRole("button", { name: "Publish to players" }).click();
      await expect.poll(status, { timeout: 30_000, message: "CONTROL: with the medal finished the knockout was not published" }).toBe("live");
    });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await dropClub(mark);
  }
});

test("a season is refused on the line its weeks are chosen on, with the plans under the words", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  test.setTimeout(180_000);
  const mark = `zz-limit-season-${testInfo.project.name}`;
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  try {
    const club = await makeClub(mark, { plan: "free", planTermsApply: true });
    // A club with a finished medal behind it, so nothing is running and no first-tournament question is in the way.
    const past = await makeEvent(club, "Spring Medal", { status: "completed", stages: [{}], players: 0, event: { completedAt: new Date() } });
    const other = { organizationId: club.orgId, id: { not: past.event.id } };
    await signInWith(context, baseURL!, club.session, "");
    const create = await events.open(page, "new");
    await events.change(create, "what");
    const league = events.row(create, "what").getByRole("radio", { name: /^A league/ });
    await live(league);
    await pressRadio(league);
    await events.save(create, "what");

    await events.change(create, "when");
    await events.howMany(create).fill("8");
    await events.save(create, "when");
    const refused = events.refusal(create);
    await expect(refused).toContainText(SEVEN_DAYS);
    await expect(refused.getByRole("link", { name: /^See plans/ })).toHaveAttribute("href", /^\/organization(\?[^#]*)?#plan$/);
    await expect(events.howMany(create), "the line closed over a refusal").toHaveValue("8");
    expect(await prisma.event.count({ where: other }), "a refused season was made").toBe(0);

    // CONTROL: two weeks, whose days are seven apart, are taken by the same line.
    await events.howMany(create).fill("2");
    await events.save(create, "when");
    await expect(events.howMany(create), "CONTROL: two weeks were refused").toHaveCount(0);
    await expect(events.refusal(create)).toHaveCount(0);
    await events.createButton(create).click();
    await expect.poll(() => prisma.stage.count({ where: { event: other } }), { timeout: 60_000, message: "CONTROL: the two weeks were not made" }).toBe(2);
    await page.waitForURL(/\/registration/, { timeout: 60_000 });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await dropClub(mark);
  }
});
