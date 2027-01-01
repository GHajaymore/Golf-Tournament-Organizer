import { createHmac } from "node:crypto";
import { test, expect } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { signedInNow } from "../scripts/session-cookie.mjs";
import { completeControl } from "./end-early";
import { live } from "./live";
import { overflowing } from "./overflow";
import * as rf from "./rounds-fixture";
import { seedScoreEntryDay, dropScoreEntryDay, withScoreEntry, type ScoreEntryDay } from "./console/scoreEntry";

/**
 * COMPLETING ASKS ABOUT A ROUND NOBODY HAS PLAYED (2026-10-31), as the organizer meets it.
 *
 * A two-round outing, Round 1 on the cards and Round 2 untouched, on a new club's free plan.
 * Until this day one confirm closed Round 2 as not played. Now, on the dashboard:
 *
 *   - ending it — "End this event early…" under the status card's More while Round 2 is still to be
 *     played (the PM, 10 Nov: never a Complete button while golf remains) — asks the panel's question
 *     FIRST, naming Round 2;
 *   - Keep playing leaves the tournament live and Round 2 open, in the database;
 *   - the box's Make results final is followed by the free plan's keeping notice (one topic per dialog),
 *     and only the same words there complete it — Round 2 closed as not played.
 *
 * Marked zz-, one club per screen size, deleted afterwards. WHAT IT CANNOT SEE: a paid club,
 * where the first yes completes at once (the action's three cases are held against real rows
 * by `completing-asks-about-unplayed-rounds.audit.test.ts`). A box left open while something else
 * comes up is the last of the three tests on the dashboard, below.
 */

const prisma = new PrismaClient();
const sign = (v: string) => `${v}.${createHmac("sha256", process.env.AUTH_SECRET ?? "dev-secret").update(v).digest("base64url")}`;
const PARS = new Array(18).fill(4);
/** The free plan's box, by its terms: both boxes ask in the same words and have the same button. */
const KEEPING_NOTICE = "deleted for good";

