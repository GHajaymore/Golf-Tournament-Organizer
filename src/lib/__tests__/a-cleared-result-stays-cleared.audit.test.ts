import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { landsFreely } from "./lands-in-between";

/**
 * A CLEARED RESULT STAYS CLEARED UNTIL A PERSON ENTERS IT AGAIN, ON REAL ROWS (24 Dec 2026), at the four doors a result
 * comes in by: the player app, an organizer's phone, the round code, and Score entry at the desk.
 *
 * Ann v Bea, eighteen holes, level. "Ann won 3&2" is on the match, the desk clears it, and a screen that still draws it sends it
 * again by itself: a phone does, and Score entry, which does not, is held to the same answer. Worked from the Golf Product Lead's ruling of 24 Dec 2026, never from the code:
 *
 * - a result nobody pressed is never written over a blank match, whether a Clear or "play it later" made it blank;
 * - she is told so in one sentence, and Recent changes has the Clear's own line and none for the send that was refused;
 * - a person who presses Save result is still taken, over a Clear and over "play it later";
 * - a hole this screen tapped over the result, and took off again, still gives the result back: the match is not blank then.
 *
 * What the screen says of its own send is the last thing it hands over: `true` where nobody pressed. Nothing said, or anything else
 * a caller may say there, is a press.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-cleared-result-stays-cleared.audit.test.ts
 */

/** Run once, just before the app writes a result on a match: what the desk does in that moment, start to finish. */
const meanwhile = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const first = async (data: object) => {
    const run = meanwhile.run;
    // A tap or a sign-off writes no result, and nothing is staged before one.
    if (!run || !("resultOnly" in data)) return;
    meanwhile.run = null;
    await run();
    meanwhile.ran += 1;
  };
  return {
    prisma: new Client().$extends({
      query: {
        match: {
          async update({ args, query }) {
            await first(args.data);
            return query(args);
          },
          async updateMany({ args, query }) {
            await first(args.data);
            return query(args);
          },
        },
      },
    }),
  };
});

const MARK = "zz-cleared-stays";
const at = (who: string) => `${MARK}.${who}@example.invalid`;
const DESK = `${MARK} organizer`;
const session = { email: at("desk"), name: DESK, eventId: "", role: "admin", viewRole: "admin" };
// A copy each time: the desk's press is staged inside a player's, and must not change who that player is.
vi.mock("@/lib/auth", () => ({ getSession: async () => ({ ...session }), setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
let code: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => code, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));

const { prisma } = await import("@/lib/db");
const { applyMatchResult, clearMatch, forfeitMatch, keepMyMatchHoles, keepMyMatchResult, saveMatchHoles } = await import("@/app/actions/tournament");
const { savePlayMatchHoles, savePlayMatchResult } = await import("@/app/actions/play");
const { markAbsentPair } = await import("@/app/actions/league");
const { recentChanges } = await import("@/lib/services/recent-changes");
const { marginToHoles } = await import("@/lib/domain/match");
const { MATCH_CHANGED_ELSEWHERE } = await import("@/lib/domain/pending-card");
const { readResultOnly } = await import("@/lib/domain/result-only");

type Won = "A" | "B" | "H" | null;
const EIGHTEEN = 18;
const BLANK: Won[] = new Array<Won>(EIGHTEEN).fill(null);
/** Ann won 3&2, written out as the club stores it, and the one hole her phone tapped over it. */
const R = marginToHoles("A", "3&2", EIGHTEEN) as Won[];
const THIRD: Won[] = BLANK.map((_, i) => (i === 2 ? "A" : null));

/** The Golf Product Lead's words, copied from the ruling. */
const TAKEN_OFF =
  "Not saved. The result shown here has been taken off the match since. Reload to see it. If the match has been played, enter the result again.";

type Answer = { ok: boolean; error?: string; changed?: { holes: Won[]; result: boolean } };
type Call = (...sent: unknown[]) => Promise<Answer>;
const [resultSignedIn, holesSignedIn, resultByCode, holesByCode, resultAtTheDesk, holesAtTheDesk] = [
  keepMyMatchResult, keepMyMatchHoles, savePlayMatchResult, savePlayMatchHoles, applyMatchResult, saveMatchHoles,
] as unknown as Call[];
/** Score entry's own two actions throw some of their refusals, and the screen reads the words out of them. */
const inWords = (call: Promise<Answer>): Promise<Answer> => call.catch((err: unknown) => ({ ok: false, error: err instanceof Error ? err.message : String(err) }));

/** One tournament with one match in it, Ann's side against Bea's. */
type Arena = { eventId: string; stageId: string; matchId: string; ann: string; bea: string; beasSide: string };
let singles: Arena;
let league: Arena;
let arena: Arena;

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
}

