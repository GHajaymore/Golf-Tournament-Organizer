import { test, expect, type Browser, type BrowserContext, type Page, type TestInfo } from "./coverage";
import { prisma, addDays, makeClub, dropClub, makeEvent, memberSession, signIn, signInWith } from "./rounds-fixture";
import { clubToday } from "../src/lib/domain/club-clock";
import { watchPageErrors } from "./page-errors";
import { projectTag } from "./journey";
import { live } from "./live";
import { pageSidewaysPx } from "./overflow";
import { leaveWithNoSignal, scoreLit, tiles } from "./score-pad";

/**
 * SCORES KEPT FOR A PLAYER WHO IS NO LONGER IN THE GROUP: WHAT THE SCORER AND THE DESK SEE (golf ruling of 23 Dec 2026, rows T1, T3 to
 * T5, T9, T10, T13, T15 and T16), written before the build. What the club stores at each door is held on real rows, in
 * `scores-for-a-player-no-longer-in-the-group.audit.test.ts`; that the holes are not lost in silence, in
 * `a-partner-moved-keeps-the-holes.spec.ts`. This is the words, where they stand, and the presses.
 *
 *   moved          Ffion keeps the group's card with no signal and the desk moves Bea. Ffion opens My card again: Bea's two scores are at
 *                  the top of it, above the card, with what the club answered. A reload keeps them; Got it lets them go. The desk has one
 *                  notice on Score entry and one line in Recent changes; Bea and her new scorer see nothing new
 *   hidden         the tee sheet is taken back: the scores wait on the phone and the club is told nothing. Shown again, they arrive
 *   another        another player signs in on the same phone: shown nothing, and nothing of Bea's is sent
 *   the move       on the day of play the desk is told what a move can cost; the day before it is not
 *
 * Names. The ruling's examples have one-word names. Whether a sentence says "Bea" or "Bea Lindqvist" is not ruled, so either is taken.
 *
 * All red until the build. A message that begins CONTROL is the fixture's. Fixture `zz-stroke-left-<project>-<row>`, invented members at
 * `@example.invalid`, dropped in a `finally`. The club's clock is between 8 and 9 in the morning and the first time is 9:30. Phones only.
 * Not run where it was written (no browsers there).
 */
const NOT_SENT = "Not sent yet: on this phone only";
const TOLD = "Not saved: the club has been told";
const BEA = "Bea(?: Lindqvist)?";
const FFION = "Ffion(?: Arkwright-Delacroix)?";
const SCORES = "hole 1: 6, hole 2: 7";
const PHONE_SAYS = new RegExp(`${BEA} is in another group now, so holes 1 and 2 were not saved on their card\\. The club has been told the scores\\.`);
const CLUB_LINE = new RegExp(`${FFION}'s phone sent scores for ${BEA}, ${SCORES}\\. They were not saved: ${BEA} is in Group 2 now, not ${FFION}'s group\\. ${BEA}'s card has hole 1: blank, hole 2: blank\\.`);

test.use({ actionTimeout: 20_000, navigationTimeout: 60_000 });
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "a group's cards are kept on a phone");
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

