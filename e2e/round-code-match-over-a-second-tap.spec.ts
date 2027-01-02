import { createHmac } from "node:crypto";
import type { BrowserContext } from "@playwright/test";
import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { prisma, makeClub, makeEvent, dropClub, type Club } from "./rounds-fixture";
import { MIDDLE, saidOf, tapAgainWhereItStood, type Part } from "./tap-again-where-it-stood";

/**
 * "ENTER ANOTHER ROUND CODE" AS "MATCH OVER" COMES UP, IN THE PLAYER'S NEW LOOK (QA 95.5 b, MODERATE by reading; 2 Jan 2027).
 *
 * The press leaves the round at one tap and asks nothing (`leavePlay`: the phone is out of the round and is loaded again). It
 * is drawn the moment the match is decided, which is the moment the scorer's thumb is on the deciding hole. Nobody had walked
 * a second tap onto it.
 *
 *   the scorer of a 9-hole match on a round code, four up after four, taps the 5th to her own side: five up with four to
 *   play, the match is over (Rule 3.2a(3)), and "Match over" comes up with "Enter another round code" in it
 *
 * The tap is a real one, and the spot is watched in every frame until half a second after that press is on the page
 * (`tap-again-where-it-stood.ts`): the first time it stands under the finger the page taps it as a finger would. Where it stood
 * under another part of the answer, that part is walked too. WHERE IT NEVER COMES UNDER THE FINGER THE ROW PASSES AND SAYS SO
 * in its notes: green is no fault.
 *
 * The truth is read from the club's own row (the 5th is hers: what was tapped was not lost) and from whether the phone still
 * holds its way in to the round, never from the screen. At 393 and 320.
 *
 * WHAT IT CANNOT SEE: a tap on the code screen's own Continue as a decided match arrives; a match kept on stroke cards
 * (`MatchStrokeKeeper` draws the same press); today's look.
 */

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

/** The rooms' preview address: the one switch of the player's new look (`playerFrameShown`). */
const FRAME = "?stepper=1&build=1";
const NEXT = /^Enter another round code$/;
const WALKS = 3;
const HOLES = 9;
/** Four up after four: the 5th to the same side decides it, 5&4. */
const FOUR_UP = ["A", "A", "A", "A", null, null, null, null, null];

const secret = process.env.AUTH_SECRET ?? "dev-secret";
const sign = (v: string) => `${v}.${createHmac("sha256", secret).update(v).digest("base64url")}`;
const fingerprint = (v: string) => createHmac("sha256", secret).update(v).digest("base64url");
const newCode = () => `ZZ${Array.from({ length: 6 }, () => "ABCDEFGHJKMNPQRTWXYZ2346789"[Math.floor(Math.random() * 27)]).join("")}`;
const exactly = (words: string) => words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The scorer's phone on a round code's match, as `player-frame-second-taps.spec.ts` makes its round: she keeps it for both sides. */
async function keepsAMatchOnACode(club: Club) {
  const code = newCode();
  const m = await makeEvent(club, "Code Match", {
    status: "live",
    stages: [],
    players: 2,
    flights: 1,
    event: { format: "match", playerAccess: "code", scoreEntryBy: "players", scoreEntryWindow: "during", scoreApproval: "players", attestBy: "marker" },
  });
  const [keeper, other] = m.players;
  const round = await prisma.stage.create({
    data: {
      eventId: m.event.id,
      position: 0,
      scoringBasis: "gross",
      holes: HOLES,
      nine: "front",
      accessCode: code,
      scoreKeeping: "group",
      endCheck: "on",
      type: "Single Match Stage",
      format: "Match Play",
      description: "Zz the code round",
    },
  });
  const group = [keeper.id, other.id];
  await prisma.stage.update({
    where: { id: round.id },
    data: {
      teeSheetPublished: true,
      teeSheet: JSON.stringify({ savedAt: new Date().toISOString(), startType: "tee", groups: [{ name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: group }] }),
    },
  });
  await prisma.scoringKeeper.create({ data: { eventId: m.event.id, stageId: round.id, groupKey: `tee:${[...group].sort().join(",")}`, playerId: keeper.id } });
  const holesNow = async () => {
    const match = await prisma.match.findFirst({ where: { stageId: round.id }, select: { holes: true } });
    return match ? (JSON.parse(match.holes) as (string | null)[]) : [];
  };
  return {
    keeper,
    /** The match as it stood before the deciding tap: made again, so nothing of the last walk is left on it. */
    again: async () => {
      await prisma.match.deleteMany({ where: { stageId: round.id } });
      await prisma.match.create({
        data: { eventId: m.event.id, stageId: round.id, groupId: m.flights[0].id, round: 1, playerAId: keeper.id, playerBId: other.id, teamAId: "", teamBId: "", holes: JSON.stringify(FOUR_UP) },
      });
    },
    /** Her phone, past the code: the cookie `/play` gives it. */
    enter: (context: BrowserContext, baseURL: string) =>
      context.addCookies([
        { name: "ng_play", value: sign(`${round.id}:${keeper.id}:${Date.now() + 12 * 60 * 60 * 1000}:${fingerprint(`round-code:${code}`).slice(0, 16)}`), url: baseURL },
      ]),
    onTheRound: async (context: BrowserContext) => (await context.cookies()).some((c) => c.name === "ng_play" && c.value !== ""),
    fifth: async () => (await holesNow())[4] ?? null,
    holesNow,
  };
}

