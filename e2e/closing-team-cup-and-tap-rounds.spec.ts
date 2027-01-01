import { test, expect } from "./coverage";
import type { Locator } from "@playwright/test";
import { withScoreEntry, type ScoreEntryDay, type ScoreEntryPage } from "./console/scoreEntry";
import { prisma, makeClub, dropClub, makeEvent, addDays, dayIn } from "./rounds-fixture";

/**
 * CLOSING A ROUND ON THE REDESIGNED SCORE ENTRY, IN THE THREE STAFF BRANCHES THE INDIVIDUAL ROUND IS NOT (B107, from the QA
 * gate on R12). The card that closes a round is drawn in every staff branch of the screen (an individual card, a team round,
 * a cup session, a match kept by tapping) and only the individual branch had a press-then-reload spec
 * (`closing-a-round-where-the-cards-are.spec.ts`, `a-lapsed-club-cannot-close-a-round.spec.ts`). A branch that left the
 * section out would leave its round closable nowhere, so each branch is pressed here as the secretary would, and seen again
 * on a fresh load:
 *
 *   - a TEAM EVENT round (a four-ball medal): one line per SIDE that owes a card (Golf's ruling 8, 1 Jan 2027), closed without it,
 *     and it reads closed after a reload;
 *   - a CUP SESSION kept on stroke cards: over a match in dispute no close is offered, only the way to settle it; once the dispute
 *     is settled the round closes, kept after a reload;
 *   - a MATCH KEPT BY TAPPING: a four-ball session the same way (the dispute first), and a singles session, whose rounds no close
 *     has a place in (match points), draws only the scoring window: no close is offered, Keep it open is pressed and kept after a
 *     reload.
 *
 * "Settled" is set up in the database (the ruling itself is another screen's spec); the close is the press under test.
 * Each of these has one hole tapped or one side card in: a round nobody has played is ASKED about before it closes (B113, `closing-a-round-nobody-has-played.spec.ts`).
 * Each club is `zz-rd-close-*`, with invented names and `@example.invalid` addresses, dropped afterwards. Service workers
 * blocked. Memory: one browser context and one page at a time, about 150 MB.
 */

const ZONE = "UTC";

interface Seed {
  type: string;
  format: string;
  description?: string;
  matchKeptBy?: string;
  /** "sides": two sides of two with one match between them; "singles": one match between two players; "none": no match. */
  matches: "sides" | "singles" | "none";
  disputed?: boolean;
  /** A play-by date of yesterday, so the scoring window reads Closed by the date. */
  windowShut?: boolean;
  cup?: boolean;
  /** One hole tapped (or one card in) so the round has a RESULT: a round nobody has played is ASKED about before it closes (B113). */
  played?: boolean;
}

interface Built {
  day: ScoreEntryDay;
  stageId: string;
  matchId: string;
}

