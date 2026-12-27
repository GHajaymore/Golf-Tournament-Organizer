import "dotenv/config";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { readSends, sendsColumn, sendsOfANewCard } from "@/lib/domain/save-order";

/**
 * WHAT THE CLUB WRITES ON A MATCH BY ITSELF IS A WRITE LIKE ANY OTHER (27 Dec 2026), on real rows: a match moved to another course, one
 * whose course card was corrected, one whose round is given its course afterwards, an entry put back when the last score over it comes
 * off, and a league's pair that did not turn up. A phone drawn with the result as it is now, still holding a tap from before it, is asked.
 *
 * BY HAND. Both cards are fours. zz-Ann is given one stroke, on the hole of stroke index 1, and wins that hole; the rest are halved.
 *   the first course   index 1 is the 1st: A on the 1st
 *   the second         index 1 is the 2nd: A on the 2nd, and the 1st is halved
 *
 * And the one that must not turn: a match whose holes all go blank (the halves of a pair that turned up after all come off) is no Clear,
 * so a player's first score on a page opened before it goes in, and nobody is asked.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-match-worked-again-says-its-order.audit.test.ts
 */
/** A press made to land just before the app's next write of a match's holes. `ran` proves that it did. */
const meanwhile = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));
vi.mock("@/lib/db", async (original) => {
  const real = await original<typeof import("@/lib/db")>();
  const { landsFreely } = await import("./lands-in-between");
  return {
    ...real,
    prisma: real.prisma.$extends({
      query: {
        match: {
          async updateMany({ args, query }) {
            const { run } = meanwhile;
            if (run && "holes" in args.data) {
              meanwhile.run = null;
              await landsFreely(run);
              meanwhile.ran += 1;
            }
            return query(args);
          },
        },
      },
    }),
  };
});