/** A fixed-offset zone where it is between 8 and 9 in the morning now, so 9:30 is still to come on the club's own day. */
function earlyMorningZone(): string {
  const ahead = 8 - new Date().getUTCHours();
  const offset = ahead < -12 ? ahead + 24 : ahead;
  if (offset === 0) return "UTC";
  // The sign of an "Etc/GMT" name is the other way round: "Etc/GMT-5" is five hours AHEAD.
  return `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;
}

type Args = { browser: Browser; baseURL: string | undefined };
interface Day {
  eventId: string;
  stageId: string;
  ids: string[];
  names: string[];
  errors: string[];
  /** A device of its own, signed in to nothing. */
  device: () => Promise<BrowserContext>;
  /** That device, signed in as one of the field. */
  as: (context: BrowserContext, player: number) => Promise<void>;
  desk: () => Promise<Page>;
  /** The first two holes of a player's card at the club. */
  atTheClub: (player: number) => Promise<(number | null)[]>;
  lines: () => Promise<number>;
}

/** A medal of two rounds, the first with its sheet shown: Ffion, Tomás, Kiri and Bea in Group 1; Oswin and Mirela in Group 2. */
async function onTheDay({ browser, baseURL }: Args, testInfo: TestInfo, tag: string, run: (day: Day) => Promise<void>, daysAhead = 0): Promise<void> {
  const mark = `zz-stroke-left-${projectTag(testInfo.project.name)}-${tag}`;
  const zone = earlyMorningZone();
  const errors: string[] = [];
  const devices: BrowserContext[] = [];
  try {
    const club = await makeClub(mark, { timeZone: zone });
    const today = clubToday(zone);
    const made = await makeEvent(club, "Winter Medal", {
      status: "live",
      stages: [{ playedOn: addDays(today, daysAhead) }, { playedOn: addDays(today, daysAhead + 7) }],
      players: 6,
      event: { playerAccess: "both", scoreEntryBy: "players" },
    });
    const eventId = made.event.id;
    const stageId = made.stages[0].id;
    const ids = made.players.map((p) => p.id);
    const names = made.players.map((p) => p.name);
    await prisma.stage.update({
      where: { id: stageId },
      data: {
        teeSheetPublished: true,
        teeSheet: JSON.stringify({
          savedAt: new Date().toISOString(),
          startType: "tee",
          groups: [
            { name: "Group 1", startHole: 1, time: "9:30 AM", playerIds: ids.slice(0, 4) },
            { name: "Group 2", startHole: 1, time: "9:40 AM", playerIds: ids.slice(4, 6) },
          ],
        }),
      },
    });
    const device = async () => {
      const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
      devices.push(context);
      return context;
    };
    await run({
      eventId,
      stageId,
      ids,
      names,
      errors,
      device,
      as: async (context, player) => {
        const { session } = await memberSession(eventId, made.players[player].email!, names[player]);
        await signInWith(context, baseURL!, session, eventId);
      },
      desk: async () => {
        const context = await device();
        await signIn(context, baseURL!, club, eventId);
        const page = await context.newPage();
        watchPageErrors(page, errors, "the desk");
        return page;
      },
      atTheClub: async (player) => {
        const row = await prisma.scorecard.findFirst({ where: { stageId, playerId: ids[player] }, select: { strokes: true } });
        const strokes = row ? (JSON.parse(row.strokes) as (number | null)[]) : [];
        return [strokes[0] ?? null, strokes[1] ?? null];
      },
      lines: () => prisma.auditLog.count({ where: { eventId, action: "scores-not-taken" } }),
    });
  } finally {
    for (const context of devices) await context.close().catch(() => {});
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
}

/** My card, drawn and taking presses. */
async function openMyCard(page: Page) {
  await page.goto(`/me/card?bust=${Date.now()}`);
  await expect(page.getByLabel(/^Strokes on hole \d+$/).first(), "CONTROL: My card is not open with its pad live").toBeEnabled({ timeout: 30_000 });
}

/** The kept-cards block under one of its two headings. */
const block = (page: Page, heading: string) => page.locator("main").locator("section").filter({ hasText: heading });

/**
 * How many players this page keeps score for: "Group (3)". It is drawn from the sheet as the club has it, and by then the pad is live
 * (`openMyCard`), which is when the kept-cards list has read the phone. So a page that says it is one that can be asked what is not there.
 */
const groupOf = (page: Page, players: number) => page.locator("label.seg-opt").filter({ hasText: new RegExp(`^\\s*Group \\(${players}\\)\\s*$`) });

const BEAS = 3;
const copyOnThePhone = (page: Page, day: Day) =>
  page.evaluate(([s, p]) => Object.keys(window.localStorage).some((k) => k.startsWith("tourneyhq:pending-card:") && k.includes(s) && k.includes(p)), [day.stageId, day.ids[BEAS]]);

/** Ffion's phone with no signal and two holes for Bea on it, and how often it has sent anything for Bea since. */
async function twoHolesKept(day: Day) {
  const phone = await day.device();
  await day.as(phone, 0);
  const page = await phone.newPage();
  watchPageErrors(page, day.errors, "the scorer");
  const sent: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.headers()["next-action"] && (r.postData() ?? "").includes(day.ids[BEAS])) sent.push(r.url());
  });
  await openMyCard(page);
  await page.locator("label.seg-opt").filter({ hasText: /^\s*Group \(\d\)\s*$/ }).click();
  await expect(tiles(page), "CONTROL: the four are not on the card").toHaveCount(4);
  await phone.setOffline(true);
  // The pad goes from player to player, so all four have a score on each hole; Bea's are the 6 and the 7.
  for (const [hole, scores] of [[1, [4, 5, 3, 6]], [2, [5, 6, 4, 7]]] as const) {
    for (let i = 0; i < 4; i += 1) await scoreLit(page, day.names[i], hole, scores[i]);
    await expect(page.getByRole("button", { name: new RegExp(`^Hole ${hole},`) }), `CONTROL: hole ${hole} does not say it is on the phone`).toHaveAttribute("data-sync", "phone");
  }
  expect(await copyOnThePhone(page, day), "CONTROL: Bea's holes are on the scorer's phone").toBe(true);
  // The page goes while there is no signal, so nothing it holds is sent on the way out.
  await leaveWithNoSignal(page);
  for (let i = 0; i < 4; i += 1) expect(await day.atTheClub(i), `CONTROL: a score of ${day.names[i]}'s reached the club with no signal`).toEqual([null, null]);
  sent.length = 0;
  return { phone, page, sent };
}

