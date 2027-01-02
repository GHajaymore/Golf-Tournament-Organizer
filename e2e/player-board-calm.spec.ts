import { randomBytes } from "node:crypto";
import { test, expect, closeAll, type Browser, type Locator, type Page, type TestInfo } from "./coverage";
import { expectAtLeastPx } from "./at-least-px";
import { textContentsOf } from "./firefox-two-worlds";
import { live } from "./live";
import { overflowing, pageSidewaysPx } from "./overflow";
import { watchPageErrors } from "./page-errors";
import { CARD_PARS, addDays, dayIn, dropClub, makeClub, makeEvent, memberSession, prisma, signInWith } from "./rounds-fixture";

/**
 * THE PLAYER'S BOARD IN THE NEW FRAME (page 88), at the frame's preview address. A screen to READ, between shots: it sends nothing.
 * The rows of the design's section 7 that only a browser can answer:
 *
 *   1   a score moves me from fourth to second while a working is open: it is still mine, and the order changes when I shut it
 *   2   a new line is said: the board's first row does not move
 *   3   a tap outside an open working, over another figure: it only shuts
 *   7   the cup and a team match at 320: nothing wider than the screen but a table's own box
 *   8   three rounds: the round's row, in one place; one round: none
 *   11  sixty players with names of 40 letters at 320: the score never wraps
 *
 * What the server's markup can prove is `the-players-board-in-the-frame.test.tsx`.
 *
 * "A @REDESIGN BLOCK HOLDS A WRITE PRESS AND LOOKS AGAIN", ON A SCREEN WITH NOTHING TO SEND. Nothing on this page writes, so what
 * is pressed is what the page has: a figure's working, opened and shut, and the round chosen. What is looked at again on a fresh load
 * is what the CLUB wrote meanwhile (a card, a line said) and the round that was chosen, which the address keeps.
 *
 * New scores reach this page one way without a load: the layout's `SuspensionAlarm` asks every twenty seconds whether play is
 * suspended, and redraws the page in place when that changes. So the club suspends play to make the page ask again.
 *
 * Each test makes its own throwaway club: invented names, `@example.invalid`, dropped in a `finally`. The service worker is blocked.
 * Memory: at most two contexts, one page each, about 300 MB.
 */

const FRAME = "?stepper=1&build=1";

async function club(browser: Browser, baseURL: string, testInfo: TestInfo) {
  const mark = `zz-pboard-${randomBytes(3).toString("hex")}`;
  const shut: (() => Promise<unknown>)[] = [];
  const done = async () => {
    for (const one of shut) await one();
    await dropClub(mark);
  };
  try {
    const made = await makeClub(mark, { timeZone: "UTC" });
    /** A member of the event, signed in on a phone of their own, with the page's errors kept. */
    const phone = async (eventId: string, playerId: string, errors: string[]) => {
      const me = await prisma.player.findUniqueOrThrow({ where: { id: playerId } });
      const { session } = await memberSession(eventId, me.email!, me.name);
      const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
      shut.push(() => closeAll(ctx));
      await signInWith(ctx, baseURL, session, eventId);
      const page = await ctx.newPage();
      watchPageErrors(page, errors, me.name);
      return page;
    };
    return { mark, made, phone, done };
  } catch (e) {
    await done();
    throw e;
  }
}
type Made = Awaited<ReturnType<typeof club>>;

/** A card of `over` strokes over par, one a hole from the first, as far as `holes`. */
const card = (over: number, holes = 18) => JSON.stringify(CARD_PARS.map((p, i) => (i < holes ? p + (i < over ? 1 : 0) : null)));

/** A medal being played today, everybody off the same handicap, so the net order is the order of the cards. */
async function medal(c: Made, name: string, players: number) {
  const made = await makeEvent(c.made, name, {
    status: "live",
    stages: [{ scoringBasis: "net", playedOn: dayIn("UTC") }],
    players,
    event: { launchedAt: new Date(), scoreEntryBy: "players", scoreEntryWindow: "during" },
  });
  await prisma.player.updateMany({ where: { eventId: made.event.id }, data: { handicap: 12 } });
  return made;
}

