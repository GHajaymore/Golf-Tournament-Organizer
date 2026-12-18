import { test, expect } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, signInWith, memberSession, CARD_PARS } from "./rounds-fixture";
import { clubToday } from "../src/lib/domain/club-clock";
import { ScoreEntryPage } from "./console/scoreEntry";
import { watchPageErrors } from "./page-errors";
import { projectTag } from "./journey";
import { live } from "./live";

/**
 * A HOLE IS A PICK-UP ONLY WHERE SOMEBODY SAID SO (N-PK2, N-PK3, 12 Dec 2026), pressed and typed for real.
 *
 *   on the phone   a member presses Picked up by mistake, presses it again to take it back, and presses the score they
 *                  holed, the very figure a pick-up is recorded as: the card shows that score and no pick-up, and the
 *                  server holds it as a score (Rule 21.1b's pick-up is another thing, and only a score can win a skin);
 *   at the desk    the secretary's Full card shows an X on the hole picked up; typing a score over it, and an X on the
 *                  hole that was the pick-up, puts both right, and the next time the card is opened it says the same.
 *
 * Every screen's own queue, copy on the phone and refusals are `the-mark-is-what-the-scorer-pressed.test.tsx`; the money
 * and the handicap record off real rows are `a-pick-up-is-marked.audit.test.ts`.
 *
 * Fixture: `zz-pick-mark-<project>`, one live Stableford of four invented members at `@example.invalid`, dropped in a
 * `finally`. Pars come off the fixture's card and the pick-up's figure off the server, never assumed. Service workers are
 * blocked (a save spec, for WebKit). One context and one page each, about 150 MB. CI ran it first.
 */

const ZONE = "UTC";
test.use({ actionTimeout: 20_000, navigationTimeout: 60_000 });
test.afterAll(async () => {
  await prisma.$disconnect();
});

type Row = { strokes: (number | null)[]; marks: (boolean | null)[] };
async function rowOf(stageId: string, playerId: string): Promise<Row> {
  const row = await prisma.scorecard.findFirst({ where: { stageId, playerId }, select: { strokes: true, pickUpMarks: true } });
  return { strokes: JSON.parse(row?.strokes ?? "[]"), marks: JSON.parse(row?.pickUpMarks ?? "[]") };
}
const stableford = (mark: string) =>
  makeClub(mark, { timeZone: ZONE }).then(async (club) => ({
    club,
    made: await makeEvent(club, "Autumn Stableford", {
      status: "live",
      stages: [{ playedOn: clubToday(ZONE), format: "Stableford", scoringBasis: "stableford" }],
      players: 4,
      event: { playerAccess: "both", scoreEntryBy: "players" },
    }),
  }));

