import type { Locator, Page } from "@playwright/test";
import { test, expect, closeAll } from "./coverage";
import { live } from "./live";
import { LONG_NAMES, expectButtonInsideTheEdge } from "./overflow";
import { watchPageErrors } from "./page-errors";
import { pressRadio } from "./press-radio";
import { centre, memberSession, saidBeside, signInWith } from "./rounds-fixture";
import { statusFixture, dayFromNow, prisma, type StatusFixture } from "./status-fixture";

/**
 * A KNOCKOUT FLIGHT THAT HOLDS ONE PLAYER: THE SECRETARY RECORDS HER, AND TAKES IT BACK (golf's rulings of 24 Dec 2026).
 *
 * She has nobody to play, so there is no match. The app never makes her the winner: the secretary does, by a press that asks first,
 * and a press takes it back. Twice, because the note stands in two places and says two things:
 *
 *   a division into flights   four in Flight A and her alone in Flight B: the note is on the flights panel, and offers to move her
 *   Two flights by number     three qualifiers, so two and one: no panel, the note is on the Bracket itself, and offers one bracket
 *
 * Each walk: her own Board says she has no match, with nothing to press; the dashboard says "no match" of her flight, beside the real
 * number of Flight A's; the first press asks, and Keep records nothing; the press is REFUSED where it was made, because a colleague
 * changed something meanwhile (she was withdrawn; the medal was opened again); it is put right, and the same press is taken; the
 * record has one line for each; taken back, the note is the first one again.
 *
 * Widths are the projects': 320 (small-phone), 393 (phone) and 1280 (desktop). Her name is as long as names run, and is in both
 * presses. The words are what is tested, so they are written out here from the rulings and never imported from the app.
 *
 * WHAT IT CANNOT SEE: moving her, the places, the season and the report, which are `a-flight-of-one.audit.test.ts`'s on real rows.
 * Its own throwaway club for each test (`zz-status-*`), deleted in `finally`. It saves through the app, so the service worker is
 * blocked. Memory: two contexts, one page each, about 250 MB.
 */
const HER = LONG_NAMES[0];
const NOW = `Flight B has one player, ${HER}, so there is no match to play.`;
const RECORD = `Record ${HER} as the winner`;
const RECORD_ASKS = `${HER} wins Flight B without a match. The flights cannot be changed after this, unless you take it back.`;
const RECORDED = `${HER} won Flight B without a match.`;
const TAKE_BACK = `Take back ${HER}'s win`;
const TAKE_BACK_ASKS = "Flight B has no winner again. If no other result is in, the flights can be changed.";
const TAKEN_BACK = `${HER}'s win of Flight B without a match was taken back.`;
const THE_DRAW_SAYS = `${HER} is the only player in Flight B. No match to play.`;
const SHE_READS = "You are the only player in Flight B, so you have no match to play. The club will tell you what happens next.";

interface Walk {
  f: StatusFixture;
  /** The player who is alone. */
  her: string;
  desk: Page;
  phone: Page;
  /** What the note says before anything is recorded, and again once it is taken back. */
  before: string;
  /** Flight A's row on the dashboard: a real number of matches, so "no match" is not said of every flight. */
  flightA: string;
  /** What a colleague does while the page is open, what the press is then told, and how it is put right. */
  meanwhile: { happens: () => Promise<unknown>; refused: string; putRight: () => Promise<unknown> };
  /** The panel offers to move players until a result is in; by number there is no panel and nobody is moved. */
  movable: boolean;
}

/** One tournament: a gross medal, whole cards in and closed, then the knockout. She is last in the medal, so she is alone in Flight B. */
async function aMedalThenTheKnockout(f: StatusFixture): Promise<string[]> {
  const ids = f.playerIds;
  await prisma.player.update({ where: { id: ids[ids.length - 1] }, data: { name: HER } });
  for (const [i, playerId] of ids.entries()) {
    await prisma.scorecard.create({
      data: {
        eventId: f.eventId, stageId: f.stageIds[0], playerId, strokes: JSON.stringify(Array.from({ length: 18 }, (_, hole) => (hole < i ? 5 : 4))),
        status: "approved", certifiedBy: "zz", certifiedAt: new Date(), approvedBy: "zz", approvedAt: new Date(),
      },
    });
  }
  await prisma.stage.update({ where: { id: f.stageIds[0] }, data: { closedAt: new Date() } });
  return ids;
}

