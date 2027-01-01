import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from "vitest";
import { absentPairChanged } from "@/lib/domain/absent-pair";
import type { CardCell } from "@/lib/domain/card-write";
import { RESULT_STANDS_MEANWHILE, type SeenResult, type ShownResult } from "@/lib/domain/match-started-from";
import { MATCH_CHANGED_ELSEWHERE } from "@/lib/domain/pending-card";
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
 *    match write, and `ran` proves it did: a crossing that never happened reads exactly like a save that was refused. The
 *    card's own transaction keeping what it goes over is passed over: it holds the row (`lands-in-between.ts`).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-save-names-its-match.audit.test.ts
 */
const meanwhile = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));
// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { keptWithTheCard, landsFreely } = await import("./lands-in-between");
  const first = async (data?: object) => {
    const run = meanwhile.run;
    if (!run || (data !== undefined && keptWithTheCard(data))) return;
    meanwhile.run = null;
    await landsFreely(run);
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
          async updateManyAndReturn({ args, query }) {
            await first(args.data);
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
const { clearAsShown } = await import("./clear-as-shown");
const { savePlayMatchHoles, savePlayMatchCard, confirmPlayMatch, disputePlayMatch } = await import("@/app/actions/play");
const { markAbsentPair } = await import("@/app/actions/league");
const { certifyCard } = await import("@/lib/services/scorecard-write");
const { whyLeftOut } = await import("@/lib/services/match-started-from");
const { readResultOnly, workedFromCardsColumn } = await import("@/lib/domain/result-only");
const { loadEventState } = await import("@/lib/services/tournament");

type Won = "A" | "B" | "H" | null;
type Card = (number | null)[];
type Answer = { ok: boolean; error?: string };
/** The cards a desk names. It says no pair here (`undefined`, before them): `a-final-drawn-again-takes-no-old-score.audit.test.ts` is that rule. */
const saveStroke = (id: string, slot: "A" | "B", card: Card, read?: Card, startedFrom?: Won[][]): Promise<Answer> => actions.saveMatchScorecard(id, slot, card, read, undefined, startedFrom);
const clear = (id: string, startedFrom?: Won[][], concession?: string, strokes?: { A: Card[]; B: Card[] }): Promise<Answer> => actions.clearMatch(id, undefined, startedFrom, concession, strokes);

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

/** A round of one singles match, ann against bea, over the round's own holes. */
async function singles(position: number, data: Record<string, unknown>, holes = 18): Promise<{ stage: string; match: string }> {
  const stage = await prisma.stage.create({
    data: { eventId, position, type: "Round Robin", format: "Match Play", holes, scoringBasis: "gross", lineupPublished: true, ...data },
  });
  const match = await prisma.match.create({
    data: { eventId, stageId: stage.id, groupId, round: 1, playerAId: p.ann, playerBId: p.bea, holes: JSON.stringify(NONE.slice(0, holes)) },
  });
  return { stage: stage.id, match: match.id };
}
/** A cup session of one match: cal and dee, the blues, against eve and fay, the whites. */
async function pairs(position: number, format: string, data: Record<string, unknown> = {}): Promise<{ stage: string; match: string; blues: string; whites: string }> {
  const stage = (await prisma.stage.create({ data: { eventId, position, type: "Team Session", format, holes: 18, scoringBasis: "gross", lineupPublished: true, ...data } })).id;
  const carrier = await prisma.group.create({ data: { eventId, name: `${format} ${position}`, position, stageId: stage, isCarrier: true } });
  const side = async (name: string, members: string[]) =>
    (await prisma.team.create({ data: { eventId, stageId: stage, name, clubGroupId: groupId, members: { create: members.map((playerId, i) => ({ playerId, position: i })) } } })).id;
  const blues = await side(`${TAG} blues`, [p.cal, p.dee]);
  const whites = await side(`${TAG} whites`, [p.eve, p.fay]);
  const match = await prisma.match.create({
    data: { eventId, stageId: stage, groupId: carrier.id, round: 1, playerAId: "", playerBId: "", teamAId: blues, teamBId: whites, holes: JSON.stringify(NONE) },
  });
  return { stage, match: match.id, blues, whites };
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
  // A round nobody has said how to keep: it takes the taps, the result and the strokes.
  open = await singles(0, {});
  checked = await singles(1, { scoreKeeping: "group", endCheck: "on" });
  four = await pairs(2, "Four-Ball");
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
    data: { holes: JSON.stringify(NONE), resultOnly: "", under: "", scoreStatus: "pending", forfeitedBy: "", absentSide: "", scoredAt: new Date(), confirmedBy: "", confirmedById: null, attestedBy: "[]", enteredBy: "", enteredById, ...row },
  });
}
const held = async (id: string): Promise<Row> =>
  prisma.match.findUniqueOrThrow({ where: { id }, select: { holes: true, resultOnly: true, scoreStatus: true, forfeitedBy: true, absentSide: true } });

/** Written straight to the row, as the other phone's save lands: whole, and waiting for nothing. */
const lands = (id: string, row: Pick<Row, "holes" | "resultOnly">, scoreStatus = "pending") => () =>
  prisma.$executeRaw`UPDATE "Match" SET "holes" = ${row.holes}, "resultOnly" = ${row.resultOnly}, "scoreStatus" = ${scoreStatus} WHERE "id" = ${id}`;
