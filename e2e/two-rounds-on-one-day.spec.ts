import type { Page } from "@playwright/test";
import { test, expect, closeAll } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { ScoreEntryPage } from "./console/scoreEntry";
import { prisma, makeClub, makeEvent, dropClub, signIn, signInWith, memberSession, dayIn, CARD_PARS } from "./rounds-fixture";

/**
 * THIRTY-SIX HOLES IN A DAY: EVERYTHING OPENS ON THE ROUND BEING PLAYED (F-SAMEDAY-36, 13 Dec 2026).
 *
 * Both rounds carry today's date. Before a score was in, My card, Today, the console's home and Score entry all opened on
 * Round 2, so the morning's scores were stored on the afternoon's card. The same four screens are asked three times:
 *
 *   nothing scored                              all four on Round 1
 *   one of the two has signed, one is still out  the desk stays on Round 1; the one who signed goes on to his Round 2
 *   the round is closed on Score entry           all four on Round 2, though one card never came in
 *
 * The other shapes (a cut, a cup's two sessions, a past day, a closed first round) are worked by hand in
 * `domain/__tests__/current-round.test.ts` and on real rows in `two-rounds-on-one-day.audit.test.ts`.
 * Memory: two contexts of one page each, two entries. Its own club, invented names, dropped in the `finally`.
 */

test.describe.configure({ timeout: 180_000 });
test.afterAll(async () => {
  await prisma.$disconnect();
});

test("both rounds today: every screen opens on Round 1 until it is finished, then on Round 2", async ({ browser, baseURL }, testInfo) => {
  const mark = `zz-sameday-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
  // A save the worker sends is not the page's own (e2e-traps.md), and nothing here is loaded offline.
  const fresh = () =>
    browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  const phone = await fresh();
  const desk = await fresh();
  const errors: string[] = [];
  try {
    const club = await makeClub(mark, { timeZone: "UTC" });
    const today = { scoringBasis: "gross", playedOn: dayIn("UTC") };
    const { event, stages, players } = await makeEvent(club, "Thirty-six Hole Medal", {
      status: "live",
      stages: [today, today],
      players: 2,
      event: { launchedAt: new Date(), scoreEntryBy: "players", scoreEntryWindow: "during" },
    });
    const [me, other] = players;
    // Both tee sheets are out before play, as a club prints them: a sheet being out does not make Round 2 the round being played.
    const teeSheet = JSON.stringify({
      savedAt: new Date().toISOString(),
      startType: "tee",
      groups: [
        { name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: [me.id] },
        { name: "Group 2", startHole: 1, time: "8:10 AM", playerIds: [other.id] },
      ],
    });
    await prisma.stage.updateMany({ where: { eventId: event.id }, data: { teeSheetPublished: true, teeSheet } });

    const { session } = await memberSession(event.id, me.email!, me.name);
    await signInWith(phone, baseURL!, session, event.id);
    await signIn(desk, baseURL!, club, event.id);
    const player = await phone.newPage();
    const staff = await desk.newPage();
    watchPageErrors(player, errors, "the player");
    watchPageErrors(staff, errors, "the secretary");

    const cardHeading = (page: Page, n: number) => page.getByRole("heading", { level: 1, name: new RegExp(`^Round ${n}\\b`) });
    /** My card and Today, opened from nothing: no round is named in either address. */
    const playerIsOn = async (n: 1 | 2, when: string) => {
      await player.goto("/me/card");
      await expect(cardHeading(player, n), `${when}: My card is not on Round ${n}`).toBeVisible({ timeout: 30_000 });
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

    await playerIsOn(1, "nothing scored");
    await deskIsOn(1, "nothing scored");

    // He has seventeen holes in, taps the last one and signs.
    const seventeen = CARD_PARS.map((par, i) => (i < 17 ? par : null));
    await prisma.scorecard.create({
      data: {
        eventId: event.id,
        stageId: stages[0].id,
        playerId: me.id,
        strokes: JSON.stringify(seventeen),
        pickUpMarks: JSON.stringify(seventeen.map((s) => (s === null ? null : false))),
        status: "entered",
      },
    });
    await player.goto("/me/card");
    await expect(cardHeading(player, 1)).toBeVisible({ timeout: 30_000 });
    const pad = player.getByRole("group", { name: "Score for hole 18", exact: true });
    await expect(pad, "the card did not open on the hole left to play").toBeVisible();
    await pad.getByRole("button", { name: new RegExp(`^${CARD_PARS[17]}\\s*\\D`) }).click();
    // The save is answered and the page drawn again before he signs.
    await expect(player.getByRole("region", { name: "Your card in another round" })).toContainText("Round 2 is ready", { timeout: 30_000 });
    await player.getByRole("button", { name: "Certify my card" }).click();
    await expect(player.getByRole("button", { name: "Certified" })).toBeVisible({ timeout: 30_000 });
    const signed = await prisma.scorecard.findMany({ where: { eventId: event.id } });
    expect(signed.map((c) => [c.stageId, c.playerId, c.status, JSON.parse(c.strokes)]), "the card signed is not Round 1's").toEqual([
      [stages[0].id, me.id, "certified", CARD_PARS],
    ]);

    // One card of two: the round is still being played, whoever has finished his own.
    await playerIsOn(2, "his own Round 1 signed");
    await deskIsOn(1, "one card of two in");

    // The committee has accepted his card, so closing asks nothing; the other never came in, and closing is what says so.
    await prisma.scorecard.updateMany({ where: { stageId: stages[0].id }, data: { status: "approved", approvedBy: "zz", approvedAt: new Date() } });
    const screen = new ScoreEntryPage(staff);
    await screen.open(stages[0].id);
    const tick = screen.finishedTick(await screen.openClose());
    await expect(tick).toBeVisible({ timeout: 30_000 });
    await tick.click();
    await expect(tick).toBeChecked({ timeout: 30_000 });
    await expect(screen.closeLine()).toContainText("Round 1 is closed", { timeout: 30_000 });

    await playerIsOn(2, "Round 1 closed");
    await deskIsOn(2, "Round 1 closed");
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await closeAll(phone, desk);
    await dropClub(mark);
  }
});
