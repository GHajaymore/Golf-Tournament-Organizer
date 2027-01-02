import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { seedScoreEntryDay, dropScoreEntryDay, withScoreEntry, finishPlay, ScoreEntryPage, type ScoreEntryDay } from "./console/scoreEntry";
import { ResultsPage } from "./console/results";
import { homeJobSays } from "./console/home";
import { phoneFoot } from "./console/menu";
import { live } from "./live";
import { consoleUrl } from "../src/lib/console-url";
import { prisma, makeClub, dropClub, makeEvent, signIn, addDays, dayIn, CARD_PARS } from "./rounds-fixture";
import { expectButtonInsideTheEdge, LONG_NAMES } from "./overflow";

/**
 * @redesign: CLOSING A ROUND WHERE THE CARDS ARE (R12). On the redesigned Score entry the card under the scores lists the cards
 * still to come (a player with none opens in place, with Enter his card and Withdrew), closes the round and holds the scoring window.
 * Every press here writes and is then seen after a RELOAD, on a fresh load of the same screen:
 *
 *   - Round 1 is closed with a player's card missing, the question naming who and what it costs, and the round reads closed afterwards;
 *   - with no signal at the yes nothing is closed, and the same yes closes it afterwards;
 *   - the press that closes the round, and the page's last control, stand whole between the bar and the foot at every size, and
 *     on a phone turned on its side;
 *   - Withdrew (asked twice) takes the player off the list, kept after a reload; and a player withdrawn at another desk while this
 *     one lists him is waited for no longer, with no press offered for him;
 *   - the scoring window: a play-by date of yesterday AT THE CLUB reads Closed whatever the server's own day is, and Keep it open
 *     is kept.
 *
 * THE WINDOW IS A CLUB DAY, so the club is in Pacific/Auckland (the zone furthest from the server's), its days are asked of
 * that zone (`dayIn`), and no spec here reads the machine's own day. The fixture says who returned a card and who did not
 * (`returned`, `missing`), approved so closing does not stop to ask. Service workers blocked (a save spec's rule). Memory: one
 * browser context and one page at a time, about 150 MB; the row of the other desk holds a second page while that desk presses.
 */
const MARK = "zz-rd-closing";
const ZONE = "Pacific/Auckland";

/** A locator's box, or null where nothing is drawn for it: `boundingBox` waits for an element that is not in the page at all. */
async function boxOf(part: Locator): Promise<{ x: number; y: number; width: number; height: number } | null> {
  return (await part.count()) > 0 ? await part.first().boundingBox() : null;
}

/**
 * WHAT IS WRONG WITH WHERE A CONTROL STANDS, IN WORDS, or "": whole between the bar at the top of a phone and the foot of the screen
 * (the phone's tabs where the frame draws them, the screen's own lower edge where it does not), and inside both sides. Every figure is
 * a `boundingBox`, measured from outside the page: nothing is read in the page's own world. One pixel is let off, for a layout in fractions.
 */
async function standsBadly(page: Page, control: Locator): Promise<string> {
  const box = await boxOf(control);
  if (!box) return "it is not drawn";
  const screen = page.viewportSize()!;
  const [bar, tabs] = [await boxOf(page.locator(".sp-top")), await boxOf(phoneFoot(page))];
  const top = bar ? Math.max(0, bar.y + bar.height) : 0;
  const foot = tabs ? Math.min(tabs.y, screen.height) : screen.height;
  const wrong: string[] = [];
  if (box.x < -1) wrong.push(`${Math.round(-box.x)}px of it is off the left of the screen`);
  if (box.x + box.width > screen.width + 1) wrong.push(`${Math.round(box.x + box.width - screen.width)}px of it is off the right of the screen`);
  if (box.y < top - 1) wrong.push(`${Math.round(top - box.y)}px of it is above the screen or under the bar at its top`);
  if (box.y + box.height > foot + 1) wrong.push(`${Math.round(box.y + box.height - foot)}px of it is under the foot of the screen`);
  return wrong.join("; ");
}