const MEDAL_AND_KNOCKOUT = [
  { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross" },
  { type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" },
];
const theEvent = (bracketMode: "flights" | "split", through: number) => ({
  format: "stroke", qualifyMode: "overall", qualifyOverall: through, bracketMode, status: "live", launchedAt: new Date(),
  leaderboardVisibility: "public", dates: "Club knockout", startOn: dayFromNow(0), endOn: dayFromNow(0),
});

const results = (eventId: string) => prisma.bracketWinner.findMany({ where: { eventId }, select: { key: true, winnerId: true, players: true } });
/** The record's lines about a win without a match, oldest first. */
const onTheRecord = async (eventId: string) =>
  (await prisma.auditLog.findMany({ where: { eventId }, orderBy: { createdAt: "asc" }, select: { detail: true } })).map((l) => l.detail).filter((d) => d.includes("without a match"));

/** Her own Board: the draw and her card say she has no match; once she is recorded the draw says she won, and that no more. No press on either. */
async function herBoardSaysIt(phone: Page, when: "nobody recorded" | "recorded") {
  await phone.goto(`/me/board?bust=${Date.now()}`);
  const board = phone.getByRole("main");
  const [says, not] = when === "recorded" ? [RECORDED, THE_DRAW_SAYS] : [THE_DRAW_SAYS, RECORDED];
  await expect(board.getByText(says, { exact: true }), `${when}: the players' draw does not say it`).toBeVisible({ timeout: 30_000 });
  await expect(board.getByText(not, { exact: true }), `${when}: the players' draw says the other thing`).toHaveCount(0);
  if (when === "nobody recorded") await expect(board.getByText(SHE_READS, { exact: true }), "her own card does not say she has no match").toBeVisible();
  await expect(board.locator("button").filter({ hasText: /as the winner|Take back/ }), `${when}: a player is offered the secretary's press`).toHaveCount(0);
}

/** The dashboard's Bracket status: each flight, with how many matches it has until it has a winner. */
async function theDashboardCounts(desk: Page, flightA: string) {
  await desk.goto(`/dashboard?bust=${Date.now()}`);
  const title = desk.getByRole("main").getByText("Bracket status", { exact: true });
  await expect(title, "the dashboard has no Bracket status").toBeVisible({ timeout: 30_000 });
  const tile = title.locator("xpath=ancestor::div[contains(concat(' ', @class, ' '), ' card ')][1]");
  const saysOf = (flight: string) => tile.getByText(flight, { exact: true }).locator("xpath=following-sibling::span[1]");
  await expect(saysOf("Flight A"), "CONTROL: a flight with matches is not counted").toHaveText(flightA);
  await expect(saysOf("Flight B"), "the dashboard counts a match in a flight of one").toHaveText("no match");
}

/** A press that asks first: its words are shown, and nothing is stored yet. The same words are then the press that does it. */
async function asksFirst(note: Locator, press: string, asks: string) {
  const button = note.locator("button").filter({ hasText: press });
  await centre(button);
  await button.click();
  await expect(note.getByText(asks, { exact: true }), `"${press}" does not say first what it does`).toBeVisible();
  await expect(note.getByRole("button", { name: "Keep", exact: true }), `"${press}" offers no way out`).toBeVisible();
  return button;
}

async function theWalk({ f, her, desk, phone, before, flightA, meanwhile, movable }: Walk) {
  const main = desk.getByRole("main");
  const note = main.locator("[data-flight-of-one]");
  const says = note.getByRole("note");
  const record = note.locator("button").filter({ hasText: RECORD });
  const takeBack = note.locator("button").filter({ hasText: TAKE_BACK });
  const mover = main.locator('select[aria-label="Move or add a player"]');

  await test.step("she reads that she has no match, and the dashboard counts none", async () => {
    await herBoardSaysIt(phone, "nobody recorded");
    await theDashboardCounts(desk, flightA);
  });

  await test.step("the Bracket says it, and what may be done about it", async () => {
    await desk.goto(`/bracket?bust=${Date.now()}`);
    await expect(says, "the secretary is not told").toHaveText(before, { timeout: 30_000 });
    await expect(record, "the note has no press").toBeEnabled();
    await expect(takeBack, "a win nobody recorded can be taken back").toHaveCount(0);
    if (movable) await expect(mover, "nobody can be moved before a result").toBeVisible();
    await expectButtonInsideTheEdge(desk, RECORD, "the note", "[data-flight-of-one]");
    await live(record);
  });

  await test.step("the press asks first, and Keep records nothing", async () => {
    await asksFirst(note, RECORD, RECORD_ASKS);
    await expectButtonInsideTheEdge(desk, RECORD, "asked first", "[data-flight-of-one]");
    await note.getByRole("button", { name: "Keep", exact: true }).click();
    await expect(note.getByText(RECORD_ASKS, { exact: true }), "Keep left the question up").toHaveCount(0);
    await expect(says).toHaveText(before);
    expect(await results(f.eventId), "a result was stored by asking").toEqual([]);
  });

  await test.step("a colleague changed something meanwhile: refused, where the press was, and nothing is recorded", async () => {
    await meanwhile.happens();
    await (await asksFirst(note, RECORD, RECORD_ASKS)).click();
    const refused = note.getByRole("alert");
    await expect(refused, "the press was not refused in the ruling's words").toHaveText(meanwhile.refused, { timeout: 20_000 });
    await saidBeside(refused, record, "recording her");
    await expect(refused, "the whole refusal is not on the screen").toBeInViewport({ ratio: 0.9 });
    await expectButtonInsideTheEdge(desk, RECORD, "refused", "[data-flight-of-one]");
    expect({ results: await results(f.eventId), lines: await onTheRecord(f.eventId) }, "a refused press wrote something").toEqual({ results: [], lines: [] });
  });

  await test.step("it is put right, and the same press is taken", async () => {
    await meanwhile.putRight();
    await expect(record).toBeEnabled();
    await (await asksFirst(note, RECORD, RECORD_ASKS)).click();
    await expect(says, "the screen does not say she won").toHaveText(RECORDED, { timeout: 20_000 });
    await expect(takeBack, "the win cannot be taken back").toBeEnabled();
    await expect(record, "a flight with a winner still offers to record one").toHaveCount(0);
    await expect(note.getByRole("alert"), "the refusal stayed after the press was taken").toHaveCount(0);
    if (movable) await expect(mover, "the flights can still be changed").toHaveCount(0);
    await expectButtonInsideTheEdge(desk, TAKE_BACK, "recorded", "[data-flight-of-one]");
    // Flight B's one tie, with her and nobody as its two players.
    expect(await results(f.eventId)).toEqual([{ key: "consolation-0-0", winnerId: her, players: `${her}|` }]);
    await expect.poll(() => onTheRecord(f.eventId), { message: "the record has no line for it" }).toEqual([RECORDED]);
    await herBoardSaysIt(phone, "recorded");
  });

  await test.step("taken back, asked first: the note is the first one again", async () => {
    const button = await asksFirst(note, TAKE_BACK, TAKE_BACK_ASKS);
    await expectButtonInsideTheEdge(desk, TAKE_BACK, "taking back, asked first", "[data-flight-of-one]");
    expect(await results(f.eventId), "the win went by asking").toHaveLength(1);
    await button.click();
    await expect(says, "the first note is not back").toHaveText(before, { timeout: 20_000 });
    await expect(record, "she cannot be recorded again").toBeEnabled();
    if (movable) await expect(mover, "the flights are still fixed").toBeVisible();
    expect(await results(f.eventId), "the win is still stored").toEqual([]);
    await expect.poll(() => onTheRecord(f.eventId), { message: "the record has not both lines" }).toEqual([RECORDED, TAKEN_BACK]);
  });

  await test.step("the secretary's own draw says it too, where it would otherwise be empty", async () => {
    await desk.goto(`/bracket?view=draw&bust=${Date.now()}`);
    const flightB = main.getByRole("radio", { name: "Flight B", exact: true });
    await live(flightB);
    await pressRadio(flightB);
    await expect(main.getByText(THE_DRAW_SAYS, { exact: true })).toBeVisible();
  });
}

test("a division into flights: the only player of Flight B is recorded without a match, and it is taken back", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, { family: "flight-of-one", players: 5, saves: true, event: theEvent("flights", 5), rounds: MEDAL_AND_KNOCKOUT });
  const phoneCtx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
  const email = `${f.mark}-4@example.invalid`;
  try {
    const [a1, a2, a3, a4, her] = await aMedalThenTheKnockout(f);
    // As a cut made again leaves it: the division stands, and Flight B has the mark that lets it hold one.
    await prisma.event.update({
      where: { id: f.eventId },
      data: {
        bracketDraw: JSON.stringify({
          v: 2,
          criterion: "handicap",
          flights: [
            { name: "Flight A", playerIds: [a1, a2, a3, a4] },
            { name: "Flight B", playerIds: [her], cutShort: true },
          ],
        }),
      },
    });
    await prisma.user.deleteMany({ where: { email } });
    await signInWith(phoneCtx, baseURL!, (await memberSession(f.eventId, email, HER)).session, f.eventId);
    const desk = await f.ctx.newPage();
    const phone = await phoneCtx.newPage();
    watchPageErrors(desk, errors, "secretary");
    watchPageErrors(phone, errors, "player");
    const status = (to: "withdrawn" | "confirmed") => prisma.player.update({ where: { id: her }, data: { status: to } });
    await theWalk({
      f, her, desk, phone,
      before: `${NOW} Move ${HER} to another flight, or record ${HER} as the winner of Flight B.`,
      flightA: "2 matches",
      meanwhile: {
        happens: () => status("withdrawn"),
        refused: `${HER} has left the tournament, so ${HER} cannot be recorded as the winner of Flight B.`,
        putRight: () => status("confirmed"),
      },
      movable: true,
    });
    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await closeAll(phoneCtx);
    await f.done();
    await prisma.user.deleteMany({ where: { email } });
  }
});

