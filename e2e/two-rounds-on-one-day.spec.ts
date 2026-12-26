import type { Page } from "@playwright/test";
import { test, expect, closeAll } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { certifiedLine } from "./score-pad";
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
 *   he starts skins on Money        "For Round 2", and the pot is stored on Round 2
 *   the no-show comes for Round 2   he opens it with one press, and his score is on Round 2's card, not Round 1's
 *   three of four out on Round 2    the desk is on Round 2, with Round 1 never closed and his card never in
 *   his Round 1 card, late          one press back, and that score is on Round 1's card, not Round 2's
 *
 * And two rounds of foursomes: the secretary types Round 1's paper cards while the sides go out on Round 2, and every save of
 * hers stays on Round 1's card; Score entry opened again from the menu is on Round 2.
 *
 * Exactly half the field, a cut, matches, sides and a cup's sessions are worked by hand in
 * `domain/__tests__/current-round.test.ts` and on real rows in `two-rounds-on-one-day.audit.test.ts`.
 * Memory: three contexts of one page each, four entries; then one of one page. Their own clubs, invented names, dropped in the
 * `finally`.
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
    await expect(certifiedLine(player)).toBeVisible({ timeout: 30_000 });
    expect(await stored(me.id), "the card signed is not Round 1's").toEqual({ "Round 1": CARD_PARS });
    await playerIsOn(2, "his own Round 1 signed, and no Round 2 sheet published");
    await deskIsOn(1, "one card of four in");

    // The first tee of Round 2, with the desk still on Round 1: the skins he agrees there are Round 2's, and the screen says so.
    // Only the round is asked here: a player may not put somebody else's name in a game, so who is in it is another test's.
    // The field's own pot on Round 1 is what gives a club that keeps no money here the Money screen.
    await prisma.sideGame.create({ data: { eventId: event.id, stageId: stages[0].id, kind: "birdies", buyInCents: 500, groupKey: "", createdBy: "zz" } });
    await player.goto("/me/money");
    await expect(player.getByText("For Round 2", { exact: true }), "Money does not name the round a side game is for").toBeVisible({ timeout: 30_000 });
    const skins = player.locator("section.card", { has: player.locator(".card-title", { hasText: "Start a side game" }) });
    // Pressed until the form is open: a press before the page is ready does nothing.
    await expect(async () => {
      if (!(await skins.isVisible())) await player.getByRole("button", { name: "Start a side game" }).click();
      await expect(skins).toBeVisible({ timeout: 1_500 });
    }).toPass({ timeout: 30_000 });
    await skins.getByPlaceholder("Saturday sweep").fill("zz Afternoon skins");
    // A player starts it with himself in and nobody else (Golf, 23 Dec, "Piece D: consent and wording" 1): nobody to tick.
    await skins.getByRole("button", { name: "Start it", exact: true }).click();
    await expect
      .poll(
        async () =>
          (await prisma.skinsPot.findMany({ where: { eventId: event.id, groupKey: "zz Afternoon skins" }, select: { stageId: true } })).map((p) => ({
            round: p.stageId === stages[1].id ? 2 : 1,
          })),
        { message: "the skins agreed on Round 2's first tee are not Round 2's", timeout: 30_000 },
      )
      .toEqual([{ round: 2 }]);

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

