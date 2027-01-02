import { test, expect } from "./coverage";
import { withScoreEntry, type ScoreEntryDay } from "./console/scoreEntry";
import { prisma, makeClub, dropClub, makeEvent, addDays, dayIn } from "./rounds-fixture";

/**
 * A ROUND NOBODY HAS PLAYED IS ASKED BEFORE IT CLOSES, AND THE CARD THAT CLOSES A MATCH ROUND COUNTS MATCHES (B113, the Golf Pro's
 * ruling of 27 Nov 2026), pressed as the secretary does on Score entry, on a launched cup whose round is today:
 *
 *   - a tapped four-ball session with NO hole tapped: the press shows the question over its two answers ("Nobody has played a hole
 *     in … Close it anyway? …"); Cancel leaves the round open (after a reload too); the press again and Close Round 1 anyway closes
 *     it, and a reload reads it closed;
 *   - CONTROL: a session with one hole tapped closes on the first press, no question;
 *   - a session whose only match was CONCEDED (a forfeit is a result, `roundsWithResultsFrom`) closes on the first press;
 *   - a tapped four-ball with two matches, one won 3&2 and one not finished: the card reads "1 of 2 matches finished", its
 *     title and the text behind What closing does are the match words, and no "card" or "place" is said anywhere in it; closed, then
 *     a reload, it reads closed;
 *   - CONTROL: a four-ball MEDAL (a Stroke Play Round) keeps the stroke words;
 *   - a round with a hole played and a staked closest to the pin nobody has won: the question names the game and says every
 *     stake in it goes back; Cancel leaves it open; Close Round 1 anyway closes it (11 Dec 2026).
 *
 * WHAT THE SCREEN OFFERS FOR THESE FIXTURES (read in the source, never assumed): the card is drawn by `closingFor`
 * (`src/app/(app)/entry/page.tsx`) for staff once `roundUnderWay` holds: a launched event and a round whose day is today
 * (`src/lib/domain/round-under-way.ts`). Its state, its lines and its press are `checkCards`'s (`src/lib/domain/check-cards.ts`).
 *
 * Each club is `zz-rd-nobody-*`, with invented names and `@example.invalid` addresses, dropped afterwards. Service workers
 * blocked. Memory: one browser context and one page at a time, about 150 MB.
 */

const ZONE = "UTC";

interface Seed {
  type: string;
  matchKeptBy?: string;
  /** A cup (a match event) or a team medal. */
  cup?: boolean;
  /** One entry per match: the holes tapped so far (null = not played), or `forfeit` to record a concession. */
  matches: Array<{ holes?: Array<string | null>; forfeit?: boolean }>;
}

interface Built {
  day: ScoreEntryDay;
  stageId: string;
}

const blank = (): Array<string | null> => new Array(18).fill(null);

/** A launched cup with ONE four-ball round today, its matches as the seed names them. Two sides of two per match, from 8 entries. */
async function build(mark: string, s: Seed): Promise<Built> {
  await dropClub(mark);
  const club = await makeClub(mark, { timeZone: ZONE });
  const today = dayIn(ZONE);
  const made = await makeEvent(club, s.cup === false ? "Team Event" : "Cup", {
    status: "live",
    stages: [{ type: s.type, format: "Four-Ball", scoringBasis: "gross", playedOn: today }],
    players: 8,
    flights: 2,
    event: s.cup === false ? {} : { format: "match" },
  });
  const stage = made.stages[0];
  await prisma.stage.update({ where: { id: stage.id }, data: { description: "", matchKeptBy: s.matchKeptBy ?? "", lineupPublished: true } });
  const side = (name: string, members: string[], seed: number) =>
    prisma.team.create({ data: { eventId: made.event.id, stageId: stage.id, name, seed, members: { create: members.map((playerId, position) => ({ playerId, position })) } } });
  const carrier = await prisma.group.create({
    data: { eventId: made.event.id, name: "Four-Ball - session 1", position: 5, stageId: stage.id, isCarrier: true },
  });
  for (const [i, m] of s.matches.entries()) {
    const ps = made.players.slice(i * 4, i * 4 + 4);
    const blues = await side(`Zz Blues ${i + 1}`, [ps[0].id, ps[1].id], i * 2 + 1);
    const whites = await side(`Zz Whites ${i + 1}`, [ps[2].id, ps[3].id], i * 2 + 2);
    await prisma.match.create({
      data: {
        eventId: made.event.id, stageId: stage.id, groupId: carrier.id, round: 1, playerAId: "", playerBId: "", teamAId: blues.id, teamBId: whites.id,
        holes: JSON.stringify(m.holes ?? blank()), ...(m.forfeit ? { forfeitedBy: blues.id } : {}),
      },
    });
  }
  const day: ScoreEntryDay = {
    club, eventId: made.event.id, round1: stage.id, round2: stage.id,
    returned: [], missing: { id: made.players[3].id, name: made.players[3].name }, zone: ZONE, today, yesterday: addDays(today, -1),
  };
  return { day, stageId: stage.id };
}