test("the deciding hole tapped on a round code's match: a tap again where it stood does not leave the round, and the hole is the club's", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!["phone", "small-phone"].includes(testInfo.project.name), "the player's new look is walked at 393 and 320");
  test.setTimeout(300_000);
  const mark = `zz-rc-over-${testInfo.project.name}-${testInfo.workerIndex}w`;
  const errors: string[] = [];
  watchPageErrors(page, errors, "the scorer");
  const wide = page.viewportSize()?.width ?? 0;
  const club = await makeClub(mark);
  try {
    const c = await keepsAMatchOnACode(club);
    const main = page.getByRole("main");
    const parts: Part[] = [MIDDLE];
    for (let i = 0; i < parts.length && i < WALKS; i++) {
      await c.again();
      await c.enter(context, baseURL!);
      await page.goto(`/play${FRAME}&bust=${Date.now()}`);
      const strip = main.getByRole("button", { name: /^Hole 5,/ });
      await expect(strip, "CONTROL: the scorer's phone does not draw the match's holes").toBeVisible({ timeout: 30_000 });
      await expect(main.getByText("Keeping this match for both sides"), "CONTROL: this phone does not keep the match").toBeVisible();
      expect(await c.holesNow(), "CONTROL: the match is not four up after four").toEqual(FOUR_UP);
      await expect(main.getByRole("button", { name: NEXT }), "CONTROL: the match is said to be over before the deciding hole").toHaveCount(0);
      await live(strip, "the 5th");
      await strip.click();
      const answer = main.getByRole("group", { name: "Who won hole 5", exact: true }).getByRole("button", { name: new RegExp(`^Hole 5 to .*${exactly(c.keeper.name)}`) });
      await expect(answer, "CONTROL: the 5th has no answer for her side").toBeVisible({ timeout: 15_000 });
      await expect(answer, "CONTROL: the answer takes no tap").toBeEnabled();

      const r = await tapAgainWhereItStood(page, answer, parts[i], { meets: NEXT, comes: true });
      const said = `The deciding hole of a round code's match, ${saidOf(r, wide)}`;
      testInfo.annotations.push({ type: "tries", description: said });

      // The fault itself first, so a red says it and not a control.
      expect(r.met, `a repeat tap where the deciding answer stood left the round: nobody chose to. ${said}`).toBeNull();
      expect(await c.onTheRound(context), `the phone is signed out of the round it was scoring. ${said}`).toBe(true);
      // Reached only where no repeat was made, so a hole missing here is the walk's own (its save was refused), not the fault.
      await expect.poll(c.fifth, { timeout: 30_000, message: `CONTROL: with no repeat made, the hole she tapped is still not the club's. ${said}` }).toBe("A");
      expect(r.first, `CONTROL: the first tap did not come down on her side's answer: ${said}`).toMatch(/^the press "Hole 5 to /);
      expect(r.arrived, `CONTROL: "Enter another round code" never came onto the page, so nothing was proved: ${said}`).toBeGreaterThan(0);
      await expect(main.getByText(/Match over: /).first(), `CONTROL: the match is not said to be over: ${said}`).toBeVisible({ timeout: 15_000 });

      // The rest of the answer: each part the press stood under is walked once, with the first tap on it.
      if (i === 0) for (const n of r.near) parts.push({ fx: n.fx, fy: n.fy });
    }

    // CONTROL: it is still the way on. Read and pressed, it takes the phone back to the code box.
    await main.getByRole("button", { name: NEXT }).first().click();
    await expect(page.getByLabel("Your code"), "CONTROL: pressed on purpose, Enter another round code did not ask for a code").toBeVisible({ timeout: 30_000 });
    expect(await c.onTheRound(context), "CONTROL: pressed on purpose, the phone is still on the round").toBe(false);
    expect(await c.fifth(), "leaving for another round took the deciding hole off the club's card").toBe("A");
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await dropClub(mark);
  }
});
