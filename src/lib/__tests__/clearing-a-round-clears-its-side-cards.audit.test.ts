import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * CLEARING A ROUND UN-PLAYS IT FOR EVERYBODY, WHATEVER CARD THEY KEPT (N4; GPL ruling 11 Dec 2026).
 *
 * `clearRoundScores` deleted players' cards, blanked matches and, on a whole-round clear, released the round's frozen
 * handicaps and every side's start; it never touched `TeamScorecard`. So a scramble or best-ball round cleared "0 cards"
 * with no audit line, and kept every side's card while the freeze those cards were priced off was gone: a net score
 * nobody played off. A selection never reached a team match (its sides are `teamAId` / `teamBId`), a signed-off match
 * was reset without a word, and the clear was several statements, not one transaction.
 *
 * Through the real `clearRoundScores`, signed in as the Organizer, on a zz- club (invented names, `@example.invalid`):
 *
 *   - refused, with every table unchanged: a signed-off match (team, and singles in a selection), a round marked
 *     finished, a round a cut was made from;
 *   - a selection: a partner's own side card only; a one-ball side's one card; a team match, both sides' cards. The
 *     freeze and every side's start stay;
 *   - a failure on the clear's last statement clears nothing (one transaction);
 *   - a whole round, three shapes: side cards 0, freeze released with the committee's override kept, starts gone,
 *     matches blank and pending, sides, members, matches and tee times kept, the league play-off for the round gone,
 *     `cleared` equal to what went, an audit line naming each kind;
 *   - a committee decision that OVERTURNED a league result (`overrode: true`, a written reason, no undo) survives the
 *     whole-round clear with its reason, and the result and the audit line name it as kept (PE review of #1739, C1);
 *   - after every clear, no round holds a released freeze and a returned side card at once;
 *   - a control round, and every money table, byte for byte as they were;
 *   - re-scored after the clear with a new index, the new freeze takes the new figure.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/clearing-a-round-clears-its-side-cards.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-clear-side-cards";

const session = { email: `${TAG}@example.invalid`, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

/** Set to make the clear's LAST statement (a side's start, `sideStartsAgain`) throw: the one transaction is pinned. */
const fault = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/services/side-in-round", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/services/side-in-round")>();
  return {
    ...real,
    sideStartsAgain: async (...args: Parameters<typeof real.sideStartsAgain>) => {
      if (fault.on) throw new Error("zz: the clear's last statement failed");
      return real.sideStartsAgain(...args);
    },
  };
});

const { clearAsShown: clearRoundScores } = await import("./clear-as-shown");
const { freezeRoundHandicaps } = await import("@/lib/services/round-handicap");
const { writeScorecard } = await import("@/lib/services/scorecard-write");
const { DEFAULT_SETTINGS } = await import("@/lib/tournament-settings");
const { correctionColumns } = await import("./correction-fixture");

let eventId = "";
let flightId = "";
const stage: Record<string, string> = {};
const player: Record<string, string> = {};
const side: Record<string, string> = {};
const match: Record<string, string> = {};

const FULL = JSON.stringify(new Array(18).fill(4));
const PLAYED = JSON.stringify(new Array(18).fill("H"));
const BLANK = JSON.stringify(new Array(18).fill(null));
/** The committee's written reason for overturning a league result (invented). */
const OVERTURNED = "zz: East fielded an ineligible side; the match is awarded to West";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function person(key: string, handicap = 10.4) {
  player[key] = (
    await prisma.player.create({
      data: { eventId, groupId: flightId, name: `${TAG} ${key}`, email: `${TAG}.${key}@example.invalid`, seed: Object.keys(player).length + 1, status: "confirmed", handicap },
    })
  ).id;
}

async function sideOf(stageKey: string, key: string, members: string[]) {
  side[key] = (await prisma.team.create({ data: { eventId, stageId: stage[stageKey], name: `${TAG} side ${key}`, seed: Object.keys(side).length + 1 } })).id;
  for (const m of members) await person(m);
  await prisma.teamMember.createMany({ data: members.map((m, position) => ({ teamId: side[key], playerId: player[m], position })) });
}

