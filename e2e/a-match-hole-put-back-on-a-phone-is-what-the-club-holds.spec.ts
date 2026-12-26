import type { Route } from "@playwright/test";
import { test, expect, closeAll, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, makeEvent, dropClub, signInWith, memberSession, dayIn } from "./rounds-fixture";
import { live } from "./live";
import { LONG_NAMES, overflowing, pageSidewaysPx } from "./overflow";

/**
 * A HOLE PUT BACK ON A PLAYER'S PHONE, AFTER ITS SAVE'S ANSWER WAS LOST, IS THE HOLE THE CLUB HOLDS (19 Dec 2026).
 *
 * My match, kept by tapping who won each hole. The club has the 1st as Ann's. Ann gives it to Ben by mistake: the club stores that,
 * and the signal goes before the answer is back. She gives it to herself again, which is what the club last TOLD her phone, so it
 * read as nothing to send: the hole said "Sent" over a club still holding Ben's, and the result of the match was wrong.
 *
 * The signal stays away for Ben's hole, so no retry of it can answer before she puts hers back. Her own save is then held at the
 * door: while the club has not answered, the hole must not say Sent.
 *
 * Own club `zz-tapback-*`, invented names, `@example.invalid`, dropped in a `finally`. A phone only: the desk has its own spec
 * (`a-score-put-back-is-what-the-club-holds.spec.ts`).
 *
 * AND A HOLE PUT RIGHT UNDER A CONCESSION (24 Dec 2026): a player who conceded wins the card with a mistaken 17. The concession stands and
 * the line says so, whole at 393 and at 320, and it is gone once 17 is right. So is the line where the committee won the card.
 */

const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const chip = (page: Page, hole: number) => page.getByRole("button", { name: new RegExp(`^Hole ${hole},`) });
/** A hole opened and given to this player. */
async function give(page: Page, hole: number, to: string) {
  await chip(page, hole).click();
  const asked = page.getByRole("group", { name: `Who won hole ${hole}`, exact: true });
  await expect(asked, `the card did not open on hole ${hole}`).toBeVisible();
  await asked.getByRole("button", { name: new RegExp(`^Hole ${hole} to ${literal(to)}`) }).click();
}
const giveFirst = (page: Page, to: string) => give(page, 1, to);