test("completing with a round nobody has played asks first, and only the answer completes it", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const size = testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase();
  const email = `zz-unplayed-${size}@example.invalid`;
  const ids = { user: "", org: "", event: "", round2: "" };
  const errors: string[] = [];
  const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] } });
  const now = async () => {
    const ev = await prisma.event.findUniqueOrThrow({ where: { id: ids.event } });
    const r2 = await prisma.stage.findUniqueOrThrow({ where: { id: ids.round2 } });
    return { status: ev.status, round2Closed: r2.closedAt !== null };
  };
  try {
    await prisma.user.deleteMany({ where: { email } });
    await prisma.organization.deleteMany({ where: { name: `zz-unplayed club ${size}` } });
    const user = await prisma.user.create({ data: { email, name: "Zz Unplayed Organizer", password: "x:unusable" } });
    ids.user = user.id;
    const org = await prisma.organization.create({
      data: {
        name: `zz-unplayed club ${size}`, kind: "club", timeZone: "Europe/London", locale: "en-GB",
        // On the free plan's terms, so completing is followed by its keeping notice.
        subscription: { create: { plan: "free", status: "active", planTermsApply: true } },
        members: { create: { userId: user.id, role: "owner" } },
      },
    });
    ids.org = org.id;
    const event = await prisma.event.create({
      data: {
        organizationId: org.id, name: `zz-unplayed outing ${size}`, dates: "Two days", course: "Home", city: "", address: "", regDeadline: "",
        status: "live", shareToken: `zz-unplayed-${size}-${Date.now()}`,
        customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      },
    });
    ids.event = event.id;
    const rounds: string[] = [];
    for (const position of [0, 1]) {
      const st = await prisma.stage.create({ data: { eventId: event.id, position, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18, scoringBasis: "gross" } });
      rounds.push(st.id);
    }
    ids.round2 = rounds[1];
    const wren = await prisma.player.create({ data: { eventId: event.id, name: "Wren Halloway", email: `zz-unplayed-wren-${size}@example.invalid`, seed: 1, status: "confirmed" } });
    // Round 1's card is IN (certified and approved): the dashboard's button offers no Complete while a
    // round's cards are still coming in (the panel and the PM, 9–10 Nov), and keeps it, quietly, once they are.
    await prisma.scorecard.create({
      data: { eventId: event.id, stageId: rounds[0], playerId: wren.id, strokes: JSON.stringify(PARS), status: "approved", certifiedBy: "zz", certifiedAt: new Date(), approvedBy: "zz", approvedAt: new Date() },
    });
    await prisma.account.create({ data: { eventId: event.id, email, name: "Zz Unplayed Organizer", role: "admin" } });
    await ctx.addCookies([
      { name: "ng_session", value: sign(signedInNow(user.id)), url: baseURL! },
      { name: "ng_active_event", value: sign(event.id), url: baseURL! },
    ]);

    const page = await ctx.newPage();
    watchPageErrors(page, errors);
    await page.goto(`/dashboard?bust=${Date.now()}`);
    const complete = await completeControl(page);
    await expect(complete, "ending the event early is not offered").toBeEnabled({ timeout: 30_000 });

    // The question, first, in the panel's words.
    await complete.scrollIntoViewIfNeeded();
    await complete.click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await expect(dialog).toContainText("Round 2 has no scores. Completing will close it as not played, and results will be decided on the rounds played.");
    await expect(dialog, "the keeping notice came with the question, not after it").not.toContainText(KEEPING_NOTICE);

    // Keep playing: nothing changes.
    await dialog.getByRole("button", { name: "Keep playing" }).click();
    await expect(dialog).toHaveCount(0);
    expect(await now(), "Keep playing changed the tournament").toEqual({ status: "live", round2Closed: false });

    // The yes: then the free plan's notice, told from the question by its own words, and only its button completes.
    await complete.click();
    await expect(dialog).toContainText("Round 2 has no scores.");
    await dialog.getByRole("button", { name: /^(Make results final|Complete anyway|Complete it)$/ }).click();
    const keep = page.getByRole("alertdialog").filter({ hasText: KEEPING_NOTICE });
    await expect(keep.getByRole("button", { name: /^(Make results final|Complete anyway|Complete it)$/ }), "the free plan's notice did not follow").toBeVisible({ timeout: 15_000 });
    expect(await now(), "the yes completed it before the free plan's notice was answered").toEqual({ status: "live", round2Closed: false });
    await keep.getByRole("button", { name: /^(Make results final|Complete anyway|Complete it)$/ }).click();
    await expect.poll(now, { timeout: 20_000, message: "the yes to the notice did not complete the tournament" }).toEqual({ status: "completed", round2Closed: true });
    expect(errors).toEqual([]);
  } finally {
    await ctx.close().catch(() => {});
    if (ids.org) await prisma.organization.deleteMany({ where: { id: ids.org } });
    if (ids.event) await prisma.event.deleteMany({ where: { id: ids.event } });
    if (ids.user) await prisma.user.deleteMany({ where: { id: ids.user } });
    await prisma.$disconnect();
  }
});

