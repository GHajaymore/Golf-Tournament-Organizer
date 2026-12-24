import { test, expect } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, dayIn, CARD_PARS } from "./rounds-fixture";
import { live } from "./live";

/**
 * A SIDE'S SCORE PUT BACK AFTER ITS SAVE'S ANSWER WAS LOST IS THE SCORE THE CLUB HOLDS (Negative Tester, 19 Dec 2026, fault B).
 *
 * The side-card twin of `a-score-put-back-is-what-the-club-holds.spec.ts`: a Best Ball round on Score entry, Full card, Save card. Hole 1 of a
 * member's card is at the club as a 4; 5 is typed and saved, the club stores it and the answer is lost; the 4 is put back and saved.
 *
 * The 4 went naming 4 as what the screen had read, which the club takes for "not changed here": it answered with its 5 and the box turned
 * to 5 with no refusal.
 *
 * Own club `zz-teamback-*`, invented names, `@example.invalid`, dropped in a `finally`.
 */

// The answer is lost by `page.route`, which a service worker would go round.
test.use({ serviceWorkers: "block" });

const READ = 4;
const TYPED = 5;

test("a side's score put back after a lost answer is what the club holds", async ({ page, context, baseURL }, info) => {
  test.skip(info.project.name === "small-phone", "a phone and a desktop: nothing here is about a narrower one");
  test.setTimeout(150_000);
  const mark = `zz-teamback-${info.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
  try {
    const club = await makeClub(mark, { timeZone: "UTC" });
    const { event, stages, players } = await makeEvent(club, "Best Ball Saturday", {
      status: "live",
      stages: [{ format: "Best Ball", playedOn: dayIn("UTC") }],
      players: 2,
      event: { launchedAt: new Date() },
    });
    const stageId = stages[0].id;
    const ann = players[0];
    const side = await prisma.team.create({
      data: { eventId: event.id, stageId, name: "Zz Heron", seed: 1, members: { create: players.map((p, position) => ({ playerId: p.id, position })) } },
    });
    await prisma.teamScorecard.create({
      data: { eventId: event.id, stageId, matchId: "", teamId: side.id, playerId: ann.id, strokes: JSON.stringify(CARD_PARS.map((_, i) => (i === 0 ? READ : null))) },
    });
    const firstHole = async () =>
      (JSON.parse((await prisma.teamScorecard.findFirstOrThrow({ where: { stageId, playerId: ann.id } })).strokes) as (number | null)[])[0];

    await signIn(context, baseURL!, club, event.id);
    await page.goto("/entry");
    const full = page.getByRole("button", { name: "Full card" });
    await live(full);
    await full.click();
    const box = page.getByLabel(`${ann.name}, hole 1, par ${CARD_PARS[0]}`, { exact: true });
    await expect(box, "CONTROL: the card does not open on the club's score").toHaveValue(String(READ));
    const save = page.getByRole("button", { name: "Save card" }).first();

    let lost = 0;
    await page.route(/\/entry(?:\?.*)?$/, async (route) => {
      if (route.request().method() !== "POST" || lost > 0) return route.fallback();
      lost += 1;
      await route.fetch();
      await route.abort("connectionreset");
    });
    await box.fill(String(TYPED));
    await save.click();
    await expect(page.getByText(/not saved, because there is no signal/i).first(), "a save with no answer is not said to be unsaved").toBeVisible({ timeout: 25_000 });
    expect(lost, "CONTROL: no answer was lost").toBe(1);
    expect(await firstHole(), "CONTROL: the club did not store the save whose answer was lost").toBe(TYPED);

    await box.fill(String(READ));
    await save.click();
    await expect.poll(firstHole, { timeout: 20_000, message: "the club does not hold the score put back" }).toBe(READ);
    await expect(box, "the score put back was changed on the screen").toHaveValue(String(READ));
  } finally {
    await dropClub(mark);
    await prisma.$disconnect();
  }
});