const tabs = (page: Page) => page.locator('nav[aria-label="Sections"]');
const board = (page: Page) => page.locator("main .pb");
const rows = (page: Page) => board(page).locator("ol > li");
const nameIn = (row: Locator) => row.locator("div:first-child > span:nth-child(2) > span:first-child");
const scoreIn = (row: Locator) => row.locator("div:first-child > span:last-child");
const myLine = (page: Page) => board(page).locator(".pb-me");
const suspended = (page: Page) => page.locator('main > .pf-held:last-child [role="alert"]').filter({ hasText: "Play is suspended" });

/** The Board in the new frame, drawn and alive. */
async function openBoard(page: Page, query = "") {
  await page.goto(`/me/board${FRAME}${query}`);
  await expect(page.locator("#player-theme.pf"), "the frame's switch did not open at the preview address").toBeVisible({ timeout: 30_000 });
  await expect(board(page).locator(".pb-band").getByRole("heading", { level: 1, name: "Board" }), "the Board is not drawn in the new look").toBeVisible({ timeout: 30_000 });
  await live(tabs(page).getByRole("link").first(), "the frame's tabs");
}

const boxOf = async (what: Locator, said: string) => {
  const box = await what.boundingBox();
  expect(box, `${said} has no box`).not.toBeNull();
  return { left: box!.x, right: box!.x + box!.width, top: box!.y, bottom: box!.y + box!.height, height: box!.height };
};
/** How far under the band something stands: the same whether or not the page was scrolled between two looks. */
const under = async (page: Page, what: Locator, said: string) => Math.round((await boxOf(what, said)).top - (await boxOf(board(page).locator(".pb-band"), "the band")).top);
/** The names down the board, in the order they are drawn. */
const order = async (page: Page) => (await textContentsOf(nameIn(rows(page)))).map((n) => n.trim());

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "the Board is one column of 620 at every width: the phone leads, and the narrow widths are where it can fail");
  test.setTimeout(180_000);
});