/** The last thing on the page a person can press or type in, as it is drawn: a fold nobody opened holds none. */
const lastControl = (page: Page): Locator =>
  page.locator("main").locator("a[href]:visible, button:visible, summary:visible, input:visible, select:visible, textarea:visible").last();

/**
 * THE PRESS THAT CLOSES THE ROUND STANDS WHOLE, AND SO DOES THE PAGE'S LAST CONTROL (QA 79.9, 1 Jan 2027), at the size the screen is now.
 * The press is brought up as an address's anchor brings it and measured against the foot, then pressed for nothing (`trial`) at its middle
 * and near its four corners, which fails where anything stands over the place a finger would touch. Then the page is taken to its end, and
 * the last control is measured against the foot.
 */
async function pressAndLastControlStandWhole(screen: ScoreEntryPage, page: Page, where: string): Promise<void> {
  const section = await screen.openClose();
  const press = screen.closePress(section);
  // The card's foot is the one Dock that stands in the page and not at its edge.
  await page.evaluate(() => document.querySelector("#close-round")!.scrollIntoView({ block: "end" }));
  await expect.poll(() => standsBadly(page, press), { message: `${where}: the press that closes the round is cut off or under the frame`, timeout: 10_000 }).toBe("");
  const box = (await press.boundingBox())!;
  for (const [x, y] of [[0.5, 0.5], [0.05, 0.15], [0.95, 0.15], [0.05, 0.85], [0.95, 0.85]]) {
    await press.click({ trial: true, position: { x: box.width * x, y: box.height * y }, timeout: 10_000 });
  }
  // The page at its end: further than any page is long, which a browser takes as "the end".
  await page.evaluate(() => window.scrollTo(0, 10_000_000));
  const last = lastControl(page);
  await expect(last, `${where}: the page has no control to end on`).toBeVisible();
  await expect.poll(() => standsBadly(page, last), { message: `${where}: with the page at its end, its last control is cut off or under the foot`, timeout: 10_000 }).toBe("");
}

/** The sides of a round played in sides, and the holes each has in: two cards back, one begun, one not there. */
const SIDES = [
  { name: "Zz Heron", holes: 18 },
  { name: "Zz Plover", holes: 18 },
  { name: "Zz Wren", holes: 14 },
  { name: "Zz Curlew", holes: 0 },
] as const;

/**
 * A LAUNCHED GROSS MEDAL OF ONE ROUND PLAYED IN SIDES, today at a club in UTC: eight invented players in four pairs. Four-Ball: each
 * partner plays a ball and files it, and the short side is one partner's fourteen holes. Foursomes: one ball, one card for the side.
 */
async function seedSidesDay(mark: string, format: "Four-Ball" | "Foursomes"): Promise<{ day: ScoreEntryDay; players: string[] }> {
  const zone = "UTC";
  const club = await makeClub(mark, { timeZone: zone });
  const today = dayIn(zone);
  const made = await makeEvent(club, `${format} Medal`, { status: "live", stages: [{ format, scoringBasis: "gross", playedOn: today }], players: 8 });
  const eventId = made.event.id;
  const stageId = made.stages[0].id;
  const card = (holes: number) => JSON.stringify(CARD_PARS.map((par, h) => (h < holes ? par : null)));
  for (const [s, side] of SIDES.entries()) {
    const pair = made.players.slice(s * 2, s * 2 + 2);
    const team = await prisma.team.create({
      data: { eventId, stageId, name: side.name, seed: s + 1, members: { create: pair.map((p, position) => ({ playerId: p.id, position })) } },
    });
    if (side.holes === 0) continue;
    const owners = format === "Foursomes" ? [""] : side.holes === 18 ? pair.map((p) => p.id) : [pair[0].id];
    for (const playerId of owners) await prisma.teamScorecard.create({ data: { eventId, stageId, teamId: team.id, playerId, strokes: card(side.holes) } });
  }
  const last = made.players[7];
  return {
    day: { club, eventId, round1: stageId, round2: stageId, returned: [], missing: { id: last.id, name: last.name }, zone, today, yesterday: addDays(today, -1) },
    players: made.players.map((p) => p.name),
  };
}