async function round(key: string, position: number, data: { type: string; format: string; closedAt?: Date; cutEnabled?: boolean; cutMadeAt?: Date }) {
  stage[key] = (await prisma.stage.create({ data: { eventId, position, holes: 18, scoringBasis: "gross", ...data } })).id;
}

async function teamMatch(stageKey: string, key: string, a: string, b: string, scoreStatus = "pending") {
  match[key] = (
    await prisma.match.create({
      data: { eventId, stageId: stage[stageKey], groupId: flightId, round: 1, playerAId: "", playerBId: "", teamAId: side[a], teamBId: side[b], holes: PLAYED, scoreStatus },
    })
  ).id;
}

/** A side card: the side's own (`who` empty), or a partner's, in a match or a medal. */
const sideCard = (stageKey: string, sideKey: string, who: string, matchKey = "") =>
  prisma.teamScorecard.create({ data: { eventId, stageId: stage[stageKey], teamId: side[sideKey], playerId: who ? player[who] : "", matchId: matchKey ? match[matchKey] : "", strokes: FULL } });

/** Every result row of the event, as stored: what a refusal or a failed clear must leave exactly as it was. */
async function results(stageKey?: string) {
  const where = { eventId, ...(stageKey ? { stageId: stage[stageKey] } : {}) };
  const byId = <T extends { id: string }>(rows: T[]) => [...rows].sort((x, y) => x.id.localeCompare(y.id));
  return JSON.stringify({
    scorecards: byId(await prisma.scorecard.findMany({ where })),
    sideCards: byId(await prisma.teamScorecard.findMany({ where })),
    matches: byId(await prisma.match.findMany({ where })),
    matchCards: byId(await prisma.matchScorecard.findMany({ where: { eventId, ...(stageKey ? { match: { stageId: stage[stageKey] } } : {}) } })),
    handicaps: byId(await prisma.roundHandicap.findMany({ where })),
    starts: byId(await prisma.sideInRound.findMany({ where })),
    playoffs: byId(await prisma.leaguePlayoffHole.findMany({ where })),
  });
}

/** Every money row of the event: a clear is not a money action. */
async function money() {
  const where = { eventId };
  return JSON.stringify({
    pots: await prisma.skinsPot.findMany({ where, orderBy: { id: "asc" } }),
    games: await prisma.sideGame.findMany({ where, orderBy: { id: "asc" } }),
    contests: await prisma.contest.findMany({ where, orderBy: { id: "asc" } }),
    prizes: await prisma.prize.findMany({ where, orderBy: { id: "asc" } }),
    settlements: await prisma.settlement.findMany({ where, orderBy: { id: "asc" } }),
    expenses: await prisma.expense.findMany({ where, orderBy: { id: "asc" } }),
  });
}

/** The shape of the draw: what a clear never removes. */
async function draw(stageKey: string) {
  const teams = await prisma.team.findMany({ where: { eventId, stageId: stage[stageKey] }, select: { id: true } });
  return {
    sides: teams.length,
    members: await prisma.teamMember.count({ where: { teamId: { in: teams.map((t) => t.id) } } }),
    matches: await prisma.match.count({ where: { eventId, stageId: stage[stageKey] } }),
    teeSheet: (await prisma.stage.findUniqueOrThrow({ where: { id: stage[stageKey] }, select: { teeSheet: true } })).teeSheet,
  };
}

const frozenCount = (stageKey: string) => prisma.roundHandicap.count({ where: { eventId, stageId: stage[stageKey], frozen: { not: null } } });
const returned = (strokes: string) => (JSON.parse(strokes) as unknown[]).some((s) => typeof s === "number" && s > 0);

/**
 * THE INVARIANT QA NAMED: no round holds a released freeze and a returned side card at once. A side card is priced off
 * the freeze; with the freeze gone it would be re-priced off whatever the indexes are now.
 */
