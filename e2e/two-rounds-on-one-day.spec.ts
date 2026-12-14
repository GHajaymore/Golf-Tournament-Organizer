import type { Page } from "@playwright/test";
import { test, expect, closeAll } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, makeEvent, dropClub, signIn, signInWith, memberSession, dayIn, CARD_PARS } from "./rounds-fixture";

/**
 * THIRTY-SIX HOLES IN A DAY, AND ONE PLAYER NEVER COMES FOR THE FIRST EIGHTEEN (F-SAMEDAY-36, 14 Dec 2026).
 *
 * Both rounds carry today's date, and Round 2's tee sheet is never published, as at many a society. Before a score was in,
 * every screen opened on Round 2, so the morning's scores were stored on the afternoon's card; then, waiting for every card,
 * one no-show held the whole club on Round 1. Four entries, two of them with a phone here:
 *
 *   nothing scored                  the desk and both players are on Round 1
 *   one player signs his Round 1    he goes on to Round 2; the desk stays on Round 1
 *   the no-show comes for Round 2   he opens it with one press, and his score is on Round 2's card, not Round 1's
 *   three of four out on Round 2    the desk is on Round 2, with Round 1 never closed and his card never in
 *   his Round 1 card, late          one press back, and that score is on Round 1's card, not Round 2's
 *
 * Exactly half the field, a cut, matches, sides and a cup's sessions are worked by hand in
 * `domain/__tests__/current-round.test.ts` and on real rows in `two-rounds-on-one-day.audit.test.ts`.
 * Memory: three contexts of one page each, four entries. Its own club, invented names, dropped in the `finally`.
 */

test.describe.configure({ timeout: 180_000 });
test.afterAll(async () => {
  await prisma.$disconnect();
});

