import { test, expect, type Browser, type Page, type TestInfo } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, memberSession, signIn, signInWith } from "./rounds-fixture";
import { clubToday } from "../src/lib/domain/club-clock";
import { watchPageErrors } from "./page-errors";
import { projectTag } from "./journey";
import { live } from "./live";
import { leaveWithNoSignal, scoreFor, scoreLit, tileOf, tiles } from "./score-pad";

/**
 * HOLES KEPT FOR A PARTNER WITH NO SIGNAL, AND THE DESK CHANGES THE GROUPS MEANWHILE (23 Dec 2026).
 *
 * One phone keeps a stroke-play group's four cards. There is no signal from the first tee, so two holes for each of the
 * four are on that phone and nowhere else. The organizer, who can see no score from the group, moves one of them to
 * another group on Tee times & draw. The signal comes back.
 *
 * What a person expects, and what is asserted: that player's two holes REACH THE CLUB, or THE SCORER IS TOLD, by the
 * player's name, that they are not sent. Either will do, on the group's card or on the scorer's own; words that are there
 * for a moment and gone will not. No wording is asked for beyond the name and "not sent", "not saved" or "on this phone".
 *
 *   opened again   the page went while there was no signal; the scorer opens My card when it is back, and Group on it
 *   kept open      the page is never left, and the scorer plays on: the next hole for herself is pressed and sent
 *
 * Each has its CONTROL, the same walk with nobody moved, where the holes must be at the club. And inside every row the
 * OTHER partners' holes must arrive first, so a red is never a phone with no signal or a card that was not ready.
 *
 * The desk can make this change only while the group has not begun by its own facts: no card in, and its time on the sheet
 * not yet come at the club. So the group went off early: the club's clock is told (a zone where it is between 8 and 9 in
 * the morning now) and the sheet says 9:30.
 *
 * Fixture: `zz-partner-moved-<project>-<row>`, invented members at `@example.invalid`, dropped in a `finally`. Service
 * workers blocked (a save spec, for WebKit). Two contexts, one page each. Phones only: the group's pad is a phone's.
 * Not run where it was written (no browsers there).
 */

const CLUB_HAS_THEM = "the club has them";
const NOBODY_TOLD = "nobody is told";
/** Said of a score that is not at the club, whatever else the sentence says. */
const NOT_AT_THE_CLUB = /not (been |yet )?(sent|saved)|(only|kept|still) on (this|your) phone/i;

/** Holes 1 (par 4) and 2 (par 5), one line for each of the four in card order: no two lines alike. */
const TWO_HOLES = [
  [4, 5],
  [5, 6],
  [3, 4],
  [6, 7],
] as const;
const MOVED = 3;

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

/** My card, drawn and taking presses, with the whole group on it. */
async function openTheGroup(page: Page) {
  await page.goto("/me/card");
  await expect(page.getByLabel(/^Strokes on hole \d+$/).first(), "My card is not open with its pad live").toBeEnabled({ timeout: 30_000 });
  await page.locator("label.seg-opt").filter({ hasText: /^\s*Group \(\d\)\s*$/ }).click();
  await expect(tiles(page).first(), "the group is not on the card").toBeVisible();
}

/** What a scorer is told by name about a score that is not at the club: the words on the screen, or "" for none. */
async function toldAbout(page: Page, firstName: string): Promise<string> {
  const said = page
    .locator("main")
    .locator('p, li, section, aside, article, [role="status"], [role="alert"], [role="dialog"]')
    .filter({ hasText: new RegExp(`\\b${firstName}\\b`) })
    .filter({ hasText: NOT_AT_THE_CLUB })
    // The words themselves or a block of their own, never the whole card with a name in one place and words in another.
    .filter({ hasNot: page.locator("button.sc-tile") })
    .filter({ visible: true });
  if ((await said.count()) === 0) return "";
  return (await said.last().innerText()).replace(/\s+/g, " ").trim();
}

/**
 * Where the holes are, once the screen has made up its mind: at the club, or told on six looks a second apart. A line
 * that goes when the page is drawn again has told nobody anything they can act on.
 */