beforeAll(async () => {
  await scrub();
  const org = await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club" } });
  const tournament = (name: string, more: Record<string, unknown>) =>
    prisma.event.create({
      data: {
        organizationId: org.id, name: `${MARK} ${name}`, dates: "", course: "Home", city: "", address: "", regDeadline: "",
        shareToken: `${MARK}-${name}-${process.pid}`, format: "stroke", status: "live", launchedAt: new Date(),
        scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code",
        customPars: JSON.stringify(new Array(EIGHTEEN).fill(4)), customYards: JSON.stringify(new Array(EIGHTEEN).fill(400)),
        customStrokeIndex: JSON.stringify(Array.from({ length: EIGHTEEN }, (_, i) => i + 1)),
        ...more,
      },
    });
  const player = async (eventId: string, groupId: string, who: string, seed: number) => {
    const email = at(who);
    const { id } = await prisma.player.create({ data: { eventId, groupId, name: `${MARK} ${who}`, email, handicap: 0, seed, status: "confirmed" } });
    await prisma.account.create({ data: { eventId, email, name: `${MARK} ${who}`, role: "player" } });
    return id;
  };

  const knock = await tournament("singles", {});
  const flight = await prisma.group.create({ data: { eventId: knock.id, name: "A", position: 0 } });
  const [ann, bea] = [await player(knock.id, flight.id, "ann", 1), await player(knock.id, flight.id, "bea", 2)];
  const day = await prisma.stage.create({
    data: { eventId: knock.id, position: 0, type: "Round Robin", format: "Match Play", holes: EIGHTEEN, scoringBasis: "gross", lineupPublished: true },
  });
  const single = await prisma.match.create({
    data: { eventId: knock.id, stageId: day.id, groupId: flight.id, round: 1, playerAId: ann, playerBId: bea, holes: JSON.stringify(BLANK) },
  });
  singles = { eventId: knock.id, stageId: day.id, matchId: single.id, ann, bea, beasSide: bea };

  // A league week of pairs, where a pair that does not turn up has its match played later.
  const season = await tournament("league", {
    shape: "series", leaguePoints: "holes-and-match", leagueMatchBonus: 2, leaguePairs: 1, leagueAbsentPair: JSON.stringify({ now: "later", kept: {} }),
  });
  const clubs = [
    await prisma.group.create({ data: { eventId: season.id, name: `${MARK} blues`, position: 0 } }),
    await prisma.group.create({ data: { eventId: season.id, name: `${MARK} whites`, position: 1 } }),
  ];
  const week = await prisma.stage.create({
    data: { eventId: season.id, position: 0, type: "Round Robin", format: "Four-Ball", holes: EIGHTEEN, scoringBasis: "gross", matchKeptBy: "holes", lineupPublished: true },
  });
  const pair = async (club: number, who: [string, string]) => {
    const members = [await player(season.id, clubs[club].id, who[0], club * 2 + 1), await player(season.id, clubs[club].id, who[1], club * 2 + 2)];
    const team = await prisma.team.create({
      data: {
        eventId: season.id, stageId: week.id, name: `${MARK} ${who.join(" and ")}`, clubGroupId: clubs[club].id,
        members: { create: members.map((playerId, position) => ({ playerId, position })) },
      },
    });
    return { team: team.id, first: members[0] };
  };
  const [ours, theirs] = [await pair(0, ["ann", "cal"]), await pair(1, ["bea", "dee"])];
  const carrier = await prisma.group.create({ data: { eventId: season.id, name: "Four-Ball", position: 2, stageId: week.id, isCarrier: true } });
  const pairs = await prisma.match.create({
    data: {
      eventId: season.id, stageId: week.id, groupId: carrier.id, round: 1, playerAId: "", playerBId: "", teamAId: ours.team, teamBId: theirs.team,
      holes: JSON.stringify(BLANK),
    },
  });
  league = { eventId: season.id, stageId: week.id, matchId: pairs.id, ann: ours.first, bea: theirs.first, beasSide: theirs.team };
}, 120_000);

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