test("both rounds today and one player never comes for the first: nobody is held, and no score lands on the other round's card", async ({ browser, baseURL }, testInfo) => {
  const mark = `zz-sameday-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
  // A save the worker sends is not the page's own (e2e-traps.md), and nothing here is loaded offline.
  const fresh = () =>
    browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  const phone = await fresh();
  const latePhone = await fresh();
  const desk = await fresh();
  const errors: string[] = [];
  try {
    const club = await makeClub(mark, { timeZone: "UTC" });
    const today = { scoringBasis: "gross", playedOn: dayIn("UTC") };
    const { event, stages, players } = await makeEvent(club, "Thirty-six Hole Medal", {
      status: "live",
      stages: [today, today],
      players: 4,
      event: { launchedAt: new Date(), scoreEntryBy: "players", scoreEntryWindow: "during" },
    });
    const [me, second, third, noShow] = players;
    const teeSheet = JSON.stringify({
      savedAt: new Date().toISOString(),
      startType: "tee",
      groups: [{ name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: players.map((p) => p.id) }],
    });
    await prisma.stage.update({ where: { id: stages[0].id }, data: { teeSheetPublished: true, teeSheet } });

    for (const [context, p] of [[phone, me], [latePhone, noShow]] as const) {
      const { session } = await memberSession(event.id, p.email!, p.name);
      await signInWith(context, baseURL!, session, event.id);
    }
    await signIn(desk, baseURL!, club, event.id);
    const player = await phone.newPage();
    const late = await latePhone.newPage();
    const staff = await desk.newPage();
    watchPageErrors(player, errors, "the player");
    watchPageErrors(late, errors, "the no-show");
    watchPageErrors(staff, errors, "the secretary");

    const cardHeading = (page: Page, n: number) => page.getByRole("heading", { level: 1, name: new RegExp(`^Round ${n}\\b`) });
    const otherRound = (page: Page) => page.getByRole("region", { name: "Your card in another round" });
    /** My card, opened from nothing: no round is named in the address. */
    const opensOn = async (page: Page, n: 1 | 2, when: string) => {
      await page.goto("/me/card");
      await expect(cardHeading(page, n), `${when}: My card is not on Round ${n}`).toBeVisible({ timeout: 30_000 });
    };
    /** My card and Today, of a player with nothing on that round's card yet. */
    const playerIsOn = async (n: 1 | 2, when: string) => {
      await opensOn(player, n, when);
      await player.goto("/me");
      await expect(player.getByRole("link", { name: "Start my card" }), `${when}: Today's card is not Round ${n}'s`).toHaveAttribute(
        "href",
        `/me/card?round=${stages[n - 1].id}`,
        { timeout: 30_000 },
      );
    };
    /** The console's home and Score entry, opened the same way. */
    const deskIsOn = async (n: 1 | 2, when: string) => {
      await staff.goto("/dashboard");
      const current = staff.locator(".card", { has: staff.locator(".card-title", { hasText: /^Current round$/ }) }).last();
      await expect(current, `${when}: the console's home is not on Round ${n}`).toContainText(new RegExp(`Round ${n}\\b`), { timeout: 30_000 });
      await staff.goto("/entry");
      const picker = staff.getByRole("combobox", { name: "Round to enter scores for" });
      await expect(picker.locator("option:checked"), `${when}: Score entry is not on Round ${n}`).toHaveText(new RegExp(`^Round ${n}\\b`), {
        timeout: 30_000,
      });
    };
    /** Par, tapped on the hole the card has open. */
    const tapPar = async (page: Page, hole: number) => {
      const pad = page.getByRole("group", { name: `Score for hole ${hole}`, exact: true });
      await expect(pad, `the card did not open on hole ${hole}`).toBeVisible({ timeout: 30_000 });
      await pad.getByRole("button", { name: new RegExp(`^${CARD_PARS[hole - 1]}\\s*\\D`) }).click();
    };
    /** One player's rows as stored: which round, and the holes in it. */
    const stored = async (playerId: string) => {
      const rows = await prisma.scorecard.findMany({ where: { eventId: event.id, playerId }, select: { stageId: true, strokes: true } });
      return Object.fromEntries(
        rows.map((r) => [r.stageId === stages[0].id ? "Round 1" : "Round 2", (JSON.parse(r.strokes) as (number | null)[]).filter((s) => s !== null)]),
      );
    };
    const write = (stageId: string, playerId: string, holes: number, status: string) => {
      const strokes = CARD_PARS.map((par, i) => (i < holes ? par : null));
      return prisma.scorecard.create({
        data: {
          eventId: event.id,
          stageId,
          playerId,
          strokes: JSON.stringify(strokes),
          pickUpMarks: JSON.stringify(strokes.map((s) => (s === null ? null : false))),
          status,
        },
      });
    };

    await playerIsOn(1, "nothing scored");
    await opensOn(late, 1, "nothing scored, the no-show");
    await deskIsOn(1, "nothing scored");

    // Seventeen holes in: Round 2 is named, and one press away. He taps the last one and signs.
    await write(stages[0].id, me.id, 17, "entered");
    await opensOn(player, 1, "seventeen holes in");
    await expect(otherRound(player)).toContainText("This is your Round 1 card, and it isn't finished yet. Round 2 is also today.", { timeout: 30_000 });
    await tapPar(player, 18);
    // The save is answered and the page drawn again before he signs. With no sheet out, Round 2 is never called ready.
    await expect(otherRound(player)).toContainText("it isn't signed yet. Round 2 is also today.", { timeout: 30_000 });
    await player.getByRole("button", { name: "Certify my card" }).click();
    await expect(player.getByRole("button", { name: "Certified" })).toBeVisible({ timeout: 30_000 });
    expect(await stored(me.id), "the card signed is not Round 1's").toEqual({ "Round 1": CARD_PARS });
    await playerIsOn(2, "his own Round 1 signed, and no Round 2 sheet published");
    await deskIsOn(1, "one card of four in");

    // The rest of the field is in but the one who never came. He is here for Round 2, and nobody has closed Round 1.
    await write(stages[0].id, second.id, 18, "certified");
    await write(stages[0].id, third.id, 18, "certified");
    await opensOn(late, 1, "three cards of four in, the no-show");
    await otherRound(late).getByRole("link", { name: "Open the Round 2 card" }).click();
    await expect(cardHeading(late, 2), "his press did not open Round 2").toBeVisible({ timeout: 30_000 });
    expect(new URL(late.url()).searchParams.get("round"), "the address names another round").toBe(stages[1].id);
    await expect(otherRound(late)).toContainText("You have no Round 1 card in.");
    await tapPar(late, 1);
    await expect.poll(() => stored(noShow.id), { message: "his Round 2 score is not on Round 2's card alone", timeout: 30_000 }).toEqual({
      "Round 2": [CARD_PARS[0]],
    });
    // Opened again from nothing, it is the card he is keeping.
    await opensOn(late, 2, "the no-show, a hole of Round 2 in");
    await deskIsOn(1, "one of four out on Round 2");

    // Three of four are out on Round 2: the desk goes with them, though Round 1 was never closed and is a card short.
    await write(stages[1].id, second.id, 1, "entered");
    await write(stages[1].id, third.id, 1, "entered");
    await deskIsOn(2, "three of four out on Round 2");
    const first = await prisma.stage.findUniqueOrThrow({ where: { id: stages[0].id }, select: { closedAt: true } });
    expect(first.closedAt, "Round 1 was closed, so this showed nothing").toBeNull();
    await playerIsOn(2, "three of four out on Round 2");

    // And his Round 1 card can still go in, on Round 1.
    await opensOn(late, 2, "the no-show, the field out on Round 2");
    await otherRound(late).getByRole("link", { name: "Open the Round 1 card" }).click();
    await expect(cardHeading(late, 1), "his press did not open Round 1").toBeVisible({ timeout: 30_000 });
    await tapPar(late, 1);
    await expect.poll(() => stored(noShow.id), { message: "the late score is not on Round 1's card alone", timeout: 30_000 }).toEqual({
      "Round 1": [CARD_PARS[0]],
      "Round 2": [CARD_PARS[0]],
    });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await closeAll(phone, latePhone, desk);
    await dropClub(mark);
  }
});
