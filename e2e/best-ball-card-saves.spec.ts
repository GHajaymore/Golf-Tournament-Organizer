import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, CARD_PARS, type Club } from "./rounds-fixture";

/**
 * A SCORE SAVED FOR A MEMBER OF A BEST BALL SIDE, ON THE SCREEN (A062 slice 1, QA gate 1 of #1721).
 *
 * Every Best Ball card save now runs as one transaction: the card, then the side's record of when it began. No other
 * spec saved a Best Ball score through a screen (`round-changes-after-scores`, `team-allowance`, `boards-by-the-rules`
 * and `locked-sides-refuse-in-words` seed their cards), so this is the browser proof of that write on the pooled connection.
 *
 * Walked as the secretary on Score entry of a launched Best Ball round of two sides of two (everyone plays their own
 * ball, so each member has a card):
 *
 *   first side, first member   types every hole and presses Save card: the card is stored, and on a fresh load of
 *                              the screen every hole shows what was typed (a score that "saved" only on screen fails here)
 *   the side's record          that side has begun (a stamp is on its row); the OTHER side, with no score, has not
 *   the partner's card         a second save on the same side lands, and the side's start is still the first instant
 *
 * The stamp is read from the database, the way the writer's own audit tests read it; nothing on a screen shows it in slice 1.
 * Own zz-marked club, invented names, `@example.invalid`, dropped in `finally`. Service workers blocked (a save spec's rule).
 */

const WALKED = ["desktop", "phone"];
const markFor = (project: string) => `zz-bbsave-${project}`;
const typed = CARD_PARS.map((par, i) => par + (i % 3 === 0 ? 1 : 0));

async function openFullCards(page: Page, firstLabel: string) {
  await page.goto(`/entry?bust=${Date.now()}`);
  const full = page.getByRole("button", { name: "Full card" });
  await expect(full.or(page.getByLabel(firstLabel, { exact: true })).first(), "Score entry has not drawn the Best Ball cards").toBeVisible({ timeout: 30_000 });
  if (await full.count()) await full.click();
  await expect(page.getByLabel(firstLabel, { exact: true })).toBeVisible({ timeout: 20_000 });
}

test("a Best Ball score saved on Score entry lands, shows after a reload, and begins only its own side", async ({ browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  test.setTimeout(180_000);
  const mark = markFor(testInfo.project.name);
  await dropClub(mark);
  const club: Club = await makeClub(mark);
  try {
    const made = await makeEvent(club, "Best Ball Saturday", { status: "live", stages: [{ format: "Best Ball" }], players: 4 });
    const eventId = made.event.id;
    const [round] = made.stages;
    // Read from the fixture, never assumed.
    expect(round.format, "the fixture's round is not a Best Ball").toBe("Best Ball");
    const [a1, a2, b1, b2] = made.players;
    const sideA = await prisma.team.create({
      data: { eventId, stageId: round.id, name: "Zz Heron", seed: 1, members: { create: [a1, a2].map((p, position) => ({ playerId: p.id, position })) } },
    });
    const sideB = await prisma.team.create({
      data: { eventId, stageId: round.id, name: "Zz Plover", seed: 2, members: { create: [b1, b2].map((p, position) => ({ playerId: p.id, position })) } },
    });
    const storedFor = async (playerId: string) => {
      const row = await prisma.teamScorecard.findFirst({ where: { eventId, stageId: round.id, playerId } });
      return row ? (JSON.parse(row.strokes) as (number | null)[]) : null;
    };
    const beganAt = async (teamId: string) =>
      (await prisma.sideInRound.findFirst({ where: { eventId, stageId: round.id, teamId } }))?.beganAt ?? null;

    expect(await beganAt(sideA.id), "a side had begun before any score was saved").toBeNull();

    const errors: string[] = [];
    const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
    try {
      await signIn(context, baseURL!, club, eventId);
      const page = await context.newPage();
      watchPageErrors(page, errors, "secretary");
      const hole = (who: string, i: number) => page.getByLabel(`${who}, hole ${i + 1}, par ${CARD_PARS[i]}`, { exact: true });

      await openFullCards(page, `${a1.name}, hole 1, par ${CARD_PARS[0]}`);
      for (const [i, strokes] of typed.entries()) await hole(a1.name, i).fill(String(strokes));
      const sideCard = page.locator(".card", { has: page.getByRole("button", { name: /Save card/ }) }).filter({ hasText: "Zz Heron" }).first();
      await sideCard.getByRole("button", { name: /Save card/ }).first().click();

      await expect.poll(() => storedFor(a1.id), { timeout: 30_000, message: "the first member's card was not stored" }).toEqual(typed);
      await expect.poll(() => beganAt(sideA.id), { timeout: 30_000, message: "the side did not begin when its member's score was saved" }).not.toBeNull();
      expect(await beganAt(sideB.id), "the other side, with no score, has begun").toBeNull();
      const firstStart = (await beganAt(sideA.id))!;

      // A fresh load of the screen: every typed hole is shown, not only held in the page.
      await openFullCards(page, `${a1.name}, hole 1, par ${CARD_PARS[0]}`);
      for (const [i, strokes] of typed.entries()) await expect(hole(a1.name, i), `hole ${i + 1} is not what was saved`).toHaveValue(String(strokes));

      // The partner's card on the same side lands too, and the side's start stays the first instant.
      for (const [i, strokes] of typed.entries()) await hole(a2.name, i).fill(String(strokes + 1));
      await page.locator(".card", { has: page.getByRole("button", { name: /Save card/ }) }).filter({ hasText: "Zz Heron" }).first()
        .getByRole("button", { name: /Save card/ }).nth(1).click();
      await expect.poll(() => storedFor(a2.id), { timeout: 30_000, message: "the partner's card was not stored" }).toEqual(typed.map((s) => s + 1));
      expect((await beganAt(sideA.id))!.getTime(), "a second score moved the side's start").toBe(firstStart.getTime());
      expect(await beganAt(sideB.id), "the other side began from a partner's save").toBeNull();
      expect(errors, "the page threw").toEqual([]);
    } finally {
      await context.close();
    }
  } finally {
    await dropClub(mark);
    await prisma.$disconnect();
  }
});