const is = (who: string, role: "player" | "admin") => void Object.assign(session, { email: at(who), name: `${MARK} ${who === "desk" ? "organizer" : who}`, role, viewRole: role, eventId: arena.eventId });
/** What the desk does, by the desk, and then the phone's own person is back. */
async function theDesk<T extends { ok: boolean; error?: string }>(press: () => Promise<T>): Promise<void> {
  const was = { ...session };
  is("desk", "admin");
  try {
    const answer = await press();
    if (!answer.ok) throw new Error(`STAGING: the desk's press was refused: ${answer.error}`);
  } finally {
    Object.assign(session, was);
  }
}
/** A Clear takes off what its page shows and nothing else, so it says what that is: the holes, and that nobody had conceded. */
const theDeskClears = () => theDesk(async () => clearMatch(arena.matchId, undefined, [(await row()).holes], ""));
/** An absence can be recorded only on a match with nothing on it, so the desk clears it first. */
const playedLater = async () => {
  await theDeskClears();
  await theDesk(() => markAbsentPair(arena.matchId, arena.beasSide));
};

type Door = {
  name: string;
  byCode: boolean;
  holds: () => void;
  /** Result, winner first; `from` is every card the screen may have started from; `says`, what it says of who sent it, or nothing. */
  result: (winner: Won, margin: string, from: Won[][], ...says: unknown[]) => Promise<Answer>;
  tap: (card: Won[], read: Won[]) => Promise<Answer>;
};
const signedIn = {
  byCode: false,
  result: (winner: Won, margin: string, from: Won[][], ...says: unknown[]) => resultSignedIn(arena.matchId, winner, margin, null, from, undefined, undefined, "", ...says),
  tap: (card: Won[], read: Won[]) => holesSignedIn(arena.matchId, card, read),
};
const DOORS: Door[] = [
  { name: "the player app", ...signedIn, holds: () => is("ann", "player") },
  { name: "an organizer's phone", ...signedIn, holds: () => is("desk", "admin") },
  {
    name: "the round code",
    byCode: true,
    holds: () => void (code = { eventId: arena.eventId, stageId: arena.stageId, playerId: arena.ann, playerName: `${MARK} ann`, roundLabel: "Round 1" }),
    result: (winner, margin, from, ...says) => resultByCode(arena.matchId, winner, margin, { startedFrom: from, ...(says.length > 0 ? { unpressed: says[0] } : {}) }),
    tap: (card, read) => holesByCode(arena.matchId, card, { readHoles: read }),
  },
  {
    name: "Score entry at the desk",
    byCode: false,
    holds: () => is("desk", "admin"),
    result: (winner, margin, from, ...says) => inWords(resultAtTheDesk(arena.matchId, winner, margin, null, from, undefined, "", ...says)),
    tap: (card, read) => inWords(holesAtTheDesk(arena.matchId, card, [read])),
  },
];

const row = async () => {
  const m = await prisma.match.findUniqueOrThrow({ where: { id: arena.matchId } });
  return { holes: JSON.parse(m.holes) as Won[], result: readResultOnly(m) !== null, absentSide: m.absentSide, forfeitedBy: m.forfeitedBy };
};
const NOTHING = { holes: BLANK, result: false, absentSide: "", forfeitedBy: "" };
const ANN_WON = { ...NOTHING, holes: R, result: true };
const changes = () => recentChanges(arena.eventId, { take: 200 });
const since = async (before: { id: string }[]) => {
  const known = new Set(before.map((c) => c.id));
  return (await changes()).filter((c) => !known.has(c.id)).map((c) => ({ actor: c.actor, what: c.what }));
};