/** The desk moves Bea to Group 2 on Tee times & draw, and saves. */
async function moveBea(day: Day, desk: Page) {
  await desk.goto(`/foursomes?round=${day.stageId}&bust=${Date.now()}`);
  const move = desk.getByLabel(`Move ${day.names[BEAS]} to`, { exact: true });
  await expect(move, "CONTROL: the sheet offers no move for this player").toBeVisible({ timeout: 30_000 });
  await live(move);
  await move.selectOption({ label: "Group 2 · 9:40 AM · 2 players" });
  await desk.getByRole("button", { name: "Save changes" }).click();
  await expect(desk.getByRole("status").filter({ hasText: "Players were already sent their times." }), "CONTROL: the move was not saved").toBeVisible({ timeout: 30_000 });
}

/** Nothing of this change on somebody else's My card, once it has loaded. With Bea moved, each of the two groups is three. */
async function nothingNew(page: Page, whose: string) {
  await openMyCard(page);
  await expect(groupOf(page, 3), `CONTROL: ${whose}'s card is not drawn with the group as it is now`).toBeVisible();
  for (const heading of [NOT_SENT, TOLD]) await expect(block(page, heading), `${whose} is shown scores from another group's phone`).toHaveCount(0);
  await expect(page.locator("main"), `${whose} is shown scores from another group's phone`).not.toContainText(SCORES);
}