test("My match: a hole put back after a lost answer is what the club holds, and is not called Sent before it is", async ({ browser, baseURL }, info) => {
  test.skip(info.project.name !== "phone", "a player's phone: the desk has its own spec");
  test.setTimeout(150_000);
  const mark = `zz-tapback-${info.project.name}`;
  // A save the worker sends never meets `page.route` (docs/claude/e2e-traps.md).
  const phone = await browser.newContext({ ...info.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  let letGo = () => {};
  const held = new Promise<void>((resolve) => (letGo = resolve));
  const errors: string[] = [];
  try {
    const club = await makeClub(mark, { timeZone: "UTC" });
    const { event, stages, players, flights } = await makeEvent(club, "Spring Round Robin", {
      status: "live",
      stages: [{ type: "Round Robin", format: "Match Play", scoringBasis: "gross", holes: 9, playedOn: dayIn("UTC") }],
      players: 2,
      flights: 1,
      event: { launchedAt: new Date(), format: "match", scoreEntryBy: "players", scoreEntryWindow: "during" },
    });
    await prisma.stage.update({ where: { id: stages[0].id }, data: { nine: "front" } });
    const [me, other] = players;
    const match = await prisma.match.create({
      data: {
        eventId: event.id, stageId: stages[0].id, groupId: flights[0].id, round: 1, playerAId: me.id, playerBId: other.id,
        holes: JSON.stringify(["A", ...new Array<null>(8).fill(null)]),
      },
    });
    const atTheClub = async () =>
      (JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: match.id } })).holes) as (string | null)[]).map((h) => h ?? ".").join("");

    const { session } = await memberSession(event.id, me.email!, me.name);
    await signInWith(phone, baseURL!, session, event.id);
    const page = await phone.newPage();
    watchPageErrors(page, errors, "the player");

    const seen = { lost: 0, held: 0 };
    /** This match's hole save with the 1st given to `side`: its body is the match's id, then the card. */
    const gives = (route: Route, side: "A" | "B") =>
      route.request().method() === "POST" && (route.request().postData() ?? "").startsWith(`["${match.id}",["${side}",`);
    await page.route("**/me/match**", async (route) => {
      if (gives(route, "B")) {
        // The first reaches the club and is stored; its answer, and every retry of it, is lost on the way.
        seen.lost += 1;
        if (seen.lost === 1) await route.fetch();
        // Already settled by the browser = the answer is lost all the same.
        return route.abort("internetdisconnected").catch(() => undefined);
      }
      if (gives(route, "A")) {
        seen.held += 1;
        await held;
      }
      return route.fallback();
    });

    await page.goto(`/me/match?m=${encodeURIComponent(match.id)}`);
    await expect(page.getByRole("heading", { level: 1, name: new RegExp(literal(other.name)) })).toBeVisible({ timeout: 30_000 });
    await live(chip(page, 1));
    await expect(chip(page, 1), "CONTROL: the card does not open on what the club holds").toHaveAttribute("data-sync", "sent");

    await test.step("she gives the 1st to her opponent: the club stores it and the answer is lost", async () => {
      await giveFirst(page, other.name);
      await expect.poll(atTheClub, { timeout: 20_000, message: "CONTROL: the club did not store the save whose answer was lost" }).toBe("B........");
      expect(seen.lost, "CONTROL: no answer was lost").toBeGreaterThan(0);
      await expect(chip(page, 1), "a save with no answer is called Sent").toHaveAttribute("data-sync", /^(phone|refused)$/);
    });

    await test.step("she gives it to herself again: it goes to the club, and is not called Sent until the club answers", async () => {
      await giveFirst(page, me.name);
      await expect.poll(() => seen.held, { timeout: 20_000, message: "the hole put back was never sent: the club keeps the other player's" }).toBeGreaterThan(0);
      await expect(chip(page, 1), "the hole put back is called Sent, and the club has not answered").toHaveAttribute("data-sync", /^(phone|refused)$/);
      letGo();
      await expect.poll(atTheClub, { timeout: 20_000, message: "the club does not hold the hole on the screen" }).toBe("A........");
      await expect(chip(page, 1), "the club holds it, and the phone does not say so").toHaveAttribute("data-sync", "sent", { timeout: 20_000 });
      await expect(chip(page, 1), "the hole put back was changed on the screen").toHaveAccessibleName(new RegExp(`won by ${literal(me.name)}`));
    });
    // The lost answers are this spec's own doing: an aborted fetch the app caught may still be reported by the engine.
    expect(errors.filter((e) => !/Load failed|Failed to fetch|NetworkError/.test(e)), errors.join("\n")).toEqual([]);
  } finally {
    letGo();
    await closeAll(phone);
    await dropClub(mark);
    await prisma.$disconnect();
  }
});

/**
 * Ann is 2 up after 16 and has to go: she concedes. Then she gives herself 17 by mistake: 3&1 by the card. A concession is final between the
 * players (Rule 3.2b), so Ben is still the winner, and her phone is told by its own save, with nothing loaded again. Then 17 goes to Ben, as
 * it was played: 1 up with 1 to play is not won, and only the concession is said. Who conceded is said once on her screen, never twice. Last, the committee enters the 17 as Ann's from a screen that
 * showed the concession (written here as that press leaves it): the card decides, and her page says what became of the concession.
 */