/**
 * A LAUNCHED GROSS MEDAL OF TWO ROUNDS WITH A CUT TO THE TOP TWO AND TIES AFTER ROUND 1, at a club in UTC. Five invented players off
 * scratch, so gross and net are one figure; each returned an approved Round 1 card of level par but for the 1st, where player k took k over.
 * Par is 71, so the totals are 71, 72, 73, 74 and 75: no two alike, and the lowest two are the first two players.
 */
async function seedCutDay(mark: string): Promise<{ club: Awaited<ReturnType<typeof makeClub>>; eventId: string; round1: string; round2: string; through: string[] }> {
  const zone = "UTC";
  const club = await makeClub(mark, { timeZone: zone });
  const today = dayIn(zone);
  const made = await makeEvent(club, "Scratch Medal", {
    status: "live",
    stages: [{ scoringBasis: "gross", playedOn: today }, { scoringBasis: "gross", playedOn: addDays(today, 1) }],
    players: 5,
  });
  const eventId = made.event.id;
  const [round1, round2] = made.stages;
  await prisma.stage.update({ where: { id: round2.id }, data: { cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 2 } });
  await prisma.player.updateMany({ where: { eventId }, data: { handicap: 0 } });
  for (const [k, p] of made.players.entries()) {
    await prisma.scorecard.create({
      data: { eventId, stageId: round1.id, playerId: p.id, strokes: JSON.stringify(CARD_PARS.map((par, h) => (h === 0 ? par + k : par))), status: "approved", approvedBy: "zz", approvedAt: new Date() },
    });
  }
  return { club, eventId, round1: round1.id, round2: round2.id, through: made.players.slice(0, 2).map((p) => p.id) };
}

