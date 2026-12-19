import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from "vitest";
import { absentPairChanged } from "@/lib/domain/absent-pair";
import type { SeenResult, ShownResult } from "@/lib/domain/match-started-from";
import { asListed, asShown } from "./as-shown";

/**
 * A SAVE NAMES THE MATCH IT STARTED FROM, ON REAL ROWS (19 Dec 2026).
 *
 * Two phones on one match. One enters, or the club accepts, the result; the other, drawn before that, saves a stroke, clears,
 * or sends again because an answer was lost. Nothing said which match that save had started from, so the server wrote over the
 * result and answered "saved" (the strokes of one side make a blank match).
 *
 * Two crossings, each for every door:
 *  - AFTER: the result is in before the old save arrives.
 *  - BETWEEN: the result lands between the save's read of the match and its write. `meanwhile` runs just before the app's first
 *    match write, and `ran` proves it did: a crossing that never happened reads exactly like a save that was refused.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-save-names-its-match.audit.test.ts
 */
const meanwhile = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const first = async () => {
    const run = meanwhile.run;
    if (!run) return;
    meanwhile.run = null;
    await run();
    meanwhile.ran += 1;
  };
  return {
    prisma: new Client().$extends({
      query: {
        match: {
          async update({ args, query }) {
            await first();
            return query(args);
          },
          async updateMany({ args, query }) {
            await first();
            return query(args);
          },
          async updateManyAndReturn({ args, query }) {
            await first();
            return query(args);
          },
        },
        scorecard: {
          async update({ args, query }) {
            await first();
            return query(args);
          },
          async updateMany({ args, query }) {
            await first();
            return query(args);
          },
        },
      },
    }),
  };
});

const TAG = "ZZ-AUDIT-NAMESMATCH";
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();
const session = { email: at("sec"), name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => play, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));

const { prisma } = await import("@/lib/db");
const actions = await import("@/app/actions/tournament");
const { savePlayMatchHoles, savePlayMatchCard, confirmPlayMatch, disputePlayMatch } = await import("@/app/actions/play");
const { markAbsentPair } = await import("@/app/actions/league");
const { certifyCard } = await import("@/lib/services/scorecard-write");
const { whyLeftOut } = await import("@/lib/services/match-started-from");
const { readResultOnly } = await import("@/lib/domain/result-only");

type Won = "A" | "B" | "H" | null;
type Card = (number | null)[];
type Answer = { ok: boolean; error?: string };
/** The cards a desk names, last: both actions took none before this rule. */
const saveStroke: (id: string, slot: "A" | "B", card: Card, read?: Card, startedFrom?: Won[][]) => Promise<Answer> = actions.saveMatchScorecard;
const clear: (id: string, startedFrom?: Won[][], concession?: string) => Promise<Answer> = actions.clearMatch;

const NONE: Won[] = new Array(18).fill(null);
const won = (...first: Won[]): Won[] => NONE.map((_, i) => first[i] ?? null);
/** Ten up with eight to play: over, and tapped by hand. */
const TEN_AND_EIGHT = won(...new Array<Won>(10).fill("A"));
const EMPTY: Card = new Array(18).fill(null);
const first = (...strokes: number[]): Card => EMPTY.map((_, i) => strokes[i] ?? null);
const NO_PICKS = new Array(18).fill(false);