/** A launched event with ONE round, in the branch the seed names; the round's day is today at the club. */
async function build(mark: string, s: Seed): Promise<Built> {
  await dropClub(mark);
  const club = await makeClub(mark, { timeZone: ZONE });
  const today = dayIn(ZONE);
  const playedOn = s.windowShut ? addDays(today, -1) : today;
  const made = await makeEvent(club, s.cup ? "Cup" : "Team Event", {
    status: "live",
    stages: [{ type: s.type, format: s.format, scoringBasis: "gross", playedOn, deadline: s.windowShut ? playedOn : "" }],
    players: 4,
    flights: 2,
    event: s.cup ? { format: "match" } : {},
  });
  const stage = made.stages[0];
  await prisma.stage.update({
    where: { id: stage.id },
    data: { description: s.description ?? "", matchKeptBy: s.matchKeptBy ?? "", lineupPublished: true },
  });
  const [p0, p1, p2, p3] = made.players;
  let matchId = "";
  if (s.matches === "sides" || s.type === "Stroke Play Round") {
    const side = (name: string, flight: string, members: string[], seed: number) =>
      prisma.team.create({
        data: { eventId: made.event.id, stageId: stage.id, name, seed, members: { create: members.map((playerId, position) => ({ playerId, position })) } },
      });
    const sa = await side("Zz Rd Blues", made.flights[0].id, [p0.id, p1.id], 1);
    const sb = await side("Zz Rd Whites", made.flights[1].id, [p2.id, p3.id], 2);
    // A side's card with scores on it is the medal's RESULT (`roundsWithResultsFrom`); a round with none is asked about before it closes (B113).
    // In a four-ball each of the two keeps his own ball, so the side's card is back when both of theirs are full.
    if (s.played && s.matches === "none") {
      for (const p of [p0, p1]) await prisma.teamScorecard.create({ data: { eventId: made.event.id, stageId: stage.id, teamId: sa.id, playerId: p.id, strokes: JSON.stringify(new Array(18).fill(4)) } });
    }
    if (s.matches === "sides") {
      const carrier = await prisma.group.create({ data: { eventId: made.event.id, name: "Four-Ball - session 1", position: 5, stageId: stage.id, isCarrier: true } });
      matchId = (
        await prisma.match.create({
          data: {
            eventId: made.event.id, stageId: stage.id, groupId: carrier.id, round: 1, playerAId: "", playerBId: "", teamAId: sa.id, teamBId: sb.id,
            holes: JSON.stringify(s.played ? ["A", ...new Array(17).fill(null)] : new Array(18).fill(null)), ...(s.disputed ? { scoreStatus: "disputed" } : {}),
          },
        })
      ).id;
    }
  }
  if (s.matches === "singles") {
    const carrier = await prisma.group.create({ data: { eventId: made.event.id, name: "Singles - session 1", position: 5, stageId: stage.id, isCarrier: true } });
    matchId = (
      await prisma.match.create({
        data: {
          eventId: made.event.id, stageId: stage.id, groupId: carrier.id, round: 1, playerAId: p0.id, playerBId: p2.id, teamAId: "", teamBId: "",
          holes: JSON.stringify(new Array(18).fill(null)), ...(s.disputed ? { scoreStatus: "disputed" } : {}),
        },
      })
    ).id;
  }
  const day: ScoreEntryDay = {
    club, eventId: made.event.id, round1: stage.id, round2: stage.id,
    returned: [], missing: { id: p3.id, name: p3.name }, zone: ZONE, today, yesterday: addDays(today, -1),
  };
  return { day, stageId: stage.id, matchId };
}

const closedAt = async (stageId: string) => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { closedAt: true } })).closedAt;

/** A match waits on a ruling: it is the line that is marked, the one press opens it, and nothing on the card closes the round. */
async function settleFirst(screen: ScoreEntryPage, section: Locator): Promise<void> {
  await expect(section.locator('[data-check-line="disputed"]')).toHaveCount(1);
  await expect(screen.closeLine()).toContainText("1 result is disputed.");
  await expect(section.locator("[data-dock]").getByRole("button", { name: /^Open .+ v .+/ })).toBeVisible();
  await expect(screen.closePress(section), "a round with a disputed match offers a close").toHaveCount(0);
}

/** A round no close has a place in: the card is headed for its window and has no state and no close, and the window, opened, reads Closed. */
async function windowAlone(screen: ScoreEntryPage, section: Locator): Promise<void> {
  await expect(section.getByRole("heading", { name: "Scoring window" })).toBeVisible();
  await expect(screen.closeLine()).toHaveCount(0);
  await expect(screen.closePress(section), "a round nobody closes offers a close").toHaveCount(0);
  await screen.openWindow(section);
  await expect(section).toContainText("Closed — the deadline has passed");
}