const landed = () => expect(meanwhile.ran, "the other phone's write never landed: this step did not run").toBe(1);
/** The desk's own Confirm or Dispute, pressed on the result as it stands while somebody else's save is on its way. */
type Judged = "confirmed" | "disputed";
const JUDGED: Judged[] = ["confirmed", "disputed"];
const judgedAtTheDesk = (id: string, done: Judged) => async () => {
  const saving = { ...session };
  desk();
  try {
    const press = done === "confirmed" ? actions.confirmMatch : actions.disputeMatch;
    expect(await said(async () => press(id, await asShown(id))), `the desk's press: ${done}`).toEqual({ ok: true, error: "" });
  } finally {
    Object.assign(session, saving);
  }
};

type StrokeDoor = { name: string; match: () => string; be: () => void; save: (card: Card, read?: Card) => Promise<Answer>; cards: () => Promise<number> };
const strokeDoors: StrokeDoor[] = [
  { name: "the desk", match: () => open.match, be: desk, save: (card, read = EMPTY) => saveStroke(open.match, "A", card, read), cards: () => prisma.matchScorecard.count({ where: { eventId } }) },
  { name: "the player app", match: () => open.match, be: () => asPlayer("ann"), save: (card, read = EMPTY) => actions.keepMyMatchCard(open.match, card, read), cards: () => prisma.matchScorecard.count({ where: { eventId } }) },
  { name: "the round code", match: () => open.match, be: () => withCode("ann", open.stage), save: (card, read = EMPTY) => savePlayMatchCard(open.match, card, { read }), cards: () => prisma.matchScorecard.count({ where: { eventId } }) },
  { name: "team entry", match: () => four.match, be: desk, save: (card, read = EMPTY) => actions.saveTeamScorecard(four.blues, p.cal, four.match, card, NO_PICKS, read), cards: () => prisma.teamScorecard.count({ where: { eventId } }) },
  { name: "a partner's round code", match: () => four.match, be: () => withCode("cal", four.stage), save: (card, read = EMPTY) => savePlayMatchCard(four.match, card, { read }), cards: () => prisma.teamScorecard.count({ where: { eventId } }) },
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
    let whole: object = {};
    const answer = await said(async () => {
      const res = await save(first(4));
      whole = res;
      return res;
    });
    landed();
    expect(await held(match())).toMatchObject({ ...tapped(TEN_AND_EIGHT), scoreStatus: "confirmed" });
    expect(answer, "the one saving is told").toEqual({ ok: false, error: RESULT_STANDS_MEANWHILE });
    // The card went in first, so the phone counts it as one the club may hold (`mayHold`), and not as one that was never there.
    expect(await cards(), "CONTROL: the card is in").toBe(1);
    expect(whole).toMatchObject({ mayHold: true });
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
    const signedOff = await clearAsShown(four.stage, [p.eve]);
    expect(signedOff.ok, "signed off: it is reopened first").toBe(false);
    expect(signedOff.error).toContain("Reopen it first");
    expect((await said(() => actions.reopenMatch(four.match))).ok).toBe(true);
    expect(await clearAsShown(four.stage, [p.eve])).toMatchObject({ ok: true });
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
 * A HOLE BOTH SIDES PICKED UP ON is halved with no score under it, and the cards made it. By hand: the 1st halved by four balls in
 * pockets, then nine fours against nine fives is nine up with eight to play.
 */
describe("a match its cards finished over a hole both sides picked up on", () => {
  const OUT_OF_THE_FIRST = NO_PICKS.map((_, i): boolean => i === 0);
  const NINE_AND_EIGHT = won("H", ...new Array<Won>(9).fill("A"));
  const after = (strokes: number): Card => first(...new Array<number>(10).fill(strokes)).map((s, i) => (i === 0 ? null : s));
  const EVES: CardCell[] = after(5).map((s, i) => (i === 0 ? "P" : s));

  it.each([
    { row: "marked as the cards'", mark: {} },
    { row: "stored before there was a mark", mark: { resultOnly: "" } },
  ])("a correcting stroke is taken, and the match is open again: $row", async ({ mark }) => {
    await clubHolds(four.match, {});
    desk();
    for (const [team, player, card] of [[four.blues, p.dee, EMPTY], [four.whites, p.fay, EMPTY], [four.blues, p.cal, after(4)], [four.whites, p.eve, after(5)]] as Array<[string, string, Card]>) {
      expect(await said(() => actions.saveTeamScorecard(team, player, four.match, card, OUT_OF_THE_FIRST, EMPTY))).toEqual({ ok: true, error: "" });
    }
    expect(JSON.parse((await held(four.match)).holes), "CONTROL: the cards finished it").toEqual(NINE_AND_EIGHT);
    await prisma.match.update({ where: { id: four.match }, data: mark });

    const corrected = after(5).map((s, i) => (i === 9 ? 4 : s));
    expect(await said(() => actions.saveTeamScorecard(four.whites, p.eve, four.match, corrected, OUT_OF_THE_FIRST, EVES))).toEqual({ ok: true, error: "" });
    expect(JSON.parse((await held(four.match)).holes), "the 10th is halved: eight up with eight to play").toEqual(won("H", ...new Array<Won>(8).fill("A"), "H"));
  });
});

/** ONE CARD A SIDE. A foursomes side plays one ball, so its card names no player: at the desk, and on a partner's round code. */
describe("foursomes", () => {
  let pair = { stage: "", match: "", blues: "", whites: "" };
  beforeAll(async () => {
    pair = await pairs(5, "Foursomes");
  });
  const doors: Array<{ name: string; save: (side: "blues" | "whites", card: Card, read: Card) => Promise<Answer> }> = [
    {
      name: "team entry",
      save: (side, card, read) => {
        desk();
        return actions.saveTeamScorecard(pair[side], "", pair.match, card, undefined, read);
      },
    },
    {
      name: "a partner's round code",
      save: (side, card, read) => {
        withCode(side === "blues" ? "cal" : "eve", pair.stage);
        return savePlayMatchCard(pair.match, card, { read });
      },
    },
  ];

  describe.each(doors)("through $name", ({ save }) => {
    it("a stroke over a Final result is refused with it, and no card is kept", async () => {
      await clubHolds(pair.match, FINAL);
      const answer = await said(() => save("blues", fours(1), EMPTY));
      expect(answer.ok).toBe(false);
      expect(answer.error).toContain("3&2");
      expect(await held(pair.match)).toMatchObject(FINAL);
      expect(await prisma.teamScorecard.count({ where: { eventId } })).toBe(0);
    });

    it("a stroke over a match its two cards finished is taken, and the match is open again", async () => {
      await clubHolds(pair.match, {});
      const fives = first(...new Array<number>(10).fill(5));
      expect(await said(() => save("blues", fours(10), EMPTY))).toEqual({ ok: true, error: "" });
      expect(await said(() => save("whites", fives, EMPTY))).toEqual({ ok: true, error: "" });
      expect(JSON.parse((await held(pair.match)).holes), "CONTROL: the cards finished it").toEqual(TEN_AND_EIGHT);
      expect(await said(() => save("whites", fives.map((s, i) => (i === 9 ? 4 : s)), fives))).toEqual({ ok: true, error: "" });
      expect(JSON.parse((await held(pair.match)).holes)).toEqual(won(...new Array<Won>(9).fill("A"), "H"));
    });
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
    expect(await held(week.match)).toMatchObject({ holes: JSON.stringify(won("A")), resultOnly: workedFromCardsColumn(won("A")), absentSide: "", forfeitedBy: "" });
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

  /** The strokes may go over the league's halves only while nobody has answered for them. The rows above are the control. */
  it.each(partnerDoors.flatMap((door) => JUDGED.map((done) => ({ ...door, done }))))(
    "$done BETWEEN the read and the write of a stroke through $name: the halves stand, and the one saving is told",
    async ({ save, done }) => {
      const absent = await pairTwoIsAbsent();
      meanwhile.run = judgedAtTheDesk(week.match, done);
      const answer = await said(() => save(week, fours(1), EMPTY));
      landed();
      expect(await held(week.match)).toEqual({ ...absent, scoreStatus: done });
      expect(answer).toEqual({ ok: false, error: RESULT_STANDS_MEANWHILE });
    },
  );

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
    const drawn = { A: [fours(10)], B: [first(...new Array<number>(10).fill(5))] };
    expect(await said(() => clear(open.match, [TEN_AND_EIGHT], "", drawn))).toEqual({ ok: true, error: "" });
    expect((await said(() => actions.saveMatchHoles(open.match, TEN_AND_EIGHT))).ok).toBe(true);
    const answer = await said(() => saveStroke(open.match, "A", first(4), EMPTY));
    expect(answer.ok).toBe(false);
    expect(answer.error).toContain("10&8");
    expect(JSON.parse((await held(open.match)).holes)).toEqual(TEN_AND_EIGHT);
  });
});

/**
 * THE TABLE COUNTS THE HOLES OF A MATCH ITS CARDS FINISHED (the code review's F6, 19 Dec 2026). The mark its cards leave is in
 * the column a Final result uses, and a Final result holds no hole: a table that took one for the other would count none of
 * these and leave the leaders tied.
 *
 * By hand, a round robin at 2 points a win, level handicaps, the lower score winning the hole (Rule 3.2c(1)):
 *   ann v bea   1-8 won and lost in turn, 9-15 halved, 16 and 17 ann's: 2 up with one to play, 2&1. Ann won 6, lost 4.
 *   cal v dee   1-6 won and lost in turn, 7-15 halved, 16 and 17 cal's: 2&1. Cal won 5, lost 3.
 * Ann and cal have 2 points each, have not met, and are both two holes to the good. Fewest holes lost: cal 3, ann 4, so cal
 * is 1st and ann 2nd. Dee and bea, with none, the same way: dee lost 5, bea 6, so dee is 3rd and bea 4th.
 */
describe("a table over two matches their cards finished", () => {
  const PLAYED = { "ann v bea": "ABABABABHHHHHHHAA", "cal v dee": "ABABABHHHHHHHHHAA" };
  let table = "";
  const matchOf: Record<string, string> = {};
  const who: Record<string, string> = {};
  /** One side's card: 4 where it won or halved the hole, 5 where it lost it. The 18th was not played. */
  const cardOf = (played: string, side: "A" | "B") => first(...[...played].map((h) => (h === "H" || h === side ? 4 : 5)));

  beforeAll(async () => {
    const org = await prisma.organization.create({ data: { name: `${TAG} table club`, kind: "club" } });
    table = (
      await prisma.event.create({
        data: {
          organizationId: org.id, name: `${TAG} table`, dates: "", course: "Home", city: "", address: "", regDeadline: "",
          shareToken: `${TAG}-table-${process.pid}`, shape: "single", format: "match", status: "live", scoreEntryBy: "staff",
          winPts: 2, tiePts: 1, lossPts: 0, holeRatioPts: 0,
          tiebreakers: JSON.stringify(["head-to-head", "holes-won-ratio", "fewest-holes-lost", "lower-handicap"]),
          customPars: JSON.stringify(new Array(18).fill(4)), customYards: JSON.stringify(new Array(18).fill(400)),
          customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
        },
      })
    ).id;
    const group = (await prisma.group.create({ data: { eventId: table, name: "A", position: 0 } })).id;
    for (const [i, name] of ["ann", "bea", "cal", "dee"].entries()) {
      who[name] = (await prisma.player.create({ data: { eventId: table, groupId: group, name: `${TAG} table ${name}`, email: at(`table-${name}`), handicap: 0, seed: i + 1, status: "confirmed" } })).id;
    }
    const stage = (await prisma.stage.create({ data: { eventId: table, position: 0, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross", lineupPublished: true } })).id;
    for (const pairing of Object.keys(PLAYED)) {
      const [a, b] = pairing.split(" v ");
      matchOf[pairing] = (await prisma.match.create({ data: { eventId: table, stageId: stage, groupId: group, round: 1, playerAId: who[a], playerBId: who[b], holes: JSON.stringify(NONE) } })).id;
    }
  });
  beforeEach(() => {
    desk();
    session.eventId = table;
  });
  afterEach(() => {
    session.eventId = eventId;
  });
  afterAll(async () => {
    await prisma.event.deleteMany({ where: { id: table } });
  });

  it("parts the two winners on the fewest holes lost, and says nothing of a Final result", async () => {
    for (const [pairing, played] of Object.entries(PLAYED)) {
      const id = matchOf[pairing];
      for (const side of ["A", "B"] as const) {
        expect(await said(() => saveStroke(id, side, cardOf(played, side), EMPTY)), `${pairing}, side ${side}`).toEqual({ ok: true, error: "" });
      }
      const row = await held(id);
      const holes = won(...[...played].map((h): Won => (h === "A" || h === "B" ? h : "H")));
      expect(JSON.parse(row.holes), `CONTROL: the cards made ${pairing}`).toEqual(holes);
      expect(row.resultOnly, "CONTROL: and the row says the cards made it").toBe(workedFromCardsColumn(holes));
    }

    const state = await loadEventState(table);
    if (!state) throw new Error("the tournament did not load");
    const line = (name: string) => {
      const r = state.overall.find((x) => x.player.id === who[name]);
      return r && { place: r.rank, points: r.stats.totalPoints, won: r.stats.holesWon, lost: r.stats.holesLost };
    };
    expect({ cal: line("cal"), ann: line("ann"), dee: line("dee"), bea: line("bea") }).toEqual({
      cal: { place: 1, points: 2, won: 5, lost: 3 },
      ann: { place: 2, points: 2, won: 6, lost: 4 },
      dee: { place: 3, points: 0, won: 3, lost: 5 },
      bea: { place: 4, points: 0, won: 4, lost: 6 },
    });
    expect(state.standingsNotes).toEqual([]);
  });
});

/**
 * Ann rubs out her 5th in the moment bea's tenth finishes the match. Nobody entered that result: the cards made it, so ann's
 * save is worked again over it. It was read as entered by hand, and on a phone a reload sent the same card to the same answer.
 */
describe("a stroke taken off in the moment the other card finishes the match", () => {
  const without5: Card = fours(10).map((s, i) => (i === 4 ? null : s));

  it("is kept, with the other card's last hole, and the next stroke is taken too", async () => {
    desk();
    await clubHolds(open.match, {});
    expect((await said(() => saveStroke(open.match, "A", fours(10), EMPTY))).ok).toBe(true);
    // Bea has nine holes in.
    expect((await said(() => saveStroke(open.match, "B", first(...new Array<number>(9).fill(5)), EMPTY))).ok).toBe(true);
    expect(JSON.parse((await held(open.match)).holes), "CONTROL: nine up with nine to play, so not over").toEqual(won(...new Array<Won>(9).fill("A")));

    const tenFives = JSON.stringify(first(...new Array<number>(10).fill(5)));
    const finished = { holes: JSON.stringify(TEN_AND_EIGHT), resultOnly: workedFromCardsColumn(TEN_AND_EIGHT) };
    meanwhile.run = async () => {
      await prisma.$executeRaw`UPDATE "MatchScorecard" SET "strokes" = ${tenFives} WHERE "matchId" = ${open.match} AND "slot" = 'B'`;
      await lands(open.match, finished)();
    };
    expect(await said(() => saveStroke(open.match, "A", without5, fours(10)))).toEqual({ ok: true, error: "" });
    landed();
    expect(JSON.parse((await held(open.match)).holes)).toEqual(TEN_AND_EIGHT.map((h, i) => (i === 4 ? null : h)));

    expect(await said(() => saveStroke(open.match, "A", fours(10), without5)), "her 5th put back").toEqual({ ok: true, error: "" });
    expect(await held(open.match)).toMatchObject(finished);
  });
});

/**
 * THE CARDS' OWN RESULT, SIGNED OFF OR DISPUTED WHILE A STROKE IS BEING SAVED. Nobody entered it, so nothing but the sign-off or
 * the dispute says it may not be worked again; a TAPPED result, as in the rows above, stands without either.
 *
 * Ten fours against ten fives is ten up with eight to play, 10&8. The 10th is put right, a five and not a four, so it is halved:
 * nine up with eight to play, 9&8 (Rule 3.2a(3)).
 */
describe.each(strokeDoors)("a result its cards made, and a stroke put right through $name", ({ match, be, save }) => {
  const NINE_AND_EIGHT = won(...new Array<Won>(9).fill("A"), "H");
  const madeByCards = (holes: Won[]) => ({ holes: JSON.stringify(holes), resultOnly: workedFromCardsColumn(holes) });
  const tenthPutRight: Card = fours(10).map((s, i) => (i === 9 ? 5 : s));

  beforeEach(async () => {
    desk();
    await clubHolds(match(), {});
    const fives = first(...new Array<number>(10).fill(5));
    const bothCards: Array<() => Promise<Answer>> =
      match() === four.match
        ? [
            () => actions.saveTeamScorecard(four.blues, p.cal, four.match, fours(10), NO_PICKS, EMPTY),
            () => actions.saveTeamScorecard(four.whites, p.eve, four.match, fives, NO_PICKS, EMPTY),
          ]
        : [() => saveStroke(open.match, "A", fours(10), EMPTY), () => saveStroke(open.match, "B", fives, EMPTY)];
    for (const card of bothCards) expect((await said(card)).ok).toBe(true);
    expect(await held(match()), "CONTROL: the cards made it, and it waits").toMatchObject({ ...madeByCards(TEN_AND_EIGHT), scoreStatus: "pending" });
    be();
  });

  it.each(JUDGED)("%s BETWEEN the read and the write: it stands as it was, and the one saving is told", async (done) => {
    meanwhile.run = judgedAtTheDesk(match(), done);
    const answer = await said(() => save(tenthPutRight, fours(10)));
    landed();
    expect(await held(match())).toMatchObject({ ...madeByCards(TEN_AND_EIGHT), scoreStatus: done });
    expect(answer).toEqual({ ok: false, error: RESULT_STANDS_MEANWHILE });
  });

  it("CONTROL: with no sign-off and no dispute, the cards move it", async () => {
    expect(await said(() => save(tenthPutRight, fours(10)))).toEqual({ ok: true, error: "" });
    expect(await held(match())).toMatchObject({ ...madeByCards(NINE_AND_EIGHT), scoreStatus: "pending" });
  });
});

/** What a Clear is told of scores it had not seen: the sentence on the screen, worked here and not read from the app. */
const NOT_SEEN_ON = (holes: string) => `This match has scores you have not seen, on ${holes}. Nothing was cleared. Reload to see them, then clear it if that is right.`;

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

    it("AFTER a hole tapped since, from a page that says nothing or had seen another match: refused with how many; named, it is cleared", async () => {
      await clubHolds(open.match, tapped(won("A")));
      for (const named of [undefined, [NONE], [won("B")]]) {
        expect(await said(() => clear(open.match, named)), JSON.stringify(named)).toEqual({ ok: false, error: NOT_SEEN_ON("1 hole") });
      }
      expect(await held(open.match)).toMatchObject(tapped(won("A")));
      expect(await said(() => clear(open.match, [won("A")]))).toEqual({ ok: true, error: "" });
      expect(JSON.parse((await held(open.match)).holes)).toEqual(NONE);
    });

    it("AFTER a stroke card since, which decides no hole: refused unless each side's own card is named", async () => {
      await clubHolds(open.match, {});
      await prisma.matchScorecard.create({ data: { eventId, matchId: open.match, slot: "B", strokes: JSON.stringify(first(5, 4)) } });
      const card = first(5, 4);
      const wrong: unknown[] = [undefined, { A: [], B: [] }, { A: [card], B: [EMPTY] }, { A: [], B: [first(5)] }, { B: card }, { B: new Array(40).fill(card) }, [card], "B"];
      for (const strokes of wrong) {
        expect(await said(() => clear(open.match, [NONE], "", strokes as { A: Card[]; B: Card[] })), JSON.stringify(strokes)?.slice(0, 60)).toEqual({ ok: false, error: NOT_SEEN_ON("2 holes") });
      }
      expect(await prisma.matchScorecard.count({ where: { eventId } })).toBe(1);
      expect(await said(() => clear(open.match, [NONE], "", { A: [], B: [first(5), card] }))).toEqual({ ok: true, error: "" });
      expect(await prisma.matchScorecard.count({ where: { eventId } })).toBe(0);
    });

    it("a stroke changed BETWEEN its read and its write: nothing of the Clear is kept", async () => {
      await clubHolds(open.match, tapped(won("A")));
      const card = await prisma.matchScorecard.create({ data: { eventId, matchId: open.match, slot: "B", strokes: JSON.stringify(first(5)) } });
      const changed = JSON.stringify(first(5, 4));
      meanwhile.run = () => prisma.$executeRaw`UPDATE "MatchScorecard" SET "strokes" = ${changed} WHERE "id" = ${card.id}`;
      expect(await said(() => clear(open.match, [won("A")], "", { A: [], B: [first(5)] }))).toEqual({ ok: false, error: MATCH_CHANGED_ELSEWHERE });
      landed();
      expect(await held(open.match)).toMatchObject(tapped(won("A")));
      expect(await prisma.matchScorecard.findMany({ where: { eventId }, select: { strokes: true } })).toEqual([{ strokes: changed }]);
    });

    // No card can begin between the two: a new card asks for its event's row, which the Clear holds from before its read until it is
    // done (`lockEventFirst`). So the other player's first stroke lands after it, on a match with nothing on it, and stays.
    it("a stroke card begun BETWEEN its read and its delete waits for the Clear, and stands", async () => {
      await clubHolds(open.match, tapped(won("A")));
      await prisma.matchScorecard.create({ data: { eventId, matchId: open.match, slot: "A", strokes: JSON.stringify(first(5)) } });
      const begun = JSON.stringify(first(4));
      let inIt = false;
      let waits = false;
      let insert: Promise<unknown> = Promise.resolve();
      /** Asked of the database: is that insert stopped behind another's lock? */
      const isStopped = async () => {
        const [{ stopped }] = await prisma.$queryRaw<{ stopped: number }[]>`
          SELECT count(*)::int AS stopped FROM pg_stat_activity
          WHERE query LIKE '%zz-begun-during-a-clear%' AND pid <> pg_backend_pid() AND cardinality(pg_blocking_pids(pid)) > 0`;
        return stopped > 0;
      };
      meanwhile.run = async () => {
        // `then` sends it; nothing here waits for it to land.
        insert = prisma.$executeRaw`INSERT INTO "MatchScorecard" ("id", "eventId", "matchId", "slot", "strokes")
          VALUES (${`${TAG}-begun`}, ${eventId}, ${open.match}, 'B', ${begun}) /* zz-begun-during-a-clear */`.then(() => void (inIt = true));
        const until = Date.now() + 5_000;
        while (!inIt && !waits && Date.now() < until) waits = await isStopped();
      };
      expect(await said(() => clear(open.match, [won("A")], "", { A: [first(5)], B: [] }))).toEqual({ ok: true, error: "" });
      landed();
      expect(waits, "the card began while the Clear was between its read and its delete").toBe(true);
      await insert;
      expect(JSON.parse((await held(open.match)).holes)).toEqual(NONE);
      expect(await prisma.matchScorecard.findMany({ where: { eventId }, select: { slot: true, strokes: true } })).toEqual([{ slot: "B", strokes: begun }]);
    });

    it("a Final result landing BETWEEN its read and its write stands, and so do the strokes", async () => {
      await clubHolds(open.match, tapped(won("A")));
      await prisma.matchScorecard.create({ data: { eventId, matchId: open.match, slot: "B", strokes: JSON.stringify(first(5)) } });
      meanwhile.run = lands(open.match, FINAL);
      expect((await said(() => clear(open.match, [won("A")], "", { A: [], B: [first(5)] }))).ok).toBe(false);
      landed();
      expect(await held(open.match)).toMatchObject(FINAL);
      expect(await prisma.matchScorecard.count({ where: { eventId } })).toBe(1);
    });
  });

  // No screen offers Clear on a match between sides, so no Clear can have named its card: a direct call takes nothing off.
  it("a match between sides, where one partner has a card that decides no hole: refused, with the button that does it, and the card stays", async () => {
    desk();
    await clubHolds(four.match, {});
    const strokes = JSON.stringify(first(5, 4));
    await prisma.teamScorecard.create({ data: { eventId, stageId: four.stage, teamId: four.blues, matchId: four.match, playerId: p.cal, strokes } });
    const card = first(5, 4);
    for (const named of [undefined, { A: [card], B: [card] }]) {
      expect(await said(() => clear(four.match, [NONE], "", named))).toEqual({
        ok: false,
        error: "This match has scores you have not seen, on 2 holes. Nothing was cleared. Reload to see them. An organizer clears this match's scores with Clear scores.",
      });
    }
    expect(await prisma.teamScorecard.findMany({ where: { eventId }, select: { strokes: true } })).toEqual([{ strokes }]);
  });
});

/**
 * THE SAME PRESS, SENT AGAIN AFTER ITS ANSWER WAS LOST (19 Dec 2026). The organizer clears a match and never hears back; somebody
 * enters that match again; the organizer presses Clear once more. The press still names the match it took off, and the blank
 * one that left, so whatever was entered since is neither and stands: a result, some holes, or strokes with no hole decided.
 */
describe("a match cleared, entered again by somebody else, and the first Clear pressed again", () => {
  const OLD = won("A", "B", "A");
  const taken = async (press: () => Promise<Answer>) => expect(await said(press), "CONTROL: the other person's entry is taken").toMatchObject({ ok: true });
  const entries: Array<{ what: string; enter: () => Promise<unknown>; holes: Won[] | null; cards: number; told: string }> = [
    { what: "a result", enter: async () => (asPlayer("bea"), await taken(() => actions.keepMyMatchResult(open.match, "B", "3&2"))), holes: null, cards: 0, told: `${TAG} bea won 3&2` },
    { what: "some holes", enter: async () => (asPlayer("bea"), await taken(() => actions.keepMyMatchHoles(open.match, won("B", "B")))), holes: won("B", "B"), cards: 0, told: NOT_SEEN_ON("2 holes") },
    {
      what: "both players' strokes",
      enter: async () => {
        asPlayer("ann");
        await taken(() => actions.keepMyMatchCard(open.match, first(5, 5), EMPTY));
        asPlayer("bea");
        await taken(() => actions.keepMyMatchCard(open.match, first(4, 4), EMPTY));
      },
      holes: won("B", "B"),
      cards: 2,
      told: NOT_SEEN_ON("2 holes"),
    },
    { what: "one player's strokes, which decide no hole", enter: async () => (asPlayer("bea"), await taken(() => actions.keepMyMatchCard(open.match, first(4), EMPTY))), holes: NONE, cards: 1, told: NOT_SEEN_ON("1 hole") },
  ];
  const cardsHeld = () => prisma.matchScorecard.findMany({ where: { matchId: open.match }, orderBy: { slot: "asc" }, select: { slot: true, strokes: true } });
  const entered = async ({ enter, holes, cards }: (typeof entries)[number]) => {
    await enter();
    const row = await held(open.match);
    if (holes) expect(JSON.parse(row.holes), "CONTROL: the match that was entered").toEqual(holes);
    else expect(readResultOnly(row), "CONTROL: a Final result was entered").not.toBeNull();
    const strokes = await cardsHeld();
    expect(strokes, "CONTROL: the stroke cards that were entered").toHaveLength(cards);
    return { row, strokes };
  };

  it.each(entries)("$what: refused, and it stands", async (entry) => {
    desk();
    await clubHolds(open.match, tapped(OLD));
    expect(await said(() => clear(open.match, [OLD], "", { A: [EMPTY], B: [EMPTY] })), "CONTROL: the first press cleared it").toEqual({ ok: true, error: "" });
    expect(JSON.parse((await held(open.match)).holes)).toEqual(NONE);
    const { row, strokes } = await entered(entry);
    desk();
    const answer = await said(() => clear(open.match, [OLD, NONE], "", { A: [EMPTY], B: [EMPTY] }));
    expect(await held(open.match)).toEqual(row);
    expect(await cardsHeld()).toEqual(strokes);
    expect(answer.ok).toBe(false);
    expect(answer.error).toContain(entry.told);
  });

  it.each(entries)("$what, and a Clear from a page that says nothing of what it showed: refused, and it stands", async (entry) => {
    await clubHolds(open.match, {});
    const { row, strokes } = await entered(entry);
    desk();
    const answer = await said(() => clear(open.match));
    expect(answer.ok).toBe(false);
    expect(answer.error).toContain(entry.told);
    expect(await held(open.match)).toEqual(row);
    expect(await cardsHeld()).toEqual(strokes);
  });

  it.each(entries)("CONTROL: $what, named by the press: cleared; pressed twice with nobody entering anything, it is still ok", async (entry) => {
    await clubHolds(open.match, {});
    const { row, strokes } = await entered(entry);
    const of = (slot: string): Card[] => strokes.filter((c) => c.slot === slot).map((c) => JSON.parse(c.strokes) as Card);
    desk();
    for (const time of ["once", "twice"]) {
      expect(await said(() => clear(open.match, [JSON.parse(row.holes) as Won[], NONE], "", { A: of("A"), B: of("B") })), time).toEqual({ ok: true, error: "" });
      expect(await held(open.match), time).toMatchObject({ ...tapped(NONE), forfeitedBy: "" });
      expect(await cardsHeld(), time).toEqual([]);
    }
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

    /**
     * Ann won the first ten: ten up with eight to play, 10&8. The page sends the 10th halved, which is nine up with eight to
     * play, 9&8, and over all the same (Rule 3.2a(3)). The two cards made the 10&8 and nobody entered a Final result, so the
     * page is answered as it is over the same holes with no mark: taken, and never told of a result nobody typed.
     */
    it("AFTER the stroke cards finished the match: answered as over the same holes with no mark", async () => {
      const nineAndEight = won(...new Array<Won>(9).fill("A"), "H");
      const unmarked = tapped(TEN_AND_EIGHT);
      for (const row of [unmarked, { ...unmarked, resultOnly: workedFromCardsColumn(TEN_AND_EIGHT) }]) {
        await clubHolds(open.match, row);
        expect(await said(() => save(nineAndEight)), row.resultOnly || "no mark").toEqual({ ok: true, error: "" });
        expect(JSON.parse((await held(open.match)).holes), row.resultOnly || "no mark").toEqual(nineAndEight);
      }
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

/**
 * A FILE OF WHO WON EACH HOLE, OVER A MATCH ITS CARDS FINISHED. A blank in a file says nothing, so the holes it leaves out stay.
 * Ann won the first ten, 10&8; the file has one hole in it, the 5th, halved. She has then won nine of the ten: nine up with
 * eight to play, 9&8 (Rule 3.2a(3)). Read as a Final result, the ten were holes nobody played and the file left one.
 */
describe("a file with one hole in it, over a match its cards finished", () => {
  it("changes that hole, and the other nine stay", async () => {
    desk();
    await clubHolds(open.match, { holes: JSON.stringify(TEN_AND_EIGHT), resultOnly: workedFromCardsColumn(TEN_AND_EIGHT) });
    const res = await actions.importScores(open.stage, "hole-results", [{ aId: p.ann, bId: p.bea, holes: won(null, null, null, null, "H") }]);
    expect(res, res.error).toMatchObject({ ok: true, written: 1 });
    expect(JSON.parse((await held(open.match)).holes)).toEqual(won("A", "A", "A", "A", "H", "A", "A", "A", "A", "A"));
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

  /**
   * OVER THE ROUND'S OWN HOLES, FROM THE HOLE IT WENT OFF. By hand: five up with four to play, over nine holes; and off the 10th,
   * ten up with eight to play once the 10th to the 18th and the 1st are won. Read from the 1st, that match is not over.
   */
  describe("a round of nine holes, and one played off the 10th", () => {
    const offTheTenth = (winner: "A" | "B"): Won[] => NONE.map((_, i) => (i === 0 || i >= 9 ? winner : null));
    const ofNine = (winner: "A" | "B"): Won[] => NONE.slice(0, 9).map((_, i) => (i < 5 ? winner : null));
    const rounds = [
      { name: "nine holes", position: 6, holes: 9, startHole: 1, card: ofNine, margin: "5&4" },
      { name: "off the 10th", position: 7, holes: 18, startHole: 10, card: offTheTenth, margin: "10&8" },
    ];

    describe.each(rounds)("$name", ({ position, holes, startHole, card, margin }) => {
      let id = "";
      beforeAll(async () => {
        const teeSheet = JSON.stringify({ savedAt: "2026-12-10T18:00:00.000Z", startType: "shotgun", groups: [{ name: "Group 1", startHole, time: "9:00 AM", half: "", playerIds: [p.ann, p.bea] }] });
        id = (await singles(position, { teeSheet }, holes)).match;
      });
      beforeEach(async () => {
        desk();
        await clubHolds(id, tapped(card("A")));
      });

      it("shown as it stands, it is confirmed, disputed and approved at the desk", async () => {
        expect((await said(async () => actions.confirmMatch(id, await asShown(id)))).ok).toBe(true);
        expect((await held(id)).scoreStatus).toBe("confirmed");
        await clubHolds(id, tapped(card("A")));
        expect(await said(async () => actions.disputeMatch(id, await asShown(id)))).toEqual({ ok: true, error: "" });
        expect((await held(id)).scoreStatus).toBe("disputed");
        await clubHolds(id, tapped(card("A")));
        expect(await actions.confirmMatches(await asListed(id))).toEqual({ ok: true, confirmed: 1, approved: [id], left: [] });
        expect((await held(id)).scoreStatus).toBe("confirmed");
      });

      it("AFTER another result is in: none of the three judges it, and each says what it is now", async () => {
        const shown = await asListed(id);
        await clubHolds(id, tapped(card("B")));
        const now = `${TAG} bea won ${margin}`;
        const presses: Array<() => Promise<Answer>> = [() => actions.confirmMatch(id, shown[0]), () => actions.disputeMatch(id, shown[0])];
        for (const press of presses) {
          const answer = await said(press);
          expect(answer.ok).toBe(false);
          expect(answer.error).toContain(now);
        }
        expect(await actions.confirmMatches(shown)).toEqual({ ok: true, confirmed: 0, approved: [], left: [{ id, is: "changed", standing: now }] });
        expect(await held(id)).toMatchObject({ ...tapped(card("B")), scoreStatus: "pending" });
      });
    });
  });

  /**
   * EVERYONE IN THE MATCH SIGNS, AND TWO SIGN AT ONCE. Cal entered it; dee, eve and fay each sign. Fay's whole press lands between
   * eve's read and eve's write: written over, fay's signature was lost and nobody was told.
   */
  describe("two players signing in the same moment, where everybody signs", () => {
    let pair = { stage: "", match: "", blues: "", whites: "" };
    beforeAll(async () => {
      pair = await pairs(8, "Four-Ball", { scoreKeeping: "group", endCheck: "on" });
      await prisma.event.update({ where: { id: eventId }, data: { attestBy: "all" } });
    });
    afterAll(() => prisma.event.update({ where: { id: eventId }, data: { attestBy: "marker" } }));

    const doors: Array<{ name: string; sign: (who: string) => Promise<Answer> }> = [
      {
        name: "in the player app",
        sign: async (who) => {
          const seen = await asShown(pair.match);
          asPlayer(who);
          return actions.confirmMatch(pair.match, seen);
        },
      },
      {
        name: "on the round code",
        sign: async (who) => {
          const seen = await asShown(pair.match);
          withCode(who, pair.stage);
          return confirmPlayMatch(pair.match, seen);
        },
      },
    ];
    const signatures = async () => {
      const row = await prisma.match.findUniqueOrThrow({ where: { id: pair.match }, select: { attestedBy: true, scoreStatus: true } });
      return { by: (JSON.parse(row.attestedBy) as string[]).sort(), status: row.scoreStatus };
    };

    it.each(doors)("$name: the first stands, the second is told, and after a reload both count", async ({ sign }) => {
      await clubHolds(pair.match, tapped(TEN_AND_EIGHT), p.cal);
      let fay: Answer = { ok: false };
      meanwhile.run = async () => {
        fay = await said(() => sign("fay"));
      };
      const eve = await said(() => sign("eve"));
      landed();
      expect(fay, "CONTROL: fay's was taken").toEqual({ ok: true, error: "" });
      expect(eve).toEqual({ ok: false, error: MATCH_CHANGED_ELSEWHERE });
      expect(await signatures()).toEqual({ by: [p.fay], status: "pending" });

      expect(await said(() => sign("eve")), "after a reload").toEqual({ ok: true, error: "" });
      expect(await signatures()).toEqual({ by: [p.eve, p.fay].sort(), status: "pending" });
      expect((await said(() => sign("dee"))).ok).toBe(true);
      expect(await signatures()).toEqual({ by: [p.dee, p.eve, p.fay].sort(), status: "confirmed" });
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
  const sign = () => certifyCard({ eventId, stageId: medal, playerId: p.ann, by: `${TAG} ann`, own: true, staffApproves: true }).then((): Answer => ({ ok: true }));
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
