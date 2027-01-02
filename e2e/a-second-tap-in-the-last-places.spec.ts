import { createHmac } from "node:crypto";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { live } from "./live";
import { prisma, makeClub, makeEvent, dropClub, addDays, dayIn, guestPass, gotoStages, memberSession, openCustomize, openRound, signIn, signInWith, type Club } from "./rounds-fixture";

/**
 * A SECOND TAP IN THE LAST PLACES NOBODY HAD WALKED (the Negative Tester, 2 Jan 2027).
 *
 * The fault: a press is answered, what it stood on leaves, and something else's press comes up under the finger, so a repeat
 * tap does something nobody chose. `useSecondTap` holds the lists that were proved (`a-second-tap-takes-nobody-else.spec.ts`).
 * These are the places the reader of that cure left to a browser, worst first:
 *
 *   the Bracket, the LAST result approved      the card of results leaves and the draw, or To play, comes up: a seat pressed
 *                                              on the draw is a result for a tie nobody chose, or the approved one taken back
 *   Confirm the result, a round code's card    the question leaves and the phone's Sign out comes up under it
 *   Confirm my card, a round code's card       the same, on a card somebody else keeps
 *   Remove a step, Level in the table          the next step of the chain comes up: how ties are settled changes twice
 *   "X won", a knockout's ties on Score entry  Undo is drawn on the same card: the result recorded and taken back
 *   Pin a notice, Announcements                the pinned notice goes to the top and another stands under the finger
 *   I'm in, a player's own Money               the same press is its opposite: asked, and taken back
 *   Forget me on this phone, a guest's header  the yes is drawn first, where the asking press began
 *
 * AND TWO QUESTIONS MADE BY HAND, which QA 85.4 left unsettled (the Test Engineer, 2 Jan 2027). Neither is `ConfirmButton`, so
 * neither has its hold: the answers are drawn, taking taps at once, in the row where the asking press stood.
 *
 *   Change result, the play-off for third      "Clear the result" is drawn in its place: the play-off's result cleared unread
 *   Didn't turn up, a league match on Teams    the two pairs' names are drawn in its place: a pair recorded as absent, and
 *                                              the match lost, by the tap that only asked who
 *
 * NOTHING HERE WAITS ON A SLOW OR A FAST MACHINE. The first tap is a real one (`page.mouse`, on a pixel). The repeat is made by
 * the page itself, in the FIRST FRAME in which something else that can be pressed stands on that pixel: a click of a finger's
 * kind (`detail` 1) on whatever is there. No tap is earlier than that one, so a press that takes it takes every repeat.
 *
 * A finger comes down anywhere on a press, not on its middle. So the first walk taps the middle, and the page says what came
 * up under the REST of the press too; each other press found there is walked again with the first tap on that part.
 *
 * The truth is read from the club's own rows (and, for a phone, from whether it still holds its way in), never from the screen.
 * Each try is written on the test. WHERE NOTHING COMES UP UNDER THE FINGER AT THAT SIZE THE ROW PASSES AND SAYS SO.
 *
 * The page's own scroll anchoring is switched off, as in `prizes-two-taps.spec.ts`: Safari has none.
 */

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

const secret = process.env.AUTH_SECRET ?? "dev-secret";
const sign = (v: string) => `${v}.${createHmac("sha256", secret).update(v).digest("base64url")}`;
const fingerprint = (v: string) => createHmac("sha256", secret).update(v).digest("base64url");
const newCode = () => `ZZ${Array.from({ length: 6 }, () => "ABCDEFGHJKMNPQRTWXYZ2346789"[Math.floor(Math.random() * 27)]).join("")}`;

/** Part of a press, as fractions of its width and height. */
type Part = { fx: number; fy: number };
const MIDDLE: Part = { fx: 0.5, fy: 0.5 };
/** The middle, and at most this many other parts of the press. */
const WALKS = 4;

type Made = {
  /** This browser made the person the place is for: the desk, a player, a phone on a round code, a guest. */
  enter: (context: BrowserContext, baseURL: string) => Promise<unknown>;
  /** The screen opened and drawn; answers the press, live. */
  open: (page: Page) => Promise<Locator>;
  /** What the club holds, in words that name what and for whom. */
  stored: (context: BrowserContext) => Promise<string>;
  /** What the first tap alone leaves the club holding. Asked after `open`. */
  after: () => string | RegExp;
  /** The rows put back as they were before anybody pressed. */
  again: () => Promise<unknown>;
  /** The first tap sends a save (a question it only opens sends none). */
  sends: boolean;
};