test.describe("@redesign closing a team event round on Score entry", () => {
  const MARK = "zz-rd-close-team";
  let built: Built;
  test.beforeAll(async () => {
    built = await build(MARK, { type: "Stroke Play Round", format: "Four-Ball", matches: "none", played: true });
  });
  test.afterAll(async () => {
    await dropClub(MARK);
  });

  test("the side with no card is named, the four-ball round is closed without it, and it reads closed after a reload", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await withScoreEntry(browser, baseURL!, testInfo, built.day, async (screen, page) => {
      // The control: this is the strokes screen, not the tapped view.
      await expect(page.getByText("Kept by tapping who won each hole")).toHaveCount(0);
      const section = await screen.openClose();
      // One side, one card: the Whites returned none, so theirs is the one line, and no player of either side has one of his own.
      await expect(screen.closeLine()).toHaveText("1 of 2 cards returned. 1 to come.");
      await expect(section.locator("[data-check-line]")).toHaveCount(1);
      await expect(screen.missingLine(section, "Zz Rd Whites")).toContainText("No card yet");
      expect(await closedAt(built.stageId)).toBeNull();

      // Asked once, by the side's own name, with what the missing card costs it.
      await screen.closePress(section).click();
      await expect(screen.question(section)).toContainText("Zz Rd Whites has no card for Round 1, so that side will have no place in it.");
      expect(await closedAt(built.stageId), "the first press closed the round before its question was answered").toBeNull();
      await screen.closeAnyway(section).click();
      await screen.expectClosed(section);

      await screen.page.reload();
      await screen.page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      const again = await screen.openClose();
      await screen.expectClosed(again);
      await expect(again.locator("[data-check-line]")).toHaveCount(0);
      expect(await closedAt(built.stageId), "the round was not closed in the database").not.toBeNull();
    });
  });
});

test.describe("@redesign closing a cup session on Score entry", () => {
  const MARK = "zz-rd-close-cup";
  let built: Built;
  test.beforeAll(async () => {
    built = await build(MARK, { type: "Team Session", format: "Four-Ball", description: "Saturday four-balls", matchKeptBy: "cards", matches: "sides", disputed: true, cup: true, played: true });
  });
  test.afterAll(async () => {
    await dropClub(MARK);
  });

  test("over a disputed match no close is offered, only the way to settle it, and once settled the round closes, kept after a reload", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    await withScoreEntry(browser, baseURL!, testInfo, built.day, async (screen, page) => {
      // The control: a cup session kept on stroke cards is not the tapped view.
      await expect(page.getByText("Kept by tapping who won each hole")).toHaveCount(0);
      const section = await screen.openClose();
      await settleFirst(screen, section);
      expect(await closedAt(built.stageId), "a disputed round was closed").toBeNull();

      // The committee settles it (set up in the database: the ruling is another screen's spec), and the same press now closes.
      await prisma.match.update({ where: { id: built.matchId }, data: { scoreStatus: "confirmed" } });
      await screen.page.reload();
      await screen.page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      const open = await screen.openClose();
      await screen.closeRound(open);

      await screen.page.reload();
      await screen.page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      await screen.expectClosed(await screen.openClose());
      expect(await closedAt(built.stageId), "the cup session was not closed in the database").not.toBeNull();
    });
  });
});

