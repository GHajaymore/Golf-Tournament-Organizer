import { savedBeforeReload } from "./save-settled";
import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { openCorrectionFor } from "./committee-correction";
import {
  prisma,
  makeClub,
  dropClub,
  makeEvent,
  signIn,
  signInWith,
  memberSession,
  gotoStages,
  openRound,
  centre,
  saidBeside,
  pick,
} from "./rounds-fixture";
import { RoundsScreen } from "./console/rounds";
import { TeeTimesPage } from "./console/teeTimes";
import { openDisclosure, openScreen } from "./console";
import { ScoreEntryPage } from "./console/scoreEntry";
import { live } from "./live";
import { pressRadio } from "./press-radio";

/**
 * THE MATCHES A COMMITTEE MAKES DURING A TOURNAMENT, made as the secretary
 * makes them on Rounds & formats and the Bracket — and the one each refuses.
 *
 * `generateNextRound`, `createThirdPlaceMatch`, `createSingleMatch` and
 * `rejectBracketReport` were performed by no browser test (the reach baseline,
 * 2026-10-21):
 *
 *   the second round robin   drawn once the tournament is live: in each flight
 *                            of four, everybody against everybody once — six a
 *                            flight, and nobody across flights; with a hole
 *                            played, Redraw is REFUSED beside the press
 *   the play-off for third   between the two BEATEN semi-finalists, never the
 *                            two who go through (the semis are an upset, so a
 *                            seed-order guess gives the wrong pair); made once —
 *                            a second secretary's press is refused beside it
 *   its result taken back    "Clear the result" on Score entry, from a screen
 *                            still showing the old result: refused in words
 *                            naming who has won since, or, where the same player
 *                            is still third, the new margin or the concession,
 *                            which stays; reloaded, it clears the one it shows. One kept on both
 *                            players' strokes goes with both its cards
 *   a named final            the two players the rule names, once; a second
 *                            press is refused beside it
 *   a reported result        turned down: the report is gone, nothing goes on
 *                            the draw, and the player who reported it may report
 *                            again; turning down one already dealt with is
 *                            refused in words
 *
 * The second press in each is a SECOND SECRETARY on another screen — the way a
 * club with two people on the committee meets these refusals, since the screen
 * stops offering the button once the match exists.
 *
 *   a report on an old draw  the draw changed after the page was drawn: the player
 *                            is told what the tie is now and that the club has
 *                            been told, and Recent changes holds the line; a page
 *                            that does not say which tie it was for is told to
 *                            reload, and then takes the report (n14)
 *   a tie at the cut line    between two round robins, by play-off: refused
 *                            until recorded, then drawn with the play-off's
 *                            winner (J31)
 *
 * WHAT IT CANNOT SEE: an ordinary cut between the round robins
 * (`the-cut-a-round-is-played-for.spec`), and the matches being played
 * (`match-results.spec`, `organizer-knockout.spec`).
 */

const WALKED = ["desktop", "phone"];
const markFor = (what: string, project: string) => `zz-dpo-${what}-${project}`;