async function settled(look: () => Promise<string>): Promise<string> {
  let last = NOBODY_TOLD;
  let running = 0;
  try {
    await expect
      .poll(
        async () => {
          last = await look();
          running = last === NOBODY_TOLD ? 0 : running + 1;
          return last === CLUB_HAS_THEM || running >= 6;
        },
        { timeout: 20_000, intervals: [1_000] },
      )
      .toBe(true);
    return last;
  } catch {
    // A page that has gone or a database that does not answer throws here, and is not taken for "nobody is told".
    await look();
    return NOBODY_TOLD;
  }
}

interface Row {
  tag: string;
  /** The organizer moves one of the four while the scorer has no signal. */
  moved: boolean;
  /** The page is opened again when the signal is back; otherwise it was never left. */
  openedAgain: boolean;
}

/** The walk, the same for every row. Answers where the partner's two holes are at the end of it. */
async function walk({ browser, baseURL }: { browser: Browser; baseURL: string | undefined }, testInfo: TestInfo, row: Row): Promise<{ where: string; facts: string }> {
  const mark = `zz-partner-moved-${projectTag(testInfo.project.name)}-${row.tag}`;
  const zone = earlyMorningZone();
  const errors: string[] = [];
  let answer: { where: string; facts: string };
  try {
    const club = await makeClub(mark, { timeZone: zone });
    const made = await makeEvent(club, "Winter Medal", {
      status: "live",
      stages: [{ playedOn: clubToday(zone) }],
      players: 6,
      event: { playerAccess: "both", scoreEntryBy: "players" },
    });
    const stageId = made.stages[0].id;
    const ids = made.players.map((p) => p.id);
    const names = made.players.map((p) => p.name);
    const partner = { id: ids[MOVED], name: names[MOVED], first: names[MOVED].split(" ")[0], two: TWO_HOLES[MOVED] };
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
    /** A player's card as the club holds it: the first three holes. */
    const atTheClub = async (i: number): Promise<(number | null)[]> => {
      const card = await prisma.scorecard.findFirst({ where: { stageId, playerId: ids[i] }, select: { strokes: true } });
      const strokes = card ? (JSON.parse(card.strokes) as (number | null)[]) : [];
      return [0, 1, 2].map((h) => strokes[h] ?? null);
    };
    const groupsNow = async (): Promise<string[][]> => {
      const stage = await prisma.stage.findUnique({ where: { id: stageId }, select: { teeSheet: true } });
      return ((JSON.parse(stage?.teeSheet || "{}").groups ?? []) as { playerIds: string[] }[]).map((g) => g.playerIds);
    };
    const { session } = await memberSession(made.event.id, made.players[0].email!, names[0]);

    const phone = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    const desk = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    try {
      await signInWith(phone, baseURL!, session, made.event.id);
      await signIn(desk, baseURL!, club, made.event.id);
      const scorer = await phone.newPage();
      watchPageErrors(scorer, errors, "the scorer");
      const onThePhone = () => scorer.evaluate(([s, p]) => Object.keys(window.localStorage).some((k) => k.startsWith("tourneyhq:pending-card:") && k.includes(s) && k.includes(p)), [stageId, partner.id]);

      await test.step("no signal from the first tee: two holes for each of the four, kept on the scorer's phone", async () => {
        await openTheGroup(scorer);
        await expect(tiles(scorer), "the four are not on the card").toHaveCount(4);
        await phone.setOffline(true);
        for (const hole of [1, 2]) {
          for (let i = 0; i < 4; i += 1) await scoreLit(scorer, names[i], hole, TWO_HOLES[i][hole - 1]);
          await expect(scorer.getByRole("button", { name: new RegExp(`^Hole ${hole},`) }), `hole ${hole} does not say it is on the phone`).toHaveAttribute("data-sync", "phone");
        }
        await expect(tileOf(scorer, names[0], 3), "the group is not on to the 3rd").toBeVisible();
        expect(await onThePhone(), `CONTROL: ${partner.name}'s holes are on the scorer's phone`).toBe(true);
      });

      await test.step(row.moved ? "the organizer moves one of the four to the next group" : "the organizer looks at the sheet and changes nothing", async () => {
        const organizer = await desk.newPage();
        watchPageErrors(organizer, errors, "the organizer");
        await organizer.goto(`/foursomes?round=${stageId}&bust=${Date.now()}`);
        const move = organizer.getByLabel(`Move ${partner.name} to`, { exact: true });
        await expect(move, "the sheet offers no move for this player").toBeVisible({ timeout: 30_000 });
        if (row.moved) {
          await live(move);
          await move.selectOption({ label: "Group 2 · 9:40 AM · 2 players" });
          await expect(organizer.getByText("1 change not saved yet.")).toBeVisible();
          await organizer.getByRole("button", { name: "Save changes" }).click();
          await expect.poll(groupsNow, { timeout: 30_000, message: "the move was not saved" }).toEqual([ids.slice(0, 3), [ids[4], ids[5], partner.id]]);
        }
        for (let i = 0; i < 4; i += 1) expect(await atTheClub(i), `CONTROL: nothing of ${names[i]}'s got out before the signal came back`).toEqual([null, null, null]);
      });

      await test.step("the signal comes back, and the other partners' holes arrive", async () => {
        if (row.openedAgain) {
          // The phone let the page go while there was no signal; what it kept is all there is.
          await leaveWithNoSignal(scorer);
          await phone.setOffline(false);
          await openTheGroup(scorer);
        } else {
          await phone.setOffline(false);
        }
        for (const i of [0, 1, 2]) {
          await expect
            .poll(async () => (await atTheClub(i)).slice(0, 2), { timeout: 90_000, message: `CONTROL: ${names[i]}, still in the group, has two holes that never reached the club` })
            .toEqual([...TWO_HOLES[i]]);
        }
        if (!row.openedAgain) {
          // She plays on. Her own next hole goes, and its answer draws the card again with the groups as they now are.
          await scoreFor(scorer, names[0], 3, 4);
          await expect.poll(async () => (await atTheClub(0))[2], { timeout: 60_000, message: "CONTROL: the scorer's own next hole never reached the club" }).toBe(4);
        }
      });

      const look = async (): Promise<string> => {
        const card = await atTheClub(MOVED);
        if (card[0] === partner.two[0] && card[1] === partner.two[1]) return CLUB_HAS_THEM;
        const words = await toldAbout(scorer, partner.first);
        return words ? `the scorer is told: ${words}` : NOBODY_TOLD;
      };
      let where = await test.step("where the partner's holes are, on the group's card", () => settled(look));
      if (where === NOBODY_TOLD) {
        where = await test.step("and on the scorer's own card", async () => {
          await scorer.locator("label.seg-opt").filter({ hasText: /^\s*Me\s*$/ }).click();
          await expect(scorer.getByLabel(/^Strokes on hole \d+$/).first(), "the scorer's own card is not open").toBeVisible();
          return settled(look);
        });
      }
      const held = (await atTheClub(MOVED)).slice(0, 2).map((s) => s ?? "blank").join(", ");
      const facts = `${partner.name}, holes 1 and 2, scored ${partner.two.join(", ")}: the club has ${held}; ${(await onThePhone()) ? "a copy is still on the scorer's phone" : "no copy is left on the scorer's phone"}; ${where}`;
      console.log(`[partner-moved] ${row.tag} (${testInfo.project.name}): ${facts}`);
      answer = { where, facts };
    } finally {
      await phone.close();
      await desk.close();
    }
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
  return answer;
}

test.describe("holes kept for a partner with no signal", () => {
  test("the partner is moved to another group and the scorer opens the card again: the holes reach the club, or the scorer is told they have not", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(300_000);
    const { where, facts } = await walk({ browser, baseURL }, testInfo, { tag: "moved-again", moved: true, openedAgain: true });
    expect(where, facts).not.toBe(NOBODY_TOLD);
  });

  test("the partner is moved to another group and the scorer plays on with the card open: the holes reach the club, or the scorer is told they have not", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(300_000);
    const { where, facts } = await walk({ browser, baseURL }, testInfo, { tag: "moved-open", moved: true, openedAgain: false });
    expect(where, facts).not.toBe(NOBODY_TOLD);
  });

  test("CONTROL: the partner stays in the group and the scorer opens the card again: the holes reach the club", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(300_000);
    const { where, facts } = await walk({ browser, baseURL }, testInfo, { tag: "stays-again", moved: false, openedAgain: true });
    expect(where, facts).toBe(CLUB_HAS_THEM);
  });

  test("CONTROL: the partner stays in the group and the scorer plays on with the card open: the holes reach the club", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(300_000);
    const { where, facts } = await walk({ browser, baseURL }, testInfo, { tag: "stays-open", moved: false, openedAgain: false });
    expect(where, facts).toBe(CLUB_HAS_THEM);
  });
});