test.describe("@redesign closing a round where the cards are", () => {
  test.describe.configure({ mode: "serial" });
  // The browser is in the club's zone too, as E2E_TZ puts it: the window is a club day, whatever day the machine is on.
  test.use({ timezoneId: ZONE });
  let day: ScoreEntryDay;
  test.beforeEach(async () => {
    day = await seedScoreEntryDay(MARK, ZONE);
  });
  test.afterAll(async () => {
    await dropScoreEntryDay(MARK);
  });

  test("the round is closed with a card missing, and reads closed after a reload", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await withScoreEntry(browser, baseURL!, testInfo, day, async (screen, page) => {
      const section = await screen.openClose();
      // The fixture's missing player is listed with the board's own answer, and the players who returned a card are not.
      await expect(screen.closeLine()).toHaveText("3 of 4 cards returned. 1 to come.");
      await expect(screen.missingLine(section, day.missing.name)).toContainText("No card yet");
      for (const p of day.returned) await expect(screen.missingLine(section, p.name)).toHaveCount(0);

      await screen.closePress(section).click();
      await expect(screen.question(section)).toHaveText(`${day.missing.name} has no card for Round 1, so that player will have no place in it. Close Round 1 anyway?`);
      await screen.closeAnyway(section).click();
      await screen.expectClosed(section);

      await page.reload();
      await page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      await expect(screen.closeLine()).toContainText("Round 1 is closed");
      const again = await screen.openClose();
      await screen.expectClosed(again);
      await expect(screen.missingLine(again, day.missing.name)).toHaveCount(0);
    });
  });

  test("no signal at the yes: nothing is closed and it says so, the question stays, and the same yes closes it when the signal is back", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await withScoreEntry(browser, baseURL!, testInfo, day, async (screen, page) => {
      const closedAt = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: day.round1 }, select: { closedAt: true } })).closedAt;
      const section = await screen.openClose();
      await screen.closePress(section).click();
      await expect(screen.question(section)).toContainText("Close Round 1 anyway?");

      await page.context().setOffline(true);
      await screen.closeAnyway(section).click();
      await expect(section).toContainText("Not closed yet, because there is no signal. Press it again when the signal is back.", { timeout: 20_000 });
      await expect(screen.question(section), "the question went with the signal").toBeVisible();
      await expect(screen.reopenPress(section), "the card says the round is closed").toHaveCount(0);
      expect(await closedAt(), "the round was closed with no signal").toBeNull();

      await page.context().setOffline(false);
      await screen.closeAnyway(section).click();
      await screen.expectClosed(section);
      expect(await closedAt(), "the round reads closed and is not stored closed").not.toBeNull();
      await expect(section).not.toContainText("Not closed yet");
    });
  });

  test("the press that closes the round stands whole on the screen, with nothing over it", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    // Each project is one of the sizes asked for: 320 wide, 393 wide, and a desk. The phone is then turned on its side.
    await withScoreEntry(browser, baseURL!, testInfo, day, async (screen, page) => {
      const upright = page.viewportSize()!;
      await pressAndLastControlStandWhole(screen, page, `${upright.width} wide`);
      if (testInfo.project.name !== "phone") return;
      await page.setViewportSize({ width: upright.height, height: upright.width });
      await pressAndLastControlStandWhole(screen, page, "the phone on its side");
    });
  });

  test("a player withdrawn at another desk while the card lists him is not waited for, and no press is offered for him", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    await withScoreEntry(browser, baseURL!, testInfo, day, async (screen, page) => {
      const name = day.missing.name;
      const statusNow = async () => (await prisma.player.findUnique({ where: { id: day.missing.id }, select: { status: true } }))?.status ?? "removed";
      // Her desk: his line is open in place, with what may be done about a card that is not back.
      const line = screen.missingLine(await screen.openClose(), name);
      await line.getByRole("button", { name }).click();
      await expect(line.getByRole("button", { name: `Enter ${name}’s card` })).toBeVisible();

      // Another desk of the same club, on the same card: Withdrew, and its yes.
      const other = await page.context().newPage();
      try {
        const desk = new ScoreEntryPage(other);
        await desk.open(day.round1);
        const theirs = desk.missingLine(await desk.openClose(), name);
        await theirs.getByRole("button", { name }).click();
        await theirs.getByRole("button", { name: "Withdrew", exact: true }).click();
        await theirs.getByRole("button", { name: `Yes, ${name} withdrew` }).click();
        await expect.poll(statusNow, { message: "the other desk's withdrawal was not stored", timeout: 20_000 }).not.toBe("confirmed");
      } finally {
        await other.close();
      }

      // Her desk, loaded again: the round waits for the three who are in the field, and nothing is drawn for him.
      await page.reload();
      await page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      const again = await screen.openClose();
      await expect(screen.closeLine(), "the round still waits for a player who withdrew").toHaveText("3 of 3 cards returned.");
      await expect(screen.missingLine(again, name), "a line is drawn for a player who withdrew").toHaveCount(0);
      await expect(again.getByRole("button", { name: `Enter ${name}’s card` }), "his card is offered").toHaveCount(0);
      await expect(again.getByRole("button", { name: /withdrew/i }), "Withdrew is offered with nobody to withdraw").toHaveCount(0);
      await expect(again).not.toContainText(name);
      const press = screen.closePress(again);
      await expect(press, "the close still speaks of somebody to come").toHaveText("Close Round 1");
      await expect(press, "every card is back and Close Round 1 is not the filled press").toHaveClass(/c-primary/);

      // And the close asks nothing about him: one press, and the round is closed.
      await press.click();
      await screen.expectClosed(again);
      expect((await prisma.stage.findUniqueOrThrow({ where: { id: day.round1 }, select: { closedAt: true } })).closedAt, "the round reads closed and is not stored closed").not.toBeNull();
    });
  });

  test("Withdrew asks twice, takes the player off the list, and is kept after a reload", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await withScoreEntry(browser, baseURL!, testInfo, day, async (screen, page) => {
      const section = await screen.openClose();
      const line = screen.missingLine(section, day.missing.name);
      // The line opens in place, with what may be done about a card that is not back.
      await line.getByRole("button", { name: day.missing.name }).click();
      await expect(line.getByRole("button", { name: `Enter ${day.missing.name}’s card` })).toBeVisible();
      await line.getByRole("button", { name: "Withdrew", exact: true }).click();
      // The first press only arms it: the line is still there, with the other half of the pair.
      await expect(line).toBeVisible();
      await line.getByRole("button", { name: `Yes, ${day.missing.name} withdrew` }).click();
      await expect(screen.missingLine(section, day.missing.name)).toHaveCount(0);

      await page.reload();
      await page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      const again = await screen.openClose();
      await expect(screen.closeLine()).toHaveText("3 of 3 cards returned.");
      await expect(screen.closePress(again), "every card is back and Close Round 1 is not the filled press").toHaveClass(/c-primary/);
      await expect(again).not.toContainText(day.missing.name);
    });
  });

  test("a play-by date of yesterday at the club reads Closed, and Keep it open is kept after a reload", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await withScoreEntry(browser, baseURL!, testInfo, day, async (screen, page) => {
      const section = await screen.openClose();
      await screen.openWindow(section);
      // The fixture's own words: Round 1's play-by date is yesterday in the club's zone, so the window is shut by the date.
      await expect(section).toContainText("Closed — the deadline has passed");
      await section.getByRole("button", { name: "Keep it open" }).click();
      // The label is drawn at once from the press (RoundDeadlineControl sets its own state first), so the screen cannot say the
      // save is kept: the stored override can. `false` is "extended past the date" (setStageDeadlineOverride, tournament.ts).
      await expect
        .poll(async () => (await prisma.stage.findUniqueOrThrow({ where: { id: day.round1 }, select: { deadlineOverride: true } })).deadlineOverride, {
          message: "Keep it open was not stored before the reload",
          timeout: 20_000,
        })
        .toBe(false);

      await page.reload();
      await page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      const again = await screen.openClose();
      await screen.openWindow(again);
      await expect(again).toContainText("Extended past the deadline");
      await expect(again.getByRole("button", { name: "Keep it open" })).toBeDisabled();
    });
  });

  test("with play over, Results offers the one verb, the press completes it, and Results reads final after a reload", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    await finishPlay(day);
    await withScoreEntry(browser, baseURL!, testInfo, day, async (_screen, page) => {
      const results = new ResultsPage(page);
      await results.open();
      await expect(results.releaseCard()).toHaveAttribute("data-release-results", "ready");
      // The verb is the machine's own label, the one the button on Home carries: the Dock's on the new Home, the status card's on today's.
      await results.releaseVerb().click();
      await page.waitForURL(/\/dashboard/);
      await (await results.finalPressOnHome()).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Make results final" }).click();
      await expect.poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id: day.eventId }, select: { status: true } })).status, { timeout: 30_000 }).toBe("completed");

      await results.open();
      await page.reload();
      await expect(results.releaseCard()).toHaveAttribute("data-release-results", "final");
      await expect(results.releaseCard()).toContainText("The results are final");
    });
  });
});