const closedAt = async (stageId: string) => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { closedAt: true } })).closedAt;
const TAPPED_ONE_HOLE = (): Array<string | null> => ["A", ...new Array(17).fill(null)];
/** 3 up with 2 to play after 16 holes: won 3&2, so the match is over. */
const WON_3_AND_2 = (): Array<string | null> => [...new Array(3).fill("A"), ...new Array(13).fill("H"), null, null];
const UNFINISHED = (): Array<string | null> => [...new Array(4).fill("A"), ...new Array(14).fill(null)];
const NO_CARD_OR_PLACE = /\bcards?\b|\bplaces?\b/i;

test.describe("@redesign closing a tapped four-ball nobody has played", () => {
  const MARK = "zz-rd-nobody-empty";
  let built: Built;
  test.beforeAll(async () => {
    built = await build(MARK, { type: "Team Session", matchKeptBy: "holes", matches: [{}] });
  });
  test.afterAll(async () => {
    await dropClub(MARK);
  });

  test("the press asks first; Cancel leaves it open after a reload; Close Round 1 anyway closes it, kept after a reload", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    await withScoreEntry(browser, baseURL!, testInfo, built.day, async (screen, page) => {
      // The tapped view is the branch under test.
      await expect(page.getByText("Kept by tapping who won each hole")).toBeVisible();
      const section = await screen.openClose();
      await screen.expectOpen(section);
      // Its one match has not begun, so the card waits for it, and closing is the second press.
      await expect(screen.closePress(section)).toHaveText(/ without them$/);

      await screen.closePress(section).click();
      // The question, over its two answers, in the server's words; nothing has been closed.
      await expect(screen.question(section)).toContainText(/Nobody has played a hole in .+ yet\. Close it anyway\? If play was rained off, keep it open and change its day/);
      await expect(screen.closeAnyway(section)).toBeVisible();
      expect(await closedAt(built.stageId), "an unplayed round was closed without a word").toBeNull();

      await screen.cancel(section).click();
      await expect(screen.question(section)).toHaveCount(0);
      await screen.expectOpen(section);
      await screen.page.reload();
      await screen.page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      const again = await screen.openClose();
      await screen.expectOpen(again);
      expect(await closedAt(built.stageId), "Cancel closed the round").toBeNull();

      await screen.closePress(again).click();
      await expect(screen.question(again)).toBeVisible();
      await screen.closeAnyway(again).click();
      await screen.expectClosed(again);

      await screen.page.reload();
      await screen.page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      await screen.expectClosed(await screen.openClose());
      expect(await closedAt(built.stageId), "Close Round 1 anyway did not close the round in the database").not.toBeNull();
    });
  });
});

test.describe("@redesign closing a tapped four-ball that has been played, or conceded, is not asked", () => {
  const PLAYED = "zz-rd-nobody-played";
  const CONCEDED = "zz-rd-nobody-conceded";
  let played: Built;
  let conceded: Built;
  test.beforeAll(async () => {
    played = await build(PLAYED, { type: "Team Session", matchKeptBy: "holes", matches: [{ holes: TAPPED_ONE_HOLE() }] });
    conceded = await build(CONCEDED, { type: "Team Session", matchKeptBy: "holes", matches: [{ forfeit: true }] });
  });
  test.afterAll(async () => {
    await dropClub(PLAYED);
    await dropClub(CONCEDED);
  });

  test("CONTROL: with one hole tapped it closes on the first press, with no question", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await withScoreEntry(browser, baseURL!, testInfo, played.day, async (screen) => {
      const section = await screen.openClose();
      // `closeRound` holds it: closed by the one press, with no question on the screen.
      await screen.closeRound(section);
      await screen.page.reload();
      await screen.page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      await expect(screen.closeLine()).toContainText("is closed");
      expect(await closedAt(played.stageId)).not.toBeNull();
    });
  });

  test("a match conceded before play is a result: it closes on the first press, with no question", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await withScoreEntry(browser, baseURL!, testInfo, conceded.day, async (screen) => {
      const section = await screen.openClose();
      // `closeRound` holds it: closed by the one press, with no question on the screen.
      await screen.closeRound(section);
      await screen.page.reload();
      await screen.page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      await expect(screen.closeLine()).toContainText("is closed");
      expect(await closedAt(conceded.stageId)).not.toBeNull();
    });
  });
});