type Place = {
  key: string;
  says: string;
  /** What a repeat tap nobody meant would have done, for the failing sentence. */
  harm: string;
  make: (club: Club) => Promise<Made>;
};

const desk = (club: Club, event: string) => (context: BrowserContext, baseURL: string) => signIn(context, baseURL, club, event);

/** Eight by seed in a knockout, launched: the first quarter-final is seed 1 v seed 8 (`winners-0-0`). */
async function knockout(club: Club, name: string) {
  const m = await makeEvent(club, name, {
    status: "live",
    stages: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
    players: 8,
    event: { shape: "knockout", format: "match", qualifyMode: "overall", qualifyOverall: 8, bracketMode: "single", launchedAt: new Date() },
  });
  const nameOf = new Map(m.players.map((p) => [p.id, p.name]));
  const here = { eventId: m.event.id };
  return {
    ...m,
    here,
    results: async () => {
      const rows = await prisma.bracketWinner.findMany({ where: here, orderBy: { key: "asc" } });
      return `results on the draw: ${rows.map((w) => `${w.key} to ${nameOf.get(w.winnerId) ?? w.winnerId}`).join(", ") || "none"}`;
    },
  };
}

/** The Bracket with ONE result to approve, the top seed's, as a player's phone files it. */
function lastResult(view: string) {
  return async (club: Club): Promise<Made> => {
    const k = await knockout(club, "Knockout");
    const winner = k.players[0];
    return {
      enter: desk(club, k.event.id),
      open: async (page) => {
        await page.goto(`/bracket?${view}bust=${Date.now()}`);
        const press = page.getByRole("main").locator("section[aria-labelledby='reported-results']").getByRole("button", { name: /^Approve: / });
        await expect(press, "CONTROL: the Bracket does not offer the one result to approve").toBeVisible({ timeout: 30_000 });
        await live(press, "Approve");
        return press;
      },
      stored: k.results,
      after: () => `results on the draw: winners-0-0 to ${winner.name}`,
      again: async () => {
        await prisma.bracketWinner.deleteMany({ where: k.here });
        await prisma.bracketReport.deleteMany({ where: k.here });
        await prisma.bracketReport.create({ data: { ...k.here, key: "winners-0-0", winnerId: winner.id, result: "2&1", reportedById: winner.id, reportedBy: winner.name } });
      },
      sends: true,
    };
  };
}

/** Two players of a tournament scored by the players on a round code, whose round has one scorer a group and the end-of-round check. */
async function onACode(club: Club, name: string, stage: { type: string; format: string; description: string }) {
  const code = newCode();
  const m = await makeEvent(club, name, {
    status: "live",
    stages: [],
    players: 2,
    flights: 1,
    event: { format: "match", playerAccess: "code", scoreEntryBy: "players", scoreEntryWindow: "during", scoreApproval: "players", attestBy: "marker" },
  });
  const [keeper, follower] = m.players;
  const round = await prisma.stage.create({
    data: { eventId: m.event.id, position: 0, scoringBasis: "gross", holes: 9, nine: "front", accessCode: code, scoreKeeping: "group", endCheck: "on", ...stage },
  });
  /** The follower's phone, past the code: the cookie `/play` gives it. */
  const enter = (context: BrowserContext, baseURL: string) =>
    context.addCookies([
      { name: "ng_play", value: sign(`${round.id}:${follower.id}:${Date.now() + 12 * 60 * 60 * 1000}:${fingerprint(`round-code:${code}`).slice(0, 16)}`), url: baseURL },
    ]);
  const phone = async (context: BrowserContext) =>
    (await context.cookies()).some((c) => c.name === "ng_play" && c.value !== "") ? `${follower.name}'s phone is on the round` : `${follower.name}'s phone is SIGNED OUT of the round`;
  return { event: m.event.id, group: m.flights[0].id, round: round.id, keeper, follower, enter, phone };
}