test.describe("scores kept for a player no longer in the group", () => {
  test("moved: the scorer sees them at the top of the card with the club's answer, and lets them go; the desk has one notice and one line", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(300_000);
    await onTheDay({ browser, baseURL }, testInfo, "moved", async (day) => {
      const { phone, page, sent } = await twoHolesKept(day);
      const desk = await day.desk();
      await moveBea(day, desk);

      await test.step("with signal again, My card opened: the answer above the card, sent once", async () => {
        await phone.setOffline(false);
        await openMyCard(page);
        const told = block(page, TOLD);
        await expect(told, "nothing on My card says Bea's scores were not saved").toBeVisible({ timeout: 60_000 });
        await expect(told).toContainText(/Bea Lindqvist, Round 1/);
        await expect(told).toContainText(PHONE_SAYS);
        const [answer, pad] = [await told.boundingBox(), await page.getByLabel(/^Strokes on hole \d+$/).first().boundingBox()];
        expect(answer && pad ? answer.y + answer.height <= pad.y : false, "the answer is not above the card").toBe(true);
        await expect(block(page, NOT_SENT), "the same scores are also said to be waiting").toHaveCount(0);
        expect(sent, "sent for Bea").toHaveLength(1);
        expect(await day.atTheClub(BEAS), "another group's scores went onto Bea's card").toEqual([null, null]);
      });

      await test.step("a reload still shows it, sends nothing, and it fits a small phone", async () => {
        await openMyCard(page);
        await expect(block(page, TOLD), "the answer went before it was read").toBeVisible();
        const size = page.viewportSize()!;
        await page.setViewportSize({ width: 320, height: 640 });
        expect(await pageSidewaysPx(page), "My card scrolls sideways at 320").toBe(0);
        await page.setViewportSize(size);
        expect(sent, "sent again on a reload").toHaveLength(1);
      });

      await test.step("Got it, one press: gone, and gone after a reload, with nothing of Bea's left on the phone", async () => {
        const gotIt = block(page, TOLD).getByRole("button", { name: "Got it", exact: true });
        await live(gotIt);
        await gotIt.click();
        await expect(block(page, TOLD)).toHaveCount(0);
        await openMyCard(page);
        await expect(groupOf(page, 3), "CONTROL: My card is not drawn with the group Bea has left").toBeVisible();
        await expect(block(page, TOLD), "it came back").toHaveCount(0);
        await expect(block(page, NOT_SENT)).toHaveCount(0);
        expect(await copyOnThePhone(page, day), "the phone still holds a card for Bea to send").toBe(false);
        expect(sent).toHaveLength(1);
      });

      await test.step("Bea, and the scorer of her new group, see nothing new", async () => {
        for (const player of [BEAS, 4]) {
          const theirs = await day.device();
          await day.as(theirs, player);
          const card = await theirs.newPage();
          watchPageErrors(card, day.errors, day.names[player]);
          await nothingNew(card, day.names[player]);
        }
      });

      await test.step("the desk: one notice on Score entry, the way to Bea's card, and Got it", async () => {
        await desk.goto(`/entry?round=${day.stageId}&bust=${Date.now()}`);
        const main = desk.locator("main");
        await expect(main.getByText(CLUB_LINE), "Score entry says nothing of the scores that were not saved").toHaveCount(1, { timeout: 30_000 });
        await expect(main).toContainText(new RegExp(`If ${BEA} played those holes, enter them on ${BEA}'s card\\.`));
        const open = main.getByRole("link", { name: new RegExp(`^Open ${BEA}'s card$`) }).or(main.getByRole("button", { name: new RegExp(`^Open ${BEA}'s card$`) }));
        await expect(open).toBeVisible();
        const size = desk.viewportSize()!;
        await desk.setViewportSize({ width: 320, height: 640 });
        expect(await pageSidewaysPx(desk), "Score entry scrolls sideways at 320").toBe(0);
        await desk.setViewportSize(size);
        const gotIt = main.getByRole("button", { name: "Got it", exact: true });
        await live(gotIt);
        await gotIt.click();
        await expect(main.getByText(CLUB_LINE), "the notice is still there").toHaveCount(0, { timeout: 30_000 });
        await desk.goto(`/entry?round=${day.stageId}&bust=${Date.now()}`);
        await expect(main.getByText(day.names[BEAS]).first(), "CONTROL: Score entry has not drawn the field").toBeAttached({ timeout: 30_000 }); // a name in its list of players will do, and an option is never "visible"
        await expect(main.getByText(CLUB_LINE), "the notice came back").toHaveCount(0);
      });

      await test.step("and the line stays in Recent changes", async () => {
        await desk.goto(`/reports?bust=${Date.now()}`);
        await expect(desk.locator("main").getByText(CLUB_LINE), "Recent changes does not hold the scores").toHaveCount(1, { timeout: 30_000 });
        expect(await day.lines()).toBe(1);
      });
    });
  });

  test("the tee sheet hidden: the scores wait on the phone, the club is told nothing, and they arrive when it is shown again", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    await onTheDay({ browser, baseURL }, testInfo, "hidden", async (day) => {
      const { phone, page } = await twoHolesKept(day);
      const desk = await day.desk();
      await desk.goto(`/foursomes?round=${day.stageId}&bust=${Date.now()}`);
      const redraw = desk.getByRole("button", { name: /^Re-draw this sheet/ });
      await expect(redraw).toBeVisible({ timeout: 30_000 });
      const back = desk.getByRole("button", { name: "Unpublish", exact: true });
      // "Re-draw this sheet" goes once it is open, so it is pressed until what it opens is there (a press before the page is live is lost).
      await expect(async () => {
        if ((await back.count()) === 0) await redraw.click({ timeout: 2_000 });
        await expect(back).toBeVisible({ timeout: 2_000 });
      }, "CONTROL: a shown sheet cannot be taken back").toPass({ timeout: 20_000 });
      await back.click();
      const shown = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: day.stageId }, select: { teeSheetPublished: true } })).teeSheetPublished;
      await expect.poll(shown, { timeout: 20_000, message: "CONTROL: the sheet was not hidden" }).toBe(false);

      await phone.setOffline(false);
      await openMyCard(page);
      // One block for each player whose scores wait: with no sheet shown, that is all three partners, for `twoHolesKept` scored all three.
      await expect(block(page, NOT_SENT), "a partner's scores wait and My card does not say so").toHaveCount(3, { timeout: 60_000 });
      const waiting = block(page, NOT_SENT).filter({ hasText: /Bea Lindqvist, Round 1/ });
      await expect(waiting, "nothing on My card says Bea's scores are waiting").toBeVisible();
      await expect(waiting).toContainText(new RegExp(`The club has hidden the tee sheet for this round, so ${BEA}'s scores cannot be sent yet\\. They are kept on this phone and will be sent when the tee sheet is shown again\\.`));
      await expect(waiting).toContainText("Scores, hole 1: 6, hole 2: 7.");
      await expect(waiting.getByRole("button"), "there is nothing to press while they wait").toHaveCount(0);
      expect(await day.lines(), "a pause was put on the club's record").toBe(0);
      expect(await copyOnThePhone(page, day), "the phone let the scores go").toBe(true);

      // Shown again with the same groups. The desk's own press is walked in `publish-to-players.spec.ts`.
      await prisma.stage.update({ where: { id: day.stageId }, data: { teeSheetPublished: true } });
      await openMyCard(page);
      await page.locator("label.seg-opt").filter({ hasText: /^\s*Group \(\d\)\s*$/ }).click();
      await expect.poll(() => day.atTheClub(BEAS), { timeout: 60_000, message: "the scores never arrived" }).toEqual([6, 7]);
      await openMyCard(page);
      await expect(groupOf(page, 4), "CONTROL: My card is not drawn with the four together again").toBeVisible();
      for (const heading of [NOT_SENT, TOLD]) await expect(block(page, heading)).toHaveCount(0);
      expect(await day.lines()).toBe(0);
    });
  });

  test("another player signed in on the same phone: shown nothing of them, and nothing is sent", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    await onTheDay({ browser, baseURL }, testInfo, "another", async (day) => {
      const { phone, page, sent } = await twoHolesKept(day);
      await moveBea(day, await day.desk());
      await phone.setOffline(false);
      // Kiri, who was drawn with Bea as well, so the door alone would not know a send of hers from the scorer's.
      await day.as(phone, 2);
      await nothingNew(page, day.names[2]);
      expect(sent, "one player's sign-in sent what another had kept").toEqual([]);
      expect(await copyOnThePhone(page, day), "what the scorer kept was lost to somebody else's sign-in").toBe(true);
      expect(await day.lines()).toBe(0);
    });
  });

  for (const { row, daysAhead } of [
    { row: "on the day of play the desk is told what a move can cost", daysAhead: 0 },
    { row: "the day before, a move says no more than it does now", daysAhead: 1 },
  ]) {
    test(row, async ({ browser, baseURL }, testInfo) => {
      test.setTimeout(120_000);
      await onTheDay({ browser, baseURL }, testInfo, `move-${daysAhead}`, async (day) => {
        const desk = await day.desk();
        await moveBea(day, desk);
        // What a move costs is said in the same answer, after what the players were sent: with this drawn, it is there or it is not.
        const answer = desk.getByRole("status").filter({ hasText: "Players were already sent their times." });
        await expect(answer, "CONTROL: the desk has no answer to the move").toBeVisible();
        const says = desk.locator("main").getByText(new RegExp(`If ${BEA} had already teed off, scores entered for ${BEA} on the old group's phone will not be saved\\. You will be told on Score entry if that happens\\.`));
        if (daysAhead === 0) await expect(says, "the desk is not told").toBeVisible();
        else await expect(says).toHaveCount(0);
      }, daysAhead);
    });
  }
});