/** A Stableford at a course with pars and no stroke index, both cards in and approved, and the round closed. */
async function noIndexDay(club: rf.Club, name: string) {
  const links = await rf.prisma.course.create({
    data: { organizationId: club.orgId, name: `${club.mark} links`, city: "", pars: JSON.stringify(rf.CARD_PARS), yards: "[]", strokeIndex: JSON.stringify(rf.CARD_PARS.map(() => 0)), source: "imported" },
  });
  const { event, stages, players } = await rf.makeEvent(club, name, {
    status: "live",
    stages: [{ format: "Stableford" }],
    players: 2,
    event: { courseId: links.id, course: links.name, customPars: "", customStrokeIndex: "" },
  });
  const stageId = stages[0].id;
  await rf.prisma.eventCourse.create({ data: { eventId: event.id, courseId: links.id } });
  for (const p of players) await rf.returnCard(event.id, stageId, p.id);
  await rf.prisma.scorecard.updateMany({ where: { stageId }, data: { status: "approved" } });
  await rf.prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
  /** Net skins on the round, with money in them from both players. */
  const netSkins = () =>
    rf.prisma.skinsPot.create({
      data: { eventId: event.id, stageId, net: true, scope: "full", buyInCents: 500, entrants: { create: players.map((p) => ({ playerId: p.id, confirmed: true })) } },
    });
  const status = async () => (await rf.prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { status: true } })).status;
  return { event, links, netSkins, status };
}

/**
 * AND ABOUT A ROUND THAT CANNOT BE WORKED OUT (golf ruling, 24 Dec 2026): a Stableford at a course with pars and no stroke index, every
 * card in and the round closed. The same box names the round, the course and the way to a result, and says the stakes in net skins go
 * back; Keep playing leaves it live; the yes completes it, and the leaderboard keeps the words and places nobody. Read at 320
 * wide, where the box is longest. What the yes leaves behind on every other screen is held on real rows by
 * `completing-while-a-board-waits.audit.test.ts`.
 */