const TAG = "zz-worked-again";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} desk`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => play, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));

const { applyMatchResult, clearMatch, saveMatchScorecard } = await import("@/app/actions/tournament");
const { savePlayMatchCard, savePlayMatchHoles } = await import("@/app/actions/play");
const { chooseCoursePlayed, setMatchCourse } = await import("@/app/actions/courses");
const { markAbsentPair, setLeagueSettings } = await import("@/app/actions/league");
const { workAgainOnTheNewCard } = await import("@/lib/services/match-from-cards");
const { EVENT_BUSY_REFUSAL } = await import("@/lib/services/round-cards");

type Won = "A" | "B" | "H" | null;
const prisma = new PrismaClient();
const FOURS = new Array<number>(18).fill(4);
const NONE = new Array<Won>(18).fill(null);
const HALVED = new Array<Won>(18).fill("H");
const oneUpOn = (hole: number): Won[] => HALVED.map((h, i) => (i === hole - 1 ? "A" : h));
/** Stroke index 1 on this hole, and the rest in order. */
const indexOneOn = (hole: number) => JSON.stringify([...Array(18)].map((_, i) => (i === hole - 1 ? 1 : i < hole - 1 ? i + 2 : i + 1)));

const f = { org: "", first: "", second: "" };
let made = 0;
async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
async function course(name: string, hole: number): Promise<string> {
  const { id } = await prisma.course.create({
    data: { organizationId: f.org, name: `${TAG} ${name}`, city: "", pars: JSON.stringify(FOURS), yards: JSON.stringify(FOURS.map(() => 380)), strokeIndex: indexOneOn(hole) },
  });
  await prisma.tee.create({ data: { courseId: id, name: "White", position: 0, courseRating: 72, slopeRating: 113, par: 72 } });
  return id;
}
beforeAll(async () => {
  await scrub();
  f.org = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", subscription: { create: { plan: "club", planTermsApply: true } } } })).id;
}, 120_000);
beforeEach(() => {
  Object.assign(meanwhile, { run: null, ran: 0 });
  play = null;
});
afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

async function tournament(data: Record<string, unknown> = {}) {
  made += 1;
  const event = await prisma.event.create({
    data: {
      organizationId: f.org, name: `${TAG} day ${made}`, status: "live", launchedAt: new Date(), shape: "single", format: "stroke", formationRule: "balanced", dates: "", course: "", city: "",
      address: "", regDeadline: "", capacity: 40, shareToken: randomBytes(12).toString("hex"), registrationToken: randomBytes(8).toString("hex"),
      scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code", ...data,
    },
  });
  session.eventId = event.id;
  await prisma.account.create({ data: { eventId: event.id, email: session.email, name: session.name, role: "admin" } });
  return event.id;
}
/** One net match, zz-Ann given a stroke, both cards in. */
async function scored(at: { venues: ("first" | "second")[]; plays: "first" | null }) {
  f.first = await course(`first ${made}`, 1);
  f.second = await course(`second ${made}`, 2);
  const eventId = await tournament();
  for (const venue of at.venues) await prisma.eventCourse.create({ data: { eventId, courseId: f[venue] } });
  const stage = await prisma.stage.create({
    data: { eventId, position: 0, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "net", handicapAllowance: 100, nine: "full", ...(at.plays ? { courseId: f[at.plays] } : {}) },
  });
  const group = await prisma.group.create({ data: { eventId, name: `${TAG} flight`, position: 0 } });
  const player = async (who: string, seed: number, handicap: number) =>
    (await prisma.player.create({ data: { eventId, groupId: group.id, name: `zz-${who}`, email: `${TAG}.${who.toLowerCase()}@example.invalid`, handicap, seed, status: "confirmed" } })).id;
  const [ann, ben] = [await player("Ann", 1, 1), await player("Ben", 2, 0)];
  const { id } = await prisma.match.create({ data: { eventId, stageId: stage.id, groupId: group.id, round: 1, playerAId: ann, playerBId: ben, holes: JSON.stringify(NONE) } });
  await saveMatchScorecard(id, "A", FOURS);
  await saveMatchScorecard(id, "B", FOURS);
  play = { eventId, stageId: stage.id, playerId: ann, playerName: "zz-Ann", roundLabel: "Round 1" };
  return { eventId, stageId: stage.id, id };
}
type Scored = Awaited<ReturnType<typeof scored>>;

const rowOf = async (id: string) => {
  const row = await prisma.match.findUniqueOrThrow({ where: { id }, select: { holes: true, writeNo: true, sends: true } });
  return { holes: JSON.parse(row.holes) as Won[], writeNo: row.writeNo, sends: row.sends };
};
const kept = (sends: string) => readSends(sends, 18);
/** A tap on one hole, from a page told this number and drawn with these holes. */
const taps = (id: string, holes: Won[], hole: number, value: Won, seen: number, press = 1) =>
  savePlayMatchHoles(id, holes.map((h, i) => (i === hole - 1 ? value : h)), { readHoles: holes, from: { p: "zzthephoneofann", seen, n: holes.map((_, i) => (i === hole - 1 ? press : null)) } });

const MOVES = "the course it is played on is corrected (moveMatchTo)";
const WAYS: { name: string; start: () => Promise<Scored>; again: (m: Scored) => Promise<unknown> }[] = [
  {
    name: MOVES,
    start: () => scored({ venues: ["first", "second"], plays: "first" }),
    again: async (m) => expect(await setMatchCourse(m.id, f.second)).toMatchObject({ ok: true }),
  },
  {
    name: "its course card is corrected (workAgainOnTheNewCard)",
    start: () => scored({ venues: ["first"], plays: "first" }),
    again: async (m) => {
      const { holes } = await prisma.match.findUniqueOrThrow({ where: { id: m.id }, select: { holes: true } });
      await prisma.course.update({ where: { id: f.first }, data: { strokeIndex: indexOneOn(2) } });
      expect(await workAgainOnTheNewCard({ eventId: m.eventId, stageId: m.stageId, matchId: m.id, holes })).toMatchObject({ disputeEnded: false });
    },
  },
  {
    name: "its round is given its course afterwards (chooseTheCourseItWasPlayedOn)",
    // Two courses and neither chosen since the cards came in on the first, which was the only one then and had no rated tees.
    start: async () => {
      const rated = { courseRating: 72, slopeRating: 113 };
      const m = await scored({ venues: ["first"], plays: null });
      await prisma.tee.updateMany({ where: { courseId: f.first }, data: { courseRating: 0, slopeRating: 0 } });
      await prisma.matchScorecard.deleteMany({ where: { matchId: m.id } });
      await prisma.match.update({ where: { id: m.id }, data: { holes: JSON.stringify(NONE) } });
      await prisma.roundHandicap.deleteMany({ where: { eventId: m.eventId } });
      await saveMatchScorecard(m.id, "A", FOURS);
      await saveMatchScorecard(m.id, "B", FOURS);
      await prisma.tee.updateMany({ where: { courseId: f.first }, data: rated });
      await prisma.eventCourse.create({ data: { eventId: m.eventId, courseId: f.second } });
      return m;
    },
    again: async (m) => {
      const { id: tee } = await prisma.tee.findFirstOrThrow({ where: { courseId: f.second } });
      const asked = await chooseCoursePlayed(m.stageId, f.second, tee, null);
      if (asked.ok || !asked.needsConfirm) throw new Error(`no question was asked: ${JSON.stringify(asked)}`);
      expect(await chooseCoursePlayed(m.stageId, f.second, tee, asked.seen)).toMatchObject({ ok: true });
    },
  },
];

describe.each(WAYS)("a match worked again from its cards: $name", ({ start, again }) => {
  it("each hole whose result changed is the club's, under no Clear, and the number goes up by one", async () => {
    const m = await start();
    const was = await rowOf(m.id);
    expect(was.holes, "CONTROL: by hand, off the first card").toEqual(oneUpOn(1));
    await again(m);
    const now = await rowOf(m.id);
    expect(now.holes, "CONTROL: by hand, off the second").toEqual(oneUpOn(2));
    expect(now.writeNo).toBe(was.writeNo + 1);
    expect(kept(now.sends).holes.slice(0, 2)).toEqual([{ no: now.writeNo, value: "H", under: 0 }, { no: now.writeNo, value: "A", under: 0 }]);
    expect(kept(now.sends).holes.slice(2), "a hole that came out the same is nobody's").toEqual(kept(was.sends).holes.slice(2));
  });

  it("a tap from before it, on a page drawn with it: asked, and nothing is written", async () => {
    const m = await start();
    const { writeNo: told } = await rowOf(m.id);
    await again(m);
    const now = await rowOf(m.id);
    expect(await taps(m.id, now.holes, 2, "B", told), "the tap from before went over the result as it was worked again").toMatchObject({ ok: false, disputed: [2] });
    expect(await rowOf(m.id)).toEqual(now);
  });
});

/** A press kept at the match's own number, made to land just before the app's next write: what is kept moves, and nothing else of the row does. */
async function aPressLandsOn(id: string) {
  const { holes, pages } = kept((await rowOf(id)).sends);
  const pressed = sendsColumn({ holes, pages: [...pages, { key: "zz.press", last: NONE.map((_, i) => (i === 4 ? 3 : 0)) }] });
  meanwhile.run = () => prisma.match.update({ where: { id }, data: { sends: pressed } });
}
/** Which press it was; the sign says only whether the hole has changed since (`domain/save-order.ts`). */
const pressKept = async (id: string) => Math.abs(kept((await rowOf(id)).sends).pages.find((p) => p.key === "zz.press")?.last[4] ?? 0);

describe("a press that lands between the read and the write of a match worked again", () => {
  it.each(WAYS)("$name: it is kept, and the match is worked again all the same", async ({ start, again }) => {
    const m = await start();
    await aPressLandsOn(m.id);
    await again(m);
    expect(meanwhile.ran, "CONTROL: it landed in between").toBe(1);
    expect((await rowOf(m.id)).holes).toEqual(oneUpOn(2));
    expect(await pressKept(m.id), "the match worked again wiped the press from what is kept").toBe(3);
  });
});

describe("an entry put back when the last score over it comes off (ruleOnTheCard)", () => {
  it("every hole is the entry's, and a tap from before it on a page drawn with it is asked", async () => {
    const m = await scored({ venues: ["first"], plays: "first" });
    await prisma.matchScorecard.deleteMany({ where: { matchId: m.id } });
    await prisma.match.update({ where: { id: m.id }, data: { holes: JSON.stringify(NONE), sends: "", scoredAt: null } });
    expect(await applyMatchResult(m.id, "A", "2&1")).toMatchObject({ ok: true });
    const entry = await rowOf(m.id);
    const over = FOURS.map((_, i) => (i === 4 ? 5 : null));
    const blank = FOURS.map(() => null);
    const names = async () => [(await rowOf(m.id)).holes];
    await saveMatchScorecard(m.id, "A", over, blank, undefined, [...(await names()), entry.holes]);
    const { writeNo: told, holes: shown } = await rowOf(m.id);
    expect(shown, "CONTROL: worked from the one score").toEqual(NONE);
    await saveMatchScorecard(m.id, "A", blank, over, undefined, await names());
    const now = await rowOf(m.id);
    expect(now.holes, "CONTROL: 2 and 1 is back").toEqual(entry.holes);
    expect(kept(now.sends).holes.map((s) => s && { no: s.no, value: s.value })).toEqual(entry.holes.map((value) => ({ no: now.writeNo, value })));
    expect(await taps(m.id, now.holes, 2, "B", told)).toMatchObject({ ok: false });
    expect(await rowOf(m.id)).toEqual(now);
  });
});

describe("a league's pair that did not turn up", () => {
  const settings = (absentPair: string) => setLeagueSettings({ points: "holes-and-match", matchBonus: 2, pairs: 1, playoffs: 0, absentPair } as Parameters<typeof setLeagueSettings>[0]);
  async function week() {
    const eventId = await tournament({ shape: "series", leaguePoints: "holes-and-match", leagueMatchBonus: 2, leaguePairs: 1, customPars: JSON.stringify(FOURS), customYards: JSON.stringify(FOURS.map(() => 400)), customStrokeIndex: indexOneOn(1) });
    const stage = await prisma.stage.create({ data: { eventId, position: 0, type: "Round Robin", format: "Four-Ball", holes: 18, scoringBasis: "gross" } });
    const teams: string[] = [];
    const players: string[] = [];
    for (const c of [0, 1]) {
      const club = await prisma.group.create({ data: { eventId, name: `${TAG} club ${c}`, position: c } });
      const members: string[] = [];
      for (const i of [0, 1]) {
        members.push((await prisma.player.create({ data: { eventId, groupId: club.id, name: `zz-${c}${i}`, email: `${TAG}.${c}${i}@example.invalid`, handicap: 0, seed: c * 2 + i + 1, status: "confirmed" } })).id);
      }
      players.push(...members);
      teams.push((await prisma.team.create({ data: { eventId, stageId: stage.id, name: `${TAG} pair ${c}`, clubGroupId: club.id, members: { create: members.map((playerId, position) => ({ playerId, position })) } } })).id);
    }
    const carrier = await prisma.group.create({ data: { eventId, name: `${TAG} week`, position: 9, stageId: stage.id, isCarrier: true } });
    const { id } = await prisma.match.create({ data: { eventId, stageId: stage.id, groupId: carrier.id, round: 1, playerAId: "", playerBId: "", teamAId: teams[0], teamBId: teams[1], holes: JSON.stringify(NONE) } });
    play = { eventId, stageId: stage.id, playerId: players[0], playerName: "zz-00", roundLabel: "Week 1" };
    // A second match, not played: a week whose every match is decided is over, and keeps the answer it was played under.
    const others: string[] = [];
    for (const team of teams) {
      const { clubGroupId } = await prisma.team.findUniqueOrThrow({ where: { id: team }, select: { clubGroupId: true } });
      others.push((await prisma.team.create({ data: { eventId, stageId: stage.id, name: `${TAG} second pair ${others.length}`, clubGroupId } })).id);
    }
    await prisma.match.create({ data: { eventId, stageId: stage.id, groupId: carrier.id, round: 1, playerAId: "", playerBId: "", teamAId: others[0], teamBId: others[1], holes: JSON.stringify(NONE) } });
    expect(await settings("halve"), "fixture").toEqual({ ok: true });
    return { id, absent: teams[1], partner: players[1] };
  }

  it("halved: a result on every hole, and a tap from before it on a page drawn with it is asked", async () => {
    const m = await week();
    const { writeNo: told } = await rowOf(m.id);
    expect(await markAbsentPair(m.id, m.absent)).toEqual({ ok: true });
    const now = await rowOf(m.id);
    expect(now.holes, "CONTROL").toEqual(HALVED);
    expect(kept(now.sends).holes).toEqual(NONE.map(() => ({ no: told + 1, value: "H", under: 0 })));
    expect(await taps(m.id, now.holes, 2, "A", told)).toMatchObject({ ok: false });
    expect(await rowOf(m.id)).toEqual(now);
  });

  it("said again on a match that is halved for it already: no hole changes, and none is stamped", async () => {
    const m = await week();
    expect(await markAbsentPair(m.id, m.absent)).toEqual({ ok: true });
    const halved = await rowOf(m.id);
    expect(await markAbsentPair(m.id, m.absent)).toEqual({ ok: true });
    const now = await rowOf(m.id);
    expect({ holes: now.holes, sends: now.sends }).toEqual({ holes: HALVED, sends: halved.sends });
    // The match's own number goes up at every write of it. A tap told the one before is asked nothing.
    expect(await taps(m.id, now.holes, 2, "A", halved.writeNo)).toMatchObject({ ok: true });
  });

  it("a press that lands between the read and the write is kept: recorded, and judged again when the club changes what it is worth", async () => {
    const m = await week();
    await aPressLandsOn(m.id);
    expect(await markAbsentPair(m.id, m.absent)).toEqual({ ok: true });
    expect([meanwhile.ran, (await rowOf(m.id)).holes, await pressKept(m.id)], "recorded").toEqual([1, HALVED, 3]);
    await prisma.match.update({ where: { id: m.id }, data: { sends: "" } });
    await aPressLandsOn(m.id);
    expect(await settings("loses")).toEqual({ ok: true });
    expect([meanwhile.ran, (await rowOf(m.id)).holes, await pressKept(m.id)], "judged again").toEqual([2, NONE, 3]);
  });

  it("they turned up after all: the halves come off, that is no Clear, and a first score from a page opened before it all goes in", async () => {
    const m = await week();
    const { writeNo: told } = await rowOf(m.id);
    expect(await markAbsentPair(m.id, m.absent)).toEqual({ ok: true });
    expect(await markAbsentPair(m.id, "")).toEqual({ ok: true });
    const now = await rowOf(m.id);
    expect(now.holes, "CONTROL: nothing on any hole").toEqual(NONE);
    expect(sendsOfANewCard(kept(now.sends)).holes, "the match reads as cleared: a player's first score is asked about").toEqual(NONE);
    const card = FOURS.map((v, i) => (i === 1 ? v : null));
    const first = await savePlayMatchCard(m.id, card, { read: FOURS.map(() => null), from: { p: "zzthephoneofann", seen: told, n: card.map((v) => (v === null ? null : 1)) } });
    expect(first, "a player's first score is refused").toMatchObject({ ok: true });
  });

  it("the club changes what an absence is worth: the halves come off as no Clear, and go on again as a result", async () => {
    const m = await week();
    expect(await markAbsentPair(m.id, m.absent)).toEqual({ ok: true });
    const halved = await rowOf(m.id);
    expect(await settings("loses")).toEqual({ ok: true });
    const lost = await rowOf(m.id);
    expect([lost.holes, lost.writeNo]).toEqual([NONE, halved.writeNo + 1]);
    expect(sendsOfANewCard(kept(lost.sends)).holes).toEqual(NONE);
    expect(await settings("halve")).toEqual({ ok: true });
    const again = await rowOf(m.id);
    expect([again.holes, again.writeNo]).toEqual([HALVED, lost.writeNo + 1]);
    expect(kept(again.sends).holes[1]).toEqual({ no: again.writeNo, value: "H", under: 0 });
  });

  /**
   * A PAIR THAT DID NOT TURN UP IS NO WAY ROUND A CLEAR (27 Dec 2026). A player has a score for hole 3 on a phone with no signal, the desk clears
   * the match, and then records the pair. BY HAND: the score was made before the Clear, so it is asked about, whatever was put on the match
   * since; and one made after all of it, by somebody who has seen it, is judged as any other.
   */
  const blank = FOURS.map((): number | null => null);
  /** A stroke on one hole of the player's own card, from a page told this number. */
  const stroke = (id: string, hole: number, told: number, page = "zzthephoneofann") =>
    savePlayMatchCard(id, blank.map((v, i) => (i === hole - 1 ? 4 : v)), { read: blank, from: { p: page, seen: told, n: blank.map((_, i) => (i === hole - 1 ? 1 : null)) } });
  /** A hole is tapped, a phone is told of it and holds a stroke for hole 3, and the desk clears the match. Answers the number the phone was told. */
  async function strokeHeldAndCleared(id: string): Promise<number> {
    expect(await taps(id, NONE, 1, "A", 0), "CONTROL: a hole is on the match").toMatchObject({ ok: true });
    const { writeNo: told, holes } = await rowOf(id);
    expect(await clearMatch(id, undefined, [holes], "", { A: [], B: [] }), "CONTROL: the Clear").toMatchObject({ ok: true });
    expect((await rowOf(id)).holes, "CONTROL: cleared").toEqual(NONE);
    return told;
  }
  const AFTER_THE_CLEAR = [
    { name: "recorded", then: async (m: { id: string; absent: string }) => expect(await markAbsentPair(m.id, m.absent)).toEqual({ ok: true }), holds: HALVED },
    {
      name: "recorded, and put back",
      then: async (m: { id: string; absent: string }) => {
        expect(await markAbsentPair(m.id, m.absent)).toEqual({ ok: true });
        expect(await markAbsentPair(m.id, "")).toEqual({ ok: true });
      },
      holds: NONE,
    },
    {
      name: "recorded as a loss, and then the club says such a match is halved",
      then: async (m: { id: string; absent: string }) => {
        expect(await settings("loses")).toEqual({ ok: true });
        expect(await markAbsentPair(m.id, m.absent)).toEqual({ ok: true });
        expect(await settings("halve")).toEqual({ ok: true });
      },
      holds: HALVED,
    },
  ];
  it.each(AFTER_THE_CLEAR)("a stroke held since before a Clear, and the pair is $name: it is asked about, and one made after it all goes in", async ({ then, holds }) => {
    const m = await week();
    const told = await strokeHeldAndCleared(m.id);
    await then(m);
    const now = await rowOf(m.id);
    expect(now.holes, "CONTROL").toEqual(holds);
    expect(await stroke(m.id, 3, told), "a score from before the Clear went in, and nobody was asked").toMatchObject({ ok: false, disputed: [3] });
    expect([await rowOf(m.id), await prisma.teamScorecard.count({ where: { matchId: m.id } })], "something was written").toEqual([now, 0]);
    expect(await stroke(m.id, 3, now.writeNo, "zzafteritall"), "a score made after it all is refused").toMatchObject({ ok: true });
  });

  /**
   * AND NO WAY ROUND ONE WHEN IT COMES BACK (27 Dec 2026). After the Clear and the absence a score goes over it, on hole 5, and comes off again, so
   * the absence stands once more (`ruleOnTheCard`). BY HAND, as above: the stroke from before the Clear is asked about, on a card that has been
   * begun since and on one that has not; and one made after all of it goes in. The card begun since keeps the Clear itself; the other has only
   * what the match says, so it is the partner's row that sees whether the entry put back kept it.
   */
  it.each(["the player's own card", "the partner's card"])("a stroke held since before a Clear, and the absence is put back as the last score over it comes off %s: it is asked about, and one made after it all goes in", async (whose) => {
    const m = await week();
    const told = await strokeHeldAndCleared(m.id);
    expect(await markAbsentPair(m.id, m.absent)).toEqual({ ok: true });
    const own = play!;
    if (whose === "the partner's card") play = { ...own, playerId: m.partner, playerName: "zz-01" };
    const fifth = blank.map((v, i) => (i === 4 ? 4 : v));
    const press = async (n: number, card: (number | null)[], read: (number | null)[]) =>
      savePlayMatchCard(m.id, card, { read, from: { p: "zzscoresoverit", seen: (await rowOf(m.id)).writeNo, n: blank.map((_, i) => (i === 4 ? n : null)) } });
    expect(await press(1, fifth, blank), "CONTROL: a score goes over the absence").toMatchObject({ ok: true });
    expect((await rowOf(m.id)).holes, "CONTROL: the match is worked from that score").not.toEqual(HALVED);
    expect(await press(2, blank, fifth), "CONTROL: and comes off").toMatchObject({ ok: true });
    play = own;
    const now = await rowOf(m.id);
    expect(now.holes, "CONTROL: the absence is back").toEqual(HALVED);
    expect(kept(now.sends).holes.map((s) => s && { no: s.no, value: s.value }), "every hole is the entry's").toEqual(HALVED.map((value) => ({ no: now.writeNo, value })));
    const cards = () => prisma.teamScorecard.findMany({ where: { matchId: m.id }, orderBy: { id: "asc" } });
    const were = await cards();
    expect(await stroke(m.id, 3, told), "a score from before the Clear went in, and nobody was asked").toMatchObject({ ok: false, disputed: [3] });
    expect([await rowOf(m.id), await cards()], "something was written").toEqual([now, were]);
    // A page opened now is told the number of the player's own card, or the match's where they have none yet.
    const { writeNo: toldNow } = were.find((c) => c.playerId === own.playerId) ?? now;
    expect(await stroke(m.id, 3, toldNow, "zzafteritall"), "a score made after it all is refused").toMatchObject({ ok: true });
  });

  /** What the club holds an absence to be worth. */
  const rule = async () => (await prisma.event.findUniqueOrThrow({ where: { id: session.eventId }, select: { leagueAbsentPair: true } })).leagueAbsentPair;
  it("the club changes what an absence is worth, and somebody scores that match in between: the setting is saved, and the score stays", async () => {
    const m = await week();
    expect(await markAbsentPair(m.id, m.absent)).toEqual({ ok: true });
    const was = await rule();
    const played = HALVED.map((h, i) => (i === 2 ? "A" : h));
    meanwhile.run = () => prisma.match.update({ where: { id: m.id }, data: { holes: JSON.stringify(played), resultOnly: "", absentSide: "" } });
    expect(await settings("loses")).toEqual({ ok: true });
    expect([meanwhile.ran, (await rowOf(m.id)).holes]).toEqual([1, played]);
    expect(await rule(), "the setting is not saved").not.toBe(was);
  });

  it("the club changes what an absence is worth, and presses land on that match at every try: it is refused as busy, and nothing is saved", async () => {
    const m = await week();
    expect(await markAbsentPair(m.id, m.absent)).toEqual({ ok: true });
    const was = await rule();
    let press = 0;
    const lands = async () => {
      press += 1;
      const { holes } = kept((await rowOf(m.id)).sends);
      await prisma.match.update({ where: { id: m.id }, data: { sends: sendsColumn({ holes, pages: [{ key: "zz.press", last: NONE.map((_, i) => (i === 4 ? press : 0)) }] }) } });
      meanwhile.run = lands;
    };
    meanwhile.run = lands;
    const answer = await settings("loses");
    meanwhile.run = null;
    expect(meanwhile.ran, "CONTROL: a press landed at each of the four tries").toBe(4);
    expect(answer).toEqual({ ok: false, error: EVENT_BUSY_REFUSAL });
    expect([(await rowOf(m.id)).holes, await rule()], "half of it was saved").toEqual([HALVED, was]);
    expect(await settings("loses"), "CONTROL: a moment later it goes in").toEqual({ ok: true });
    expect((await rowOf(m.id)).holes).toEqual(NONE);
  });
});