test.describe.configure({ timeout: 180_000 });
test.use({ actionTimeout: 15_000 });
test.beforeAll(async () => {
  await dropClub("zz-dpo-").catch(() => {});
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

const KNOCKOUT = { shape: "knockout", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single" };

test("the second round robin is drawn within each flight, and is not redrawn over a hole played", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("rr2", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const { event, stages, players, flights } = await makeEvent(club, "Winter Groups", {
      status: "live",
      stages: [
        { type: "Round Robin", format: "Match Play", scoringBasis: "net" },
        { type: "Round Robin", format: "Match Play", scoringBasis: "net" },
      ],
      players: 8,
      flights: 2,
    });
    const second = stages[1];
    await signIn(context, baseURL!, club, event.id);
    const matches = () => prisma.match.findMany({ where: { eventId: event.id, stageId: second.id }, orderBy: { id: "asc" } });
    expect(await matches()).toHaveLength(0);

    await gotoStages(page);
    let card = await openRound(page, second.id);
    const draw = card.getByRole("button", { name: "Draw Round 2's matches", exact: true });
    await centre(draw);
    await draw.click();
    await expect.poll(async () => (await matches()).length, { message: "Round 2 was not drawn as two round robins of six" }).toBe(12);

    const flightOf = new Map(players.map((p) => [p.id, p.groupId]));
    const drawn = await matches();
    for (const f of flights) {
      const inFlight = players.filter((p) => p.groupId === f.id).map((p) => p.id);
      const pairs = drawn
        .filter((m) => flightOf.get(m.playerAId) === f.id || flightOf.get(m.playerBId) === f.id)
        .map((m) => [m.playerAId, m.playerBId].sort().join("|"));
      expect(new Set(pairs).size, `${f.name} has a pairing twice, or not six`).toBe(6);
      for (let a = 0; a < inFlight.length; a++) {
        for (let b = a + 1; b < inFlight.length; b++) expect(pairs, `${f.name}: two of its players never meet`).toContain([inFlight[a], inFlight[b]].sort().join("|"));
      }
    }
    expect(drawn.every((m) => flightOf.get(m.playerAId) === flightOf.get(m.playerBId)), "a match was drawn across two flights").toBe(true);

    // ── a hole played in Round 2, then Redraw ──
    const holes = JSON.parse(drawn[0].holes) as (string | null)[];
    holes[0] = "A";
    await prisma.match.update({ where: { id: drawn[0].id }, data: { holes: JSON.stringify(holes) } });
    await gotoStages(page);
    card = await openRound(page, second.id);
    const redraw = card.getByRole("button", { name: "Redraw Round 2's matches", exact: true });
    await expect(redraw, "after a reload the round does not know it is drawn").toBeVisible();
    await centre(redraw);
    await redraw.click();
    // The round's own refusal (`redrawRefusal`), asked of its cards before any lock: never a committee correction over scores.
    const refused = card.getByRole("alert").filter({ hasText: "Not drawn. Round 2 has scores — clear them on Score entry first." });
    await expect(refused, "a redraw over a played hole was not refused in words").toBeVisible();
    await saidBeside(refused, redraw, "redrawing a round with a hole played");
    expect((await matches()).map((m) => m.id), "the refused redraw changed the matches").toEqual(drawn.map((m) => m.id));
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * A TIE EXACTLY AT THE CUT LINE BETWEEN TWO ROUND ROBINS (J31, 2026-11-06), settled
 * the way the secretary chose — Committee Procedures 5A(6) — and never by the
 * order the table is printed in. Five in one flight, every match 1 up, win 2:
 *
 *   [0] beat everybody 8 · [1] beat [2] and [3], lost to [4] 4 · [2] beat [3] and [4] 4
 *   [3] beat [4] 2 · [4] beat [1] 2
 *
 * Round 2 takes the top 2. [1] and [2] are level on points for the last place,
 * and [1] won their meeting, so the table lists [1] above [2]. As the secretary:
 * Play-off chosen on Round 1's card; the board marks the pair tied; drawing
 * Round 2 is refused beside the button with the pair named; [2] — the player the
 * table placed LOWER — is recorded as the play-off's winner; Round 2 is then
 * drawn as [0] v [2]. The countback and "ties" are worked on real rows in
 * `a-tie-at-a-round-robin-cut.audit.test.ts`.
 */
test("a tie at a round robin's cut line is settled by the committee's choice, not the table's order", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("rrtie", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const { event, stages, players, flights } = await makeEvent(club, "Spring Groups", {
      status: "live",
      // The tie rule is part of the cut's terms, which lock with setup.
      stages: [
        { type: "Round Robin", format: "Match Play", scoringBasis: "gross" },
        { type: "Round Robin", format: "Match Play", scoringBasis: "gross" },
      ],
      players: 5,
      flights: 1,
      // Scoring is left at makeEvent's "stroke" ON PURPOSE: the draw cuts on the
      // table whatever it says, so the board must too (round train-1107-3, where
      // the board marked nobody tied under it; `a-tie-at-a-round-robin-cut.audit`).
    });
    expect(event.format, "the fixture's Scoring, as the comment above says").toBe("stroke");
    // The rounds opened by a committee correction (PR 9b: the blanket unlock is not read).
    await openCorrectionFor(prisma, event.id, "rounds");
    const [first, second] = stages;
    await prisma.stage.update({ where: { id: second.id }, data: { cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 2 } });
    const oneUp = (w: "A" | "B") => JSON.stringify([w, ...new Array(17).fill("H")]);
    const results: [number, number, "A" | "B"][] = [
      [0, 1, "A"], [0, 2, "A"], [0, 3, "A"], [0, 4, "A"],
      [1, 2, "A"], [1, 3, "A"], [1, 4, "B"],
      [2, 3, "A"], [2, 4, "A"],
      [3, 4, "A"],
    ];
    for (const [a, b, w] of results) {
      await prisma.match.create({
        data: { eventId: event.id, stageId: first.id, groupId: flights[0].id, round: 1, playerAId: players[a].id, playerBId: players[b].id, holes: oneUp(w) },
      });
    }
    const [lead, upper, lower] = players;
    await signIn(context, baseURL!, club, event.id);
    const drawnBetween = async () => {
      const ms = await prisma.match.findMany({ where: { stageId: second.id }, select: { playerAId: true, playerBId: true } });
      return [...new Set(ms.flatMap((m) => [m.playerAId, m.playerBId]))].sort();
    };

    await test.step("Play-off is chosen on Round 1's card, and kept", async () => {
      await gotoStages(page);
      const card = await openRound(page, first.id);
      const rule = card.getByRole("radiogroup", { name: "How a tie for the last place in the cut for Round 2 is settled" });
      const { radio } = await pick(rule, "Play-off");
      await expect(radio).toBeChecked();
      await expect(card.getByText("the players level on points play off", { exact: false })).toBeVisible();
      await expect.poll(async () => (await prisma.stage.findUniqueOrThrow({ where: { id: second.id } })).cutTies).toBe("playoff");
    });

    await test.step("the board marks the pair tied, by play-off — nobody lit in their place", async () => {
      expect((await page.goto(`/leaderboard?bust=${Date.now()}`))?.status(), "the secretary is signed in").toBe(200);
      const rowOf = (name: string) => page.getByRole("row").filter({ hasText: name }).first();
      for (const p of [upper, lower]) await expect(rowOf(p.name), p.name).toContainText("Tied for the last place — play-off to decide");
      await expect(rowOf(lead.name), "control: the leader is through, not tied").not.toContainText("Tied for the last place");
    });

    await test.step("drawing Round 2 is refused beside the button, with the pair named", async () => {
      await gotoStages(page);
      const card = await openRound(page, second.id);
      const draw = card.getByRole("button", { name: "Draw Round 2's matches", exact: true });
      await centre(draw);
      await draw.click();
      const refused = card.getByRole("alert").filter({
        hasText: `Not drawn. ${upper.name} and ${lower.name} are level on points for the last place. This cut settles a tie by play-off: record who won it below, then draw the round.`,
      });
      await expect(refused, "the tie at the line was not said where the press was").toBeVisible();
      await saidBeside(refused, draw, "drawing a round whose cut waits on a play-off");
      expect(await drawnBetween(), "a round was drawn through an unsettled tie").toEqual([]);
    });

    await test.step("the play-off's winner — the player the table placed lower — is recorded, and Round 2 is drawn", async () => {
      await gotoStages(page);
      let card = await openRound(page, second.id);
      const tie = card.getByRole("group", { name: "Tied for the last place" });
      await expect(tie).toContainText(`${upper.name} and ${lower.name} are level for the last place`);
      await expect(tie.getByRole("checkbox")).toHaveCount(2);
      await live(tie.getByLabel(lower.name));
      await tie.getByLabel(lower.name).check();
      await tie.getByRole("button", { name: "Record the play-off" }).click();
      await expect(card.getByRole("group", { name: "Tied for the last place" })).toContainText("The play-off for the last place is recorded");

      await gotoStages(page);
      card = await openRound(page, second.id);
      const draw = card.getByRole("button", { name: "Draw Round 2's matches", exact: true });
      await centre(draw);
      await draw.click();
      await expect.poll(drawnBetween, { message: "Round 2 was not drawn between the leader and the play-off's winner" }).toEqual(
        [lead.id, lower.id].sort(),
      );
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

async function secondSecretary(page: Page) {
  const other = await page.context().newPage();
  return other;
}

test("the play-off for third is between the two beaten semi-finalists, and is made once", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("third", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const { event, stages, players } = await makeEvent(club, "Club Knockout", {
      status: "live",
      stages: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
      players: 4,
      event: KNOCKOUT,
    });
    // The rounds opened by a committee correction, for the play-off's terms (PR 9b: the blanket unlock is not read).
    await openCorrectionFor(prisma, event.id, "rounds");
    const ko = stages[0];
    // The semi-finals, played: the top seed through, and an upset — seed 3 beats seed 2.
    await prisma.bracketWinner.createMany({
      data: [
        { eventId: event.id, key: "winners-0-0", winnerId: players[0].id, result: "3&2" },
        { eventId: event.id, key: "winners-0-1", winnerId: players[2].id, result: "1 up" },
      ],
    });
    const beaten = [players[3], players[1]];
    await signIn(context, baseURL!, club, event.id);
    const playOffs = () => prisma.match.findMany({ where: { eventId: event.id, stageId: ko.id, round: 0 } });

    await gotoStages(page);
    let card = await openRound(page, ko.id);
    const box = card.getByRole("checkbox", { name: /Play-off for third place/ });
    await centre(box);
    await live(box);
    await box.check();
    await expect.poll(async () => (await prisma.stage.findUniqueOrThrow({ where: { id: ko.id } })).thirdPlace).toBe(true);
    await gotoStages(page);
    card = await openRound(page, ko.id);
    const pairing = card.locator("strong", { hasText: / v / });
    await expect(pairing, "the play-off is not offered between the two beaten semi-finalists").toHaveText(
      new RegExp(`^(${beaten[0].name} v ${beaten[1].name}|${beaten[1].name} v ${beaten[0].name})$`),
    );
    const createIt = card.getByRole("button", { name: "Create the play-off", exact: true });
    await expect(createIt).toBeVisible();

    // A second secretary, on another screen, makes it first.
    const other = await secondSecretary(page);
    watchPageErrors(other, errors, "second secretary");
    await gotoStages(other);
    const otherCard = await openRound(other, ko.id);
    await otherCard.getByRole("button", { name: "Create the play-off", exact: true }).click();
    await expect(otherCard.getByText(/The play-off is made — .* v .*\. Enter its result on Score entry\./)).toBeVisible({ timeout: 20_000 });
    const made = await playOffs();
    expect(made, "the play-off was not made once").toHaveLength(1);
    expect([made[0].playerAId, made[0].playerBId].sort(), "the play-off is not between the two beaten semi-finalists").toEqual(beaten.map((p) => p.id).sort());

    // The first secretary presses too: refused, in words, where they pressed.
    await centre(createIt);
    await createIt.click();
    const refused = card.locator(".form-error", { hasText: "The play-off for third has already been made." });
    await expect(refused, "a second play-off for third was not refused in words").toBeVisible();
    await saidBeside(refused, createIt, "a second play-off for third");
    expect(await playOffs(), "a second play-off for third was made").toHaveLength(1);
    await gotoStages(page);
    card = await openRound(page, ko.id);
    await expect(card.getByText(/The play-off is made/)).toBeVisible();
    await other.close();
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("the play-off for third: Clear the result takes back only the result its own screen shows", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("third-cleared", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const { event, stages, players } = await makeEvent(club, "Club Knockout", {
      status: "live",
      stages: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
      players: 4,
      event: KNOCKOUT,
    });
    const ko = stages[0];
    await prisma.stage.update({ where: { id: ko.id }, data: { thirdPlace: true } });
    // Set-up, not the thing under test: the semi-finals played, and the play-off between their two losers won 3&2.
    await prisma.bracketWinner.createMany({
      data: [
        { eventId: event.id, key: "winners-0-0", winnerId: players[0].id, result: "3&2" },
        { eventId: event.id, key: "winners-0-1", winnerId: players[2].id, result: "1 up" },
      ],
    });
    const [a, b] = [players[3], players[1]];
    const carrier = await prisma.group.create({ data: { eventId: event.id, stageId: ko.id, isCarrier: true, name: "Play-off for third", position: 10 } });
    const { id: playOff } = await prisma.match.create({
      data: {
        eventId: event.id, stageId: ko.id, groupId: carrier.id, round: 0, playerAId: a.id, playerBId: b.id, teamAId: "", teamBId: "",
        holes: JSON.stringify([...Array(3).fill("A"), ...Array(13).fill("H"), null, null]), scoreStatus: "pending", scoredAt: new Date(),
      },
    });
    /** Holes up for the first player named, and holes played. */
    const held = async () => {
      const holes = JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: playOff }, select: { holes: true } })).holes) as (string | null)[];
      return { up: holes.filter((h) => h === "A").length - holes.filter((h) => h === "B").length, played: holes.filter((h) => h !== null).length };
    };
    const card = (on: Page) => on.getByRole("listitem", { name: /^Play-off for third: / });
    /** The two presses that take the play-off's result back. */
    const clearIt = async (on: Page) => {
      await card(on).getByRole("button", { name: "Change result, play-off for third" }).click();
      await card(on).getByRole("button", { name: "Clear the result" }).click();
    };
    await signIn(context, baseURL!, club, event.id);
    const other = await secondSecretary(page);
    watchPageErrors(other, errors, "second secretary");

    await test.step("both secretaries read the 3&2", async () => {
      for (const on of [page, other]) {
        await openScreen(on, ScoreEntryPage.path(ko.id));
        await expect(card(on)).toContainText(`${a.name} won: third place.`, { timeout: 30_000 });
      }
    });

    /** The result on this secretary's screen taken back, and this player's 2&1 recorded in its place. */
    const recordsInstead = async (on: Page, who: { name: string }, stored: { up: number; played: number }) => {
      await clearIt(on);
      const margin = card(on).getByRole("textbox", { name: /^Margin, / });
      await expect(margin, "Clear the result did not take back the result on its own screen").toBeVisible({ timeout: 20_000 });
      expect(await held()).toEqual({ up: 0, played: 0 });
      await margin.fill("2&1");
      await card(on).getByRole("button", { name: `${who.name} won`, exact: true }).click();
      await expect.poll(held, { timeout: 20_000, message: "the 2&1 was not stored" }).toEqual(stored);
    };
    /** The same player is third, so the draw has not moved: it is the result that this screen has not seen, and it is named. */
    const refusedAsUnseen = async (standing: string) => {
      await expect(card(page), "CONTROL: the first screen no longer shows the 3&2's winner").toContainText(`${a.name} won: third place.`);
      await clearIt(page);
      await expect(card(page).locator(".form-error"), "a result that had changed was cleared with nothing said, or said in other words").toHaveText(
        `This match has a result you have not seen: ${standing}. Nothing was cleared. Reload to see it, then clear it if that is right.`,
        { timeout: 20_000 },
      );
    };

    await test.step("the second corrects it to 2&1, the same player's: the first's Clear is refused, naming the 2&1, which stays", async () => {
      await recordsInstead(other, a, { up: 2, played: 17 });
      await refusedAsUnseen(`${a.name} won 2&1`);
      expect(await held(), "a margin the first secretary never saw was taken off").toEqual({ up: 2, played: 17 });
    });

    await test.step("won by a concession instead, still the same player's: refused, naming the concession, which stays", async () => {
      // Set-up: how a concession comes to be on the row is not the thing under test.
      await prisma.match.update({ where: { id: playOff }, data: { holes: JSON.stringify(Array(18).fill(null)), resultOnly: "", forfeitedBy: b.id } });
      await refusedAsUnseen(`${a.name} won by concession`);
      const { forfeitedBy } = await prisma.match.findUniqueOrThrow({ where: { id: playOff }, select: { forfeitedBy: true } });
      expect(forfeitedBy, "a concession the first secretary never saw was taken off").toBe(b.id);
    });

    await test.step("the second takes it back and records the other player's 2&1", async () => {
      await openScreen(other, ScoreEntryPage.path(ko.id));
      await expect(card(other)).toContainText(`${a.name} won: third place.`, { timeout: 30_000 });
      await recordsInstead(other, b, { up: -2, played: 17 });
    });

    await test.step("the first, still on the 3&2, presses Clear the result: refused, naming who has won since, and the 2&1 stays", async () => {
      await expect(card(page), "CONTROL: the first screen already shows the new result").toContainText(`${a.name} won: third place.`);
      await clearIt(page);
      const refused = card(page).locator(".form-error");
      await expect(refused, "a result that had changed was cleared with nothing said, or said in other words").toHaveText(
        // The draw's own words for a result that has moved (24 Dec 2026), and the whole of them: who beat whom, and no margin.
        `That result has changed since this page was loaded: ${b.name} beat ${a.name}, so nothing was taken back. Reload to see the draw as it is.`,
        { timeout: 20_000 },
      );
      expect(await held(), "a result the first secretary never saw was taken off").toEqual({ up: -2, played: 17 });
    });

    await test.step("reloaded, the first reads the 2&1 and clears that", async () => {
      await openScreen(page, ScoreEntryPage.path(ko.id));
      await expect(card(page)).toContainText(`${b.name} won: third place.`, { timeout: 30_000 });
      await clearIt(page);
      await expect.poll(held, { timeout: 20_000, message: "the result on the screen was not cleared" }).toEqual({ up: 0, played: 0 });
    });

    // Golf Product Lead, 24 Dec 2026, sheet s: “won” here says whose concession its card drew, as Clear does.
    await test.step("still to play on the first's screen, and a player has conceded since: “won” is told of it, and the concession stands", async () => {
      const margin = card(page).getByRole("textbox", { name: /^Margin, / });
      await expect(margin).toBeVisible({ timeout: 20_000 });
      // Set-up: how a concession comes to be on the row is not the thing under test.
      await prisma.match.update({ where: { id: playOff }, data: { forfeitedBy: a.id, scoredAt: new Date() } });
      await margin.fill("2&1");
      await card(page).getByRole("button", { name: `${a.name} won`, exact: true }).click();
      await expect(card(page).locator(".form-error"), "the concession was replaced with nothing said, or said in other words").toHaveText(
        `Not saved. This match has been entered somewhere else since you opened it: ${a.name} conceded. Reload to see it. If that is wrong, enter the result again.`,
        { timeout: 20_000 },
      );
      const { forfeitedBy } = await prisma.match.findUniqueOrThrow({ where: { id: playOff }, select: { forfeitedBy: true } });
      expect({ ...(await held()), forfeitedBy }).toEqual({ up: 0, played: 0, forfeitedBy: a.id });
    });
    await other.close();
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("the play-off for third, kept on both players' strokes: Clear the result takes off the match and both cards", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("third-strokes", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const { event, stages, players } = await makeEvent(club, "Club Knockout", {
      status: "live",
      stages: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
      players: 4,
      event: KNOCKOUT,
    });
    const ko = stages[0];
    await prisma.stage.update({ where: { id: ko.id }, data: { thirdPlace: true } });
    // Set-up, not the thing under test: the semi-finals played, and the play-off between their two losers returned as two stroke
    // cards. One has 3 on each of the first three holes and 4 on the next thirteen, the other 4 on all sixteen: 3&2.
    await prisma.bracketWinner.createMany({
      data: [
        { eventId: event.id, key: "winners-0-0", winnerId: players[0].id, result: "3&2" },
        { eventId: event.id, key: "winners-0-1", winnerId: players[2].id, result: "1 up" },
      ],
    });
    const [a, b] = [players[3], players[1]];
    const carrier = await prisma.group.create({ data: { eventId: event.id, stageId: ko.id, isCarrier: true, name: "Play-off for third", position: 10 } });
    const { id: playOff } = await prisma.match.create({
      data: {
        eventId: event.id, stageId: ko.id, groupId: carrier.id, round: 0, playerAId: a.id, playerBId: b.id, teamAId: "", teamBId: "",
        holes: JSON.stringify([...Array(3).fill("A"), ...Array(13).fill("H"), null, null]), scoreStatus: "pending", scoredAt: new Date(),
      },
    });
    const strokes = (firstThree: number) => JSON.stringify([...Array(3).fill(firstThree), ...Array(13).fill(4), null, null]);
    await prisma.matchScorecard.createMany({
      data: [
        { eventId: event.id, matchId: playOff, slot: "A", strokes: strokes(3) },
        { eventId: event.id, matchId: playOff, slot: "B", strokes: strokes(4) },
      ],
    });
    /** Holes of the match with a result on them, and stroke cards the club holds of it. */
    const held = async () => {
      const holes = JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: playOff }, select: { holes: true } })).holes) as (string | null)[];
      return { played: holes.filter((h) => h !== null).length, cards: await prisma.matchScorecard.count({ where: { matchId: playOff } }) };
    };
    const card = page.getByRole("listitem", { name: /^Play-off for third: / });
    await signIn(context, baseURL!, club, event.id);

    await test.step("the secretary reads the 3&2 in the list of ties", async () => {
      await openScreen(page, ScoreEntryPage.path(ko.id));
      await expect(card).toContainText(`${a.name} won: third place.`, { timeout: 30_000 });
      expect(await held(), "CONTROL: the result and both cards are there to take off").toEqual({ played: 16, cards: 2 });
    });

    await test.step("Change result, then Clear the result: the match and both stroke cards go, and it is ready to be recorded again", async () => {
      await card.getByRole("button", { name: "Change result, play-off for third" }).click();
      await card.getByRole("button", { name: "Clear the result" }).click();
      await expect(card.getByRole("textbox", { name: /^Margin, / }), "Clear the result did not take the result back").toBeVisible({ timeout: 20_000 });
      await expect(card.getByRole("button", { name: `${a.name} won`, exact: true })).toBeVisible();
      expect(await held(), "something of the play-off was left behind").toEqual({ played: 0, cards: 0 });
      await expect(card.locator(".form-error")).toHaveCount(0);
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a final between two named players is made between them, once", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("final", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const { event, stages, players } = await makeEvent(club, "Champion of Champions", {
      stages: [{}, { type: "Single Match Stage", format: "Match Play", scoringBasis: "gross" }],
      players: 4,
    });
    const final = stages[1];
    const [a, b] = [players[1], players[3]];
    await prisma.stage.update({ where: { id: final.id }, data: { singleMatchRule: JSON.stringify({ kind: "named", a: a.id, b: b.id }) } });
    await signIn(context, baseURL!, club, event.id);
    const finals = () => prisma.match.findMany({ where: { eventId: event.id, stageId: final.id } });

    await gotoStages(page);
    const card = await openRound(page, final.id);
    const picker = card.locator(".card", { has: page.getByText("Who plays this match", { exact: true }) });
    await expect(picker.getByText(`${a.name} v ${b.name}`, { exact: true })).toBeVisible();
    const createIt = picker.getByRole("button", { name: "Create this match", exact: true });
    await expect(createIt).toBeVisible();

    const other = await secondSecretary(page);
    watchPageErrors(other, errors, "second secretary");
    await gotoStages(other);
    const otherCard = await openRound(other, final.id);
    await otherCard.getByRole("button", { name: "Create this match", exact: true }).click();
    await expect(otherCard.getByText("The match is made. Enter its result on Score entry.")).toBeVisible({ timeout: 20_000 });
    const made = await finals();
    expect(made.map((m) => [m.playerAId, m.playerBId]), "the final is not between the two named players").toEqual([[a.id, b.id]]);

    await centre(createIt);
    await createIt.click();
    const refused = picker.locator(".form-error", { hasText: "This round already has its match." });
    await expect(refused, "a second final was not refused in words").toBeVisible();
    await saidBeside(refused, createIt, "a second match for a one-match round");
    expect(await finals(), "a second final was made").toHaveLength(1);
    await other.close();
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a result a player reported is turned down: nothing goes on the draw, and the tie is theirs to report again", async ({ page, context, baseURL, browser }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("report", testInfo.project.name);
  const club = await makeClub(mark);
  const phone = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
  try {
    const { event, players } = await makeEvent(club, "Matchplay Knockout", {
      status: "live",
      stages: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
      players: 4,
      event: KNOCKOUT,
    });
    // The top seed's semi-final: the fourth seed says he won it. The committee knows he did not.
    const [top, claimant] = [players[0], players[3]];
    await prisma.bracketReport.create({
      data: { eventId: event.id, key: "winners-0-0", winnerId: claimant.id, result: "2&1", reportedById: claimant.id, reportedBy: claimant.name },
    });
    const { session } = await memberSession(event.id, claimant.email, claimant.name);
    await signIn(context, baseURL!, club, event.id);
    await signInWith(phone, baseURL!, session, event.id);
    const his = await phone.newPage();
    watchPageErrors(his, errors, "the player who reported");

    await his.goto(`/me?bust=${Date.now()}`);
    await expect(his.getByText(/you reported it\. Waiting for the organi[sz]er to approve it\./), "the player is not shown his report waiting").toBeVisible({ timeout: 20_000 });

    await page.goto(`/bracket?bust=${Date.now()}`);
    const reports = page.locator("section", { has: page.getByRole("heading", { name: "A result to approve" }) });
    await expect(reports.getByText(`Reported by ${claimant.name}`)).toBeVisible();
    const turnDown = reports.getByRole("button", { name: /^Turn down the report of / });

    // A second secretary deals with it first, on another screen.
    const other = await secondSecretary(page);
    watchPageErrors(other, errors, "second secretary");
    await other.goto(`/bracket?bust=${Date.now()}`);
    await other.getByRole("button", { name: /^Turn down the report of / }).click();
    await expect(other.getByRole("heading", { name: "A result to approve" })).toHaveCount(0, { timeout: 20_000 });
    expect(await prisma.bracketReport.count({ where: { eventId: event.id } }), "the report was not turned down").toBe(0);
    expect(await prisma.bracketWinner.count({ where: { eventId: event.id } }), "turning a report down put a result on the draw").toBe(0);

    // The first secretary, still looking at it, presses Turn down too.
    await centre(turnDown);
    await turnDown.click();
    const refused = reports.getByRole("alert").filter({ hasText: "That report has already been dealt with." });
    await expect(refused, "turning down a report already dealt with was not said").toBeVisible();
    await saidBeside(refused, turnDown, "turning down a report already dealt with");

    await page.goto(`/bracket?view=draw&bust=${Date.now()}`);
    await expect(page.getByText(top.name).first(), "the draw has not drawn the top seed's name").toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "A result to approve" }), "the turned-down report is still waiting").toHaveCount(0);
    // The tie is open: no result on the draw, and the player may report it again.
    await expect(page.getByRole("textbox", { name: new RegExp(`^Result of .*${top.name}`) }), "a result went on the draw").toHaveCount(0);
    await his.goto(`/me?bust=${Date.now()}`);
    await expect(his.getByRole("button", { name: "Report the result" }), "the tie is not the player's to report again").toBeVisible({ timeout: 20_000 });
    await expect(his.getByText(/Waiting for the organi[sz]er to approve it/), "the player is still told his report is waiting").toHaveCount(0);
    await other.close();
  } finally {
    await phone.close();
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a report from a page drawn before the draw changed is not sent on, and both the player and the club read why", async ({ page, context, baseURL, browser }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("oldtie", testInfo.project.name);
  const club = await makeClub(mark);
  // The save is rewritten below (`page.route`), which a service worker would send past.
  const phone = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    const { event, players } = await makeEvent(club, "Matchplay Knockout", {
      status: "live",
      stages: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
      players: 4,
      event: KNOCKOUT,
    });
    // Four in the draw, written down as a published draw is: the first seed meets the fourth place, the second the third.
    const [top, second, third, fourth] = players;
    const drawOf = (...four: { id: string }[]) => JSON.stringify(four.map((p) => p.id));
    const published = drawOf(top, second, third, fourth);
    await prisma.event.update({ where: { id: event.id }, data: { bracketDraw: published } });
    const { session } = await memberSession(event.id, top.email, top.name);
    await signIn(context, baseURL!, club, event.id);
    await signInWith(phone, baseURL!, session, event.id);
    const his = await phone.newPage();
    watchPageErrors(his, errors, "the top seed");
    const reports = () => prisma.bracketReport.count({ where: { eventId: event.id } });
    const fill = async () => {
      await his.getByRole("button", { name: "Report the result" }).click();
      await pressRadio(his.getByRole("radio", { name: "I won" }));
      await his.getByLabel("By how much (optional)").fill("3&2");
    };
    const send = () => his.getByRole("button", { name: /^Send to the organi[sz]er/ }).click();

    await his.goto(`/me?bust=${Date.now()}`);
    await expect(his.getByText(`Semi-final v ${fourth.name}`)).toBeVisible({ timeout: 20_000 });
    await fill();
    // Before he sends it the draw is made again with the last two places the other way round: written as a corrected
    // card writes it (`keepPublishedDraw`), the draw as it is and the draw as it was. That press is the audit file's.
    await prisma.event.update({ where: { id: event.id }, data: { bracketDraw: drawOf(top, second, fourth, third), bracketDrawWas: published } });
    await send();
    await expect(
      his.getByRole("alert").filter({ hasText: `The draw has changed: your match is now ${top.name} v ${third.name}, so your result, ${top.name} beat ${fourth.name} 3&2, was not sent on. The club has been told.` }),
      "he is not told what his tie is now, that nothing was sent on, and that the club knows",
    ).toBeVisible({ timeout: 20_000 });
    expect(await reports(), "a report for the old tie is waiting").toBe(0);
    expect(await prisma.bracketWinner.count({ where: { eventId: event.id } }), "a report for the old tie put a result on the draw").toBe(0);
    await page.goto(`/reports?bust=${Date.now()}`);
    await expect(page.locator("main"), "the club has NOT been told: no line in Recent changes").toContainText(`Report not taken: ${top.name} reported beating ${fourth.name} 3&2 at `, { timeout: 20_000 });

    // A page from before the save said which tie it was for: its report comes without the two players.
    let cut = 0;
    await his.route("**/me**", (r) => {
      const body = r.request().method() === "POST" ? r.request().postData() ?? "" : "";
      if (!body.startsWith("[")) return r.continue();
      const args = JSON.parse(body) as unknown[];
      if (args.length !== 4 || !Array.isArray(args[3])) return r.continue();
      cut += 1;
      return r.continue({ postData: JSON.stringify(args.slice(0, 3)) });
    });
    await his.goto(`/me?bust=${Date.now()}`);
    await expect(his.getByText(`Semi-final v ${third.name}`), "CONTROL: the draw did not change").toBeVisible({ timeout: 20_000 });
    await fill();
    await send();
    await expect(
      his.getByRole("alert").filter({ hasText: "This page is out of date, so your result was not sent on. Reload it to see your match as it is." }),
      "an old page is not told to reload",
    ).toBeVisible({ timeout: 20_000 });
    expect(cut, "CONTROL: the report was sent with its two players after all").toBe(1);
    expect(await reports(), "a report that does not say which tie it was for was taken").toBe(0);

    // Reloaded, it goes.
    await his.unroute("**/me**");
    await his.goto(`/me?bust=${Date.now()}`);
    await expect(his.getByText(`Semi-final v ${third.name}`)).toBeVisible({ timeout: 20_000 });
    await fill();
    await send();
    await expect(his.getByText(/you reported it\. Waiting for the organi[sz]er to approve it\./), "the reloaded page's report was not taken").toBeVisible({ timeout: 20_000 });
    expect(await reports()).toBe(1);
  } finally {
    await phone.close();
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * @redesign: A MATCH EVENT'S NEXT DRAW, MADE ON TEE TIMES & DRAW (R9b). A round robin is a round of matches, so the
 * redesigned Tee times & draw builds it and the draw leaves the Rounds column for it: Rounds holds a link, Tee times
 * holds the press. As the secretary: Rounds says "Draw Round 2's matches" as a link to Tee times with Round 2 open,
 * the screen there is opened as the person with the switch on sees it, the button is pressed, the matches are drawn
 * in each flight (twelve for two flights of four: everybody against everybody once, read from the fixture), and
 * after a reload the screen says Redraw. Replaces R4d's block that pressed the draw on the Rounds column while the
 * link led to a sheet with no draw (that state is gone: `drawSections` builds the round).
 */
test.describe("@redesign a round robin's next draw on Tee times & draw", () => {
  test("Draw Round 2's matches is a link on Rounds and the press on Tee times, and survives a reload", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = markFor("redesign-tt", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      const { event, stages } = await makeEvent(club, "Winter Groups", {
        status: "live",
        stages: [
          { type: "Round Robin", format: "Match Play", scoringBasis: "net" },
          { type: "Round Robin", format: "Match Play", scoringBasis: "net" },
        ],
        players: 8,
        flights: 2,
      });
      const second = stages[1];
      await signIn(context, baseURL!, club, event.id);
      const matches = () => prisma.match.count({ where: { eventId: event.id, stageId: second.id } });
      expect(await matches(), "CONTROL: Round 2 is already drawn").toBe(0);

      // Rounds & formats: the line under Customize has no press to draw it, only the way to the room with this round open.
      const rounds = new RoundsScreen(page);
      await rounds.open();
      await openDisclosure(rounds.customise());
      const line = rounds.row("next-draw");
      await expect(line.getByRole("link", { name: "Go to Tee times" })).toHaveAttribute("href", new RegExp(`/foursomes\\?round=${second.id}`));
      await expect(line.getByRole("button"), "Rounds still draws the next round").toHaveCount(0);

      // Tee times & draw, Round 2 open: the press.
      const screen = new TeeTimesPage(page);
      await screen.open(second.id);
      const press = (await screen.openSection("draw")).getByRole("button", { name: "Draw Round 2's matches", exact: true });
      await centre(press);
      await press.click();
      await expect.poll(matches, { message: "Round 2 was not drawn as two round robins of six" }).toBe(12);
      await expect((await screen.openSection("draw")).getByRole("button", { name: "Redraw Round 2's matches", exact: true }), "the draw section does not know it is drawn").toBeVisible();
      await page.reload();
      await expect(
        (await screen.openSection("draw")).getByRole("button", { name: "Redraw Round 2's matches", exact: true }),
        "after a reload the draw section does not know it is drawn",
      ).toBeVisible();
    } finally {
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

/**
 * @redesign: THE PLAY-OFF FOR THIRD PLACE, MADE ON TEE TIMES & DRAW (R9c). The play-off is a setting and a match of the
 * knockout's own round. Rounds & formats hid it the moment the draw's door moved (R4d), so it is drawn on Tee times & draw
 * for the bracket's round: the secretary switches it on, sees who plays (the two BEATEN semi-finalists, read from the
 * fixture's semi-finals, never the two who go through), makes the match, and after a reload it is still switched on and
 * says it is made. Rounds & formats draws no second copy. The rounds scope is opened by a committee correction, as the
 * Rounds-side walk does (the blanket unlock is not read). One page, about 150 MB.
 */
test.describe("@redesign the play-off for third place on Tee times & draw", () => {
  test("it is switched on and made on the bracket round's draw section, survives a reload, and Rounds holds no second copy", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = markFor("redesign-third", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      const { event, stages, players } = await makeEvent(club, "Club Knockout", {
        status: "live",
        stages: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
        players: 4,
        event: KNOCKOUT,
      });
      await openCorrectionFor(prisma, event.id, "rounds");
      const ko = stages[0];
      // The semi-finals, played: the top seed through, and an upset (seed 3 beats seed 2). The beaten two are read from here.
      await prisma.bracketWinner.createMany({
        data: [
          { eventId: event.id, key: "winners-0-0", winnerId: players[0].id, result: "3&2" },
          { eventId: event.id, key: "winners-0-1", winnerId: players[2].id, result: "1 up" },
        ],
      });
      const beaten = [players[3], players[1]];
      await signIn(context, baseURL!, club, event.id);
      const stored = () => prisma.stage.findUniqueOrThrow({ where: { id: ko.id } });
      const playOffs = () => prisma.match.findMany({ where: { eventId: event.id, stageId: ko.id, round: 0 } });
      expect((await stored()).thirdPlace, "CONTROL: the play-off is already switched on").toBe(false);

      // Rounds & formats: the play-off for third is not drawn there while Tee times & draw builds the round.
      const rounds = new RoundsScreen(page);
      await rounds.open();
      await openDisclosure(rounds.customise());
      await expect(rounds.customise(), "CONTROL: Customize did not open").toHaveAttribute("aria-expanded", "true");
      await expect(rounds.row("third"), "Rounds still draws the play-off for third").toHaveCount(0);

      // Tee times & draw, the bracket round open: the switch, pressed.
      const screen = new TeeTimesPage(page);
      await screen.open(ko.id);
      const third = (await screen.openSection("draw")).locator("[data-third-place]");
      const box = third.getByRole("checkbox", { name: /Play-off for third place/ });
      await centre(box);
      await live(box);
      await box.check();
      await expect.poll(async () => (await stored()).thirdPlace, { message: "the play-off for third was not switched on" }).toBe(true);

      // After a reload it is still on, and offers the match between the two beaten semi-finalists.
      await expect(third.locator("strong", { hasText: / v / }), "the play-off is not offered before the reload").toBeVisible();
      await page.reload();
      const again = (await screen.openSection("draw")).locator("[data-third-place]");
      await expect(again.getByRole("checkbox", { name: /Play-off for third place/ }), "the switch did not survive a reload").toBeChecked();
      await expect(
        again.locator("strong", { hasText: / v / }),
        "the play-off is not offered between the two beaten semi-finalists",
      ).toHaveText(new RegExp(`^(${beaten[0].name} v ${beaten[1].name}|${beaten[1].name} v ${beaten[0].name})$`));
      const create = again.getByRole("button", { name: "Create the play-off", exact: true });
      await centre(create);
      await create.click();
      await expect.poll(async () => (await playOffs()).length, { message: "the play-off was not made once" }).toBe(1);
      const made = await playOffs();
      expect([made[0].playerAId, made[0].playerBId].sort(), "the play-off is not between the two beaten semi-finalists").toEqual(beaten.map((p) => p.id).sort());

      await expect(third.getByText(/The play-off is made/), "the screen does not say the play-off is made").toBeVisible();
      await page.reload();
      await expect(
        (await screen.openSection("draw")).locator("[data-third-place]").getByText(/The play-off is made/),
        "after a reload the screen does not know the play-off is made",
      ).toBeVisible();
    } finally {
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

/**
 * @redesign: A KNOCKOUT'S PLAY-BY DATES, SET ON TEE TIMES & DRAW (R9c; phase 1 row 27). One date for each round of the
 * bracket, the final last, saved with one press and said back; after a reload the boxes hold what was kept, and the Bracket
 * says where the form went instead of drawing a second copy. A four-player knockout (a semi-final and a final) is read
 * from the fixture; the rounds are found by the names the draw gives them ("Semi-finals", "Final"). One page, about 150 MB.
 */
test.describe("@redesign a knockout's play-by dates on Tee times & draw", () => {
  test("the dates are saved on the bracket round's draw section, kept after a reload, and the Bracket draws no form", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = markFor("redesign-playby", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      const { event, stages } = await makeEvent(club, "Club Knockout", {
        status: "live",
        stages: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
        players: 4,
        event: KNOCKOUT,
      });
      const ko = stages[0];
      await signIn(context, baseURL!, club, event.id);
      const kept = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: ko.id } })).knockoutPlayBy;
      expect(await kept(), "CONTROL: the knockout already has play-by dates").toBeFalsy();

      const screen = new TeeTimesPage(page);
      await screen.open(ko.id);
      const form = (await screen.openSection("draw")).locator("section", { has: page.getByRole("heading", { name: "Play-by dates" }) });
      await centre(form);
      await form.getByLabel("Semi-finals", { exact: true }).fill("2031-06-07");
      await form.getByLabel("Final", { exact: true }).fill("2031-06-14");
      await form.getByRole("button", { name: "Save dates", exact: true }).click();
      await expect(form.getByText("Saved", { exact: true }), "the form did not say the dates were saved").toBeVisible();
      // Counted back from the final: 0 is the final, 1 the semi-finals.
      await expect.poll(async () => JSON.parse((await kept()) || "{}"), { message: "the play-by dates were not stored" }).toEqual({ "0": "2031-06-14", "1": "2031-06-07" });

      await savedBeforeReload(form);
      await page.reload();
      const after = (await screen.openSection("draw")).locator("section", { has: page.getByRole("heading", { name: "Play-by dates" }) });
      await expect(after.getByLabel("Final", { exact: true }), "the final's date did not survive a reload").toHaveValue("2031-06-14");
      await expect(after.getByLabel("Semi-finals", { exact: true })).toHaveValue("2031-06-07");

      // The Bracket points here instead of drawing a second form.
      await openScreen(page, "/bracket");
      await expect(page.locator("[data-knockout-setup-moved]")).toContainText("play-by dates");
      await expect(page.getByRole("heading", { name: "Play-by dates" }), "the Bracket still draws the play-by form").toHaveCount(0);
    } finally {
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
