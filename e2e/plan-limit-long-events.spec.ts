import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, signInWith, gotoStages, openRound, centre } from "./rounds-fixture";
import * as events from "./console/events";
import { live } from "./live";
import { pressRadio } from "./press-radio";

/**
 * A CLUB THAT RUNS ONE TOURNAMENT AT A TIME, AS ITS SECRETARY (ruling 6, 14 Dec 2026; written from the ruling, not the code).
 *
 * The club's medal is live, so its plan has no place left. A knockout and a league run over weeks and do not count: he makes one
 * of each. A second medal is refused in the plan's words. Then he tries to turn the knockout into stroke play, a stroke round
 * beside the bracket and the bracket deleted, and is refused the same way with the bracket still there. Control: with the medal
 * finished, the same press on the same screen deletes it.
 *
 *   journey: set up an event. Who: the secretary. Just before: a medal is being played; just after: the knockout and the league
 *   are drafts on Registration, and the medal was never in the way of them.
 *
 * The league here is two weeks long: how far apart a plan lets its rounds fall is another rule, and not this spec's.
 * Invented names, `@example.invalid`, one zz-marked club dropped in a `finally`. Service workers blocked (a save spec's rule on
 * WebKit). Memory: one browser context and one page, about 150 MB.
 */
const WALKED = ["desktop", "phone"];
const PLAN = /runs one tournament at a time.*Complete or delete the one you have/;

test.use({ actionTimeout: 20_000, serviceWorkers: "block" });

test("with a medal live he makes a knockout and a league, and is refused a second medal and the knockout turned into stroke play", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  test.setTimeout(240_000);
  const mark = `zz-limit-long-${testInfo.project.name}`;
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  try {
    const club = await makeClub(mark, { plan: "free", planTermsApply: true });
    const medal = await makeEvent(club, "Spring Medal", { status: "live", stages: [{}], players: 2 });
    await signInWith(context, baseURL!, club.session, "");
    const made = (shape: string) => prisma.event.findMany({ where: { organizationId: club.orgId, shape, id: { not: medal.event.id } }, include: { stages: { orderBy: { position: "asc" } } } });

    const knockout = await test.step("the knockout: told what does not count, it is the one already chosen, and Create makes it", async () => {
      const create = await events.open(page, "new");
      const limit = create.locator("[data-create-limit]");
      await expect(limit).toContainText("One event at a time");
      await expect(limit).toContainText("A knockout or a league does not count. Start one below.");
      await expect(events.row(create, "what")).toContainText("knockout");
      await events.createButton(create).click();
      await page.waitForURL(/\/registration/, { timeout: 60_000 });
      const [row, ...more] = await made("knockout");
      expect(row, "no knockout was made").toBeTruthy();
      expect(more).toHaveLength(0);
      expect(row.stages.map((s) => s.type)).toEqual(["Bracket Stage"]);
      return row;
    });

    await test.step("the league, chosen on the What line, which offers those two and no other", async () => {
      const create = await events.open(page, "new");
      await events.change(create, "what");
      await expect(events.row(create, "what").getByRole("radio")).toHaveCount(2);
      const league = events.row(create, "what").getByRole("radio", { name: /^A league/ });
      await live(league);
      await pressRadio(league);
      await events.save(create, "what");
      await events.change(create, "when");
      await events.howMany(create).fill("2");
      await events.save(create, "when");
      await events.createButton(create).click();
      await page.waitForURL(/\/registration/, { timeout: 60_000 });
      const rows = await made("series");
      expect(rows, "no league was made").toHaveLength(1);
      expect(rows[0].stages).toHaveLength(2);
    });

    await test.step("a second medal is refused in the plan's words, and nothing is made", async () => {
      await page.goto(`/choose?stay=1&bust=${Date.now()}`);
      const another = page.getByRole("button", { name: /Create another tournament/ });
      await live(another);
      await another.click();
      await page.getByLabel("Tournament name").fill(`${mark} Second Medal`);
      await page.getByRole("button", { name: /^A single round/ }).click();
      await page.getByRole("button", { name: /^Create tournament/ }).click();
      await expect(page.locator('p[role="alert"]').filter({ hasText: PLAN })).toBeVisible({ timeout: 30_000 });
      expect(await prisma.event.count({ where: { organizationId: club.orgId } }), "the refused medal was made").toBe(3);
    });

    await test.step("the knockout turned into stroke play is refused where Delete was pressed, and the bracket stays", async () => {
      const rounds = () => prisma.stage.findMany({ where: { eventId: knockout.id }, orderBy: { position: "asc" }, select: { type: true } }).then((all) => all.map((s) => s.type));
      await signIn(context, baseURL!, club, knockout.id);
      await gotoStages(page);
      const add = page.getByRole("button", { name: /^Add a round/ });
      await live(add);
      await add.click();
      await page.getByRole("button", { name: /^Stroke play round/ }).click();
      await page.getByRole("button", { name: "Add stroke play round", exact: true }).click();
      await expect.poll(rounds, { timeout: 30_000, message: "a stroke round beside the bracket was not added" }).toEqual(["Bracket Stage", "Stroke Play Round"]);

      await gotoStages(page);
      const bracket = await openRound(page, knockout.stages[0].id);
      const remove = bracket.getByRole("button", { name: "Delete Round 1", exact: true });
      await centre(remove);
      await remove.click();
      await expect(bracket.locator('p[role="alert"]').filter({ hasText: PLAN }), "the plan's refusal is not beside Delete").toBeVisible({ timeout: 30_000 });
      expect(await rounds(), "the bracket went with a press that was refused").toEqual(["Bracket Stage", "Stroke Play Round"]);

      // CONTROL: the medal finished, the same press goes through.
      await prisma.event.update({ where: { id: medal.event.id }, data: { status: "completed", completedAt: new Date() } });
      await centre(remove);
      await remove.click();
      await expect.poll(rounds, { timeout: 30_000, message: "CONTROL: with the medal finished the bracket could not be deleted" }).toEqual(["Stroke Play Round"]);
    });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await dropClub(mark);
  }
});