test.describe("@redesign closing a round with a staked side game nobody has won", () => {
  const MARK = "zz-rd-nobody-won";
  const PIN = "Zz Nearest on the 7th";
  let built: Built;
  test.beforeAll(async () => {
    // One hole tapped, so the round has been played and the side game is the only thing to ask about.
    built = await build(MARK, { type: "Team Session", matchKeptBy: "holes", matches: [{ holes: TAPPED_ONE_HOLE() }] });
    const field = await prisma.player.findMany({ where: { eventId: built.day.eventId }, orderBy: { seed: "asc" }, take: 4, select: { id: true } });
    const pin = await prisma.contest.create({
      data: { eventId: built.day.eventId, stageId: built.stageId, kind: "closest-pin", name: PIN, hole: 7, buyInCents: 500, createdBy: "zz" },
    });
    await prisma.contestEntry.createMany({ data: field.map((p) => ({ contestId: pin.id, playerId: p.id, confirmed: true })) });
  });
  test.afterAll(async () => {
    await dropClub(MARK);
  });

  test("the question names the game and says where the stakes go; Cancel leaves it open; Close Round 1 anyway closes it", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    await withScoreEntry(browser, baseURL!, testInfo, built.day, async (screen) => {
      const section = await screen.openClose();
      await screen.closePress(section).click();
      await expect(screen.question(section)).toContainText(`Nobody is named as the winner of ${PIN}, so every stake in it goes back.`);
      await expect(screen.question(section)).toContainText("You can still name a winner afterwards.");
      expect(await closedAt(built.stageId), "the round was closed and its stakes settled without a word").toBeNull();

      await screen.cancel(section).click();
      await expect(screen.question(section)).toHaveCount(0);
      expect(await closedAt(built.stageId), "Cancel closed the round").toBeNull();

      await screen.closePress(section).click();
      await expect(screen.question(section)).toBeVisible();
      await screen.closeAnyway(section).click();
      await screen.expectClosed(section);
      await screen.page.reload();
      await screen.page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      await expect(screen.closeLine()).toContainText("is closed");
      expect(await closedAt(built.stageId), "Close Round 1 anyway did not close the round in the database").not.toBeNull();
    });
  });
});

test.describe("@redesign a match round's close section counts matches", () => {
  const CUP = "zz-rd-nobody-matches";
  const MEDAL = "zz-rd-nobody-medal";
  let cup: Built;
  let medal: Built;
  test.beforeAll(async () => {
    cup = await build(CUP, { type: "Team Session", matchKeptBy: "holes", matches: [{ holes: WON_3_AND_2() }, { holes: UNFINISHED() }] });
    // A four-ball MEDAL: a team event's Stroke Play Round, two sides of two. Nothing is pressed on it; only its words are read.
    medal = await build(MEDAL, { type: "Stroke Play Round", cup: false, matches: [] });
    const entries = await prisma.player.findMany({ where: { eventId: medal.day.eventId }, orderBy: { seed: "asc" }, select: { id: true } });
    for (const [i, name] of ["Zz Blues", "Zz Whites"].entries()) {
      await prisma.team.create({
        data: {
          eventId: medal.day.eventId, stageId: medal.stageId, name, seed: i + 1,
          members: { create: entries.slice(i * 2, i * 2 + 2).map((p, position) => ({ playerId: p.id, position })) },
        },
      });
    }
  });
  test.afterAll(async () => {
    await dropClub(CUP);
    await dropClub(MEDAL);
  });

  test("1 of 2 matches finished, the match words in the card and behind What closing does, no card or place; it reads closed after a reload", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    await withScoreEntry(browser, baseURL!, testInfo, cup.day, async (screen) => {
      const section = await screen.openClose();
      await expect(screen.closeLine()).toHaveText("1 of 2 matches finished.");
      await expect(section.getByRole("heading", { name: "Check matches & close" })).toBeVisible();
      await expect(screen.missingLine(section, "Not finished"), "only the match still out is listed").toHaveCount(1);
      await section.getByText("What closing does", { exact: true }).click();
      await expect(section.getByText("A match that isn't finished keeps the holes it has, and the committee decides it.")).toBeVisible();
      // Nothing in the whole card, its state, its lines, its foot and its window, says card or place.
      await expect(section).not.toContainText(NO_CARD_OR_PLACE);

      // 1 of 2 matches finished, and a tapped hole on both: played, so no question.
      await screen.closeRound(section);
      await screen.page.reload();
      await screen.page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      const again = await screen.openClose();
      await screen.expectClosed(again);
      await expect(again).not.toContainText(NO_CARD_OR_PLACE);
      expect(await closedAt(cup.stageId)).not.toBeNull();
    });
  });

  test("CONTROL: a four-ball medal keeps the stroke words (the pattern above can fail)", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await withScoreEntry(browser, baseURL!, testInfo, medal.day, async (screen) => {
      const section = await screen.openClose();
      await expect(section.getByRole("heading", { name: "Check cards & close" })).toBeVisible();
      await section.getByText("What closing does", { exact: true }).click();
      await expect(section.getByText("Anybody without a complete card for it is then shown without a place")).toBeVisible();
      await expect(section).not.toContainText("matches are over");
      await expect(screen.closeLine()).not.toContainText("matches finished");
    });
  });
});