/** Ann won 3&2, entered by a press of Save result at this door, in this tournament. */
async function annWon(door: Door, where: Arena) {
  arena = where;
  meanwhile.run = null;
  meanwhile.ran = 0;
  code = null;
  await prisma.match.update({
    where: { id: arena.matchId },
    data: { holes: JSON.stringify(BLANK), resultOnly: "", absentSide: "", forfeitedBy: "", scoreStatus: "pending", scoredAt: null, enteredBy: "", enteredById: "", attestedBy: "[]" },
  });
  door.holds();
  expect(await door.result("A", "3&2", [BLANK]), "CONTROL: the result went in at this door").toMatchObject({ ok: true });
  expect(await row(), "CONTROL: the result is on the match").toEqual(ANN_WON);
}
/** The hole her phone tapped over the result is in, and she has taken it off again on the phone. */
async function thirdIsIn(door: Door) {
  expect(await door.tap(THIRD, R), "CONTROL: the hole tapped over the result went in").toMatchObject({ ok: true });
  expect((await row()).holes, "CONTROL: the match holds that one hole").toEqual(THIRD);
}
const phoneSends = (door: Door) => door.result("A", "3&2", [R, THIRD], true);
const personPresses = (door: Door) => door.result("A", "3&2", [R, THIRD]);

const PUT_BACK = "the result the desk cleared is on the match again, and nobody pressed Save result";
const TELL = "the person must be told that the result was taken off the match";

describe.each(DOORS)("a cleared result, and $name", (door) => {
  beforeEach(() => {
    code = null;
  });

  it("A1: the phone sends it again by itself, twice: refused both times, the match stays blank, and Recent changes has only the Clear", async () => {
    await annWon(door, singles);
    const atTheClear = await changes();
    await theDeskClears();
    expect(await since(atTheClear), "Recent changes must say who cleared the score").toEqual([{ actor: DESK, what: "Score cleared" }]);
    const afterTheClear = await changes();
    for (const time of ["the first time", "the second time"]) {
      const answer = await phoneSends(door);
      expect(await row(), `${time}: ${PUT_BACK}`).toEqual(NOTHING);
      expect(answer, `${time}: ${TELL}`).toMatchObject({ ok: false, error: TAKEN_OFF, changed: { holes: BLANK, result: false } });
    }
    expect(await since(afterTheClear), "nothing was entered, and Recent changes says something was").toEqual([]);
  });

  it("A1 with a press: a person enters it again after the Clear: saved", async () => {
    await annWon(door, singles);
    await theDeskClears();
    const before = await changes();
    expect(await personPresses(door), "a person pressed Save result after a Clear and it was refused").toMatchObject({ ok: true });
    expect(await row(), "a person pressed Save result after a Clear and it is not on the match").toEqual(ANN_WON);
    // Only the round code writes a line of its own for a result today; the other two doors write none.
    if (door.byCode) expect(await since(before), "one press must leave one line").toEqual([{ actor: `${MARK} ann`, what: "Result entered via round code: 3&2" }]);
  });

  // The action can be called with anything. Only `true` says that nobody pressed: an older page, or a page that says it wrongly, loses no result.
  it.each([[1], ["true"], [{}], [[]], [null]].map(([says]) => ({ says })))("anything but true is a press ($says): after a Clear it is saved", async ({ says }) => {
    await annWon(door, singles);
    await theDeskClears();
    expect(await row(), "CONTROL: the match is blank").toEqual(NOTHING);
    expect(await door.result("A", "3&2", [R, THIRD], says), "a result was refused, and nothing said that nobody had pressed it").toMatchObject({ ok: true });
    expect(await row(), "a result was said to be saved, and it is not on the match").toEqual(ANN_WON);
  });

  it("A2 CONTROL: nobody cleared it, and the match holds only the hole this phone tapped: the result goes back", async () => {
    await annWon(door, singles);
    await thirdIsIn(door);
    expect(await phoneSends(door), "a hole tapped by mistake and taken off again cost the match its result").toMatchObject({ ok: true });
    expect(await row(), "a hole tapped by mistake and taken off again cost the match its result").toEqual(ANN_WON);
  });

  it("the Clear lands while the phone's own send is being saved, and the phone sends it again: the match stays blank", async () => {
    await annWon(door, singles);
    await thirdIsIn(door);
    meanwhile.run = () => landsFreely(theDeskClears);
    expect((await phoneSends(door)).ok, "a result nobody pressed was said to be saved while the desk was clearing the match").toBe(false);
    expect(meanwhile.ran, "CONTROL: the Clear never landed in between, so this step did not run").toBe(1);
    expect(await row(), PUT_BACK).toEqual(NOTHING);
    expect(await phoneSends(door), TELL).toMatchObject({ ok: false, error: TAKEN_OFF });
    expect(await row(), PUT_BACK).toEqual(NOTHING);
  });

  it("the desk clears it and records that Bea gave the match up: the phone's own send leaves the concession on", async () => {
    await annWon(door, singles);
    await theDeskClears();
    await theDesk(() => forfeitMatch(arena.matchId, arena.bea));
    expect((await row()).forfeitedBy, "CONTROL: the concession is on the match").toBe(arena.bea);
    expect((await phoneSends(door)).ok, "a result nobody pressed was said to be saved over a concession").toBe(false);
    expect(await row(), "a concession the desk recorded was taken off by a phone, and nobody pressed Save result").toEqual({ ...NOTHING, forfeitedBy: arena.bea });
  });

  it("CONTROL: Bea enters her own result after the Clear: hers stands", async () => {
    await annWon(door, singles);
    await theDeskClears();
    is("bea", "player");
    expect(await signedIn.result("B", "1 UP", [BLANK]), "CONTROL: Bea's result went in").toMatchObject({ ok: true });
    const hers = marginToHoles("B", "1 UP", EIGHTEEN);
    door.holds();
    expect(await phoneSends(door), "the phone was told its old result is in, and Bea's is").toMatchObject({ ok: false, changed: { holes: hers, result: true } });
    expect(await row(), "the result a person entered after the Clear was written over by a phone").toEqual({ ...NOTHING, holes: hers, result: true });
  });
});