/**
 * @redesign: A ROUND OF SIDES, AND A ROUND THAT FEEDS A CUT, CLOSED WHERE THE CARDS ARE (QA 79.10 point 5 and 79.13 point 5, 1 Jan 2027).
 * Each is pressed as the secretary presses it and seen again on a fresh load, on its own club, dropped in its `finally`.
 *
 *   SIDES   One card for a side (Rules 22.1 and 23.2b), so four sides owe four cards: two are back, one has fourteen holes and one has
 *           none. The card counts sides, lists the two by the side's name and never by a partner's, offers Withdrew for neither (nobody
 *           withdraws a side), and the one question says what closing costs each: a side with no card has no place, and a side short of
 *           holes has no total, because in stroke play a side's score is every hole holed out (Rules 3.3c and 23.2a).
 *   THE CUT The lowest total ranks first (Rule 3.3). The cut is to the top two and ties, the five totals are 71 to 75 with no two alike,
 *           so exactly two go through and three miss. Home's cut card says so and sends her to Score entry; the card there counts five
 *           of five and its filled press closes the round and makes the cut, and Round 2 then holds a card for those two and nobody else.
 */
test.describe("@redesign closing a round of sides, and a round that feeds a cut", () => {
  for (const [format, mark] of [["Four-Ball", "zz-rd-sides-fourball"], ["Foursomes", "zz-rd-sides-foursomes"]] as const) {
    test(`a ${format} round is closed over a side with no card and a side short of holes: each is named as a side, and it reads closed after a reload`, async ({ browser, baseURL }, testInfo) => {
      test.setTimeout(150_000);
      try {
        const { day, players } = await seedSidesDay(mark, format);
        await withScoreEntry(browser, baseURL!, testInfo, day, async (screen, page) => {
          const section = await screen.openClose();
          await expect(screen.closeLine()).toHaveText("2 of 4 cards returned. 2 to come.");
          await expect(section.locator("[data-check-line]"), "the card does not list the two sides still to come").toHaveCount(2);
          await expect(screen.missingLine(section, "Zz Curlew")).toContainText("No card yet");
          await expect(screen.missingLine(section, "Zz Wren")).toContainText("14 holes in");
          // Nobody signs a side's card, and nobody withdraws a side.
          await expect(screen.missingLine(section, "Zz Wren"), "a side's card is said to wait for a signature").not.toContainText("signed");
          await expect(section.getByRole("button", { name: "Withdrew", exact: true }), "Withdrew is offered for a side").toHaveCount(0);
          for (const back of ["Zz Heron", "Zz Plover"]) await expect(screen.missingLine(section, back), `${back}'s card is back and is listed`).toHaveCount(0);
          for (const name of players) await expect(section, `${name} is named, and the card is the side's`).not.toContainText(name);

          const press = screen.closePress(section);
          await expect(press).toHaveText("Close Round 1 without them");
          await press.click();
          const asks = screen.question(section);
          await expect(asks).toContainText("Zz Curlew has no card for Round 1, so that side will have no place in it.");
          await expect(asks).toContainText("Zz Wren has 14 holes in, so that side has no total for Round 1.");
          await expect(asks).toContainText("Close Round 1 anyway?");
          for (const name of players) await expect(asks, `the question names ${name}, and the card is the side's`).not.toContainText(name);
          // The yes takes nothing for a moment after the question is drawn: she reads it first, and so does this.
          const yes = screen.closeAnyway(section);
          await expect(yes, "the yes never took a press").not.toHaveAttribute("aria-disabled", "true");
          await yes.click();
          await screen.expectClosed(section);
          expect((await prisma.stage.findUniqueOrThrow({ where: { id: day.round1 }, select: { closedAt: true } })).closedAt, "the round reads closed and is not stored closed").not.toBeNull();

          await page.reload();
          await page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
          await expect(screen.closeLine()).toContainText("Round 1 is closed");
          const again = await screen.openClose();
          await screen.expectClosed(again);
          await expect(again.locator("[data-check-line]"), "a closed round still lists a side to come").toHaveCount(0);
        });
      } finally {
        await dropClub(mark);
      }
    });
  }

  test("a round that feeds a cut is closed from the cut's own door: the count is right, it reads closed after a reload, and the cut is made", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const mark = "zz-rd-cut-door";
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    try {
      const cut = await seedCutDay(mark);
      const round2 = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: cut.round2 }, select: { cutMadeAt: true } })).cutMadeAt;
      const inRound2 = async () => (await prisma.scorecard.findMany({ where: { stageId: cut.round2 }, select: { playerId: true } })).map((c) => c.playerId).sort();
      await signIn(context, baseURL!, cut.club, cut.eventId);
      const page = await context.newPage();

      // Home: the cut's card says who goes through, and its press is the door to where the round is closed.
      await page.goto(consoleUrl("/dashboard", "build"));
      await expect(homeJobSays(page)).toBeVisible({ timeout: 30_000 });
      const card = page.locator("main").getByRole("region", { name: "The cut is ready" });
      await expect(card, "the cut's card does not count two through and three out").toContainText("2 players go through to Round 2, 3 miss the cut");
      const door = card.getByRole("link", { name: /Close Round 1 on Score entry/ });
      await expect(door).toHaveAttribute("href", new RegExp(`^/entry\\?.*round=${cut.round1}`));
      expect(await round2(), "the cut was made before anybody closed the round").toBeNull();
      await live(door, "the cut card's press");
      await door.click();

      // Score entry, at that round: five of five, and the filled press says what it does.
      await page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      expect(new URL(page.url()).searchParams.get("round"), "the door opened another round").toBe(cut.round1);
      const screen = new ScoreEntryPage(page);
      const section = await screen.openClose();
      await expect(screen.closeLine()).toHaveText("5 of 5 cards returned.");
      const press = screen.closePress(section);
      await expect(press).toHaveText("Close Round 1 and make the cut");
      await expect(press, "with every card back, the close is not the filled press").toHaveClass(/c-primary/);
      await press.click();
      await screen.expectClosed(section);
      // The cut is made by the close, on the two lowest totals: each holds a Round 2 card, and the three who missed hold none.
      await expect.poll(inRound2, { message: "Round 2's cards are not those of the two who made the cut", timeout: 30_000 }).toEqual([...cut.through].sort());
      expect(await round2(), "the round is closed and its cut is not marked made").not.toBeNull();

      await page.reload();
      await page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      await expect(screen.closeLine()).toContainText("Round 1 is closed");
      await screen.expectClosed(await screen.openClose());

      // Home again, on a fresh load: no cut is left to approve.
      await page.goto(consoleUrl("/dashboard", "build"));
      await expect(homeJobSays(page)).toBeVisible({ timeout: 30_000 });
      await expect(page.locator("main").getByRole("region", { name: "The cut is ready" }), "Home still offers a cut that is made").toHaveCount(0);
    } finally {
      await context.close();
      await dropClub(mark);
    }
  });
});

