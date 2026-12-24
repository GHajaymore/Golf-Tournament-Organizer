import { test, expect, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, dayIn, CARD_PARS } from "./rounds-fixture";
import { live } from "./live";

/**
 * A SCORE PUT BACK AFTER ITS SAVE'S ANSWER WAS LOST IS THE SCORE THE CLUB HOLDS (Negative Tester, 19 Dec 2026, fault A).
 *
 * Score entry, one player's stroke card. Hole 1 is at the club as a 4. The scorer types 5; the club stores it, and the answer is lost
 * on the way back, so the screen says it was not saved. The scorer looks again and puts the 4 back.
 *
 * The club's last word to this screen was still the 4, so the 4 put back looked like nothing to send: on a casual round nothing went,
 * and on the console it went as "not changed here" and the box turned to 5 under "Saved.". Every card sends it now (`club-card.ts`).
 *
 * Own club `zz-strokeback-*`, invented names, `@example.invalid`, dropped in a `finally`.
 */

// The answer is lost by `page.route`, which a service worker would go round.
test.use({ serviceWorkers: "block" });

const READ = 4;
const TYPED = 5;
const HELD = CARD_PARS.map((_, i) => (i === 0 ? READ : null));

/** The club stores the next save and answers it; the connection drops before the answer arrives. Once. */
async function loseNextAnswer(page: Page) {
  const seen = { lost: 0 };
  await page.route(/\/entry(?:\?.*)?$/, async (route) => {
    if (route.request().method() !== "POST" || seen.lost > 0) return route.fallback();
    seen.lost += 1;
    await route.fetch();
    await route.abort("connectionreset");
  });
  return seen;
}

for (const kind of ["casual", "console"] as const) {
  test(`${kind}: a score put back after a lost answer is what the club holds`, async ({ page, context, baseURL }, info) => {
    test.skip(info.project.name === "small-phone", "a phone and a desktop: nothing here is about a narrower one");
    test.setTimeout(150_000);
    const mark = `zz-strokeback-${kind}-${info.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
    try {
      const club = await makeClub(mark, { timeZone: "UTC" });
      if (kind === "casual") await prisma.organization.update({ where: { id: club.orgId }, data: { kind: "personal" } });
      const { event, stages, players } = await makeEvent(club, "Sunday Round", {
        status: "live",
        stages: [{ scoringBasis: "gross", playedOn: dayIn("UTC") }],
        players: 2,
        event: { launchedAt: new Date(), ...(kind === "casual" ? { shape: "match" } : {}) },
      });
      const ann = players[0];
      await prisma.scorecard.create({ data: { eventId: event.id, stageId: stages[0].id, playerId: ann.id, strokes: JSON.stringify(HELD), status: "entered" } });
      const firstHole = async () =>
        (JSON.parse((await prisma.scorecard.findFirstOrThrow({ where: { stageId: stages[0].id, playerId: ann.id } })).strokes) as (number | null)[])[0];

      await signIn(context, baseURL!, club, event.id);
      await page.goto("/entry");
      const full = page.getByRole("button", { name: kind === "casual" ? "See the full card" : "Full card" });
      await live(full);
      await full.click();
      const picker = page.getByLabel("Player", { exact: true });
      await picker.selectOption(ann.id);
      const box = page.getByLabel(`Hole 1, par ${CARD_PARS[0]}`, { exact: true });
      await expect(box, "CONTROL: the card does not open on the club's score").toHaveValue(String(READ));
      const save = async () => {
        if (kind === "console") await page.getByRole("button", { name: "Save scorecard" }).click();
      };

      const answer = await loseNextAnswer(page);
      await box.fill(String(TYPED));
      await save();
      await expect(page.locator("[data-not-saved]"), "a save with no answer is not said to be unsaved").toBeVisible({ timeout: 25_000 });
      expect(answer.lost, "CONTROL: no answer was lost").toBe(1);
      expect(await firstHole(), "CONTROL: the club did not store the save whose answer was lost").toBe(TYPED);

      await box.fill(String(READ));
      await save();
      await expect
        .poll(firstHole, { timeout: 20_000, message: "the club does not hold the score on the screen: the one put back was never stored" })
        .toBe(READ);
      await expect(box, "the score put back was changed on the screen").toHaveValue(String(READ));
    } finally {
      await dropClub(mark);
      await prisma.$disconnect();
    }
  });
}