test("My match: a concession over a won card is said, whole on the screen, and no longer once the score is put right", async ({ browser, baseURL }, info) => {
  test.skip(info.project.name === "desktop", "a player's phone, at 393 and at 320");
  test.setTimeout(120_000);
  const mark = `zz-beneath-${info.project.name}`;
  const phone = await browser.newContext({ ...info.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  const errors: string[] = [];
  try {
    const club = await makeClub(mark, { timeZone: "UTC" });
    const { event, stages, players, flights } = await makeEvent(club, "Spring Round Robin", {
      status: "live",
      stages: [{ type: "Round Robin", format: "Match Play", scoringBasis: "gross", holes: 18, playedOn: dayIn("UTC") }],
      players: 2,
      flights: 1,
      event: { launchedAt: new Date(), format: "match", scoreEntryBy: "players", scoreEntryWindow: "during" },
    });
    const [me, other] = players;
    // The longest names the app is asked to draw, for the line says both.
    for (const [i, one] of [me, other].entries()) await prisma.player.update({ where: { id: one.id }, data: { name: LONG_NAMES[i] } });
    const [ann, ben] = LONG_NAMES;
    const match = await prisma.match.create({
      data: {
        eventId: event.id, stageId: stages[0].id, groupId: flights[0].id, round: 1, playerAId: me.id, playerBId: other.id,
        holes: JSON.stringify(["A", "A", ...new Array<string>(14).fill("H"), null, null]), forfeitedBy: me.id, scoredAt: new Date(),
      },
    });
    const atTheClub = async () => {
      const row = await prisma.match.findUniqueOrThrow({ where: { id: match.id } });
      return { seventeen: (JSON.parse(row.holes) as (string | null)[])[16], conceded: row.forfeitedBy === me.id };
    };

    const { session } = await memberSession(event.id, me.email!, ann);
    await signInWith(phone, baseURL!, session, event.id);
    const page = await phone.newPage();
    watchPageErrors(page, errors, "the player");
    const open = async () => {
      await page.goto(`/me/match?m=${encodeURIComponent(match.id)}`);
      await expect(page.getByRole("heading", { level: 1, name: new RegExp(literal(ben)) })).toBeVisible({ timeout: 30_000 });
      await live(chip(page, 17));
    };
    // By its words: "Match over" is a status on this card too.
    const said = page.getByRole("status").filter({ hasText: "conceded this match" });
    await open();
    await expect(chip(page, 17), "the card is not drawn, so nothing said on it proves nothing").toBeVisible();
    /** What her card says of a concession the scores do not go against. */
    const STANDS = `${ann} conceded this match, so ${ben} is the winner.`;
    await expect(said, "CONTROL: the concession decides, and nothing is said of the scores").toHaveText(STANDS);

    /** The line, all of it on the screen. */
    const whole = async () => {
      await said.scrollIntoViewIfNeeded();
      await expect(said, "the line is not whole on the screen").toBeInViewport({ ratio: 1 });
      // Its words, and not only its box: words that do not wrap run out of a box that fits.
      const words = await page.evaluate(() => {
        const all = document.createRange();
        all.selectNodeContents([...document.querySelectorAll('[role="status"]')].find((one) => one.textContent?.includes("conceded this match"))!);
        const { left, right } = all.getBoundingClientRect();
        return { left, right };
      });
      expect(words.left, "the line starts left of the screen").toBeGreaterThanOrEqual(0);
      expect(words.right, "the line runs past the right edge").toBeLessThanOrEqual(page.viewportSize()!.width);
      expect(await overflowing(page), "something runs past the edge beside the line").toEqual([]);
      expect(await pageSidewaysPx(page), "the page scrolls sideways").toBeLessThanOrEqual(0);
    };

    await test.step("her mistaken 17 wins the card, the concession stands, and the line says so", async () => {
      await give(page, 17, ann);
      await expect(said, "the card's own save did not bring the line").toHaveText(
        `${ann} conceded this match, so ${ben} is the winner. The scores on this card make ${ann} the winner, 3&1, but the concession stands. If that is wrong, tell the organizer.`,
        { timeout: 20_000 },
      );
      expect(await atTheClub(), "a player's own card took her concession off").toEqual({ seventeen: "A", conceded: true });
      await whole();
    });

    await test.step("17 put right: the line goes, the concession stands, and the page opened again says only that", async () => {
      await give(page, 17, ben);
      await expect(said, "the line is said over a card that is not won").toHaveText(STANDS);
      await expect.poll(atTheClub, { timeout: 20_000, message: "the concession does not stand, or 17 was not stored" }).toEqual({ seventeen: "B", conceded: true });
      await open();
      await expect(chip(page, 17), "the card is not drawn").toBeVisible();
      await expect(chip(page, 17), "the page opened again does not show 17 as it was put right").toHaveAccessibleName(new RegExp(`won by ${literal(ben)}`));
      await expect(said, "the page opened again still says it").toHaveText(STANDS);
    });

    await test.step("the committee's own 17 wins the card: the scores decide, and her page says the concession is kept beneath them", async () => {
      const holes = JSON.stringify(["A", "A", ...new Array<string>(14).fill("H"), "A", null]);
      await prisma.match.update({ where: { id: match.id }, data: { holes, forfeitedBy: "", under: JSON.stringify({ over: holes, conceded: me.id }), scoredAt: new Date(), scoreStatus: "pending" } });
      await open();
      await expect(said).toHaveText(
        `${ann} conceded this match. The scores now make ${ann} the winner, 3&1, so the scores decide. If a score is wrong, put it right and the concession stands again.`,
        { timeout: 20_000 },
      );
      await whole();
    });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await closeAll(phone);
    await dropClub(mark);
    await prisma.$disconnect();
  }
});
