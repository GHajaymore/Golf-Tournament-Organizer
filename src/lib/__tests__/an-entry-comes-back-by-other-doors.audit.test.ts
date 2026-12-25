import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * AN ENTRY COMES BACK, WHOEVER'S CARD THE SCORES WERE ON (QA, 20 Dec 2026), ON REAL ROWS.
 *
 * The rest of the independent account of "the club puts an entry back" (`put-back-account.mjs`): the doors that name nothing,
 * and the round after this one. Every save is the real action. What is expected is written out by hand, from the Rules of Golf
 * and the approved design, and nothing here asks the app what the answer is:
 *
 *   - The lower score wins a hole, and equal scores halve it (Rule 3.2a). A side's score is its better ball (Rule 23).
 *   - A match is over when a side leads by more holes than are left (Rule 3.2a(3)).
 *   - What somebody entered is away while a score that went over it is on any card, and is back, whole, by the save that takes
 *     the last of them off: the same words, the same person's, waiting for approval.
 *   - A round code and a team entry cannot say what they saw. So they may go over holes of a match not finished, and may not go
 *     over a finished one: then nothing at all is stored, and the person is told what stands.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/an-entry-comes-back-by-other-doors.audit.test.ts
 */
const TAG = "ZZ-AUDIT-OTHERDOORS";
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();
const session = { email: at("sec"), name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin", userId: `${TAG}-user`, accountId: "" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => play, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));

const { prisma } = await import("@/lib/db");
const actions = await import("@/app/actions/tournament");
const { savePlayMatchCard, savePlayMatchHoles } = await import("@/app/actions/play");
const { singleMatchFor } = await import("@/lib/services/single-match");

type Won = "A" | "B" | "H" | null;
type Card = (number | null)[];
type Said = { ok: boolean; error: string };
const OK: Said = { ok: true, error: "" };
const NO_PICKS: boolean[] = new Array<boolean>(18).fill(false);
/** A card with these strokes on these holes, and nothing on the rest. */
const on = (strokes: Record<number, number>): Card => Array.from({ length: 18 }, (_, i) => strokes[i + 1] ?? null);
const EMPTY: Card = on({});
/** The same, for who won each hole. */
const holes = (given: Record<number, "A" | "B" | "H">): Won[] => Array.from({ length: 18 }, (_, i) => given[i + 1] ?? null);
const NONE: Won[] = holes({});

/** What a press answered, whether it returned its words or threw them. */
async function said(press: () => Promise<{ ok: boolean; error?: string }>): Promise<Said> {
  try {
    const answer = await press();
    return { ok: answer.ok, error: answer.error ?? "" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

const AS_READ = { holes: true, resultOnly: true, scoreStatus: true, scoredAt: true, forfeitedBy: true, absentSide: true, enteredBy: true, enteredById: true, confirmedBy: true } as const;
const row = (id: string) => prisma.match.findUniqueOrThrow({ where: { id }, select: AS_READ });
const wonOn = async (id: string): Promise<Won[]> => JSON.parse((await row(id)).holes) as Won[];

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

let orgId = "";
type Day = { eventId: string; groupId: string; ids: Record<string, string> };
/** A live day of its own, with these people in it, scored by players on round codes. */
async function day(name: string, people: string[]): Promise<Day> {
  const event = await prisma.event.create({
    data: {
      organizationId: orgId, name: `${TAG} ${name}`, dates: "", course: "Home", city: "", address: "", regDeadline: "",
      shareToken: `${TAG}-${name}-${process.pid}`, format: "match", status: "live", launchedAt: new Date(),
      scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code", scoreApproval: "players", attestBy: "marker",
      customPars: JSON.stringify(new Array(18).fill(4)), customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  const groupId = (await prisma.group.create({ data: { eventId: event.id, name: "A", position: 0 } })).id;
  const ids: Record<string, string> = {};
  for (const [i, who] of people.entries()) {
    ids[who] = (await prisma.player.create({ data: { eventId: event.id, groupId, name: `${TAG} ${who}`, email: at(who), handicap: 0, seed: i + 1, status: "confirmed" } })).id;
    await prisma.account.create({ data: { eventId: event.id, email: at(who), name: who, role: "player" } });
  }
  await prisma.account.create({ data: { eventId: event.id, email: session.email, name: session.name, role: "admin" } });
  return { eventId: event.id, groupId, ids };
}

let main: Day;
let rounds = 0;
beforeAll(async () => {
  await scrub();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
  main = await day("day", ["ann", "bea", "pat", "quin", "rae", "sol"]);
}, 120_000);
beforeEach(() => {
  session.eventId = main.eventId;
  play = null;
});
afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

type Round = { stage: string; match: string };
function withCode(who: string, round: Round) {
  play = { eventId: main.eventId, stageId: round.stage, playerId: main.ids[who], playerName: `${TAG} ${who}`, roundLabel: "Round 1" };
}
/** A player's own card, on a round code. */
async function byCode(who: string, round: Round, card: Card, read: Card): Promise<Said> {
  withCode(who, round);
  return said(() => savePlayMatchCard(round.match, card, { read }));
}
/** Who won each hole, tapped on a round code, on a match with nothing on it. */
async function taps(who: string, round: Round, won: Won[]): Promise<Said> {
  withCode(who, round);
  return said(() => savePlayMatchHoles(round.match, won, { readHoles: NONE }));
}
/** 2&1 to the first side, entered at the desk over what the desk's screen shows: 17 holes played, 2 more won than lost. */
async function deskEnters(match: string): Promise<Awaited<ReturnType<typeof row>>> {
  const shown = await wonOn(match);
  expect(await said(() => actions.applyMatchResult(match, "A", "2&1", null, [shown])), "CONTROL: the club took 2&1").toEqual(OK);
  const entered = await row(match);
  const given = JSON.parse(entered.holes) as Won[];
  const count = (side: Won) => given.filter((h) => h === side).length;
  expect([count("A") - count("B"), count(null)], "CONTROL: 2 up with 1 to play").toEqual([2, 1]);
  return entered;
}
const TWO_AND_ONE_STANDS = "won 2&1";

/* ------------------------------------------------------------------ a four-ball: a team entry, and a partner's round code */

describe("a four-ball match, with scores at the team entry and on a partner's round code", () => {
  type Pair = Round & { side: Record<string, string> };
  /** pat and quin against rae and sol. */
  async function fourBall(): Promise<Pair> {
    const { eventId, groupId, ids } = main;
    const position = rounds++;
    const stage = (await prisma.stage.create({ data: { eventId, position, type: "Team Session", format: "Four-Ball", holes: 18, scoringBasis: "gross", lineupPublished: true } })).id;
    const carrier = await prisma.group.create({ data: { eventId, name: `Four-Ball ${position}`, position, stageId: stage, isCarrier: true } });
    const team = async (name: string, members: string[]) =>
      (await prisma.team.create({ data: { eventId, stageId: stage, name: `${TAG} ${name}`, clubGroupId: groupId, members: { create: members.map((who, i) => ({ playerId: ids[who], position: i })) } } })).id;
    const first = await team("firsts", ["pat", "quin"]);
    const second = await team("seconds", ["rae", "sol"]);
    const match = await prisma.match.create({
      data: { eventId, stageId: stage, groupId: carrier.id, round: 1, playerAId: "", playerBId: "", teamAId: first, teamBId: second, holes: JSON.stringify(NONE) },
    });
    return { stage, match: match.id, side: { pat: first, quin: first, rae: second, sol: second } };
  }
  const atTheTeamEntry = (who: string, m: Pair, card: Card, read: Card) =>
    said(() => actions.saveTeamScorecard(m.side[who], main.ids[who], m.match, card, NO_PICKS, read));
  const scoresHeld = async (m: Pair): Promise<number> =>
    (await prisma.teamScorecard.findMany({ where: { matchId: m.match }, select: { strokes: true } })).flatMap((c) => (JSON.parse(c.strokes) as Card).filter((s) => s !== null)).length;

  const FIFTH = { pat: 5, quin: 3, rae: 4, sol: 5 } as const;
  type Who = keyof typeof FIFTH;
  /** pat's and sol's cards are kept at the team entry, quin's and rae's on their own phones. */
  const DOOR: Record<Who, "team entry" | "round code"> = { pat: "team entry", quin: "round code", rae: "round code", sol: "team entry" };
  const saves = (who: Who, m: Pair, card: Card, read: Card) => (DOOR[who] === "team entry" ? atTheTeamEntry(who, m, card, read) : byCode(who, m, card, read));

  it.each<{ last: string; order: Who[] }>([
    { last: "a partner's round code", order: ["pat", "sol", "rae", "quin"] },
    { last: "the team entry", order: ["quin", "rae", "sol", "pat"] },
  ])("two holes tapped, four balls put on the 5th and taken off again: they are back with the last, off $last, and not before", async ({ order }) => {
    const m = await fourBall();
    expect(await taps("rae", m, holes({ 1: "A", 2: "B" }))).toEqual(OK);
    const entered = await row(m.match);
    expect(entered, "CONTROL: rae's two holes, level, and not over").toMatchObject({
      holes: JSON.stringify(holes({ 1: "A", 2: "B" })), scoreStatus: "pending", scoredAt: null, enteredBy: `${TAG} rae`, enteredById: main.ids.rae,
    });

    expect(await atTheTeamEntry("pat", m, on({ 5: 5 }), EMPTY), "over a match not finished a side's card may go").toEqual(OK);
    expect(await byCode("quin", m, on({ 5: 4 }), EMPTY)).toEqual(OK);
    expect(await byCode("rae", m, on({ 5: 4 }), EMPTY)).toEqual(OK);
    expect(await atTheTeamEntry("sol", m, on({ 5: 5 }), EMPTY)).toEqual(OK);
    // Better balls 4 and 4. Nobody has a score on the 1st or the 2nd, so the cards give them to nobody.
    expect(await wonOn(m.match), "a side's score is its better ball: 4 against 4").toEqual(holes({ 5: "H" }));
    expect(await byCode("quin", m, on({ 5: 3 }), on({ 5: 4 }))).toEqual(OK);
    expect(await wonOn(m.match), "quin's 3 is the better ball, against 4").toEqual(holes({ 5: "A" }));

    for (const [i, who] of order.entries()) {
      expect(await saves(who, m, EMPTY, on({ 5: FIFTH[who] })), `${who}'s score comes off`).toEqual(OK);
      const left = order.length - 1 - i;
      expect(await scoresHeld(m), "CONTROL: one score fewer").toBe(left);
      if (left === 0) break;
      expect((await wonOn(m.match)).slice(0, 4), `the two holes came back with ${left} of the four scores still over them`).toEqual([null, null, null, null]);
    }
    expect(await row(m.match), "the last score is off, and the two holes are not back as they were entered").toEqual(entered);
  });

  it("over 2&1 neither may go: both are told what stands, and neither card is stored", async () => {
    const m = await fourBall();
    const entered = await deskEnters(m.match);
    for (const [door, save] of [
      ["the team entry", () => atTheTeamEntry("pat", m, on({ 5: 5 }), EMPTY)],
      ["a partner's round code", () => byCode("quin", m, on({ 5: 5 }), EMPTY)],
    ] as const) {
      const answer = await save();
      expect(answer.ok, `${door} put a score over a finished match`).toBe(false);
      expect(answer.error, `${door} is not told what stands`).toContain(TWO_AND_ONE_STANDS);
      expect(await row(m.match), `${door} was refused, and the result changed`).toEqual(entered);
      expect(await prisma.teamScorecard.count({ where: { matchId: m.match } }), `${door} was refused, and its card was stored`).toBe(0);
    }
  });
});

/* ------------------------------------------------------------------ a singles player's round code, which names no entry */

describe("a singles player's round code, which cannot say what it saw", () => {
  /** ann against bea. */
  async function singles(): Promise<Round> {
    const { eventId, groupId, ids } = main;
    const stage = await prisma.stage.create({ data: { eventId, position: rounds++, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross", lineupPublished: true } });
    const match = await prisma.match.create({ data: { eventId, stageId: stage.id, groupId, round: 1, playerAId: ids.ann, playerBId: ids.bea, holes: JSON.stringify(NONE) } });
    return { stage: stage.id, match: match.id };
  }
  const cardsOf = async (m: Round): Promise<Card[]> =>
    (await prisma.matchScorecard.findMany({ where: { matchId: m.match }, select: { strokes: true } })).map((c) => JSON.parse(c.strokes) as Card);

  it("over bea's two holes: ann's two scores go on, and the holes are back with the second one off", async () => {
    const m = await singles();
    expect(await taps("bea", m, holes({ 1: "A", 2: "B" }))).toEqual(OK);
    const entered = await row(m.match);
    expect(entered, "CONTROL: bea's, and not over").toMatchObject({ scoreStatus: "pending", scoredAt: null, enteredBy: `${TAG} bea`, enteredById: main.ids.bea });

    expect(await byCode("ann", m, on({ 3: 5 }), EMPTY)).toEqual(OK);
    expect(await byCode("ann", m, on({ 3: 5, 4: 4 }), on({ 3: 5 }))).toEqual(OK);
    expect(await wonOn(m.match), "one player's card alone wins no hole").toEqual(NONE);
    expect(await byCode("ann", m, on({ 4: 4 }), on({ 3: 5, 4: 4 }))).toEqual(OK);
    expect(await wonOn(m.match), "the two holes came back with a score still on ann's card").toEqual(NONE);
    expect(await byCode("ann", m, EMPTY, on({ 4: 4 }))).toEqual(OK);
    expect(await row(m.match), "the last score is off, and bea's two holes are not back as she entered them").toEqual(entered);
    expect(await cardsOf(m), "ann's card is empty").toEqual([EMPTY]);
  });

  it("over 2&1: refused in words, the result as it was, and no card stored", async () => {
    const m = await singles();
    const entered = await deskEnters(m.match);
    const answer = await byCode("ann", m, on({ 5: 5 }), EMPTY);
    expect(answer.ok, "a code that names nothing put a score over a finished match").toBe(false);
    expect(answer.error, "she is not told what stands").toContain(TWO_AND_ONE_STANDS);
    expect(await row(m.match), "refused, and the result changed").toEqual(entered);
    expect(await cardsOf(m), "refused, and her card was stored").toEqual([]);
  });

  it("2&1 entered at the desk over ann's score: she may take it off, and the result stands; she may put no other on", async () => {
    const m = await singles();
    expect(await taps("bea", m, holes({ 1: "A", 2: "B" }))).toEqual(OK);
    expect(await byCode("ann", m, on({ 3: 5 }), EMPTY)).toEqual(OK);
    const entered = await deskEnters(m.match);
    expect(await byCode("ann", m, EMPTY, on({ 3: 5 })), "a score off her own card goes over nothing").toEqual(OK);
    expect(await row(m.match), "taking her score off changed the newer result, or brought the older holes back over it").toEqual(entered);
    expect(await cardsOf(m), "her score did not come off").toEqual([EMPTY]);
    const answer = await byCode("ann", m, on({ 4: 4 }), EMPTY);
    expect([answer.ok, answer.error.includes(TWO_AND_ONE_STANDS)], "a new score went over the result").toEqual([false, true]);
    expect(await row(m.match)).toEqual(entered);
    expect(await cardsOf(m)).toEqual([EMPTY]);
  });
});

/* ------------------------------------------------------------------ a semi-final, with the Final already drawn */

describe("a semi-final's result, with the Final already drawn from it", () => {
  const FOURS_TO_THE_10TH = on(Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, 4])));
  const FIVES_TO = (last: number) => on(Object.fromEntries(Array.from({ length: last }, (_, i) => [i + 1, 5])));
  const B_TO = (last: number) => holes(Object.fromEntries(Array.from({ length: last }, (_, i) => [i + 1, "B" as const])));

  it.each([
    { name: "not begun", begun: false, says: "redraw" },
    { name: "with its first hole played", begun: true, says: "begun" },
  ])("the Final $name: a score put on and taken off again leaves the same two finalists, and nothing in the Final changed", async ({ begun, says }) => {
    const d = await day(begun ? "cup begun" : "cup", ["kit", "lou", "mel", "nic"]);
    session.eventId = d.eventId;
    const { kit, lou, mel, nic } = d.ids;
    const round = async (position: number, rule: object) =>
      (await prisma.stage.create({ data: { eventId: d.eventId, position, type: "Single Match Stage", format: "Match Play", holes: 18, scoringBasis: "gross", singleMatchRule: JSON.stringify(rule) } })).id;
    const semiOne = await round(0, { kind: "named", a: kit, b: lou });
    const semiTwo = await round(1, { kind: "named", a: mel, b: nic });
    const theFinal = await round(2, { kind: "stage-winners", a: semiOne, b: semiTwo });
    const made = async (stage: string) => {
      expect(await said(() => actions.createSingleMatch(stage))).toEqual(OK);
      return (await prisma.match.findFirstOrThrow({ where: { stageId: stage }, select: { id: true } })).id;
    };
    const one = await made(semiOne);
    const two = await made(semiTwo);
    /** kit's or lou's card in the first semi-final, saved at the desk, which names the two it drew and the match its screen shows. */
    const desk = async (slot: "A" | "B", card: Card, read: Card) => {
      const shown = await wonOn(one);
      return said(() => actions.saveMatchScorecard(one, slot, card, read, [kit, lou], [shown]));
    };
    const look = async () => {
      const view = await singleMatchFor(d.eventId, theFinal);
      if (!view) throw new Error("the Final is not a round of this event");
      return { gives: view.resolution.pairing, says: view.drawn?.state ?? null };
    };
    const kitAndMel = { playerAId: kit, playerBId: mel };
    const louAndMel = { playerAId: lou, playerBId: mel };

    // The cards stop with lou 9 up and 9 to play, which is not over. The committee enters 2&1 to kit over them.
    expect(await desk("B", FOURS_TO_THE_10TH, EMPTY)).toEqual(OK);
    expect(await desk("A", FIVES_TO(9), EMPTY)).toEqual(OK);
    expect(await wonOn(one), "CONTROL: 4 against 5 on nine holes").toEqual(B_TO(9));
    const entered = await deskEnters(one);
    expect(await said(() => actions.applyMatchResult(two, "A", "3&2", null, [NONE]))).toEqual(OK);
    expect(await look(), "CONTROL: the two winners, and no Final made yet").toEqual({ gives: kitAndMel, says: null });
    const final = await made(theFinal);
    if (begun) expect(await said(() => actions.saveMatchHoles(final, holes({ 1: "A" }), [NONE]))).toEqual(OK);

    /** Everything the club holds of the Final, every column of it, and how many matches and cards the event has. */
    const everything = async () => ({
      final: await prisma.match.findMany({ where: { stageId: theFinal } }),
      round: await prisma.stage.findUniqueOrThrow({ where: { id: theFinal } }),
      finalCards: await prisma.matchScorecard.count({ where: { matchId: final } }),
      matches: await prisma.match.count({ where: { eventId: d.eventId } }),
      other: await row(two),
    });
    const before = await everything();
    expect(before.final, "CONTROL: one Final, kit v mel").toEqual([expect.objectContaining({ id: final, ...kitAndMel, holes: JSON.stringify(begun ? holes({ 1: "A" }) : NONE) })]);

    // A 5 on the 10th by mistake: lou is 10 up with 8 to play, so the semi-final is hers while it is on.
    expect(await desk("A", FIVES_TO(10), FIVES_TO(9))).toEqual(OK);
    expect(await wonOn(one), "CONTROL: ten holes to lou, 10&8").toEqual(B_TO(10));
    expect(await look(), "CONTROL: with the score on, the rule gives another Final").toEqual({ gives: louAndMel, says });
    expect(await everything(), "the score alone changed the Final").toEqual(before);

    const from = Date.now();
    expect(await desk("A", FIVES_TO(9), FIVES_TO(10))).toEqual(OK);
    const back = await row(one);
    expect({ ...back, scoredAt: null }, "the score is off, and 2&1 to kit is not back").toEqual({ ...entered, scoredAt: null });
    expect(back.scoreStatus).toBe("pending");
    expect(back.scoredAt?.getTime() ?? 0, "a result that came back now waits from now").toBeGreaterThanOrEqual(from - 20);
    expect(await look(), "the same two finalists, and nothing to draw again").toEqual({ gives: kitAndMel, says: null });
    expect(await everything(), "the Final is not as it was").toEqual(before);
  });
});