test("Picked up by mistake, taken back, and holed in the same figure: the hole is a score", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "a member's phone");
  test.setTimeout(150_000);
  const mark = `zz-pick-mark-${projectTag(testInfo.project.name)}`;
  const errors: string[] = [];
  try {
    const { made } = await stableford(mark);
    const stageId = made.stages[0].id;
    const member = made.players[0];
    const { session } = await memberSession(made.event.id, member.email, member.name);
    const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    try {
      await signInWith(ctx, baseURL!, session, made.event.id);
      const page = await ctx.newPage();
      watchPageErrors(page, errors, "member");
      await page.goto("/me/card");
      const box = (hole: number) => page.getByLabel(`Strokes on hole ${hole}`, { exact: true });
      const pick = page.getByRole("button", { name: /picked up on hole 1$/ });
      // The hole before the one on screen, read back under the keys.
      const readBack = (said: string | RegExp) => page.getByText(said).first();
      await expect(box(1), "the card is not on the 1st with its pad live").toBeEnabled({ timeout: 30_000 });
      await live(pick);

      await pick.click();
      await expect(box(2), "the press did not move on from hole 1").toBeVisible();
      await expect(readBack("Hole 1: picked up")).toBeVisible();
      await expect.poll(async () => (await rowOf(stageId, member.id)).marks[0], { message: "the server was not told it was a pick-up", timeout: 30_000 }).toBe(true);
      const figure = (await rowOf(stageId, member.id)).strokes[0]!;
      expect(figure, "a pick-up is at least two over").toBeGreaterThanOrEqual(CARD_PARS[0] + 2);

      // A mistake: back, and pressed again to take it off.
      await page.getByRole("button", { name: "Previous", exact: true }).click();
      await expect(pick).toHaveAttribute("aria-pressed", "true");
      await live(pick);
      await pick.click();
      await expect(pick, "pressed again, it is still a pick-up").toHaveAttribute("aria-pressed", "false");
      // And the score they holed, which is the very figure the pick-up was recorded as.
      const key = page.getByRole("group", { name: "Score for hole 1", exact: true }).getByRole("button", { name: new RegExp(`^${figure}\\s*\\D`) });
      await live(key);
      await key.click();
      await expect(box(2)).toBeVisible();
      await expect(readBack(new RegExp(`^Hole 1: ${figure}\\b`)), "a score holed is read back as something else").toBeVisible();
      await expect
        .poll(async () => ((r) => [r.strokes[0], r.marks[0]])(await rowOf(stageId, member.id)), { message: "the server does not hold it as a score", timeout: 30_000 })
        .toEqual([figure, false]);

      // Opened again off the server: still a score, and Picked up is not lit.
      await page.reload();
      const first = page.getByRole("button", { name: /^Hole 1, complete/ });
      await live(first);
      await first.click();
      await expect(box(1)).toHaveValue(String(figure), { timeout: 30_000 });
      await expect(pick).toHaveAttribute("aria-pressed", "false");
    } finally {
      await ctx.close();
    }
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("at the desk: a wrong X is typed over with the score, and an X marks the hole that was picked up", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "the Full card at the desk");
  test.setTimeout(150_000);
  const mark = `zz-pick-mark-desk-${projectTag(testInfo.project.name)}`;
  const errors: string[] = [];
  try {
    const { club, made } = await stableford(mark);
    const stageId = made.stages[0].id;
    const player = made.players[0];
    // Hole 5 was pressed Picked up and hole 7 put in as a score; it was the other way round.
    const strokes = CARD_PARS.map((p, i) => (i === 4 || i === 6 ? p + 3 : p));
    const marks = CARD_PARS.map((_, i) => i === 4);
    await prisma.scorecard.create({
      data: { eventId: made.event.id, stageId, playerId: player.id, strokes: JSON.stringify(strokes), pickUpMarks: JSON.stringify(marks), status: "entered" },
    });
    const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    try {
      await signIn(ctx, baseURL!, club, made.event.id);
      const page = await ctx.newPage();
      watchPageErrors(page, errors, "secretary");
      const hole = (n: number) => page.getByLabel(`Hole ${n}, par ${CARD_PARS[n - 1]}`, { exact: true });
      const openCard = async () => {
        await new ScoreEntryPage(page).open(stageId);
        const picker = page.getByLabel("Player", { exact: true });
        const value = await picker.locator("option", { hasText: player.name }).first().getAttribute("value");
        await live(picker);
        await picker.selectOption(value!);
        await expect(hole(1), "CONTROL: the card on screen is the stored one").toHaveValue(String(strokes[0]));
      };
      await openCard();
      await expect(hole(5), "the hole picked up is not shown as one").toHaveValue("X");
      await expect(hole(7)).toHaveValue(String(strokes[6]));

      await hole(5).fill(String(strokes[4]));
      await expect(hole(5)).toHaveValue(String(strokes[4]));
      await hole(7).fill("X");
      await expect(hole(7)).toHaveValue("X");
      await page.getByRole("button", { name: /^Save scorecard/ }).click();
      await expect(page.getByText("Saved.").first()).toBeVisible({ timeout: 20_000 });
      const row = await rowOf(stageId, player.id);
      expect([row.strokes[4], row.marks[4], row.marks[6]], "the two holes the other way round, the same figure on hole 5").toEqual([strokes[4], false, true]);

      await openCard();
      await expect(hole(5)).toHaveValue(String(strokes[4]));
      await expect(hole(7)).toHaveValue("X");
    } finally {
      await ctx.close();
    }
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