/**
 * "YES, <PLAYER> WITHDREW" ON A SCREEN 320 WIDE (QA, 23 Dec 2026): the second press of a `ConfirmButton`, which no sweep of buttons
 * sees, because the name is handed to it as a prop. The words round the name leave room for about 20 letters of it. Armed,
 * measured, and not pressed: nobody is withdrawn. Its own club (`zz-rd-withdrew-wide`), dropped in the `finally`.
 */
test("the second press that withdraws a player with a long name stays on a screen 320 wide", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "small-phone", "one width is the question: 320");
  test.setTimeout(120_000);
  const mark = "zz-rd-withdrew-wide";
  const day = await seedScoreEntryDay(mark, ZONE);
  try {
    const name = LONG_NAMES[0];
    await prisma.player.update({ where: { id: day.missing.id }, data: { name } });
    await withScoreEntry(
      browser,
      baseURL!,
      testInfo,
      day,
      async (screen, page) => {
        const line = screen.missingLine(await screen.openClose(), name);
        await line.getByRole("button", { name }).click();
        const first = line.getByRole("button", { name: "Withdrew", exact: true });
        await first.click();
        await expect(line.getByRole("button", { name: `Yes, ${name} withdrew` }), "the first press did not ask").toBeVisible();
        await expect(line.getByRole("button", { name: "Keep", exact: true })).toBeVisible();
        await expectButtonInsideTheEdge(page, `Yes, ${name} withdrew`, "Score entry, closing a round with a card missing");
      },
      { width: 320, height: 568 },
    );
  } finally {
    await dropScoreEntryDay(mark);
  }
});