let eventId = "";
let groupId = "";
let open = { stage: "", match: "" };
let checked = { stage: "", match: "" };
let four = { stage: "", match: "", blues: "", whites: "" };
let medal = "";
/** A Final result of 3&2 to side A, as the app itself stores one. */
let FINAL = { holes: "", resultOnly: "" };
const p: Record<string, string> = {};

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await scrub();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} day`, dates: "", course: "Home", city: "", address: "", regDeadline: "",
      shareToken: `${TAG}-${process.pid}`, format: "stroke", status: "live", scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code",
      scoreApproval: "players", attestBy: "marker",
      customPars: JSON.stringify(new Array(18).fill(4)), customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  eventId = session.eventId = event.id;
  groupId = (await prisma.group.create({ data: { eventId, name: "A", position: 0 } })).id;
  for (const [i, who] of ["ann", "bea", "cal", "dee", "eve", "fay"].entries()) {
    p[who] = (await prisma.player.create({ data: { eventId, groupId, name: `${TAG} ${who}`, email: at(who), handicap: 0, seed: i + 1, status: "confirmed" } })).id;
    await prisma.account.create({ data: { eventId, email: at(who), name: who, role: "player" } });
  }
  const singles = async (position: number, data: Record<string, unknown>) => {
    const stage = await prisma.stage.create({
      data: { eventId, position, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross", lineupPublished: true, ...data },
    });
    const match = await prisma.match.create({
      data: { eventId, stageId: stage.id, groupId, round: 1, playerAId: p.ann, playerBId: p.bea, holes: JSON.stringify(NONE) },
    });
    return { stage: stage.id, match: match.id };
  };
  // A round nobody has said how to keep: it takes the taps, the result and the strokes.
  open = await singles(0, {});
  checked = await singles(1, { scoreKeeping: "group", endCheck: "on" });
  const fourBall = (await prisma.stage.create({ data: { eventId, position: 2, type: "Team Session", format: "Four-Ball", holes: 18, scoringBasis: "gross", lineupPublished: true } })).id;
  const carrier = await prisma.group.create({ data: { eventId, name: "Four-Ball", position: 1, stageId: fourBall, isCarrier: true } });
  const side = async (name: string, members: string[]) =>
    (await prisma.team.create({ data: { eventId, stageId: fourBall, name, clubGroupId: groupId, members: { create: members.map((playerId, position) => ({ playerId, position })) } } })).id;
  const blues = await side(`${TAG} blues`, [p.cal, p.dee]);
  const whites = await side(`${TAG} whites`, [p.eve, p.fay]);
  const pairs = await prisma.match.create({
    data: { eventId, stageId: fourBall, groupId: carrier.id, round: 1, playerAId: "", playerBId: "", teamAId: blues, teamBId: whites, holes: JSON.stringify(NONE) },
  });
  four = { stage: fourBall, match: pairs.id, blues, whites };
  medal = (await prisma.stage.create({ data: { eventId, position: 3, type: "Stroke Play Round", format: "Stroke Play", holes: 18, lineupPublished: true } })).id;

  desk();
  const entered = await actions.applyMatchResult(open.match, "A", "3&2");
  expect(entered.ok, "CONTROL: the app took a Final result").toBe(true);
  const row = await prisma.match.findUniqueOrThrow({ where: { id: open.match }, select: { holes: true, resultOnly: true } });
  expect(readResultOnly(row), "CONTROL: the row says it is a result and not a card").not.toBeNull();
  FINAL = row;
}, 120_000);

beforeEach(async () => {
  meanwhile.run = null;
  meanwhile.ran = 0;
  await prisma.matchScorecard.deleteMany({ where: { eventId } });
  await prisma.teamScorecard.deleteMany({ where: { eventId } });
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

function desk() {
  Object.assign(session, { email: at("sec"), role: "admin", viewRole: "admin" });
}
function asPlayer(who: string) {
  Object.assign(session, { email: at(who), role: "player", viewRole: "player" });
}
function withCode(who: string, stageId: string) {
  play = { eventId, stageId, playerId: p[who], playerName: `${TAG} ${who}`, roundLabel: "Round 1" };
}

/** What a press answered, whether it returned its words or threw them. */
async function said(press: () => Promise<Answer>): Promise<{ ok: boolean; error: string }> {
  try {
    const res = await press();
    return { ok: res.ok, error: res.error ?? "" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

type Row = { holes: string; resultOnly: string; scoreStatus: string; forfeitedBy: string; absentSide: string };
const tapped = (holes: Won[]): Pick<Row, "holes" | "resultOnly"> => ({ holes: JSON.stringify(holes), resultOnly: "" });
async function clubHolds(id: string, row: Partial<Row>, enteredById = "") {
  await prisma.match.update({
    where: { id },
    data: { holes: JSON.stringify(NONE), resultOnly: "", scoreStatus: "pending", forfeitedBy: "", absentSide: "", scoredAt: new Date(), confirmedBy: "", confirmedById: null, attestedBy: "[]", enteredBy: "", enteredById, ...row },
  });
}
const held = async (id: string): Promise<Row> =>
  prisma.match.findUniqueOrThrow({ where: { id }, select: { holes: true, resultOnly: true, scoreStatus: true, forfeitedBy: true, absentSide: true } });

/** Written straight to the row, as the other phone's save lands: whole, and waiting for nothing. */
const lands = (id: string, row: Pick<Row, "holes" | "resultOnly">, scoreStatus = "pending") => () =>
  prisma.$executeRaw`UPDATE "Match" SET "holes" = ${row.holes}, "resultOnly" = ${row.resultOnly}, "scoreStatus" = ${scoreStatus} WHERE "id" = ${id}`;
const landed = () => expect(meanwhile.ran, "the other phone's write never landed: this step did not run").toBe(1);

type StrokeDoor = { name: string; match: () => string; be: () => void; save: (card: Card) => Promise<Answer>; cards: () => Promise<number> };
const strokeDoors: StrokeDoor[] = [
  { name: "the desk", match: () => open.match, be: desk, save: (card) => saveStroke(open.match, "A", card, EMPTY), cards: () => prisma.matchScorecard.count({ where: { eventId } }) },
  { name: "the player app", match: () => open.match, be: () => asPlayer("ann"), save: (card) => actions.keepMyMatchCard(open.match, card, EMPTY), cards: () => prisma.matchScorecard.count({ where: { eventId } }) },
  { name: "the round code", match: () => open.match, be: () => withCode("ann", open.stage), save: (card) => savePlayMatchCard(open.match, card, { read: EMPTY }), cards: () => prisma.matchScorecard.count({ where: { eventId } }) },
  { name: "team entry", match: () => four.match, be: desk, save: (card) => actions.saveTeamScorecard(four.blues, p.cal, four.match, card, NO_PICKS, EMPTY), cards: () => prisma.teamScorecard.count({ where: { eventId } }) },
  { name: "a partner's round code", match: () => four.match, be: () => withCode("cal", four.stage), save: (card) => savePlayMatchCard(four.match, card, { read: EMPTY }), cards: () => prisma.teamScorecard.count({ where: { eventId } }) },
];

describe.each(strokeDoors)("a stroke from an old picture, through $name", ({ match, be, save, cards }) => {
  beforeEach(() => be());

  it("CONTROL: over a blank match it is taken, and the card is kept", async () => {
    await clubHolds(match(), {});
    expect(await said(() => save(first(4)))).toEqual({ ok: true, error: "" });
    expect(await cards()).toBe(1);
  });

  it("AFTER a Final result: refused with the result, no stroke is stored, the result stands", async () => {
    await clubHolds(match(), FINAL);
    const answer = await said(() => save(first(4)));
    expect(answer.ok).toBe(false);
    expect(answer.error).toContain("3&2");
    expect(await held(match())).toMatchObject(FINAL);
    expect(await cards()).toBe(0);
  });

  it("AFTER a match finished by tapping: the same", async () => {
    await clubHolds(match(), tapped(TEN_AND_EIGHT));
    const answer = await said(() => save(first(4)));
    expect(answer.ok).toBe(false);
    expect(answer.error).toContain("10&8");
    expect(await held(match())).toMatchObject(tapped(TEN_AND_EIGHT));
    expect(await cards()).toBe(0);
  });

  it("the same card sent again after its answer was lost: ok, and the result entered since stands", async () => {
    await clubHolds(match(), {});
    expect((await said(() => save(first(4)))).ok).toBe(true);
    await clubHolds(match(), FINAL);
    expect(await said(() => save(first(4)))).toEqual({ ok: true, error: "" });
    expect(await held(match())).toMatchObject(FINAL);
  });

  it("a Final result landing BETWEEN its read and its write stands", async () => {
    await clubHolds(match(), {});
    meanwhile.run = lands(match(), FINAL);
    await said(() => save(first(4)));
    landed();
    expect(await held(match())).toMatchObject(FINAL);
  });

  it("a sign-off landing BETWEEN its read and its write stands", async () => {
    await clubHolds(match(), tapped(won("A")));
    meanwhile.run = lands(match(), tapped(TEN_AND_EIGHT), "confirmed");
    await said(() => save(first(4)));
    landed();
    expect(await held(match())).toMatchObject({ ...tapped(TEN_AND_EIGHT), scoreStatus: "confirmed" });
  });
});

describe("the organizer corrects a result with strokes on purpose", () => {
  beforeEach(() => desk());

  it("a save that names the Final result it is drawn over goes through", async () => {
    await clubHolds(open.match, FINAL);
    const names = [JSON.parse(FINAL.holes) as Won[]];
    expect(await said(() => saveStroke(open.match, "A", first(4), EMPTY, names))).toEqual({ ok: true, error: "" });
    expect(readResultOnly(await held(open.match))).toBeNull();
    expect(await prisma.matchScorecard.count({ where: { eventId } })).toBe(1);
  });

  it("one that names another match is refused", async () => {
    await clubHolds(open.match, FINAL);
    expect((await said(() => saveStroke(open.match, "A", first(4), EMPTY, [NONE, won("B")]))).ok).toBe(false);
    expect(await held(open.match)).toMatchObject(FINAL);
  });

  it("what it names is checked as data: not a list of matches is refused", async () => {
    await clubHolds(open.match, FINAL);
    for (const wrong of [["A"], [["A"]], [], "A"] as unknown[]) {
      expect((await said(() => saveStroke(open.match, "A", first(4), EMPTY, wrong as Won[][]))).ok, JSON.stringify(wrong)).toBe(false);
    }
    expect(await held(open.match)).toMatchObject(FINAL);
  });

  it("CONTROL: a stroke taken off a match worked from both cards needs no name, and the match opens again", async () => {
    await clubHolds(open.match, {});
    const ann = first(...new Array<number>(10).fill(4));
    const bea = first(...new Array<number>(10).fill(5));
    expect((await said(() => saveStroke(open.match, "A", ann, EMPTY))).ok).toBe(true);
    expect((await said(() => saveStroke(open.match, "B", bea, EMPTY))).ok).toBe(true);
    expect(JSON.parse((await held(open.match)).holes)).toEqual(TEN_AND_EIGHT);
    expect(await said(() => saveStroke(open.match, "B", first(...new Array<number>(9).fill(5)), bea))).toEqual({ ok: true, error: "" });
    expect(JSON.parse((await held(open.match)).holes)).toEqual(won(...new Array<Won>(9).fill("A")));
  });

  it("the same stroke taken off as the match is signed off BETWEEN: the sign-off stands, and the desk is told", async () => {
    await clubHolds(open.match, {});
    const bea = first(...new Array<number>(10).fill(5));
    expect((await said(() => saveStroke(open.match, "A", first(...new Array<number>(10).fill(4)), EMPTY))).ok).toBe(true);
    expect((await said(() => saveStroke(open.match, "B", bea, EMPTY))).ok).toBe(true);
    meanwhile.run = lands(open.match, tapped(TEN_AND_EIGHT), "confirmed");
    expect((await said(() => saveStroke(open.match, "B", first(...new Array<number>(9).fill(5)), bea))).ok).toBe(false);
    landed();
    expect(await held(open.match)).toMatchObject({ ...tapped(TEN_AND_EIGHT), scoreStatus: "confirmed" });
  });
});

/** A partner's own card, saved over the one he read: at the desk, and on his round code. */
type PartnerDoor = { name: string; save: (round: { stage: string; match: string; blues: string }, card: Card, read: Card) => Promise<Answer> };
const partnerDoors: PartnerDoor[] = [
  {
    name: "team entry",
    save: (round, card, read) => {
      desk();
      return actions.saveTeamScorecard(round.blues, p.cal, round.match, card, NO_PICKS, read);
    },
  },
  {
    name: "a partner's round code",
    save: (round, card, read) => {
      withCode("cal", round.stage);
      return savePlayMatchCard(round.match, card, { read });
    },
  },
];
const fours = (holes: number): Card => first(...new Array<number>(holes).fill(4));

/** A team round has no Clear for one match. The refusal names the button that does it, and after that button the strokes are taken. */
describe("a team match with a result somebody entered, cleared with Clear scores", () => {
  beforeAll(() =>
    prisma.event.update({
      where: { id: eventId },
      data: { correctionScope: "rounds", correctionReason: `${TAG} a result typed on the wrong match`, correctionBy: `${TAG} secretary`, correctionUntil: new Date(Date.now() + 60 * 60 * 1000) },
    }),
  );
  afterAll(() => prisma.event.update({ where: { id: eventId }, data: { correctionScope: null, correctionReason: null, correctionBy: null, correctionUntil: null } }));

  it.each(partnerDoors)("a stroke through $name is refused with that button; cleared for one of its players, it is taken", async ({ save }) => {
    await clubHolds(four.match, FINAL);
    const refused = await said(() => save(four, fours(1), EMPTY));
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain("an organizer clears this match's scores first, with Clear scores.");

    desk();
    await clubHolds(four.match, { ...FINAL, scoreStatus: "confirmed" });
    const signedOff = await actions.clearRoundScores(four.stage, [p.eve]);
    expect(signedOff.ok, "signed off: it is reopened first").toBe(false);
    expect(signedOff.error).toContain("Reopen it first");
    expect((await said(() => actions.reopenMatch(four.match))).ok).toBe(true);
    expect(await actions.clearRoundScores(four.stage, [p.eve])).toMatchObject({ ok: true });
    expect(await held(four.match)).toMatchObject({ ...tapped(NONE), scoreStatus: "pending" });
    expect(await said(() => save(four, fours(1), EMPTY))).toEqual({ ok: true, error: "" });
  });
});

/**
 * NOBODY TYPED THIS RESULT. Both partners of a side withdraw after five holes, so the side has nobody left to play (Rule 23.4) and
 * every hole still to come is the other side's: the next stroke ends the match, on holes nobody has a score on. Read as a result
 * somebody entered, it refused every stroke after that one, and stood when the side was put back.
 *
 * By hand: five fours against five fours is five halves. From then on the holes are side A's, thirteen of them.
 */
describe("a side whose partners have all left the field", () => {
  const whitesAre = (status: string) => prisma.player.updateMany({ where: { id: { in: [p.eve, p.fay] } }, data: { status } });
  const HALVED_FIVE = won("H", "H", "H", "H", "H");
  const WON_FROM_THE_SIXTH = NONE.map((_, i): Won => (i < 5 ? "H" : "A"));
  const holesNow = async () => JSON.parse((await held(four.match)).holes) as Won[];

  beforeEach(async () => {
    await clubHolds(four.match, {});
    desk();
    expect((await said(() => actions.saveTeamScorecard(four.blues, p.cal, four.match, fours(5), NO_PICKS, EMPTY))).ok).toBe(true);
    expect((await said(() => actions.saveTeamScorecard(four.whites, p.eve, four.match, fours(5), NO_PICKS, EMPTY))).ok).toBe(true);
    expect(await holesNow(), "CONTROL: five holes halved, and the match open").toEqual(HALVED_FIVE);
    await whitesAre("withdrawn");
  });
  afterEach(() => whitesAre("confirmed"));

  it.each(partnerDoors)("the other side's strokes are taken one after another, through $name; put back, the match is open again", async ({ save }) => {
    expect(await said(() => save(four, fours(6), fours(5)))).toEqual({ ok: true, error: "" });
    expect(await holesNow(), "CONTROL: with nobody left to play, the match is over on that stroke").toEqual(WON_FROM_THE_SIXTH);
    expect(await said(() => save(four, fours(7), fours(6))), "the next stroke").toEqual({ ok: true, error: "" });
    expect(await holesNow()).toEqual(WON_FROM_THE_SIXTH);

    await whitesAre("confirmed");
    expect(await said(() => save(four, fours(8), fours(7))), "a stroke after the side is put back").toEqual({ ok: true, error: "" });
    expect(await holesNow(), "the result the withdrawal made is gone with it").toEqual(HALVED_FIVE);
    const cal = await prisma.teamScorecard.findFirstOrThrow({ where: { eventId, matchId: four.match, playerId: p.cal }, select: { strokes: true } });
    expect(JSON.parse(cal.strokes)).toEqual(fours(8));
  });
});

/**
 * A PAIR THAT DID NOT TURN UP, AND THEN PLAYED. The league halves the match: its own answer, written as a Final result. Nobody
 * entered it, so the strokes are taken (decision of 19 Dec 2026), and the absence goes with the halves it was the reason for.
 */
describe("a match halved because a pair did not turn up", () => {
  let week = { stage: "", match: "", blues: "", whites: "" };
  const HALVED: Won[] = NONE.map(() => "H");

  beforeAll(async () => {
    await prisma.event.update({ where: { id: eventId }, data: { leaguePoints: "holes-and-match", leagueAbsentPair: absentPairChanged("", "halve", []) } });
    const stage = (await prisma.stage.create({ data: { eventId, position: 4, type: "Round Robin", format: "Four-Ball", holes: 18, scoringBasis: "gross", lineupPublished: true } })).id;
    const pair = async (name: string, members: string[]) =>
      (await prisma.team.create({ data: { eventId, stageId: stage, name, clubGroupId: groupId, members: { create: members.map((playerId, position) => ({ playerId, position })) } } })).id;
    const [blues, whites] = [await pair(`${TAG} pair one`, [p.cal, p.dee]), await pair(`${TAG} pair two`, [p.eve, p.fay])];
    const match = await prisma.match.create({
      data: { eventId, stageId: stage, groupId, round: 1, playerAId: "", playerBId: "", teamAId: blues, teamBId: whites, holes: JSON.stringify(NONE) },
    });
    week = { stage, match: match.id, blues, whites };
  });
  afterAll(() => prisma.event.update({ where: { id: eventId }, data: { leaguePoints: "", leagueAbsentPair: "" } }));

  /** Recorded as the league records it. */
  const pairTwoIsAbsent = async () => {
    await clubHolds(week.match, {});
    desk();
    expect(await markAbsentPair(week.match, week.whites), "CONTROL: the league took the absence").toEqual({ ok: true });
    const row = await held(week.match);
    expect(row, "CONTROL: halved, with the reason beside it").toMatchObject({ holes: JSON.stringify(HALVED), absentSide: week.whites });
    expect(readResultOnly(row), "CONTROL: written as a Final result").not.toBeNull();
    return row;
  };

  it.each(partnerDoors)("a stroke through $name is taken, then the other pair's, and the match is what their cards make it", async ({ save }) => {
    await pairTwoIsAbsent();
    expect(await said(() => save(week, fours(1), EMPTY))).toEqual({ ok: true, error: "" });
    const begun = await held(week.match);
    expect(begun, "one pair's stroke decides no hole, and the absence is not left to say otherwise").toMatchObject({ ...tapped(NONE), absentSide: "", forfeitedBy: "" });
    desk();
    expect(await said(() => actions.saveTeamScorecard(week.whites, p.eve, week.match, first(5), NO_PICKS, EMPTY))).toEqual({ ok: true, error: "" });
    expect(await held(week.match)).toMatchObject({ ...tapped(won("A")), absentSide: "", forfeitedBy: "" });
  });

  it.each(partnerDoors)("recorded BETWEEN the read and the write of a stroke through $name: the stroke is taken the same", async ({ save }) => {
    const absent = await pairTwoIsAbsent();
    await clubHolds(week.match, {});
    meanwhile.run = () =>
      prisma.$executeRaw`UPDATE "Match" SET "holes" = ${absent.holes}, "resultOnly" = ${absent.resultOnly}, "absentSide" = ${absent.absentSide} WHERE "id" = ${week.match}`;
    expect(await said(() => save(week, fours(1), EMPTY))).toEqual({ ok: true, error: "" });
    landed();
    expect(await held(week.match)).toMatchObject({ holes: JSON.stringify(NONE), absentSide: "" });
  });

  it("a Clear that had not seen it is still refused: it says nothing of who came", async () => {
    const absent = await pairTwoIsAbsent();
    const answer = await said(() => clear(week.match));
    expect(answer.ok).toBe(false);
    expect(answer.error).toContain("all square");
    expect(await held(week.match)).toMatchObject(absent);
  });
});

describe("a match its cards finished, cleared and then tapped to the same end", () => {
  beforeEach(() => desk());

  it("is a result somebody entered: a stroke that names nothing is refused", async () => {
    await clubHolds(open.match, {});
    expect((await said(() => saveStroke(open.match, "A", fours(10), EMPTY))).ok).toBe(true);
    expect((await said(() => saveStroke(open.match, "B", first(...new Array<number>(10).fill(5)), EMPTY))).ok).toBe(true);
    expect(JSON.parse((await held(open.match)).holes), "CONTROL: the cards finished it").toEqual(TEN_AND_EIGHT);
    expect(await said(() => clear(open.match))).toEqual({ ok: true, error: "" });
    expect((await said(() => actions.saveMatchHoles(open.match, TEN_AND_EIGHT))).ok).toBe(true);
    const answer = await said(() => saveStroke(open.match, "A", first(4), EMPTY));
    expect(answer.ok).toBe(false);
    expect(answer.error).toContain("10&8");
    expect(JSON.parse((await held(open.match)).holes)).toEqual(TEN_AND_EIGHT);
  });
});

describe("a Clear from an old picture", () => {
  const doors = [
    { name: "the desk", be: desk },
    { name: "the player app", be: () => asPlayer("ann") },
  ];
  const results: Array<{ what: string; row: () => Pick<Row, "holes" | "resultOnly"> }> = [
    { what: "a Final result", row: () => FINAL },
    { what: "a match finished by tapping", row: () => tapped(TEN_AND_EIGHT) },
  ];

  describe.each(doors)("through $name", ({ be }) => {
    beforeEach(() => be());

    it.each(results)("AFTER $what: refused, and the result stands", async ({ row }) => {
      await clubHolds(open.match, row());
      expect((await said(() => clear(open.match))).ok).toBe(false);
      expect((await said(() => clear(open.match, [won("A")]))).ok).toBe(false);
      expect(await held(open.match)).toMatchObject(row());
    });

    it.each(results)("CONTROL: naming $what, it is cleared; sent twice, it is still ok", async ({ row }) => {
      await clubHolds(open.match, row());
      const names = [JSON.parse(row().holes) as Won[]];
      expect(await said(() => clear(open.match, names))).toEqual({ ok: true, error: "" });
      expect(JSON.parse((await held(open.match)).holes)).toEqual(NONE);
      expect(await said(() => clear(open.match, names))).toEqual({ ok: true, error: "" });
    });

    it.each([
      { what: "a match two holes old", holes: won("A", "B") },
      { what: "a match with nothing played", holes: NONE },
    ])("AFTER a concession over $what: refused with it, and it stands; naming it, it is cleared", async ({ holes }) => {
      const conceded = { ...tapped(holes), forfeitedBy: p.bea };
      await clubHolds(open.match, conceded);
      for (const named of [undefined, "", p.ann]) {
        const answer = await said(() => clear(open.match, [holes], named));
        expect(answer.ok, String(named)).toBe(false);
        expect(answer.error).toContain(`${TAG} ann won by concession`);
      }
      expect(await held(open.match)).toMatchObject(conceded);
      expect(await said(() => clear(open.match, [holes], p.bea))).toEqual({ ok: true, error: "" });
      expect(await held(open.match)).toMatchObject({ ...tapped(NONE), forfeitedBy: "" });
    });

    it("CONTROL: a match still being tapped is cleared without a name, as before", async () => {
      await clubHolds(open.match, tapped(won("A")));
      expect(await said(() => clear(open.match))).toEqual({ ok: true, error: "" });
      expect(JSON.parse((await held(open.match)).holes)).toEqual(NONE);
    });

    it("a Final result landing BETWEEN its read and its write stands, and so do the strokes", async () => {
      await clubHolds(open.match, tapped(won("A")));
      await prisma.matchScorecard.create({ data: { eventId, matchId: open.match, slot: "B", strokes: JSON.stringify(first(5)) } });
      meanwhile.run = lands(open.match, FINAL);
      expect((await said(() => clear(open.match))).ok).toBe(false);
      landed();
      expect(await held(open.match)).toMatchObject(FINAL);
      expect(await prisma.matchScorecard.count({ where: { eventId } })).toBe(1);
    });
  });
});

describe("taps from an older page, which says nothing of what it read", () => {
  const doors = [
    { name: "the round code", be: () => withCode("ann", open.stage), save: (h: Won[]) => savePlayMatchHoles(open.match, h) },
    { name: "the player app", be: () => asPlayer("ann"), save: (h: Won[]) => actions.keepMyMatchHoles(open.match, h) },
    { name: "the desk", be: desk, save: (h: Won[]) => actions.saveMatchHoles(open.match, h) },
  ];
  describe.each(doors)("through $name", ({ be, save }) => {
    beforeEach(() => be());

    it("CONTROL: over a match still being tapped they are taken", async () => {
      await clubHolds(open.match, tapped(won("A")));
      expect((await said(() => save(won("A", "B")))).ok).toBe(true);
      expect(JSON.parse((await held(open.match)).holes)).toEqual(won("A", "B"));
    });

    it("AFTER a Final result: refused, and it stands", async () => {
      await clubHolds(open.match, FINAL);
      expect((await said(() => save(won("A", "B")))).ok).toBe(false);
      expect(await held(open.match)).toMatchObject(FINAL);
    });

    it.each(["pending", "confirmed"])("a Final result landing BETWEEN, %s, stands", async (status) => {
      await clubHolds(open.match, tapped(won("A")));
      meanwhile.run = lands(open.match, FINAL, status);
      expect((await said(() => save(won("A", "B")))).ok).toBe(false);
      landed();
      expect(await held(open.match)).toMatchObject({ ...FINAL, scoreStatus: status });
    });
  });
});

describe("an answer about a result is about the result that was read", () => {
  /** `seen` is what the screen showed when its button was pressed, whatever was posted as that. */
  type Judge = { name: string; match: () => string; be: () => void; press: (seen: unknown) => Promise<Answer> };
  const as = (seen: unknown) => seen as SeenResult;
  const confirms: Judge[] = [
    { name: "the desk approves", match: () => open.match, be: desk, press: (seen) => actions.confirmMatch(open.match, as(seen)) },
    { name: "the other player confirms", match: () => open.match, be: () => asPlayer("bea"), press: (seen) => actions.confirmMatch(open.match, as(seen)) },
    { name: "the other side confirms on a round code", match: () => checked.match, be: () => withCode("bea", checked.stage), press: (seen) => confirmPlayMatch(checked.match, as(seen)) },
  ];
  const disputes: Judge[] = [
    { name: "the desk", match: () => open.match, be: desk, press: (seen) => actions.disputeMatch(open.match, as(seen)) },
    { name: "the other player", match: () => open.match, be: () => asPlayer("bea"), press: (seen) => actions.disputeMatch(open.match, as(seen)) },
    { name: "the other side on a round code", match: () => checked.match, be: () => withCode("bea", checked.stage), press: (seen) => disputePlayMatch(checked.match, as(seen)) },
  ];

  /** What no screen sends. The last is the right card with nothing said of a concession. */
  const NOT_A_RESULT: unknown[] = [undefined, null, "A", {}, [TEN_AND_EIGHT], { card: "A", forfeitedBy: "" }, { card: TEN_AND_EIGHT }];

  describe.each(confirms)("$name", ({ match, be, press }) => {
    beforeEach(() => be());
    const fresh = async () => press(await asShown(match()));

    it.each(["pending", "confirmed"])("AFTER another result is in, %s: refused with that result, and it stands as it was", async (scoreStatus) => {
      await clubHolds(match(), tapped(TEN_AND_EIGHT), p.ann);
      const seen = await asShown(match());
      await clubHolds(match(), { ...FINAL, scoreStatus }, p.ann);
      const answer = await said(() => press(seen));
      expect(answer.ok).toBe(false);
      expect(answer.error).toContain("3&2");
      expect(await held(match())).toMatchObject({ ...FINAL, scoreStatus });
    });

    it("AFTER a concession over the same holes: refused with who won", async () => {
      await clubHolds(match(), tapped(TEN_AND_EIGHT), p.ann);
      const seen = await asShown(match());
      await clubHolds(match(), { ...tapped(TEN_AND_EIGHT), forfeitedBy: p.ann }, p.ann);
      const answer = await said(() => press(seen));
      expect(answer.ok).toBe(false);
      expect(answer.error).toContain(`${TAG} bea won by concession`);
      expect((await held(match())).scoreStatus).toBe("pending");
    });

    it("AFTER the match was opened again: refused, and it is said that it is not finished", async () => {
      await clubHolds(match(), tapped(TEN_AND_EIGHT), p.ann);
      const seen = await asShown(match());
      await clubHolds(match(), tapped(won("A")), p.ann);
      const answer = await said(() => press(seen));
      expect(answer.ok).toBe(false);
      expect(answer.error).toMatch(/(not|n't) finished/);
      expect((await held(match())).scoreStatus).toBe("pending");
    });

    it("what it was shown is checked as data: anything else signs nothing off", async () => {
      await clubHolds(match(), tapped(TEN_AND_EIGHT), p.ann);
      for (const wrong of NOT_A_RESULT) expect((await said(() => press(wrong))).ok, JSON.stringify(wrong)).toBe(false);
      expect((await held(match())).scoreStatus).toBe("pending");
    });

    it("CONTROL: a finished match is signed off", async () => {
      await clubHolds(match(), tapped(TEN_AND_EIGHT), p.ann);
      expect((await said(fresh)).ok).toBe(true);
      expect(await held(match())).toMatchObject({ ...tapped(TEN_AND_EIGHT), scoreStatus: "confirmed" });
    });

    it("another result landing BETWEEN is not signed off unseen", async () => {
      await clubHolds(match(), tapped(TEN_AND_EIGHT), p.ann);
      meanwhile.run = lands(match(), FINAL);
      expect((await said(fresh)).ok).toBe(false);
      landed();
      expect(await held(match())).toMatchObject({ ...FINAL, scoreStatus: "pending" });
    });

    it("CONTROL: signed off by somebody else in the same moment is still signed off, and ok", async () => {
      await clubHolds(match(), tapped(TEN_AND_EIGHT), p.ann);
      meanwhile.run = lands(match(), tapped(TEN_AND_EIGHT), "confirmed");
      expect((await said(fresh)).ok).toBe(true);
      landed();
      expect((await held(match())).scoreStatus).toBe("confirmed");
    });
  });

  describe("several approved at once", () => {
    beforeEach(async () => {
      desk();
      for (const id of [open.match, checked.match, four.match]) await clubHolds(id, tapped(TEN_AND_EIGHT));
    });
    const THREE_AND_TWO: unknown = expect.stringContaining("3&2");

    it("one that changed BETWEEN is left waiting, and the answer says which and what it is now", async () => {
      const shown = await asListed(open.match, checked.match);
      meanwhile.run = lands(open.match, FINAL);
      expect(await actions.confirmMatches(shown)).toEqual({
        ok: true, confirmed: 1, approved: [checked.match], left: [{ id: open.match, is: "changed", standing: THREE_AND_TWO }],
      });
      landed();
      expect((await held(open.match)).scoreStatus).toBe("pending");
      expect((await held(checked.match)).scoreStatus).toBe("confirmed");
    });

    it("one signed off by somebody else BETWEEN is said to be, and is not counted as approved here", async () => {
      const shown = await asListed(open.match, checked.match);
      meanwhile.run = lands(open.match, tapped(TEN_AND_EIGHT), "confirmed");
      expect(await actions.confirmMatches(shown)).toMatchObject({ confirmed: 1, approved: [checked.match], left: [{ id: open.match, is: "signed-off" }] });
      landed();
    });

    it("AFTER another result, after a dispute, and one of no match here: each is left with why, and the rest are approved", async () => {
      const shown = await asListed(open.match, checked.match, four.match);
      await clubHolds(open.match, FINAL);
      await clubHolds(four.match, { ...tapped(TEN_AND_EIGHT), scoreStatus: "disputed" });
      expect(await actions.confirmMatches([...shown, { id: "zz-no-match", card: TEN_AND_EIGHT, forfeitedBy: "" }])).toEqual({
        ok: true,
        confirmed: 1,
        approved: [checked.match],
        left: [
          { id: open.match, is: "changed", standing: THREE_AND_TWO },
          { id: four.match, is: "disputed", standing: null },
          { id: "zz-no-match", is: "not-here", standing: null },
        ],
      });
      expect(await held(open.match)).toMatchObject({ ...FINAL, scoreStatus: "pending" });
      expect((await held(four.match)).scoreStatus).toBe("disputed");
    });

    describe("one left two days where players approve, which has confirmed itself", () => {
      beforeEach(async () => {
        await prisma.match.update({ where: { id: open.match }, data: { scoredAt: new Date(Date.now() - 48 * 60 * 60 * 1000) } });
      });

      it("is signed off by the organizer like any other, and counted as approved", async () => {
        expect(await actions.confirmMatches(await asListed(open.match))).toEqual({ ok: true, confirmed: 1, approved: [open.match], left: [] });
        expect((await held(open.match)).scoreStatus).toBe("confirmed");
      });

      it("is said to be signed off where it was left out; not where an organizer approves, or a result has changed", async () => {
        const shown = new Map([[open.match, await asShown(open.match)]]);
        const why = async () => whyLeftOut(eventId, [open.match], shown);
        expect((await held(open.match)).scoreStatus, "CONTROL: its row still says it waits").toBe("pending");
        expect(await why()).toEqual([{ id: open.match, is: "signed-off", standing: null }]);
        try {
          await prisma.event.update({ where: { id: eventId }, data: { scoreApproval: "staff" } });
          expect(await why()).toMatchObject([{ id: open.match, is: "changed" }]);
        } finally {
          await prisma.event.update({ where: { id: eventId }, data: { scoreApproval: "players" } });
        }
        await prisma.match.update({ where: { id: open.match }, data: FINAL });
        expect(await why()).toEqual([{ id: open.match, is: "changed", standing: THREE_AND_TWO }]);
      });
    });

    it("a list that says nothing of what it was shown is a page from before this, and is refused in words", async () => {
      for (const older of [[open.match], [open.match, checked.match], [{ id: open.match }]] as unknown[]) {
        const answer = await actions.confirmMatches(older as ShownResult[]);
        expect(answer, JSON.stringify(older)).toMatchObject({ ok: false, confirmed: 0, approved: [] });
        expect(answer.error).toBe("Nothing was approved. This page is from before an update: reload it, then approve again.");
      }
      expect((await held(open.match)).scoreStatus).toBe("pending");
    });

    it("the list is checked as data: a result that is none, and what is no list, approve nothing", async () => {
      for (const wrong of [undefined, null, "A", {}, [null], [{}], [{ id: open.match, card: TEN_AND_EIGHT }]] as unknown[]) {
        expect(await actions.confirmMatches(wrong as ShownResult[]), JSON.stringify(wrong)).toMatchObject({ ok: true, confirmed: 0, approved: [] });
      }
      expect((await held(open.match)).scoreStatus).toBe("pending");
    });
  });

  describe.each(disputes)("a dispute by $name", ({ match, be, press }) => {
    beforeEach(() => be());
    const fresh = async () => press(await asShown(match()));

    it("AFTER another result is in: refused with that result, and it is not disputed", async () => {
      await clubHolds(match(), tapped(TEN_AND_EIGHT), p.ann);
      const seen = await asShown(match());
      await clubHolds(match(), FINAL, p.ann);
      const answer = await said(() => press(seen));
      expect(answer.ok).toBe(false);
      expect(answer.error).toContain("3&2");
      expect(await held(match())).toMatchObject({ ...FINAL, scoreStatus: "pending" });
    });

    it("what it was shown is checked as data: anything else disputes nothing", async () => {
      await clubHolds(match(), tapped(TEN_AND_EIGHT), p.ann);
      for (const wrong of NOT_A_RESULT) expect((await said(() => press(wrong))).ok, JSON.stringify(wrong)).toBe(false);
      expect((await held(match())).scoreStatus).toBe("pending");
    });

    it("CONTROL: a finished match is disputed", async () => {
      await clubHolds(match(), tapped(TEN_AND_EIGHT), p.ann);
      expect(await said(fresh)).toEqual({ ok: true, error: "" });
      expect((await held(match())).scoreStatus).toBe("disputed");
    });

    it.each([
      { what: "one hole in", holes: won("A") },
      { what: "nothing played", holes: NONE },
    ])("a match not finished ($what) has no result to dispute", async ({ holes }) => {
      await clubHolds(match(), tapped(holes), p.ann);
      expect((await said(fresh)).ok).toBe(false);
      expect((await held(match())).scoreStatus).toBe("pending");
    });

    it("an approval landing BETWEEN is not undone", async () => {
      await clubHolds(match(), tapped(TEN_AND_EIGHT), p.ann);
      meanwhile.run = lands(match(), tapped(TEN_AND_EIGHT), "confirmed");
      expect((await said(fresh)).ok).toBe(false);
      landed();
      expect((await held(match())).scoreStatus).toBe("confirmed");
    });
  });

  it("a match reopened: another result signed off BETWEEN stays signed off", async () => {
    desk();
    await clubHolds(open.match, { ...tapped(TEN_AND_EIGHT), scoreStatus: "confirmed" });
    meanwhile.run = lands(open.match, FINAL, "confirmed");
    expect((await said(() => actions.reopenMatch(open.match))).ok).toBe(false);
    landed();
    expect(await held(open.match)).toMatchObject({ ...FINAL, scoreStatus: "confirmed" });
    // CONTROL: nothing in between, and it is reopened.
    expect((await said(() => actions.reopenMatch(open.match))).ok).toBe(true);
    expect((await held(open.match)).scoreStatus).toBe("pending");
  });

  it("a concession: a Final result landing BETWEEN is not conceded away", async () => {
    desk();
    await clubHolds(open.match, tapped(won("A")));
    meanwhile.run = lands(open.match, FINAL);
    expect((await said(() => actions.forfeitMatch(open.match, p.ann))).ok).toBe(false);
    landed();
    expect(await held(open.match)).toMatchObject({ ...FINAL, forfeitedBy: "" });
    // CONTROL: on a match still being played it is recorded.
    await clubHolds(open.match, tapped(won("A")));
    expect((await said(() => actions.forfeitMatch(open.match, p.ann))).ok).toBe(true);
    expect((await held(open.match)).forfeitedBy).toBe(p.ann);
  });
});

describe("a stroke card is signed as it was read", () => {
  const ROUND = JSON.stringify(new Array(18).fill(4));
  const sign = () => certifyCard({ eventId, stageId: medal, playerId: p.ann, by: `${TAG} ann` }).then((): Answer => ({ ok: true }));
  const card = () => prisma.scorecard.findFirstOrThrow({ where: { eventId, stageId: medal, playerId: p.ann }, select: { status: true, strokes: true, certifiedBy: true } });
  beforeEach(async () => {
    await prisma.scorecard.deleteMany({ where: { eventId } });
    await prisma.scorecard.create({ data: { eventId, stageId: medal, playerId: p.ann, strokes: ROUND, status: "entered" } });
  });

  it("CONTROL: it is signed", async () => {
    expect(await said(sign)).toEqual({ ok: true, error: "" });
    expect((await card()).status).toBe("certified");
  });

  it("an approval landing BETWEEN is not taken back to signed", async () => {
    meanwhile.run = () => prisma.$executeRaw`UPDATE "Scorecard" SET "status" = 'approved' WHERE "eventId" = ${eventId}`;
    expect((await said(sign)).ok).toBe(false);
    landed();
    expect((await card()).status).toBe("approved");
  });

  it("a stroke changed BETWEEN is not signed for unseen", async () => {
    const changed = JSON.stringify([5, ...new Array(17).fill(4)]);
    meanwhile.run = () => prisma.$executeRaw`UPDATE "Scorecard" SET "strokes" = ${changed} WHERE "eventId" = ${eventId}`;
    expect((await said(sign)).ok).toBe(false);
    landed();
    expect(await card()).toMatchObject({ strokes: changed, status: "entered" });
  });
});