describe.each(DOORS)("a league match to be played later, and $name", (door) => {
  beforeEach(() => {
    code = null;
  });
  const wiped = "the desk recorded that a pair did not turn up, and a phone took that off with nobody pressing Save result";

  it("A3: play it later is recorded, and then the phone sends the old result by itself: the absence stands", async () => {
    await annWon(door, league);
    await playedLater();
    const answer = await phoneSends(door);
    expect(await row(), wiped).toEqual({ ...NOTHING, absentSide: arena.beasSide });
    expect(answer, TELL).toMatchObject({ ok: false, error: TAKEN_OFF });
  });

  it("A3: it is recorded while the phone's own send is being saved, and the phone sends it again: the absence stands", async () => {
    await annWon(door, league);
    await thirdIsIn(door);
    meanwhile.run = () => landsFreely(playedLater);
    const first = await phoneSends(door);
    expect(meanwhile.ran, "CONTROL: the absence never landed in between, so this step did not run").toBe(1);
    const second = await phoneSends(door);
    expect(await row(), wiped).toEqual({ ...NOTHING, absentSide: arena.beasSide });
    expect([first, second], TELL).toMatchObject([
      { ok: false, error: TAKEN_OFF },
      { ok: false, error: TAKEN_OFF },
    ]);
  });

  it("A4: the same moment, and a person pressed: not saved the first time, saved when it is pressed again, and the absence is off", async () => {
    await annWon(door, league);
    await thirdIsIn(door);
    meanwhile.run = () => landsFreely(playedLater);
    expect(await personPresses(door), "the press was said to be saved, and the match had changed under it").toMatchObject({ ok: false, error: MATCH_CHANGED_ELSEWHERE });
    expect(meanwhile.ran, "CONTROL: the absence never landed in between, so this step did not run").toBe(1);
    expect(await row(), "CONTROL: nothing was written by the first press").toEqual({ ...NOTHING, absentSide: arena.beasSide });
    expect(await personPresses(door), "a match to be played later has been played, and its result was refused").toMatchObject({ ok: true });
    expect(await row(), "the result is not on the match, or the pair still reads as not turned up").toEqual(ANN_WON);
  });
});
