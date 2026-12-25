import { createHmac } from "node:crypto";
import { test, expect } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { signedInNow } from "../scripts/session-cookie.mjs";

/**
 * CLEARING A SCRAMBLE ROUND, AS THE ORGANIZER WOULD (N4, GPL ruling 11 Dec 2026).
 *
 * A team round has its own Score entry screen, and it had no Clear scores; behind it, `clearRoundScores` never touched
 * a side's card. So a scramble entered wrongly could not be cleared, and the press, where it could be made, said
 * "Cleared" while every side's score stayed. Walked as the secretary, the journey "score on the course":
 *
 *   Score entry, the scramble round  → Clear scores
 *   Clear the whole round             → the confirm says "This clears 3 side cards as well as 0 player cards", and that
 *                                       the league play-off result goes while the committee's decision stays
 *   Yes, after somebody else changed a side's card → "Some scores here were saved or changed after this page was opened",
 *                                       every side card kept
 *   Open this page again              → the page loads at the same round with the changed score on it, and only then does
 *                                       a second press clear it (19 Dec 2026)
 *   Yes — clear every score in Round 1 → "Cleared 3 cards and 1 play-off result.", 1 committee decision kept; no side
 *                                       card left in the round, the frozen handicaps released, the sides and members
 *                                       still there
 *   a round marked finished           → refused beside the button: "Round 2 is marked finished. Unmark it on Rounds
 *                                       first, then clear it."; its side cards are kept
 *
 * Each step is read back from the rows, not only from the screen. Its own club and event, marked `zz-clear-side-cards-e2e`
 * and removed after. No stubbed request. Memory: one signed-in page, about 150 MB.
 */

test.describe.configure({ mode: "serial" });

const prisma = new PrismaClient();
const MARK = "zz-clear-side-cards-e2e";
const ids = { org: "", event: "", scramble: "", finished: "", user: "" };
const secret = process.env.AUTH_SECRET ?? "dev-secret";
const sign = (v: string) => `${v}.${createHmac("sha256", secret).update(v).digest("base64url")}`;
let organizerCookie = "";
const FULL = JSON.stringify(new Array(18).fill(4));