test.describe("@redesign closing a match kept by tapping on Score entry", () => {
  const FOUR = "zz-rd-close-tapfour";
  const ONE = "zz-rd-close-tapone";
  let four: Built;
  let one: Built;
  test.beforeAll(async () => {
    four = await build(FOUR, { type: "Team Session", format: "Four-Ball", description: "Sunday four-balls", matchKeptBy: "holes", matches: "sides", disputed: true, cup: true, played: true });
    one = await build(ONE, { type: "Team Session", format: "Match Play", description: "Sunday singles", matches: "singles", windowShut: true, cup: true });
  });
  test.afterAll(async () => {
    await dropClub(FOUR);
    await dropClub(ONE);
  });

  test("a tapped four-ball offers no close while a match is disputed, then closes, and reads closed after a reload", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    await withScoreEntry(browser, baseURL!, testInfo, four.day, async (screen, page) => {
      // The tap view is the branch under test: it is the one that says who keeps the match.
      await expect(page.getByText("Kept by tapping who won each hole")).toBeVisible();
      const section = await screen.openClose();
      await settleFirst(screen, section);
      expect(await closedAt(four.stageId), "a disputed tapped round was closed").toBeNull();

      await prisma.match.update({ where: { id: four.matchId }, data: { scoreStatus: "confirmed" } });
      await screen.page.reload();
      await screen.page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      const open = await screen.openClose();
      await screen.closeRound(open);

      await screen.page.reload();
      await screen.page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      await screen.expectClosed(await screen.openClose());
      expect(await closedAt(four.stageId)).not.toBeNull();
    });
  });

  test("a tapped singles session has no close, and Keep it open on its scoring window is kept after a reload", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await withScoreEntry(browser, baseURL!, testInfo, one.day, async (screen, page) => {
      await expect(page.getByText("Kept by tapping who won each hole")).toBeVisible();
      const section = await screen.openClose();
      // Match points: there is no place for closing to take, so the card is the window alone, and says so.
      await windowAlone(screen, section);
      await section.getByRole("button", { name: "Keep it open" }).click();
      // The label is drawn at once from the press (RoundDeadlineControl sets its own state first), so the screen cannot say the
      // save is kept: the stored override can. `false` is "extended past the date" (setStageDeadlineOverride, tournament.ts).
      await expect
        .poll(async () => (await prisma.stage.findUniqueOrThrow({ where: { id: one.stageId }, select: { deadlineOverride: true } })).deadlineOverride, {
          message: "Keep it open was not stored before the reload",
          timeout: 20_000,
        })
        .toBe(false);

      await screen.page.reload();
      await screen.page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      const again = await screen.openClose();
      await screen.openWindow(again);
      await expect(again).toContainText("Extended past the deadline");
      // B132: a tapped match round has no cards, so the window waits for its last match (windowWords).
      await expect(again).toContainText("once the last match is finished");
      await expect(again).not.toContainText("last card is in");
      await expect(again.getByRole("button", { name: "Keep it open" })).toBeDisabled();
      expect(await closedAt(one.stageId), "the window press closed the round").toBeNull();
    });
  });
});

test.describe("@redesign a knockout round's scoring window on Score entry (B138)", () => {
  const MARK = "zz-rd-close-ko";
  let day: ScoreEntryDay;
  let stageId: string;
  test.beforeAll(async () => {
    await dropClub(MARK);
    const club = await makeClub(MARK, { timeZone: ZONE });
    const today = dayIn(ZONE);
    const yesterday = addDays(today, -1);
    // A launched knockout whose only round is today's, with a play-by date that has already gone by.
    const made = await makeEvent(club, "Club Knockout", {
      status: "live",
      stages: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross", playedOn: today, deadline: yesterday }],
      players: 4,
      event: { shape: "knockout", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single" },
    });
    stageId = made.stages[0].id;
    day = {
      club, eventId: made.event.id, round1: stageId, round2: stageId,
      returned: [], missing: { id: made.players[3].id, name: made.players[3].name }, zone: ZONE, today, yesterday,
    };
  });
  test.afterAll(async () => {
    await dropClub(MARK);
  });

  test("Keep it open on a knockout round says it waits for its last match, never a card", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await withScoreEntry(browser, baseURL!, testInfo, day, async (screen) => {
      const section = await screen.openClose();
      // A bracket is never closed here: the card is the scoring window alone, and the date has passed.
      await windowAlone(screen, section);
      await section.getByRole("button", { name: "Keep it open" }).click();
      await expect
        .poll(async () => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { deadlineOverride: true } })).deadlineOverride, {
          message: "Keep it open was not stored before the reload",
          timeout: 20_000,
        })
        .toBe(false);

      await screen.page.reload();
      await screen.page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      const again = await screen.openClose();
      await screen.openWindow(again);
      await expect(again).toContainText("Extended past the deadline");
      // B132: windowWords("match"), the words isKnockoutRound gives a bracket; never the stroke round's "last card is in".
      await expect(again).toContainText("once the last match is finished");
      await expect(again).not.toContainText("last card is in");
      await expect(again.getByRole("button", { name: "Keep it open" })).toBeDisabled();
      expect(await closedAt(stageId), "the window press closed the round").toBeNull();
    });
  });
});