test("foursomes morning and afternoon: the secretary's saves stay on the morning's cards while the field goes out again", async ({ browser, baseURL }, testInfo) => {
  const mark = `zz-samedaysides-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
  const desk = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  const errors: string[] = [];
  try {
    const club = await makeClub(mark, { timeZone: "UTC" });
    const today = { format: "Foursomes", scoringBasis: "gross", playedOn: dayIn("UTC") };
    const { event, stages, players } = await makeEvent(club, "Foursomes Day", {
      status: "live",
      stages: [today, today],
      players: 4,
      event: { launchedAt: new Date() },
    });
    const sides: string[][] = [];
    for (const stage of stages) {
      const made: string[] = [];
      for (const [seed, name] of ["zz Heron", "zz Plover"].entries()) {
        const members = { create: players.slice(seed * 2, seed * 2 + 2).map((p, position) => ({ playerId: p.id, position })) };
        made.push((await prisma.team.create({ data: { eventId: event.id, stageId: stage.id, name, seed: seed + 1, members } })).id);
      }
      sides.push(made);
    }
    /** The holes stored on one side's card: the morning's is its side of Round 1, the afternoon's of Round 2. */
    const stored = async (round: 1 | 2, side: 0 | 1) => {
      const row = await prisma.teamScorecard.findFirst({ where: { stageId: stages[round - 1].id, teamId: sides[round - 1][side] } });
      return row ? (JSON.parse(row.strokes) as (number | null)[]).filter((s) => s !== null) : [];
    };

    await signIn(desk, baseURL!, club, event.id);
    const staff = await desk.newPage();
    watchPageErrors(staff, errors, "the secretary");
    const headed = (n: 1 | 2) => staff.getByText(new RegExp(`^Round ${n} · Foursomes —`));
    const round = () => new URL(staff.url()).searchParams.get("round");
    const hole = (side: string, n: number) => staff.getByLabel(`${side}, hole ${n}, par ${CARD_PARS[n - 1]}`, { exact: true });
    const card = (side: string) => staff.locator(".card", { has: staff.getByRole("button", { name: "Save card", exact: true }) }).filter({ hasText: side });
    /** Pressed until it says it is: the server draws the full card, and a phone changes it to one hole once the page is ready. */
    const view = async (name: "Hole by hole" | "Full card") => {
      const button = staff.getByRole("button", { name, exact: true });
      await expect(async () => {
        if ((await button.getAttribute("aria-pressed")) !== "true") await button.click();
        await expect(button).toHaveAttribute("aria-pressed", "true", { timeout: 1_500 });
      }).toPass({ timeout: 30_000 });
    };

    // Opened from the menu's bare address: Round 1, and the address says so.
    await staff.goto("/entry");
    await expect(headed(1), "Score entry does not name Round 1 over the cards").toBeVisible({ timeout: 30_000 });
    expect(round(), "the address does not name the round").toBe(stages[0].id);

    // Both sides go out again after lunch, while the morning's paper cards are still in her hand.
    for (const teamId of sides[1]) {
      await prisma.teamScorecard.create({
        data: { eventId: event.id, stageId: stages[1].id, teamId, playerId: "", strokes: JSON.stringify(CARD_PARS.map((par, i) => (i < 1 ? par : null))) },
      });
    }
    // One hole first: only a page that is ready answers that press, so what is typed next is not lost.
    await view("Hole by hole");
    await view("Full card");
    await hole("zz Heron", 1).fill("5");
    await card("zz Heron").getByRole("button", { name: "Save card", exact: true }).click();
    await expect.poll(() => stored(1, 0), { message: "the first side's card is not on Round 1", timeout: 30_000 }).toEqual([5]);
    // The page has been drawn again by the save: the side's line counts the hole. It is still Round 1.
    await expect(card("zz Heron")).toContainText(/5 gross · .* net · 1 holes/, { timeout: 30_000 });
    await expect(headed(1), "her save moved the screen to Round 2").toBeVisible();
    await hole("zz Plover", 1).fill("6");
    await card("zz Plover").getByRole("button", { name: "Save card", exact: true }).click();
    await expect.poll(() => stored(1, 1), { message: "the next side's morning card is not on Round 1", timeout: 30_000 }).toEqual([6]);
    expect([await stored(2, 0), await stored(2, 1)], "a morning score is on Round 2's card").toEqual([[CARD_PARS[0]], [CARD_PARS[0]]]);

    // Opened again from the menu, it is on the round being played.
    await staff.goto("/entry");
    await expect(headed(2), "Score entry opened again is not on Round 2").toBeVisible({ timeout: 30_000 });
    expect(round()).toBe(stages[1].id);
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await closeAll(desk);
    await dropClub(mark);
  }
});
