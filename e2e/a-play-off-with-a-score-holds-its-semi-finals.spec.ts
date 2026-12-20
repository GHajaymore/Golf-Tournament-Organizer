import { test, expect, type Locator } from "./coverage";
import { openScreen } from "./console";
import { overflowing } from "./overflow";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, gotoStages, openRound, saidBeside } from "./rounds-fixture";
import { serializeBracketDraw } from "../src/lib/domain/bracket";

/**
 * A SEMI-FINAL CORRECTED WHILE THE PLAY-OFF FOR THIRD HAS A SCORE ON IT, walked as the secretary (QA's missing test 6,
 * 20 Dec 2026).
 *
 * Seeds 1 v 4 and 2 v 3. 1 and 3 are recorded as the winners, so the play-off for third is 4 v 2, and 4's first score is in.
 * Then the secretary finds that 4 beat 1. By the rule (the play-off is between the two BEATEN semi-finalists) it must become
 * 1 v 2, and 4's score must never be handed to 1:
 *
 *   taken back      refused on the semi-final's card, naming the play-off, with a link to the play-off's card
 *   the way out     the link, Change result on that card, Clear the result
 *   corrected       the semi-final taken back and won by 4; the play-off nobody has begun is taken down
 *   made again      Create the play-off on Rounds & formats: 1 v 2, and Score entry offers those two names
 *
 * The button on a decided tie reads Undo straight after its press and Change result on a screen opened later. It is one
 * action, and this walk opens the screen later. 4's score is written as his phone saves it (a `MatchScorecard`).
 */

const markFor = (project: string) => `zz-third-held-${project}`;