async function noSideCardOutlivesItsFreeze() {
  for (const key of ["scr", "bb", "fb", "ctl"]) {
    const cards = await prisma.teamScorecard.findMany({ where: { eventId, stageId: stage[key] }, select: { strokes: true } });
    const held = cards.filter((c) => returned(c.strokes)).length;
    if (held > 0) expect(await frozenCount(key), `${key}: ${held} side cards are held with the freeze released`).toBeGreaterThan(0);
  }
}

/**
 * What a clear of the round should remove: player cards, side cards, matches that held a result, and a league
 * play-off hole settled on a level meeting (never a committee decision that overturned a result: that is kept).
 */
async function owed(stageKey: string) {
  const where = { eventId, stageId: stage[stageKey] };
  const matches = await prisma.match.findMany({ where, select: { holes: true, scoreStatus: true } });
  return (
    (await prisma.scorecard.count({ where })) +
    (await prisma.teamScorecard.count({ where })) +
    (await prisma.leaguePlayoffHole.count({ where: { ...where, overrode: false } })) +
    matches.filter((m) => m.scoreStatus !== "pending" || (JSON.parse(m.holes) as unknown[]).some((h) => h !== null)).length
  );
}

let ctlBefore = "";
let moneyBefore = "";

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const name = `${TAG} pairs`;
  eventId = (
    await prisma.event.create({
      data: {
        organizationId: org.id,
        name,
        status: "live",
        // Clearing scores asks the rounds' lock: opened by a committee correction.
        ...correctionColumns(name, "rounds"),
        dates: "",
        course: "Home",
        city: "",
        address: "",
        regDeadline: "",
        shareToken: `${TAG}-${process.pid}-${Date.now()}`,
        customPars: JSON.stringify(new Array(18).fill(4)),
        customYards: JSON.stringify(new Array(18).fill(400)),
        customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      },
    })
  ).id;
  session.eventId = eventId;
  await prisma.account.create({ data: { eventId, email: session.email, name: session.name, role: "admin" } });
  flightId = (await prisma.group.create({ data: { eventId, name: `${TAG} flight`, position: 0 } })).id;

  await round("scr", 0, { type: "Stroke Play Round", format: "Scramble" });
  await round("bb", 1, { type: "Stroke Play Round", format: "Best Ball" });
  await round("fb", 2, { type: "Round Robin", format: "Four-Ball" });
  await round("ctl", 3, { type: "Stroke Play Round", format: "Best Ball" });
  await round("conf", 4, { type: "Round Robin", format: "Four-Ball" });
  await round("cs", 5, { type: "Round Robin", format: "Match Play" });
  await round("fin", 6, { type: "Stroke Play Round", format: "Stroke Play", closedAt: new Date() });
  await round("s1", 7, { type: "Stroke Play Round", format: "Stroke Play", closedAt: new Date() });
  await round("s2", 8, { type: "Stroke Play Round", format: "Stroke Play", cutEnabled: true, cutMadeAt: new Date() });

  // A scramble: one card a side.
  await sideOf("scr", "S1", ["sc1", "sc2"]);
  await sideOf("scr", "S2", ["sc3", "sc4"]);
  await sideOf("scr", "S3", ["sc5", "sc6"]);
  for (const s of ["S1", "S2", "S3"]) await sideCard("scr", s, "");
  // A best ball medal: each partner's own card, filed under the side.
  await sideOf("bb", "B1", ["bb1", "bb2"]);
  await sideOf("bb", "B2", ["bb3", "bb4"]);
  await sideOf("bb", "B3", ["bb5", "bb6"]);
  for (const [s, a, b] of [["B1", "bb1", "bb2"], ["B2", "bb3", "bb4"], ["B3", "bb5", "bb6"]]) {
    await sideCard("bb", s, a);
    await sideCard("bb", s, b);
  }
  // Four-ball match play: two matches, each partner's card filed under the match.
  await sideOf("fb", "F1", ["fb1", "fb2"]);
  await sideOf("fb", "F2", ["fb3", "fb4"]);
  await sideOf("fb", "F3", ["fb5", "fb6"]);
  await sideOf("fb", "F4", ["fb7", "fb8"]);
  await teamMatch("fb", "M1", "F1", "F2");
  await teamMatch("fb", "M2", "F3", "F4");
  for (const [m, s, a, b] of [["M1", "F1", "fb1", "fb2"], ["M1", "F2", "fb3", "fb4"], ["M2", "F3", "fb5", "fb6"], ["M2", "F4", "fb7", "fb8"]]) {
    await sideCard("fb", s, a, m);
    await sideCard("fb", s, b, m);
  }
  // The CONTROL: a second best ball round, the same sides' players, its own sides and cards.
  side.C1 = (await prisma.team.create({ data: { eventId, stageId: stage.ctl, name: `${TAG} side C1`, seed: 20 } })).id;
  side.C2 = (await prisma.team.create({ data: { eventId, stageId: stage.ctl, name: `${TAG} side C2`, seed: 21 } })).id;
  await prisma.teamMember.createMany({ data: [["C1", "bb1", 0], ["C1", "bb2", 1], ["C2", "bb3", 0], ["C2", "bb4", 1]].map(([s, p, position]) => ({ teamId: side[s as string], playerId: player[p as string], position: position as number })) });
  for (const [s, p] of [["C1", "bb1"], ["C1", "bb2"], ["C2", "bb3"], ["C2", "bb4"]]) await sideCard("ctl", s, p);
  // A team match signed off.
  await sideOf("conf", "K1", ["cf1", "cf2"]);
  await sideOf("conf", "K2", ["cf3", "cf4"]);
  await teamMatch("conf", "K", "K1", "K2", "confirmed");
  await sideCard("conf", "K1", "cf1", "K");
  // Singles: one match signed off, one not.
  for (const p of ["cs1", "cs2", "cs3", "cs4"]) await person(p);
  for (const [k, a, b, status] of [["CS1", "cs1", "cs2", "confirmed"], ["CS2", "cs3", "cs4", "pending"]]) {
    match[k] = (await prisma.match.create({ data: { eventId, stageId: stage.cs, groupId: flightId, round: 1, playerAId: player[a], playerBId: player[b], teamAId: "", teamBId: "", holes: PLAYED, scoreStatus: status } })).id;
  }
  // Medal cards in the finished round and in the round a cut was made from.
  for (const p of ["md1", "md2"]) await person(p);
  for (const [k, p] of [["fin", "md1"], ["s1", "md1"], ["s1", "md2"], ["s2", "md1"]]) {
    await prisma.scorecard.create({ data: { eventId, stageId: stage[k], playerId: player[p], strokes: FULL, status: "entered" } });
  }

  // Each played round froze at its first card; each best ball side has begun.
  for (const k of ["scr", "bb", "fb", "ctl", "conf", "cs", "s1"]) await freezeRoundHandicaps(eventId, stage[k]);
  for (const k of ["bb", "ctl"]) {
    const teams = await prisma.team.findMany({ where: { eventId, stageId: stage[k] }, select: { id: true } });
    await prisma.sideInRound.createMany({ data: teams.map((t) => ({ eventId, stageId: stage[k], teamId: t.id, beganAt: new Date(), thereAtFreeze: true })), skipDuplicates: true });
    await prisma.sideInRound.updateMany({ where: { eventId, stageId: stage[k] }, data: { beganAt: new Date() } });
  }
  // The committee's figure for one scramble player: a decision, not a score.
  await prisma.roundHandicap.updateMany({ where: { eventId, stageId: stage.scr, playerId: player.sc1 }, data: { override: 7 } });
  // A league play-off settled on the scramble round's results, and one on the control's.
  for (const k of ["scr", "ctl"]) await prisma.leaguePlayoffHole.create({ data: { eventId, stageId: stage[k], clubLowId: `${TAG}-low`, clubHighId: `${TAG}-high`, winnerId: `${TAG}-low`, decidedBy: "Zz Organizer" } });
  // Beside it, on the scramble round, the committee OVERTURNING a played result, with its written reason: a ruling.
  await prisma.leaguePlayoffHole.create({
    data: { eventId, stageId: stage.scr, clubLowId: `${TAG}-east`, clubHighId: `${TAG}-west`, winnerId: `${TAG}-west`, overrode: true, note: OVERTURNED, decidedBy: "Zz Organizer" },
  });
  // Money, all of it.
  await prisma.skinsPot.create({ data: { eventId, stageId: stage.scr } });
  await prisma.sideGame.create({ data: { eventId, stageId: stage.scr, kind: "nassau" } });
  await prisma.contest.create({ data: { eventId, name: `${TAG} nearest the pin` } });
  await prisma.prize.create({ data: { eventId, category: `${TAG} Low gross` } });
  await prisma.settlement.create({ data: { eventId, fromPlayerId: player.sc1, toPlayerId: player.sc2, cents: 1500 } });
  await prisma.expense.create({ data: { eventId, description: `${TAG} balls`, amountCents: 4000, paidBy: "Zz Organizer" } });

  ctlBefore = await results("ctl");
  moneyBefore = await money();
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("clearing a round un-plays it for everybody, whatever card they kept (N4)", () => {
  it("CONTROL: the fixture holds what the clears are about", async () => {
    expect(await prisma.teamScorecard.count({ where: { eventId, stageId: stage.scr } })).toBe(3);
    expect(await prisma.teamScorecard.count({ where: { eventId, stageId: stage.bb } })).toBe(6);
    expect(await prisma.teamScorecard.count({ where: { eventId, stageId: stage.fb } })).toBe(8);
    for (const k of ["scr", "bb", "fb", "ctl"]) expect(await frozenCount(k), `${k} did not freeze`).toBeGreaterThan(0);
    expect(await prisma.sideInRound.count({ where: { eventId, stageId: stage.bb, beganAt: { not: null } } })).toBe(3);
    // The scramble round holds one play-off settled on a level meeting and one committee decision overturning a result.
    expect(await prisma.leaguePlayoffHole.count({ where: { eventId, stageId: stage.scr, overrode: false } })).toBe(1);
    expect(await prisma.leaguePlayoffHole.count({ where: { eventId, stageId: stage.scr, overrode: true } })).toBe(1);
  });

  it("refuses a signed-off team match, a signed-off singles match in a selection, a finished round and a round a cut was made from, and changes nothing", async () => {
    const before = await results();
    const team = await clearRoundScores(stage.conf);
    expect(team).toEqual({ ok: false, cleared: 0, error: "One match here has been signed off. Reopen it first: clearing a signed-off match would delete the result and the record of who signed it." });
    const singles = await clearRoundScores(stage.cs, [player.cs1]);
    expect(singles.ok).toBe(false);
    expect(singles.cleared).toBe(0);
    expect(singles.error).toMatch(/^One match here has been signed off\. Reopen it first/);
    // Rounds 7 and 8 by their place in the tournament (nine playing rounds, in position order).
    expect(await clearRoundScores(stage.fin)).toEqual({ ok: false, cleared: 0, error: "Round 7 is marked finished. Unmark it on Rounds first, then clear it." });
    expect(await clearRoundScores(stage.s1)).toEqual({
      ok: false,
      cleared: 0,
      error: "A cut has been made from Round 8, so its scores can't be cleared. Undo the cut first: untick “This round is finished” on Round 8.",
    });
    expect(await results(), "a refusal changed a result").toBe(before);
    // The CONTROL: the other singles match, not signed off, is cleared, and the signed-off one is untouched.
    const other = await clearRoundScores(stage.cs, [player.cs3]);
    expect(other).toEqual({ ok: true, cleared: 1 });
    expect((await prisma.match.findUniqueOrThrow({ where: { id: match.CS2 } })).holes).toBe(BLANK);
    expect((await prisma.match.findUniqueOrThrow({ where: { id: match.CS1 } })).scoreStatus).toBe("confirmed");
  });

  it("a selection, partner cards: only the ticked partner's side cards go; the freeze and the side's start stay", async () => {
    const frozen = await frozenCount("bb");
    const began = await prisma.sideInRound.findUniqueOrThrow({ where: { stageId_teamId: { stageId: stage.bb, teamId: side.B1 } } });
    const res = await clearRoundScores(stage.bb, [player.bb1]);
    expect(res).toEqual({ ok: true, cleared: 1 });
    expect(await prisma.teamScorecard.count({ where: { stageId: stage.bb, playerId: player.bb1 } })).toBe(0);
    expect(await prisma.teamScorecard.count({ where: { stageId: stage.bb, playerId: player.bb2 } }), "his partner's card went too").toBe(1);
    expect(await prisma.teamScorecard.count({ where: { stageId: stage.bb } })).toBe(5);
    expect(await frozenCount("bb"), "a selection released the freeze").toBe(frozen);
    const after = await prisma.sideInRound.findUniqueOrThrow({ where: { stageId_teamId: { stageId: stage.bb, teamId: side.B1 } } });
    expect(after.beganAt?.getTime(), "a side still holding a card lost its start").toBe(began.beganAt?.getTime());
    await noSideCardOutlivesItsFreeze();
  });

  it("a selection, one-ball side: ticking one member clears the side's one card; the other sides' stay", async () => {
    const frozen = await frozenCount("scr");
    const res = await clearRoundScores(stage.scr, [player.sc3]);
    expect(res).toEqual({ ok: true, cleared: 1 });
    expect(await prisma.teamScorecard.count({ where: { stageId: stage.scr, teamId: side.S2 } })).toBe(0);
    for (const s of ["S1", "S3"]) expect(await prisma.teamScorecard.count({ where: { stageId: stage.scr, teamId: side[s] } }), s).toBe(1);
    expect(await frozenCount("scr")).toBe(frozen);
    await noSideCardOutlivesItsFreeze();
  });

  it("a selection, team match: the match is blank and both sides' cards are gone; the other match is untouched", async () => {
    const frozen = await frozenCount("fb");
    const res = await clearRoundScores(stage.fb, [player.fb1]);
    // Four side cards (both sides' partners) and the match.
    expect(res).toEqual({ ok: true, cleared: 5 });
    const m1 = await prisma.match.findUniqueOrThrow({ where: { id: match.M1 } });
    expect(m1.holes).toBe(BLANK);
    expect(m1.scoreStatus).toBe("pending");
    expect(await prisma.teamScorecard.count({ where: { matchId: match.M1 } })).toBe(0);
    expect((await prisma.match.findUniqueOrThrow({ where: { id: match.M2 } })).holes).toBe(PLAYED);
    expect(await prisma.teamScorecard.count({ where: { matchId: match.M2 } })).toBe(4);
    expect(await frozenCount("fb")).toBe(frozen);
    await noSideCardOutlivesItsFreeze();
  });

  it("a failure on the clear's last statement clears nothing: one transaction", async () => {
    const before = await results("scr");
    fault.on = true;
    try {
      await expect(clearRoundScores(stage.scr)).rejects.toThrow(/the clear's last statement failed/);
    } finally {
      fault.on = false;
    }
    expect(await results("scr"), "a clear that failed half-way left the round half cleared").toBe(before);
    expect(await prisma.auditLog.count({ where: { eventId, action: "clear-round-scores", detail: { contains: "from round" } } })).toBe(0);
  });

  for (const [key, label] of [["scr", "a scramble (one card a side)"], ["bb", "a best ball medal (partner cards)"], ["fb", "four-ball match play (team matches)"]] as const) {
    it(`the whole round, ${label}: every side card, the freeze and every start go; the draw and the committee's figure stay`, async () => {
      const shape = await draw(key);
      const due = await owed(key);
      expect(due, "nothing to clear: the case is vacuous").toBeGreaterThan(0);
      const res = await clearRoundScores(stage[key]);
      // The scramble round: its play-off result named apart from the cards, its committee decision kept. The others had neither.
      expect(res).toEqual({ ok: true, cleared: due, ...(key === "scr" ? { playoffs: 1, kept: 1 } : {}) });
      expect(await prisma.teamScorecard.count({ where: { eventId, stageId: stage[key] } }), "side cards outlived the clear").toBe(0);
      expect(await prisma.scorecard.count({ where: { eventId, stageId: stage[key] } })).toBe(0);
      expect(await frozenCount(key), "the freeze was not released").toBe(0);
      expect(await prisma.roundHandicap.count({ where: { eventId, stageId: stage[key], frozenAllowance: { not: null } } })).toBe(0);
      expect(await prisma.sideInRound.count({ where: { eventId, stageId: stage[key] } })).toBe(0);
      for (const m of await prisma.match.findMany({ where: { eventId, stageId: stage[key] } })) {
        expect(m.holes).toBe(BLANK);
        expect(m.scoreStatus).toBe("pending");
      }
      expect(await draw(key), "the clear took part of the draw").toEqual(shape);
      await noSideCardOutlivesItsFreeze();
    });
  }

  it("the committee's figure survives the whole-round clear; the league play-off settled on the round goes with its scores", async () => {
    expect((await prisma.roundHandicap.findFirstOrThrow({ where: { eventId, stageId: stage.scr, playerId: player.sc1 } })).override).toBe(7);
    expect(await prisma.leaguePlayoffHole.count({ where: { eventId, stageId: stage.scr, overrode: false } }), "a level play-off outlived the scores it was settled on").toBe(0);
  });

  it("a committee decision that overturned a league result survives the whole-round clear, with its reason, and is named", async () => {
    const kept = await prisma.leaguePlayoffHole.findMany({ where: { eventId, stageId: stage.scr } });
    expect(kept.length, "the committee's decision went with the scores: it has no undo").toBe(1);
    expect(kept[0]).toMatchObject({ overrode: true, note: OVERTURNED, winnerId: `${TAG}-west`, clubLowId: `${TAG}-east`, clubHighId: `${TAG}-west` });
    const lines = (await prisma.auditLog.findMany({ where: { eventId, action: "clear-round-scores" }, select: { detail: true } })).map((l) => l.detail);
    const scramble = lines.filter((d) => d.includes("from round") && /2 side cards, 0 matches/.test(d));
    expect(scramble.length, lines.join("\n")).toBe(1);
    expect(scramble[0]).toMatch(/1 play-off result, 1 committee decision kept/);
    // CONTROL: the rounds with no play-off say neither.
    const others = lines.filter((d) => d.includes("from round") && !/2 side cards, 0 matches/.test(d));
    expect(others.length).toBeGreaterThan(0);
    for (const d of others) expect(d).not.toMatch(/play-off|committee decision/);
  });

  it("a team-only round leaves an audit line, naming player cards, side cards and matches", async () => {
    const lines = await prisma.auditLog.findMany({ where: { eventId, action: "clear-round-scores" }, select: { detail: true } });
    const scramble = lines.map((l) => l.detail).filter((d) => d.includes("from round"));
    expect(scramble.length, "no audit line for a whole-round clear").toBeGreaterThanOrEqual(3);
    expect(scramble.some((d) => /0 player cards, 2 side cards, 0 matches/.test(d)), scramble.join("\n")).toBe(true);
  });

  it("the control round, and every money table, are byte for byte as they were", async () => {
    expect(await results("ctl")).toBe(ctlBefore);
    expect(await money()).toBe(moneyBefore);
  });

  it("re-scored after the clear with a new index, the new freeze takes the new figure", async () => {
    // Before the clear bb3 froze at 10.4. On an unrated card (Slope 113, Course Rating = par: Rule 6.1 / Appendix C
    // with no rating to convert by) the Course Handicap is the index: 14.7 x 113/113 + (72 - 72) = 14.7, which plays
    // as 15 (nearest whole number). The old figure was 10.4, which played as 10.
    await prisma.player.update({ where: { id: player.bb3 }, data: { handicap: 14.7 } });
    const saved = await writeScorecard({ eventId, stageId: stage.bb, playerId: player.bb3, strokes: [5, ...new Array<number | null>(17).fill(null)], settings: DEFAULT_SETTINGS, role: "admin", by: "zz desk" });
    expect(saved.ok).toBe(true);
    const row = await prisma.roundHandicap.findFirstOrThrow({ where: { eventId, stageId: stage.bb, playerId: player.bb3 } });
    expect(row.frozenExact).toBeCloseTo(14.7, 5);
    expect(row.frozen).toBe(15);
  });
});