const PLACES: Place[] = [
  {
    key: "bracket-draw",
    says: "Approve, the last result to approve on the Bracket, with the draw under it",
    harm: "recorded or took back a result on the draw that nobody pressed",
    make: lastResult("view=draw&"),
  },
  {
    key: "bracket-to-play",
    says: "Approve, the last result to approve on the Bracket, with To play under it",
    harm: "recorded or took back a result that nobody pressed",
    make: lastResult(""),
  },
  {
    key: "confirm-result",
    says: "Confirm the result on a round code's card",
    harm: "did more than confirm the result: the phone lost the round, or the result was disputed",
    make: async (club) => {
      const c = await onACode(club, "Code Singles", { type: "Single Match Stage", format: "Match Play", description: "Zz the code round" });
      // The keeper's phone entered it: five up with four to play.
      const holes = JSON.stringify(Array.from({ length: 9 }, (_, i) => (i < 5 ? "A" : null)));
      const match = await prisma.match.create({
        data: { eventId: c.event, stageId: c.round, groupId: c.group, round: 1, playerAId: c.keeper.id, playerBId: c.follower.id, teamAId: "", teamBId: "", holes, enteredById: c.keeper.id, scoreStatus: "pending", scoredAt: new Date() },
      });
      await prisma.scoringKeeper.create({ data: { eventId: c.event, stageId: c.round, groupKey: `match:${match.id}`, playerId: c.keeper.id } });
      return {
        enter: c.enter,
        open: async (page) => {
          await page.goto(`/play?bust=${Date.now()}`);
          const check = page.getByRole("region", { name: "Check the result" });
          const press = check.getByRole("button", { name: "Confirm the result" });
          await expect(press, "CONTROL: the phone on the round code is not asked to confirm the result").toBeVisible({ timeout: 30_000 });
          await live(press, "Confirm the result");
          return press;
        },
        stored: async (context) => {
          const row = await prisma.match.findUniqueOrThrow({ where: { id: match.id }, select: { scoreStatus: true } });
          return `${c.keeper.name} v ${c.follower.name}: the result is ${row.scoreStatus}; ${await c.phone(context)}`;
        },
        after: () => `${c.keeper.name} v ${c.follower.name}: the result is confirmed; ${c.follower.name}'s phone is on the round`,
        again: () => prisma.match.update({ where: { id: match.id }, data: { scoreStatus: "pending", attestedBy: "[]" } }),
        sends: true,
      };
    },
  },
  {
    key: "confirm-card",
    says: "Confirm my card on a round code's card that another phone keeps",
    harm: "did more than confirm the card: the phone lost the round, or the card was disputed",
    make: async (club) => {
      const c = await onACode(club, "Code Medal", { type: "Stroke Play Round", format: "Individual Stroke Play", description: "Zz the code medal" });
      const group = [c.keeper.id, c.follower.id];
      await prisma.stage.update({
        where: { id: c.round },
        data: {
          teeSheetPublished: true,
          teeSheet: JSON.stringify({ savedAt: new Date().toISOString(), startType: "tee", groups: [{ name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: group }] }),
        },
      });
      await prisma.scoringKeeper.create({ data: { eventId: c.event, stageId: c.round, groupKey: `tee:${[...group].sort().join(",")}`, playerId: c.keeper.id } });
      const mine = { eventId: c.event, stageId: c.round, playerId: c.follower.id };
      return {
        enter: c.enter,
        open: async (page) => {
          await page.goto(`/play?bust=${Date.now()}`);
          const check = page.getByRole("region", { name: "Check your card" });
          const press = check.getByRole("button", { name: "Confirm my card" });
          await expect(press, "CONTROL: the phone that follows the group's card is not asked to confirm its own").toBeVisible({ timeout: 30_000 });
          await live(press, "Confirm my card");
          return press;
        },
        stored: async (context) => {
          const row = await prisma.scorecard.findFirst({ where: mine, select: { status: true } });
          return `${c.follower.name}'s card is ${row?.status ?? "gone"}; ${await c.phone(context)}`;
        },
        // Signed by its player; approved at once where the players settle it.
        after: () => new RegExp(`card is (certified|approved); ${c.follower.name}'s phone is on the round$`),
        again: async () => {
          await prisma.scorecard.deleteMany({ where: mine });
          // As the scorer's save writes it: every hole in.
          await prisma.scorecard.create({ data: { ...mine, strokes: JSON.stringify(new Array(9).fill(5)) } });
        },
        sends: true,
      };
    },
  },
  {
    key: "tiebreak",
    says: "Remove the first step of Level in the table, on Rounds & formats",
    harm: "took out a step of the chain that nobody removed, so ties in the table are settled another way",
    make: async (club) => {
      const chain = ["head-to-head", "most-wins", "toughest-6"];
      const m = await makeEvent(club, "Autumn Groups", {
        stages: [{ type: "Round Robin", format: "Match Play" }, { type: "Round Robin", format: "Match Play" }],
        event: { tiebreakers: JSON.stringify(chain) },
      });
      return {
        enter: desk(club, m.event.id),
        open: async (page) => {
          await gotoStages(page);
          const card = await openRound(page, m.stages[0].id);
          await openCustomize(card);
          await card.getByRole("button", { name: "Change: Level in the table", exact: true }).click();
          const press = card.getByRole("button", { name: "Remove Head-to-head result", exact: true });
          await expect(press, "CONTROL: Level in the table does not list its first step").toBeVisible({ timeout: 20_000 });
          await live(press, "Remove Head-to-head result");
          return press;
        },
        stored: async () => `level in the table is settled by: ${(JSON.parse((await prisma.event.findUniqueOrThrow({ where: { id: m.event.id } })).tiebreakers) as string[]).join(", ") || "nothing"}`,
        after: () => "level in the table is settled by: most-wins, toughest-6",
        again: () => prisma.event.update({ where: { id: m.event.id }, data: { tiebreakers: JSON.stringify(chain) } }),
        sends: true,
      };
    },
  },
  {
    key: "tie-won",
    says: "a player's “won” on a knockout's first tie, on Score entry",
    harm: "took the result back, or recorded one on a tie nobody pressed",
    make: async (club) => {
      const k = await knockout(club, "Ties");
      let expected = "CONTROL: the screen was not opened";
      return {
        enter: desk(club, k.event.id),
        open: async (page) => {
          await page.goto(`/entry?round=${k.stages[0].id}&bust=${Date.now()}`);
          const tie = page.getByRole("main").locator("li[data-tie]").first();
          await expect(tie, "CONTROL: Score entry does not list the knockout's ties").toBeVisible({ timeout: 30_000 });
          const press = tie.getByRole("button", { name: / won$/ }).first();
          await expect(press, "CONTROL: the first tie has no press for who won").toBeVisible();
          await live(press, "the first tie's winner");
          const who = ((await press.textContent()) ?? "").replace(/\s+/g, " ").trim().replace(/ won$/, "");
          expected = `results on the draw: ${await tie.getAttribute("data-tie")} to ${who}`;
          return press;
        },
        stored: k.results,
        after: () => expected,
        again: () => prisma.bracketWinner.deleteMany({ where: k.here }),
        sends: true,
      };
    },
  },
  {
    key: "third-clear",
    says: "Change result on the play-off for third, on Score entry",
    harm: "cleared the play-off's result, and nobody read the question",
    make: async (club) => {
      // Four by seed: 1 v 4 and 2 v 3 played, and the play-off between the two beaten won 3&2 (three up after sixteen).
      const m = await makeEvent(club, "Club Knockout", {
        status: "live",
        stages: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
        players: 4,
        event: { shape: "knockout", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single" },
      });
      const ko = m.stages[0];
      await prisma.stage.update({ where: { id: ko.id }, data: { thirdPlace: true } });
      await prisma.event.update({ where: { id: m.event.id }, data: { bracketDraw: JSON.stringify(m.players.map((p) => p.id)) } });
      await prisma.bracketWinner.createMany({
        data: [
          { eventId: m.event.id, key: "winners-0-0", winnerId: m.players[0].id, result: "3&2" },
          { eventId: m.event.id, key: "winners-0-1", winnerId: m.players[2].id, result: "1 up" },
        ],
      });
      const [a, b] = [m.players[3], m.players[1]];
      const won = JSON.stringify([...Array(3).fill("A"), ...Array(13).fill("H"), null, null]);
      const carrier = await prisma.group.create({ data: { eventId: m.event.id, stageId: ko.id, isCarrier: true, name: "Play-off for third", position: 10 } });
      const playOff = await prisma.match.create({
        data: { eventId: m.event.id, stageId: ko.id, groupId: carrier.id, round: 0, playerAId: a.id, playerBId: b.id, teamAId: "", teamBId: "", holes: won, scoreStatus: "pending", scoredAt: new Date() },
      });
      return {
        enter: desk(club, m.event.id),
        open: async (page) => {
          await page.goto(`/entry?round=${ko.id}&bust=${Date.now()}`);
          const card = page.getByRole("main").getByRole("listitem", { name: /^Play-off for third: / });
          await expect(card, "CONTROL: Score entry does not show the play-off for third with its result").toContainText(`${a.name} won: third place.`, { timeout: 30_000 });
          const press = card.getByRole("button", { name: "Change result, play-off for third" });
          await expect(press, "CONTROL: the play-off's card has no Change result").toBeVisible();
          await live(press, "Change result");
          return press;
        },
        stored: async () => {
          const holes = JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: playOff.id }, select: { holes: true } })).holes) as (string | null)[];
          const played = holes.filter((h) => h !== null).length;
          const up = holes.filter((h) => h === "A").length - holes.filter((h) => h === "B").length;
          return `the play-off for third, ${a.name} v ${b.name}: ${played ? `${a.name} ${up} up after ${played}` : "NO RESULT"}`;
        },
        // The press only asks.
        after: () => `the play-off for third, ${a.name} v ${b.name}: ${a.name} 3 up after 16`,
        again: () => prisma.match.update({ where: { id: playOff.id }, data: { holes: won, scoreStatus: "pending", scoredAt: new Date() } }),
        sends: false,
      };
    },
  },
  {
    key: "absent-pair",
    says: "Didn't turn up, on a league match on Teams",
    harm: "recorded a pair as not turning up, and nobody chose which",
    make: async (club) => {
      // Two clubs, two four-balls a meeting, a point a match; the week is drawn by the screen itself, as a secretary draws it.
      const m = await makeEvent(club, "Thursday Interclub", {
        status: "live",
        stages: [{ type: "Round Robin", format: "Four-Ball", holes: 9, playedOn: addDays(dayIn(""), 7) }],
        players: 8,
        event: { leaguePoints: "match", leaguePairs: 2 },
      });
      const week = m.stages[0];
      const nameOf = new Map<string, string>();
      for (const [c, name] of ["Ardlui", "Balfron"].entries()) {
        const g = await prisma.group.create({ data: { eventId: m.event.id, name: `${club.mark} ${name}`, position: c } });
        const own = m.players.slice(c * 4, c * 4 + 4);
        await prisma.player.updateMany({ where: { id: { in: own.map((p) => p.id) } }, data: { groupId: g.id } });
        for (const k of [0, 1]) {
          const pair = await prisma.team.create({
            data: {
              eventId: m.event.id,
              stageId: week.id,
              name: `${name} pair ${k + 1}`,
              seed: k + 1,
              clubGroupId: g.id,
              members: { create: own.slice(k * 2, k * 2 + 2).map((p, position) => ({ playerId: p.id, position })) },
            },
          });
          nameOf.set(pair.id, pair.name);
        }
      }
      const here = { eventId: m.event.id, stageId: week.id };
      const matches = () => prisma.match.findMany({ where: here, select: { teamAId: true, teamBId: true, absentSide: true, forfeitedBy: true }, orderBy: { round: "asc" } });
      const said = (r: { absentSide: string; forfeitedBy: string }) => r.absentSide !== "" || r.forfeitedBy !== "";
      return {
        enter: desk(club, m.event.id),
        open: async (page) => {
          await page.goto(`/teams?round=${week.id}&bust=${Date.now()}`);
          if ((await matches()).length === 0) {
            const draw = page.getByRole("main").getByRole("button", { name: "Draw this week", exact: true });
            await expect(draw, "CONTROL: Teams does not offer Draw this week").toBeVisible({ timeout: 30_000 });
            await live(draw, "Draw this week");
            await draw.click();
            await expect.poll(async () => (await matches()).length, { timeout: 30_000, message: "CONTROL: the week's two four-balls were not stored" }).toBe(2);
            await page.goto(`/teams?round=${week.id}&bust=${Date.now()}`);
          }
          const press = page.getByRole("main").getByRole("button", { name: /^Didn.t turn up: \S+ pair 1 v \S+ pair 1$/ });
          await expect(press, "CONTROL: the first pairs' match has no Didn't turn up").toBeVisible({ timeout: 30_000 });
          await live(press, "Didn't turn up");
          return press;
        },
        stored: async () => {
          const absent = (await matches())
            .filter(said)
            .map((r) => `${nameOf.get(r.teamAId) ?? r.teamAId} v ${nameOf.get(r.teamBId) ?? r.teamBId}: ${r.absentSide === "both" ? "NEITHER PAIR" : (nameOf.get(r.absentSide) ?? (r.absentSide || r.forfeitedBy))} DID NOT TURN UP`);
          return `the week's matches: ${absent.join("; ") || "everybody is still to play"}`;
        },
        // The press only asks who.
        after: () => "the week's matches: everybody is still to play",
        // A match somebody was recorded absent from is drawn again by the screen: the week has no result to keep.
        again: async () => {
          if ((await matches()).some(said)) await prisma.match.deleteMany({ where: here });
        },
        sends: false,
      };
    },
  },
  {
    key: "pin",
    says: "Pin the last of three notices on Announcements",
    harm: "pinned or unpinned a notice that nobody pressed",
    make: async (club) => {
      const m = await makeEvent(club, "Notices", { stages: [{}], players: 1 });
      const titles = ["Zz Acorn", "Zz Birch", "Zz Cedar"];
      // Newest first on the screen: Acorn, Birch, Cedar.
      for (const [i, title] of titles.entries()) {
        await prisma.announcement.create({ data: { eventId: m.event.id, title, createdAt: new Date(Date.now() - (i + 1) * 60_000) } });
      }
      return {
        enter: desk(club, m.event.id),
        open: async (page) => {
          await page.goto(`/announcements?bust=${Date.now()}`);
          const press = page.getByRole("main").getByRole("button", { name: "Pin “Zz Cedar”", exact: true });
          await expect(press, "CONTROL: Announcements does not list the third notice with its pin").toBeVisible({ timeout: 30_000 });
          await live(press, "the third notice's pin");
          return press;
        },
        stored: async () => {
          const rows = await prisma.announcement.findMany({ where: { eventId: m.event.id, pinned: true }, orderBy: { title: "asc" } });
          return `pinned to the top of the players' Today: ${rows.map((a) => a.title).join(", ") || "nothing"}`;
        },
        after: () => "pinned to the top of the players' Today: Zz Cedar",
        again: () => prisma.announcement.updateMany({ where: { eventId: m.event.id }, data: { pinned: false } }),
        sends: true,
      };
    },
  },
  {
    key: "im-in",
    says: "I'm in, on a player's own Money",
    harm: "took the player's own asking back, or did something else in their name",
    make: async (club) => {
      const m = await makeEvent(club, "Heath", { stages: [{}], players: 4, event: { moneyMode: "split" } });
      const me = m.players[0];
      const pot = await prisma.contest.create({ data: { eventId: m.event.id, stageId: m.stages[0].id, kind: "closest-pin", name: "Zz nearest the pin", hole: 7, buyInCents: 500, createdBy: "zz" } });
      const { session } = await memberSession(m.event.id, me.email, me.name);
      return {
        enter: (context, baseURL) => signInWith(context, baseURL, session, m.event.id),
        open: async (page) => {
          await page.goto(`/me/money?bust=${Date.now()}`);
          const press = page.getByRole("main").getByRole("button", { name: /^I[’']m in$/ });
          await expect(press, "CONTROL: the player's Money does not offer the contest").toBeVisible({ timeout: 30_000 });
          await live(press, "I'm in");
          return press;
        },
        stored: async () => {
          const rows = await prisma.contestEntry.findMany({ where: { contestId: pot.id } });
          const mine = rows.find((r) => r.playerId === me.id);
          const others = rows.filter((r) => r.playerId !== me.id).length;
          return `${me.name} and Zz nearest the pin: ${mine ? (mine.confirmed ? "in" : "has asked to join") : "has not asked"}${others ? `; ${others} more entered` : ""}`;
        },
        after: () => `${me.name} and Zz nearest the pin: has asked to join`,
        again: () => prisma.contestEntry.deleteMany({ where: { contestId: pot.id } }),
        sends: true,
      };
    },
  },
  {
    key: "guest-forget",
    says: "Forget me on this phone, in a guest's header",
    harm: "forgot the guest on this phone, and nobody read the question",
    make: async (club) => {
      const m = await makeEvent(club, "Guest day", { status: "live", stages: [{}], players: 2 });
      const link = await guestPass(m.event.id, m.players[0].id);
      const held = `${m.players[0].name}, a guest: this phone holds their link`;
      return {
        enter: (context, baseURL) => context.addCookies([{ name: "ng_guest", value: link.cookie, url: baseURL }]),
        open: async (page) => {
          await page.goto(`/me?bust=${Date.now()}`);
          const press = page.getByRole("button", { name: "Forget me on this phone" });
          await expect(press, "CONTROL: the guest's screen does not offer Forget me on this phone").toBeVisible({ timeout: 30_000 });
          await live(press, "Forget me on this phone");
          return press;
        },
        stored: async (context) => ((await context.cookies()).some((c) => c.name === "ng_guest" && c.value !== "") ? held : `${m.players[0].name}, a guest: this phone has FORGOTTEN their link`),
        // The press only asks.
        after: () => held,
        again: async () => {},
        sends: false,
      };
    },
  },
];

/** The saves this page sends from now on: how many, how many are still out, and when the last answer came. */
type Saves = { sent: number; out: number; heard: number };
function savesOf(page: Page): Saves {
  const saves: Saves = { sent: 0, out: 0, heard: 0 };
  const mine = new Set<unknown>();
  page.on("request", (req) => {
    if (req.method() !== "POST" || !req.headers()["next-action"]) return;
    mine.add(req);
    saves.sent++;
    saves.out++;
  });
  const done = (req: unknown) => {
    if (!mine.delete(req)) return;
    saves.out--;
    saves.heard = Date.now();
  };
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  return saves;
}
/** Every save answered, and the screen given time to draw the answer. */
const settled = (saves: Saves, what: string) => expect.poll(() => saves.out === 0 && Date.now() - saves.heard > 600, { timeout: 30_000, message: `${what}: a save is still out` }).toBe(true);

/** The control a finger is about to tap, a little under the middle of the screen, and the page held still. */
async function stand(page: Page, control: Locator) {
  await control.scrollIntoViewIfNeeded();
  const r = (await control.boundingBox())!;
  await page.evaluate((top) => window.scrollBy(0, top - innerHeight * 0.55), r.y + r.height / 2);
  await page.waitForTimeout(250);
}

/** What the page says of one walk. */
type Repeat = {
  /** What the first tap came down on. */
  first: string;
  /** What the repeat came down on, or what stood there when nothing to press came. */
  second: string;
  /** ms between the spot changing and the repeat; -1 where no repeat was made. */
  ms: number;
  /** The spot held something else after the first tap. */
  changed: boolean;
  /** Other presses that stood under the REST of the tapped press at that moment, each with a part of it to tap. */
  near: Array<Part & { on: string }>;
};

/**
 * THE REPEAT TAP, MADE BY THE PAGE. From the next tap on: the page remembers its pixel and what it came down on, and in the
 * first frame in which another press that takes taps stands on that pixel it clicks it as a finger does (`detail` 1). Where
 * none comes (no save out, and half a second gone since the spot changed) it says what stood there. Answers through `zzRepeat`.
 */
async function arm(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { zzRepeat: Promise<unknown>; fetch: typeof fetch };
    const PRESS = "button, a[href], label, summary, input, select, [role='button'], [role='tab']";
    const words = (el: Element) => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
    const greyed = (el: Element) => (el as HTMLButtonElement).disabled === true;
    const pressAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest(PRESS) ?? null;
    const say = (el: Element | null) => (el ? `the press "${words(el)}"${greyed(el) ? " (greyed)" : ""}${el.closest("[data-held]") ? " (held: it takes no tap yet)" : ""}` : "nothing to press");

    // The saves still out, so a press that is greyed while its answer is on the way is waited for.
    let out = 0;
    let quiet = performance.now();
    const real = w.fetch.bind(window);
    w.fetch = ((...a: Parameters<typeof fetch>) => {
      const how = a[1]?.method ?? (a[0] instanceof Request ? a[0].method : "GET");
      const post = how.toUpperCase() === "POST";
      if (post) out++;
      return real(...a).finally(() => {
        if (!post) return;
        out--;
        quiet = performance.now();
      });
    }) as typeof fetch;

    w.zzRepeat = new Promise((done) => {
      const first = (e: PointerEvent) => {
        removeEventListener("pointerdown", first, true);
        const x = e.clientX;
        const y = e.clientY;
        const tapped = pressAt(x, y);
        const was = tapped ? words(tapped) : "";
        const firstOn = say(tapped);
        const box = tapped?.getBoundingClientRect();
        const began = performance.now();
        let changedAt = 0;
        /** What else stands under the rest of the press that was tapped. */
        const near = (under: Element | null) => {
          const found: Array<{ fx: number; fy: number; on: string }> = [];
          if (!box) return found;
          for (const fy of [0.5, 0.25, 0.75]) {
            for (const fx of [0.1, 0.3, 0.7, 0.9, 0.5]) {
              const p = pressAt(box.left + box.width * fx, box.top + box.height * fy);
              if (!p || p === under || p === tapped || greyed(p)) continue;
              const on = say(p);
              if (!found.some((f) => f.on === on)) found.push({ fx, fy, on });
            }
          }
          return found;
        };
        const frame = () => {
          const now = performance.now();
          const p = pressAt(x, y);
          if (!changedAt && (p !== tapped || (p !== null && words(p) !== was))) changedAt = now;
          if (out > 0) quiet = now;
          if (changedAt && p && !greyed(p)) {
            const answer = { first: firstOn, second: say(p), ms: Math.round(now - changedAt), changed: true, near: near(p) };
            p.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: y }));
            done(answer);
            return;
          }
          if (changedAt && now - Math.max(quiet, changedAt) > 500) {
            done({ first: firstOn, second: say(p), ms: -1, changed: true, near: near(p) });
            return;
          }
          if (!changedAt && now - began > 20_000) {
            done({ first: firstOn, second: "the press that was tapped, unchanged", ms: -1, changed: false, near: [] });
            return;
          }
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      };
      addEventListener("pointerdown", first, true);
    });
  });
}