test.beforeAll(async () => {
  const org = await prisma.organization.create({ data: { name: `${MARK} society`, kind: "society" } });
  ids.org = org.id;
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${MARK} Scramble Day`,
      status: "live",
      // The rounds opened by a committee correction: clearing scores asks the rounds' lock. Stored as `openCorrection`
      // stores it, with six hours to run (a spec never crosses the club's midnight on it).
      correctionScope: "rounds",
      correctionReason: "zz spec: clearing a wrongly entered scramble",
      correctionBy: "Zz Organizer",
      correctionUntil: new Date(Date.now() + 6 * 60 * 60 * 1000),
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${MARK}-${Date.now()}`,
      customPars: JSON.stringify(new Array(18).fill(4)),
      customYards: JSON.stringify(new Array(18).fill(380)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  ids.event = event.id;
  ids.scramble = (
    await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Stroke Play Round", format: "Scramble", description: "Scramble", scoringBasis: "gross", holes: 18 } })
  ).id;
  ids.finished = (
    await prisma.stage.create({
      data: { eventId: event.id, position: 1, type: "Stroke Play Round", format: "Scramble", description: "Second scramble", scoringBasis: "gross", holes: 18, closedAt: new Date() },
    })
  ).id;
  const flight = await prisma.group.create({ data: { eventId: event.id, name: "Group A", position: 0 } });
  let seed = 0;
  for (const [s, members] of [["Zz Albatrosses", ["Zz Ada", "Zz Ben"]], ["Zz Birdies", ["Zz Cy", "Zz Di"]], ["Zz Condors", ["Zz Ed", "Zz Flo"]]] as const) {
    const people = [];
    for (const name of members) {
      seed += 1;
      people.push(
        await prisma.player.create({ data: { eventId: event.id, groupId: flight.id, name, email: `${MARK}-${seed}@example.invalid`, status: "confirmed", seed, handicap: 12.4 } }),
      );
    }
    // The same pairs in both rounds, each round its own sides, each side's one card returned.
    for (const stageId of [ids.scramble, ids.finished]) {
      const side = await prisma.team.create({ data: { eventId: event.id, stageId, name: s, seed } });
      await prisma.teamMember.createMany({ data: people.map((p, position) => ({ teamId: side.id, playerId: p.id, position })) });
      await prisma.teamScorecard.create({ data: { eventId: event.id, stageId, teamId: side.id, playerId: "", matchId: "", strokes: FULL } });
    }
  }
  // The scramble froze its handicaps at its first card, as a save would have.
  const players = await prisma.player.findMany({ where: { eventId: event.id }, select: { id: true } });
  await prisma.roundHandicap.createMany({ data: players.map((p) => ({ eventId: event.id, stageId: ids.scramble, playerId: p.id, frozen: 12, frozenExact: 12.4, frozenAt: new Date() })) });
  // The scramble was a week of a league whose scoring has been switched off since, so its sides still play for a club: only such a
  // tournament can hold a play-off hole. Two meetings of it: one level, settled by that hole; one the committee overturned.
  await prisma.team.updateMany({ where: { eventId: event.id, stageId: ids.scramble }, data: { clubGroupId: flight.id } });
  await prisma.leaguePlayoffHole.createMany({
    data: [
      { eventId: event.id, stageId: ids.scramble, clubLowId: `${MARK}-a`, clubHighId: `${MARK}-b`, winnerId: `${MARK}-a`, decidedBy: "Zz Organizer" },
      { eventId: event.id, stageId: ids.scramble, clubLowId: `${MARK}-c`, clubHighId: `${MARK}-d`, winnerId: `${MARK}-d`, overrode: true, note: "zz: an ineligible side", decidedBy: "Zz Organizer" },
    ],
  });
  const organizer = await prisma.user.create({ data: { email: `${MARK}-organizer@example.invalid`, name: "Zz Organizer", password: "x:unusable" } });
  await prisma.account.create({ data: { eventId: event.id, email: organizer.email, name: "Zz Organizer", role: "admin" } });
  ids.user = organizer.id;
  organizerCookie = sign(signedInNow(organizer.id));
});

test.afterAll(async () => {
  try {
    if (ids.event) await prisma.event.deleteMany({ where: { id: ids.event } });
    if (ids.user) await prisma.user.deleteMany({ where: { id: ids.user } });
    if (ids.org) await prisma.organization.deleteMany({ where: { id: ids.org } });
  } finally {
    await prisma.$disconnect();
  }
});

const sideCards = (stageId: string) => prisma.teamScorecard.count({ where: { eventId: ids.event, stageId } });

test("the organizer clears a scramble round's side cards from its Score entry, and a finished round is refused in words", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "organizer");
  await page.context().addCookies([
    { name: "ng_session", value: organizerCookie, url: baseURL! },
    { name: "ng_active_event", value: sign(ids.event), url: baseURL! },
  ]);

  await test.step("the whole scramble round is cleared: its side cards, and its frozen handicaps", async () => {
    expect(await sideCards(ids.scramble), "the fixture holds no side card").toBe(3);
    await page.goto(`/entry?round=${ids.scramble}&bust=${Date.now()}`);
    await page.getByRole("button", { name: "Clear scores", exact: true }).click();
    await page.getByRole("button", { name: "Clear the whole round" }).click();
    // Said before the press: the side cards go, and the handicaps are taken again.
    await expect(page.getByText("This clears 3 side cards as well as 0 player cards.", { exact: false })).toBeVisible({ timeout: 20_000 });
    // And what the round decided: the play-off result goes, the committee's decision stays.
    await expect(
      page.getByText("This also removes 1 play-off result, settled on these scores. 1 committee decision is kept: the league result the committee overturned stays as decided."),
    ).toBeVisible();

    // Somebody else puts one side's card right after this page was drawn: the clear takes nothing it did not show.
    const corrected = JSON.stringify([3, ...new Array(17).fill(4)]);
    const one = await prisma.teamScorecard.findFirstOrThrow({ where: { eventId: ids.event, stageId: ids.scramble }, select: { id: true, teamId: true } });
    const side = await prisma.team.findUniqueOrThrow({ where: { id: one.teamId }, select: { name: true } });
    const firstHole = page.getByLabel(`${side.name}, hole 1, par 4`, { exact: true });
    // A phone opens on Hole by hole; every box is on the Full card. Pressed until the page is awake enough to draw it.
    const cardSays = (score: string, why: string) =>
      expect(async () => {
        await page.getByRole("button", { name: "Full card", exact: true }).click({ timeout: 5_000 });
        await expect(firstHole, why).toHaveValue(score, { timeout: 2_000 });
      }).toPass({ timeout: 30_000 });
    await cardSays("4", "the page does not draw the side's card beside Clear scores");
    await prisma.teamScorecard.update({ where: { id: one.id }, data: { strokes: corrected } });
    await page.getByRole("button", { name: "Yes — clear every score in Round 1" }).click();
    const changed = page.getByText("Some scores here were saved or changed after this page was opened, so nothing was cleared. Open this page again, look at the scores, then clear them.");
    await expect(changed).toBeVisible({ timeout: 20_000 });
    expect(await sideCards(ids.scramble), "a score the page never showed was cleared").toBe(3);
    expect((await prisma.teamScorecard.findUniqueOrThrow({ where: { id: one.id } })).strokes).toBe(corrected);

    // The way on that the refusal names, pressed: the page loads again at this round, the corrected score is on it BEFORE
    // anything can be cleared, and the clear is asked again from the start.
    await page.getByRole("button", { name: "Open this page again", exact: true }).click();
    await expect(changed, "the page was not loaded again").toHaveCount(0, { timeout: 20_000 });
    await cardSays("3", "the page opened again does not show the corrected score");
    expect(new URL(page.url()).searchParams.get("round")).toBe(ids.scramble);
    expect(await sideCards(ids.scramble)).toBe(3);
    await page.getByRole("button", { name: "Clear scores", exact: true }).click();
    await page.getByRole("button", { name: "Clear the whole round" }).click();
    await page.getByRole("button", { name: "Yes — clear every score in Round 1" }).click();
    await expect(
      page.getByText("Cleared 3 cards and 1 play-off result. 1 committee decision kept: the league result the committee overturned stays as decided."),
    ).toBeVisible({ timeout: 20_000 });
    expect(await prisma.leaguePlayoffHole.findMany({ where: { eventId: ids.event }, select: { overrode: true, note: true } })).toEqual([{ overrode: true, note: "zz: an ineligible side" }]);
    await expect.poll(() => sideCards(ids.scramble), { message: "side cards outlived the clear" }).toBe(0);
    expect(await prisma.roundHandicap.count({ where: { eventId: ids.event, stageId: ids.scramble, frozen: { not: null } } }), "the freeze was not released").toBe(0);
    // The draw stays: three sides of two.
    const sides = await prisma.team.findMany({ where: { eventId: ids.event, stageId: ids.scramble }, select: { _count: { select: { members: true } } } });
    expect(sides.map((s) => s._count.members)).toEqual([2, 2, 2]);
  });

  await test.step("a round marked finished is refused beside the button, and keeps its side cards", async () => {
    await page.goto(`/entry?round=${ids.finished}&bust=${Date.now()}`);
    await page.getByRole("button", { name: "Clear scores", exact: true }).click();
    await page.getByRole("button", { name: "Clear the whole round" }).click();
    await page.getByRole("button", { name: "Yes — clear every score in Round 2" }).click();
    const refused = page.getByText("Round 2 is marked finished. Unmark it on Rounds first, then clear it.");
    await expect(refused).toBeVisible({ timeout: 20_000 });
    await expect(refused, "the refusal is not on screen where the press was").toBeInViewport();
    expect(await sideCards(ids.finished), "a finished round's side cards were cleared").toBe(3);
  });

  expect(errors, errors.join("\n")).toEqual([]);
});