test("completing with a round that cannot be worked out asks first, and the yes gives nobody a place", async ({ page, context, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "small-phone", "the box is longest at 320 wide");
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  const mark = "zz-unplayed-no-index";
  const club = await rf.makeClub(mark);
  try {
    const { event, links, netSkins, status } = await noIndexDay(club, "Autumn Stableford");
    await netSkins();
    await rf.signIn(context, baseURL!, club, event.id);

    await page.goto(`/dashboard?bust=${Date.now()}`);
    const complete = await completeControl(page);
    await live(complete, "Make results final");
    await complete.click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog, "the box does not say why there is no result").toContainText(
      `Round 1's points can't be worked out: ${links.name} has no stroke index on its card. Completing now gives nobody a place. The scores entered are kept. Stakes in net skins go back to whoever put them in. To have a result, add the stroke index in the course library on Event details first.`,
      { timeout: 20_000 },
    );
    expect(await overflowing(page), "the box runs past the edge at 320 wide").toEqual([]);
    await dialog.getByRole("button", { name: "Keep playing" }).click();
    await expect(dialog).toHaveCount(0);
    expect(await status(), "Keep playing changed the tournament").toBe("live");

    await complete.click();
    await dialog.getByRole("button", { name: /^(Make results final|Complete anyway|Complete it)$/ }).click();
    await expect.poll(status, { timeout: 20_000, message: "the yes did not complete it" }).toBe("completed");
    await page.goto(`/leaderboard?bust=${Date.now()}`);
    await expect(page.locator("[data-board-waits]"), "the completed board does not say why it is empty").toHaveText(
      `Round 1's points can't be worked out: ${links.name} has no stroke index on its card. The scores entered are kept.`,
      { timeout: 30_000 },
    );
    await expect(page.locator("table.table"), "somebody is placed beside the words").toHaveCount(0);
  } finally {
    await rf.dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * THE FREE PLAN'S BOX CARRIES THE QUESTION THAT WAS ANSWERED (24 Dec 2026). On that plan the yes waits behind a second box, and money may
 * go into net skins while she reads it. Its yes then completed on a yes to the first question, and nobody was told that the stakes
 * go back. Now it is asked again with the new question, nothing is written, and the yes to that one completes. With the words lost on the
 * way to the second box, no yes ever completes and she goes round for ever.
 */
test("on the free plan, a yes to one question does not answer another that came up behind the second box", async ({ page, context, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "small-phone", "one screen size: the words travel the same way on every one");
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  const mark = "zz-unplayed-free-yes";
  const club = await rf.makeClub(mark, { plan: "free", planTermsApply: true });
  try {
    const { event, links, netSkins, status } = await noIndexDay(club, "Winter Stableford");
    const why = `Round 1's points can't be worked out: ${links.name} has no stroke index on its card. Completing now gives nobody a place. The scores entered are kept.`;
    const stakes = "Stakes in net skins go back to whoever put them in.";
    await rf.signIn(context, baseURL!, club, event.id);

    await page.goto(`/dashboard?bust=${Date.now()}`);
    const complete = await completeControl(page);
    await live(complete, "Make results final");
    await complete.click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText(why, { timeout: 20_000 });
    await expect(dialog, "STAGING: the pot is asked about before there is one").not.toContainText(stakes);
    await dialog.getByRole("button", { name: /^(Make results final|Complete anyway|Complete it)$/ }).click();
    const completeIt = dialog.filter({ hasText: KEEPING_NOTICE }).getByRole("button", { name: /^(Make results final|Complete anyway|Complete it)$/ });
    await expect(completeIt, "the free plan's notice did not follow").toBeVisible({ timeout: 15_000 });

    // Behind the second box, money goes into net skins on the round.
    await netSkins();
    await completeIt.click();
    await expect(dialog, "the new question is not asked").toContainText(`${why} ${stakes}`, { timeout: 20_000 });
    expect(await status(), "COMPLETED on a yes to something else").toBe("live");

    await dialog.getByRole("button", { name: /^(Make results final|Complete anyway|Complete it)$/ }).click();
    await completeIt.click();
    await expect.poll(status, { timeout: 20_000, message: "the yes to the new question did not complete it" }).toBe("completed");
  } finally {
    await rf.dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * @redesign: CLOSING ASKS FIRST, ON THE REDESIGNED SCORE ENTRY (R12). The question the dashboard asks about a round nobody played
 * is asked of a CARD nobody has signed off when the round is closed from the section under the cards, and is answered where it is
 * asked: Keep it open leaves the round open (after a RELOAD too), Close anyway closes it (and a reload reads it closed). The
 * fixture's three returned cards are left unapproved on purpose (`cardStatus`), so the question is the one under test.
 * Service workers blocked. Memory: one context, one page, about 150 MB.
 */
test.describe("@redesign closing a round asks about a card nobody has approved, on Score entry", () => {
  const REDESIGN_MARK = "zz-rd-asks";
  let day: ScoreEntryDay;
  test.beforeAll(async () => {
    day = await seedScoreEntryDay(REDESIGN_MARK, "UTC", { windowShut: false, cardStatus: "entered" });
  });
  test.afterAll(async () => {
    await dropScoreEntryDay(REDESIGN_MARK);
  });

  test("Keep it open leaves the round open, and Close anyway closes it, each seen after a reload", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    await withScoreEntry(browser, baseURL!, testInfo, day, async (screen, page) => {
      const section = await screen.openClose();
      await screen.finishedTick(section).click();
      // The question, first, in the machine's words, beside the tick; nothing is closed yet.
      await expect(section).toContainText("Close Round 1 anyway?");
      await expect(section.getByRole("button", { name: "Close anyway" })).toBeVisible();
      const ask = section.getByRole("group", { name: "Close the round anyway?" });
      await ask.getByRole("button", { name: "Keep it open" }).click();
      await expect(section.getByRole("button", { name: "Close anyway" })).toHaveCount(0);

      await page.reload();
      await page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      await expect(screen.closeLine()).not.toContainText("is closed");
      const again = await screen.openClose();
      await expect(screen.finishedTick(again)).not.toBeChecked();

      // Now the other answer.
      await screen.finishedTick(again).click();
      await again.getByRole("button", { name: "Close anyway" }).click();
      await expect(screen.finishedTick(again)).toBeChecked();

      await page.reload();
      await page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      await expect(screen.closeLine()).toContainText("Round 1 is closed");
    });
  });
});