for (const place of PLACES) {
  test(`${place.says}: a tap on the same spot as soon as something else stands there does nothing nobody chose`, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const mark = `zz-last-${place.key}-${testInfo.project.name}-${testInfo.workerIndex}w`;
    const club = await makeClub(mark);
    try {
      const m = await place.make(club);
      const saves = savesOf(page);
      const wide = page.viewportSize()?.width ?? 0;
      const parts: Part[] = [MIDDLE];

      for (let i = 0; i < parts.length && i < WALKS; i++) {
        const part = parts[i];
        await m.again();
        await m.enter(context, baseURL!);
        const press = await m.open(page);
        const after = m.after();
        const holds = (held: string) => (typeof after === "string" ? held === after : after.test(held));
        await page.addStyleTag({ content: "* { overflow-anchor: none !important }" });
        await stand(page, press);
        const box = (await press.boundingBox())!;
        const at = { x: Math.round(box.x + box.width * part.fx), y: Math.round(box.y + box.height * part.fy) };
        await arm(page);
        const sentBefore = saves.sent;
        // Asked before the tap, so a page that leaves (a phone signed out reloads) has answered first.
        const answer = page.evaluate(() => (window as unknown as { zzRepeat: Promise<unknown> }).zzRepeat).catch(() => null) as Promise<Repeat | null>;
        await page.mouse.click(at.x, at.y);
        const r = await answer;

        // Nothing is read until no save is out, and the screen has had time to send one.
        await page.waitForTimeout(700);
        await settled(saves, place.says);
        await page.waitForTimeout(300);
        await settled(saves, place.says);
        const held = await m.stored(context);

        const where = `${wide} px wide, the first tap at (${at.x}, ${at.y})${i ? `, ${Math.round(part.fx * 100)}% across the press and ${Math.round(part.fy * 100)}% down it` : ", the middle of the press"}`;
        const said = r
          ? `${place.says}, ${where}: it came down on ${r.first}; ${
              r.ms >= 0 ? `${r.ms} ms after that spot changed, the repeat tap came down on ${r.second}` : `no repeat was made, for the spot held ${r.second}`
            }; saves sent ${saves.sent - sentBefore}; the club holds: ${held}`
          : `${place.says}, ${where}: the page left before it said what the taps came down on; the club holds: ${held}`;
        testInfo.annotations.push({ type: "tries", description: said });
        testInfo.annotations.push({
          type: "answer",
          description: !r
            ? `at ${wide} px the page left`
            : r.ms >= 0
              ? `AT ${wide} px ${r.second.toUpperCase()} COMES UP UNDER THE FINGER where "${place.says}" stood`
              : `at ${wide} px nothing to press comes up under this part of the press: a pass here, which says nothing of another size`,
        });

        expect(r, `CONTROL: ${said}`).not.toBeNull();
        expect(r!.first, `CONTROL: the first tap did not come down on a press that takes taps: ${said}`).toMatch(/^the press "[^"]+"$/);
        expect(r!.changed, `CONTROL: the first tap was not taken: 20 s later the same press stood on its spot. ${said}`).toBe(true);
        if (m.sends) expect(saves.sent, `CONTROL: the first tap sent nothing to the club: ${said}`).toBeGreaterThan(sentBefore);
        expect.soft(holds(held), `a repeat tap where the press stood ${place.harm}. It should hold "${String(after)}". ${said}`).toBe(true);

        // The rest of the press: each other press that came up under it is walked once, with the first tap on that part.
        if (i === 0) for (const n of r!.near) parts.push({ fx: n.fx, fy: n.fy });
      }
    } finally {
      await dropClub(mark);
    }
  });
}

test.afterAll(async () => {
  await prisma.$disconnect();
});