test.describe("@redesign the player's Board in the new frame", () => {
  test("rows 1, 2 and 3: a tap outside an open working only shuts it; a score and a new line arriving under an open working move nothing, and the order changes when it is shut", async ({ browser, baseURL }, testInfo) => {
    const errors: string[] = [];
    const c = await club(browser, baseURL!, testInfo);
    try {
      const made = await medal(c, "Heath Medal", 6);
      const round = made.stages[0];
      // Six cards, two strokes apart: the first is level par, and I am fourth, six over.
      const me = made.players[3];
      await prisma.scorecard.createMany({ data: made.players.map((p, i) => ({ eventId: made.event.id, stageId: round.id, playerId: p.id, strokes: card(i * 2), status: "entered" })) });
      await prisma.commentary.create({ data: { eventId: made.event.id, author: "Rowan Secretary", text: "zz the first line said" } });
      const before = made.players.map((p) => p.name);
      const after = [before[0], me.name, before[1], before[2], before[4], before[5]];

      const page = await c.phone(made.event.id, me.id, errors);
      await openBoard(page);
      await expect(rows(page), "the board does not list the six").toHaveCount(6);
      expect(await order(page), "CONTROL: the cards rank as they were written").toEqual(before);
      await expect(myLine(page).locator("span").nth(1), "my line does not say I am fourth").toHaveText("4");
      expect(Math.round((await boxOf(myLine(page), "my line")).height), "my line is not 64 high").toBe(64);

      const mine = rows(page).filter({ hasText: me.name });
      const leader = rows(page).first();
      const myFigure = scoreIn(mine).locator("summary.why-figure");
      const theirFigure = scoreIn(leader).locator("summary.why-figure");
      await expect(myFigure, "CONTROL: my score has no working to open").toHaveCount(1);
      await expect(theirFigure, "CONTROL: the leader's score has no working to open").toHaveCount(1);
      const myWorking = scoreIn(mine).locator(".why-says");
      const theirWorking = scoreIn(leader).locator(".why-says");

      // Row 3. My working open, a tap on the leader's figure: mine shuts, and theirs does not open.
      await myFigure.click();
      await expect(myWorking, "my score's working did not open").toBeVisible();
      await expect(myWorking.locator("strong"), "the working's first line is not its player's name").toHaveText(me.name);
      const bar = await boxOf(page.locator("header.pf-bar"), "the frame's bar");
      const foot = await boxOf(tabs(page), "the tabs");
      const at = await boxOf(theirFigure, "the leader's figure");
      const spot = { x: (at.left + at.right) / 2, y: (at.top + at.bottom) / 2 };
      expect(spot.y > bar.bottom && spot.y < foot.top, `CONTROL: the other figure (${Math.round(spot.y)}) is not clear of the bar (${Math.round(bar.bottom)}) and the tabs (${Math.round(foot.top)})`).toBe(true);
      await page.mouse.click(spot.x, spot.y);
      await expect(myWorking, "a tap outside the open working did not shut it").toBeHidden();
      await expect(theirWorking, "the tap that shut one working opened the figure under it").toBeHidden();
      // CONTROL: with none open, the same spot is the leader's figure again.
      await page.mouse.click(spot.x, spot.y);
      await expect(theirWorking, "with no working open the leader's figure takes no tap").toBeVisible();
      await expect(theirWorking.locator("strong")).toHaveText(before[0]);
      await page.keyboard.press("Escape");
      await expect(theirWorking).toBeHidden();

      // Rows 1 and 2. My working open again; then the club takes my card (one over: second), says a new line, and suspends play.
      await myFigure.click();
      await expect(myWorking).toBeVisible();
      const said = board(page).locator(".pb-said summary");
      await expect(said).toContainText("zz the first line said");
      expect(Math.round((await boxOf(said, "what was said")).height), "what was said is not a box 56 high").toBe(56);
      const firstRow = await under(page, leader, "the board's first row");
      const line = await under(page, myLine(page), "my line");
      await expect(suspended(page), "CONTROL: the board says play is suspended before anybody suspended it").toHaveCount(0);

      await prisma.scorecard.update({ where: { stageId_playerId: { stageId: round.id, playerId: me.id } }, data: { strokes: card(1), writeNo: { increment: 1 } } });
      await prisma.commentary.create({ data: { eventId: made.event.id, author: "Rowan Secretary", text: "zz the newest line said, which is long enough to take more than the two lines its box has on a phone held upright in one hand" } });
      await prisma.event.update({ where: { id: made.event.id }, data: { playSuspendedAt: new Date(), playSuspendedNote: "zz lightning" } });
      // The screen asks every twenty seconds. Nothing here reloads it.
      await expect(suspended(page), "an open board never heard that play was suspended").toBeVisible({ timeout: 45_000 });
      await expect(said, "the new line was not drawn").toContainText("zz the newest line said");

      // Row 2: the new line moved nothing.
      expect(Math.round((await boxOf(said, "what was said")).height), "a longer line made its box taller").toBe(56);
      expect(await under(page, leader, "the board's first row"), "the board's first row moved when a new line was said").toBe(firstRow);
      expect(await under(page, myLine(page), "my line"), "my line moved when a new line was said").toBe(line);
      // Row 1: the working is still open and still mine, and the rows stand where the finger left them.
      await expect(myWorking, "the open working was shut by the new scores").toBeVisible();
      await expect(myWorking.locator("strong"), "the open working is another player's now").toHaveText(me.name);
      expect(await order(page), "the rows changed places under an open working").toEqual(before);
      await expect(myLine(page).locator("span").nth(1), "my line and my row say two different places under an open working").toHaveText("4");
      // Shut, the new order is drawn.
      await myFigure.click();
      await expect(myWorking).toBeHidden();
      await expect.poll(() => order(page), { timeout: 20_000, message: "the new order was not drawn when the working was shut" }).toEqual(after);
      await expect(myLine(page).locator("span").nth(1), "my line does not say I am second now").toHaveText("2");

      // And on a fresh load it is what the club holds.
      await page.reload();
      await expect(rows(page)).toHaveCount(6, { timeout: 30_000 });
      expect(await order(page), "a fresh load does not rank the card the club took").toEqual(after);
      await expect(myLine(page).locator("span").nth(1)).toHaveText("2");
      expect(errors, "the Board threw in the new frame").toEqual([]);
    } finally {
      await c.done();
    }
  });

  test("row 8: three rounds have the round's row, 48 high and in one place whichever round is shown; one round has none", async ({ browser, baseURL }, testInfo) => {
    const errors: string[] = [];
    const c = await club(browser, baseURL!, testInfo);
    try {
      // A medal, a scramble and a medal: two kinds of board, so there is a round to choose.
      const today = dayIn("UTC");
      const three = await makeEvent(c.made, "Heath Weekend", {
        status: "live",
        stages: [
          { scoringBasis: "net", playedOn: today },
          { format: "Scramble", scoringBasis: "net", playedOn: addDays(today, 1) },
          { scoringBasis: "net", playedOn: addDays(today, 2) },
        ],
        players: 4,
        event: { launchedAt: new Date() },
      });
      await prisma.scorecard.createMany({ data: three.players.map((p, i) => ({ eventId: three.event.id, stageId: three.stages[0].id, playerId: p.id, strokes: card(i), status: "entered" })) });
      const page = await c.phone(three.event.id, three.players[0].id, errors);
      await openBoard(page);
      const picker = board(page).getByRole("combobox", { name: "Which round the board shows" });
      await expect(picker, "three rounds and no round to choose").toBeVisible();
      expectAtLeastPx((await boxOf(picker, "the round's row")).height, 48, "the round's row");
      const row = await under(page, picker, "the round's row");
      const shown = await picker.inputValue();
      const other = three.stages.map((s) => s.id).find((id) => id !== shown && id !== three.stages[0].id) ?? three.stages[1].id;
      expect(other, "CONTROL: the round chosen is not the one on show").not.toBe(shown);

      await live(picker, "the round's row");
      await picker.selectOption(other);
      await expect(page, "choosing a round did not go to it").toHaveURL(new RegExp(`round=${other}`), { timeout: 30_000 });
      await expect(page.locator("#player-theme.pf"), "choosing a round left the new look").toBeVisible();
      await expect(picker).toHaveValue(other);
      expect(await under(page, picker, "the round's row"), "the round's row moved when another round was chosen").toBe(row);
      // The address keeps the round: a fresh load shows the same one.
      await page.reload();
      await expect(board(page).locator(".pb-band"), "the Board is not drawn in the new look after a fresh load").toBeVisible({ timeout: 30_000 });
      await expect(picker).toHaveValue(other);

      // One round: the board, and no row to choose from.
      const one = await medal(c, "Heath Single", 4);
      await prisma.scorecard.createMany({ data: one.players.map((p, i) => ({ eventId: one.event.id, stageId: one.stages[0].id, playerId: p.id, strokes: card(i), status: "entered" })) });
      // The second of the field: the first has the other event's first address, and a member signs in by their own.
      const single = await c.phone(one.event.id, one.players[1].id, errors);
      await openBoard(single);
      await expect(rows(single), "the one-round board does not list its four").toHaveCount(4);
      await expect(single.getByRole("combobox", { name: "Which round the board shows" }), "one round, and a row to choose it from").toHaveCount(0);
      expect(errors, "the Board threw in the new frame").toEqual([]);
    } finally {
      await c.done();
    }
  });

  test("row 7: the cup and a team match at 320: nothing is wider than the screen but a table's own box", async ({ browser, baseURL }, testInfo) => {
    const errors: string[] = [];
    const c = await club(browser, baseURL!, testInfo);
    try {
      const long = (i: number) => `Zz Bartholomew Featherstone-Ravenscroft ${String(i + 1).padStart(2, "0")}`;
      expect(long(0).length, "CONTROL: the names are 40 letters and more").toBeGreaterThanOrEqual(40);
      const rename = async (players: { id: string }[]) => {
        for (const [i, p] of players.entries()) await prisma.player.update({ where: { id: p.id }, data: { name: long(i) } });
      };

      // The cup: two teams of four, singles, two matches won 3 and 2 and two still out.
      const cup = await makeEvent(c.made, "Heath Cup", {
        status: "live",
        stages: [{ type: "Team Session", format: "Match Play", scoringBasis: "net", playedOn: dayIn("UTC") }],
        players: 8,
        flights: 2,
        event: { format: "match", launchedAt: new Date() },
      });
      await rename(cup.players);
      const session = cup.stages[0];
      await prisma.stage.update({ where: { id: session.id }, data: { description: "Singles", lineupPublished: true } });
      const carrier = await prisma.group.create({ data: { eventId: cup.event.id, stageId: session.id, isCarrier: true, name: "Match Play — cup session", position: 10 } });
      const won = (w: "A" | "B") => JSON.stringify([...Array(3).fill(w), ...Array(13).fill("H"), null, null]);
      for (let i = 0; i < 4; i++) {
        await prisma.match.create({
          data: { eventId: cup.event.id, stageId: session.id, groupId: carrier.id, round: i + 1, playerAId: cup.players[i].id, playerBId: cup.players[4 + i].id, teamAId: "", teamBId: "", ...(i < 2 ? { holes: won(i === 0 ? "A" : "B"), scoreStatus: "confirmed" } : {}) },
        });
      }
      const onTheCup = await c.phone(cup.event.id, cup.players[0].id, errors);
      await onTheCup.setViewportSize({ width: 320, height: 568 });
      await openBoard(onTheCup);
      await expect(onTheCup.locator("#cup-score"), "CONTROL: the Board of a cup is not the cup").toBeVisible({ timeout: 30_000 });
      await expect(board(onTheCup).getByText(long(0)).first(), "CONTROL: the cup does not name its players").toBeVisible();
      expect(await pageSidewaysPx(onTheCup), "the cup makes the page scroll sideways at 320").toBeLessThanOrEqual(0);
      expect(await overflowing(onTheCup), "something on the cup runs past the edge at 320").toEqual([]);

      // A team match: two clubs, two pairs each, in a four-ball round robin.
      const league = await makeEvent(c.made, "Heath Interclub", {
        status: "live",
        stages: [{ type: "Round Robin", format: "Four-Ball", holes: 9, playedOn: dayIn("UTC") }],
        players: 8,
        event: { leaguePoints: "match", leaguePairs: 2, launchedAt: new Date() },
      });
      await rename(league.players);
      for (const [n, name] of ["Ardlui", "Balfron"].entries()) {
        const g = await prisma.group.create({ data: { eventId: league.event.id, name: `${c.mark} ${name}`, position: n } });
        const own = league.players.slice(n * 4, n * 4 + 4);
        await prisma.player.updateMany({ where: { id: { in: own.map((p) => p.id) } }, data: { groupId: g.id } });
        for (const k of [0, 1]) {
          await prisma.team.create({
            data: { eventId: league.event.id, stageId: league.stages[0].id, name: `${name} pair ${k + 1} of the Thursday interclub four-ball`, seed: k + 1, clubGroupId: g.id, members: { create: own.slice(k * 2, k * 2 + 2).map((p, position) => ({ playerId: p.id, position })) } },
          });
        }
      }
      // The second of the field: the first has the cup's first address, and a member signs in by their own.
      const onTheMatch = await c.phone(league.event.id, league.players[1].id, errors);
      await onTheMatch.setViewportSize({ width: 320, height: 568 });
      await openBoard(onTheMatch);
      await expect(board(onTheMatch).getByRole("table").first(), "CONTROL: the team match's table is not drawn").toBeVisible({ timeout: 30_000 });
      await expect(board(onTheMatch).getByText("Ardlui pair 1").first(), "CONTROL: the table does not name a pair").toBeVisible();
      expect(await pageSidewaysPx(onTheMatch), "the team match makes the page scroll sideways at 320").toBeLessThanOrEqual(0);
      expect(await overflowing(onTheMatch), "something on the team match runs past the edge at 320, outside a table's own box").toEqual([]);
      expect(errors, "the Board threw in the new frame").toEqual([]);
    } finally {
      await c.done();
    }
  });

  test("row 11: sixty players with names of 40 letters at 320: every score is on one line, inside the screen, clear of its name", async ({ browser, baseURL }, testInfo) => {
    const errors: string[] = [];
    const c = await club(browser, baseURL!, testInfo);
    try {
      const made = await medal(c, "Heath Open", 60);
      const long = (i: number) => `Zz Maximiliana Featherstonehaugh-Ravenscroft ${String(i + 1).padStart(2, "0")}`;
      expect(long(0).length, "CONTROL: the names are 40 letters and more").toBeGreaterThanOrEqual(40);
      for (const [i, p] of made.players.entries()) await prisma.player.update({ where: { id: p.id }, data: { name: long(i) } });
      // Everybody has a card: some whole, some at the turn, from level par to eleven over.
      await prisma.scorecard.createMany({
        data: made.players.map((p, i) => ({ eventId: made.event.id, stageId: made.stages[0].id, playerId: p.id, strokes: card(i % 12, i % 3 === 0 ? 9 : 18), status: "entered" })),
      });
      const page = await c.phone(made.event.id, made.players[59].id, errors);
      await page.setViewportSize({ width: 320, height: 568 });
      await openBoard(page);
      await expect(rows(page), "the board does not list the sixty").toHaveCount(60, { timeout: 30_000 });
      expect(Math.round((await boxOf(myLine(page), "my line")).height), "my line is not 64 high at 320").toBe(64);

      const wrapped: string[] = [];
      for (let i = 0; i < 60; i++) {
        const row = rows(page).nth(i);
        const score = await boxOf(scoreIn(row), `the score of row ${i + 1}`);
        const name = await boxOf(nameIn(row), `the name of row ${i + 1}`);
        if (score.height > 50) wrapped.push(`row ${i + 1}: the score is ${Math.round(score.height)} high, over one line`);
        if (score.right > 321) wrapped.push(`row ${i + 1}: the score ends at ${Math.round(score.right)}, past the edge`);
        if (name.right > score.left + 1) wrapped.push(`row ${i + 1}: the name ends at ${Math.round(name.right)}, over the score at ${Math.round(score.left)}`);
      }
      expect(wrapped, "a score wrapped, ran off the screen or lay under its name").toEqual([]);
      const tall = await boxOf(nameIn(rows(page).first()), "a name of 40 letters");
      expect(tall.height, "CONTROL: at 320 a name of 40 letters takes a second line").toBeGreaterThan(24);
      expect(await pageSidewaysPx(page), "sixty rows make the page scroll sideways at 320").toBeLessThanOrEqual(0);
      expect(await overflowing(page), "something runs past the edge at 320").toEqual([]);

      // A working opened at 320 names its player, and a fresh load is the same sixty.
      const last = rows(page).nth(59);
      await scoreIn(last).locator("summary.why-figure").click();
      await expect(scoreIn(last).locator(".why-says strong"), "the working's first line is not its player's name").toBeVisible();
      expect(await pageSidewaysPx(page), "an open working makes the page scroll sideways at 320").toBeLessThanOrEqual(0);
      await page.reload();
      await expect(rows(page)).toHaveCount(60, { timeout: 30_000 });
      expect(errors, "the Board threw in the new frame").toEqual([]);
    } finally {
      await c.done();
    }
  });
});