test.describe.configure({ timeout: 180_000 });
// Saves are waited for at the network, which a service worker would answer for.
test.use({ actionTimeout: 15_000, serviceWorkers: "block" });
test.beforeAll(async () => {
  await dropClub("zz-third-held-").catch(() => {});
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

/** Press, and wait for the save's whole answer. `names` is something only this save sends. */
async function pressAndSave(button: Locator, names: string) {
  const [answer] = await Promise.all([
    button.page().waitForResponse(
      (r) => r.request().method() === "POST" && "next-action" in r.request().headers() && (r.request().postData() ?? "").includes(names),
      { timeout: 30_000 },
    ),
    button.click(),
  ]);
  await answer.finished();
}

test("a semi-final whose play-off for third has a score on it is corrected by the way its refusal gives, and the right two play off", async ({ page, context, baseURL }, testInfo) => {
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor(testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const { event, stages, players } = await makeEvent(club, "Club Knockout", {
      status: "live",
      stages: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
      players: 4,
      event: { shape: "knockout", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single" },
    });
    const ko = stages[0];
    const [one, two, three, four] = players;
    // Set-up, not the thing under test: both semi-finals recorded, the play-off made, and 4's first score on it.
    await prisma.stage.update({ where: { id: ko.id }, data: { thirdPlace: true } });
    // The app stores the draw with the first result, so a result written without one is a state it never makes.
    await prisma.event.update({ where: { id: event.id }, data: { bracketDraw: serializeBracketDraw([one.id, two.id, three.id, four.id]) } });
    await prisma.bracketWinner.createMany({
      data: [
        { eventId: event.id, key: "winners-0-0", winnerId: one.id, result: "3&2" },
        { eventId: event.id, key: "winners-0-1", winnerId: three.id, result: "1 up" },
      ],
    });
    const blank = new Array<null>(18).fill(null);
    const carrier = await prisma.group.create({ data: { eventId: event.id, stageId: ko.id, isCarrier: true, name: "Play-off for third", position: 10 } });
    const { id: playoffId } = await prisma.match.create({
      data: { eventId: event.id, stageId: ko.id, groupId: carrier.id, round: 0, playerAId: four.id, playerBId: two.id, holes: JSON.stringify(blank) },
    });
    await prisma.matchScorecard.create({ data: { eventId: event.id, matchId: playoffId, slot: "A", strokes: JSON.stringify([4, ...blank.slice(1)]) } });

    const winners = async () => (await prisma.bracketWinner.findMany({ where: { eventId: event.id }, orderBy: { key: "asc" } })).map((w) => [w.key, w.winnerId]);
    const playoffs = async () => (await prisma.match.findMany({ where: { eventId: event.id, round: 0 } })).map((m) => [m.playerAId, m.playerBId]);
    const semi = page.locator('li[data-tie="winners-0-0"]');
    const playoff = page.locator('li[data-tie="third-place"]');
    const takeBack = semi.getByRole("button", { name: `Change result, ${one.name} v ${four.name}`, exact: true });
    const changePlayoff = playoff.getByRole("button", { name: "Change result, play-off for third", exact: true });
    await signIn(context, baseURL!, club, event.id);

    await test.step("Score entry shows the play-off under way, with no winner to press", async () => {
      await openScreen(page, `/entry?round=${ko.id}`);
      await expect(playoff).toContainText(`${four.name} v ${two.name}`, { timeout: 30_000 });
      await expect(playoff).toContainText("Scores are in; not finished yet.");
      await expect(changePlayoff).toBeVisible();
      await expect(playoff.getByRole("button", { name: / won$/ }), "a winner could be pressed over a score that is in").toHaveCount(0);
    });

    await test.step("the semi-final taken back: refused on its card, naming the play-off and linking it", async () => {
      await pressAndSave(takeBack, "winners-0-0");
      const refused = semi.getByRole("alert");
      await expect(refused).toContainText(
        `Play-off for third: ${four.name} v ${two.name} has scores in, between this tie's loser and the other semi-final's. Clear them first with Change result on the play-off's card, then change this one.`,
        { timeout: 20_000 },
      );
      await saidBeside(refused, takeBack, "a semi-final taken back under a play-off with a score on it");
      expect(await overflowing(page), "the refusal runs off the side of the screen").toEqual([]);
      expect(await winners(), "a refused press moved the draw").toEqual([["winners-0-0", one.id], ["winners-0-1", three.id]]);
      expect(await prisma.matchScorecard.count({ where: { matchId: playoffId } }), "4's score went with a refused press").toBe(1);

      await refused.getByRole("link", { name: "Go to the play-off", exact: true }).click();
      await expect(changePlayoff, "the link did not bring the play-off's card to the screen").toBeInViewport();
    });

    await test.step("Change result on the play-off, then Clear the result: it is to play again", async () => {
      await changePlayoff.click();
      await pressAndSave(playoff.getByRole("button", { name: "Clear the result", exact: true }), playoffId);
      await expect(playoff.getByRole("button", { name: `${four.name} won`, exact: true }), "the play-off was not cleared").toBeVisible({ timeout: 20_000 });
      expect(await prisma.matchScorecard.count({ where: { matchId: playoffId } }), "a score was left on the play-off").toBe(0);
    });

    await test.step("the semi-final is taken back and given to 4, and the play-off made from the old result is gone", async () => {
      await pressAndSave(takeBack, "winners-0-0");
      const fourWon = semi.getByRole("button", { name: `${four.name} won`, exact: true });
      await expect(fourWon, "the semi-final could still not be taken back").toBeVisible({ timeout: 20_000 });
      await expect(playoff, "a play-off is shown while a semi-final has no loser").toHaveCount(0);
      expect(await playoffs()).toEqual([]);
      await pressAndSave(fourWon, "winners-0-0");
      await expect(semi.getByRole("status")).toHaveText(`Semi-finals: ${four.name} goes through.`, { timeout: 20_000 });
      expect(await winners()).toEqual([["winners-0-0", four.id], ["winners-0-1", three.id]]);
    });

    await test.step("the play-off is made again on Rounds & formats, between 1 and 2", async () => {
      await gotoStages(page);
      const card = await openRound(page, ko.id);
      await expect(card.locator("strong", { hasText: / v / })).toHaveText(`${one.name} v ${two.name}`);
      await pressAndSave(card.getByRole("button", { name: "Create the play-off", exact: true }), ko.id);
      await expect(card.getByText(`The play-off is made — ${one.name} v ${two.name}. Enter its result on Score entry.`)).toBeVisible({ timeout: 20_000 });
      expect(await playoffs()).toEqual([[one.id, two.id]]);
    });

    await test.step("Score entry offers those two, with nobody's score on it", async () => {
      await openScreen(page, `/entry?round=${ko.id}`);
      await expect(playoff).toContainText(`${one.name} v ${two.name}`, { timeout: 30_000 });
      await expect(playoff.getByRole("button", { name: / won$/ })).toHaveText([`${one.name} won`, `${two.name} won`]);
      await expect(playoff).not.toContainText(four.name);
      expect(await prisma.matchScorecard.count({ where: { eventId: event.id } }), "a score was carried on to the new play-off").toBe(0);
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