test("Two flights by number and three qualifiers: the third is recorded without a match on the Bracket itself, and it is taken back", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, { family: "two-flights-of-three", players: 3, saves: true, event: theEvent("split", 3), rounds: MEDAL_AND_KNOCKOUT });
  const phoneCtx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
  const email = `${f.mark}-2@example.invalid`;
  try {
    const ids = await aMedalThenTheKnockout(f);
    const her = ids[2];
    // As closing the medal writes it: who is in it, best first, and the number it was made with. The better half is two of the three.
    await prisma.event.update({ where: { id: f.eventId }, data: { bracketDraw: JSON.stringify([...ids, { by: "overall", top: 3 }]) } });
    await prisma.user.deleteMany({ where: { email } });
    await signInWith(phoneCtx, baseURL!, (await memberSession(f.eventId, email, HER)).session, f.eventId);
    const desk = await f.ctx.newPage();
    const phone = await phoneCtx.newPage();
    watchPageErrors(desk, errors, "secretary");
    watchPageErrors(phone, errors, "player");
    const medalClosed = (closedAt: Date | null) => prisma.stage.update({ where: { id: f.stageIds[0] }, data: { closedAt } });
    await theWalk({
      f, her, desk, phone,
      before: `${NOW} Choose one bracket for everybody, or record ${HER} as the winner of Flight B.`,
      flightA: "1 match",
      meanwhile: {
        happens: () => medalClosed(null),
        refused: "Round 1 is open again, so this draw may still change. Close Round 1 first, then record the result.",
        putRight: () => medalClosed(new Date()),
      },
      movable: false,
    });
    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await closeAll(phoneCtx);
    await f.done();
    await prisma.user.deleteMany({ where: { email } });
  }
});
