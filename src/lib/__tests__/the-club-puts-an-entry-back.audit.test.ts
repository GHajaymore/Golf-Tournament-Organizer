import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { asListed, asShown } from "./as-shown";
import { PRIZE_CONFIRM_AGAIN } from "@/lib/domain/confirm-again";

/**
 * A MATCH SOMEBODY ENTERED IS KEPT, AND PUT BACK, BY THE CLUB IN ONE SAVE (19 Dec 2026), ON REAL ROWS.
 *
 * A result (or a few holes) is entered, one score goes onto a stroke card, the match is worked from the cards, and the score is
 * taken off again. The entry was gone for good: the screen that had shown it sent it again by itself, from memory, and another
 * phone's newer entry, a Clear or a reload in between made that memory wrong. Now the club holds the entry beside the match while
 * a score stands over it, and puts it back in the save that takes the last of those scores off.
 *
 * Every row follows the doors a person presses, and prints what went wrong in the words of the design.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-club-puts-an-entry-back.audit.test.ts
 */
/** Run once, just before the first write of a match's HOLES: the gap between a card being stored and its match being worked. */
const gap = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));
// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { landsFreely } = await import("./lands-in-between");
  const first = async (data: object) => {
    const run = gap.run;
    if (!run || !("holes" in data)) return;
    gap.run = null;
    gap.ran += 1;
    await landsFreely(run);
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

/**
 * The wait for nobody to be changing the sides (`whileSidesStand`): `fault` is what it fails with, and nothing where it is "". A Best
 * Ball card's own save waits in a transaction of its own (`scoreWrite`), so in that format only the freeze asks here.
 */
const turn = vi.hoisted(() => ({ fault: "", asked: 0 }));
vi.mock("@/lib/services/round-cards", async (orig) => {
  const real = await orig<typeof import("@/lib/services/round-cards")>();
  const whileSidesStand: typeof real.whileSidesStand = async (eventId, work) => {
    if (turn.fault === "") return real.whileSidesStand(eventId, work);
    turn.asked += 1;
    throw new Error(turn.fault);
  };
  return { ...real, whileSidesStand };
});

const TAG = "ZZ-AUDIT-PUTBACK";
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();
const session = { email: at("sec"), name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => play, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));

const { prisma } = await import("@/lib/db");
const actions = await import("@/app/actions/tournament");
const { savePlayMatchHoles, savePlayMatchCard, savePlayMatchResult, confirmPlayMatch } = await import("@/app/actions/play");
const { setMatchCourse } = await import("@/app/actions/courses");
const { markAbsentPair } = await import("@/app/actions/league");
const { absentPairChanged } = await import("@/lib/domain/absent-pair");
const { isWorkedFromCards, readResultOnly } = await import("@/lib/domain/result-only");
const { matchIsOver } = await import("@/lib/domain/match");
const { SIGNED_OFF_MATCH_REFUSAL } = await import("@/lib/domain/pending-card");
const { effectiveScoreStatus } = await import("@/lib/services/tournament");

/** What each row says when it is red. */
const BACK = "one save should bring 2&1 back; the club holds no result";
const TWO_HOLES_BACK = "one save should bring the two holes back; the club does not hold them";
const NOTHING_CHANGED = "nothing changed on the card, and the match did";
const OFF_TOOK_IT = "taking a score off took the result";
const AFTER_A_CLEAR = "2&1 came back after a Clear";
const STILL_ON = "2&1 came back with a score still on the card";
const NEWER_ENTRY = "the club held what another phone entered, and the older entry went over it";

type Won = "A" | "B" | "H" | null;
type Card = (number | null)[];
type Cell = number | "P" | null;
type Answer = { ok: boolean; error?: string };
type Said = { ok: boolean; error: string };
const OK: Said = { ok: true, error: "" };

const NONE: Won[] = new Array<Won>(18).fill(null);
const EMPTY: Card = new Array<number | null>(18).fill(null);
const NO_PICKS: boolean[] = new Array<boolean>(18).fill(false);
/** A card with these strokes on these holes: `on({ 5: 4 })` is a 4 on the 5th. */
const on = (strokes: Record<number, number>, holes = 18): Card => Array.from({ length: holes }, (_, i) => strokes[i + 1] ?? null);
const won = (...first: Won[]): Won[] => NONE.map((_, i) => first[i] ?? null);
const FIVE = on({ 5: 5 });

let eventId = "";
let groupId = "";
let orgId = "";
let rounds = 0;
const p: Record<string, string> = {};
/** The round most rows play: ann against bea, 18 holes gross, off the 1st. */
let one = { stage: "", match: "" };
const racer = new PrismaClient();

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/** A round of one singles match, ann against bea. */
async function singles(data: Record<string, unknown> = {}, holes = 18, round = 1): Promise<{ stage: string; match: string }> {
  const stage = await prisma.stage.create({
    data: { eventId, position: rounds++, type: "Round Robin", format: "Match Play", holes, scoringBasis: "gross", lineupPublished: true, ...data },
  });
  const match = await prisma.match.create({
    data: { eventId, stageId: stage.id, groupId, round, playerAId: p.ann, playerBId: p.bea, holes: JSON.stringify(NONE.slice(0, holes)) },
  });
  return { stage: stage.id, match: match.id };
}
type Pairs = { stage: string; match: string; blues: string; whites: string };
/** A cup session of one match: cal and dee, the blues, against eve and fay, the whites. */
async function pairs(format: string, data: Record<string, unknown> = {}): Promise<Pairs> {
  const position = rounds++;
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
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
  const event = await prisma.event.create({
    data: {
      organizationId: orgId, name: `${TAG} day`, dates: "", course: "Home", city: "", address: "", regDeadline: "",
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
  one = await singles();
}, 120_000);

beforeEach(async () => {
  gap.run = null;
  gap.ran = 0;
  Object.assign(turn, { fault: "", asked: 0 });
  play = null;
  desk();
  await prisma.matchScorecard.deleteMany({ where: { eventId } });
  await prisma.teamScorecard.deleteMany({ where: { eventId } });
  await blank(one.match, 18);
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
    await racer.$disconnect();
  }
});

function desk() {
  Object.assign(session, { email: at("sec"), name: `${TAG} secretary`, role: "admin", viewRole: "admin" });
}
function withCode(who: string, stageId: string) {
  play = { eventId, stageId, playerId: p[who], playerName: `${TAG} ${who}`, roundLabel: "Round 1" };
}

/** What a press answered, whether it returned its words or threw them. */
async function said(press: () => Promise<Answer>): Promise<Said> {
  try {
    const res = await press();
    return { ok: res.ok, error: res.error ?? "" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** A match nobody has played yet, by the club's own Clear, so nothing of the row before is left on it. */
async function blank(id: string, holes: number) {
  await prisma.matchScorecard.deleteMany({ where: { matchId: id } });
  await prisma.teamScorecard.deleteMany({ where: { matchId: id } });
  await prisma.match.update({
    where: { id },
    data: { holes: JSON.stringify(NONE.slice(0, holes)), resultOnly: "", scoreStatus: "pending", forfeitedBy: "", absentSide: "", scoredAt: null, confirmedBy: "", confirmedById: null, attestedBy: "[]", enteredBy: "", enteredById: "", under: "" },
  });
}

type Standing = { holes: string; resultOnly: string; scoreStatus: string; forfeitedBy: string; absentSide: string; enteredBy: string; enteredById: string };
/** The match as anybody reads it: what it says, how it stands, and whose it is. */
const standing = (id: string): Promise<Standing> =>
  prisma.match.findUniqueOrThrow({ where: { id }, select: { holes: true, resultOnly: true, scoreStatus: true, forfeitedBy: true, absentSide: true, enteredBy: true, enteredById: true } });
const holesOf = async (id: string): Promise<Won[]> => JSON.parse((await standing(id)).holes) as Won[];
/** What the match's row keeps under its scores, or "". */
const underOf = async (id: string): Promise<string> => (await prisma.match.findUniqueOrThrow({ where: { id }, select: { under: true } })).under;
const isBlank = async (id: string) => (await holesOf(id)).every((h) => h === null);

/** 2&1 to side A, entered at the desk as a result. */
async function twoAndOne(id: string): Promise<Standing> {
  desk();
  const entered = await said(() => actions.applyMatchResult(id, "A", "2&1"));
  expect(entered, "CONTROL: the club took 2&1").toEqual(OK);
  const row = await standing(id);
  expect(readResultOnly(row), "CONTROL: it is a result and not a card").not.toBeNull();
  return row;
}
const cardOf = (row: Standing): Won[] => JSON.parse(row.holes) as Won[];

/** One stroke card saved at the desk, naming what its screen shows and whatever else is handed to it. */
async function deskSaves(id: string, slot: "A" | "B", card: Card, read: Card, ...alsoNames: Won[][]): Promise<Said> {
  desk();
  const named = [await holesOf(id), ...alsoNames];
  return said(() => actions.saveMatchScorecard(id, slot, card, read, undefined, named));
}
/** The same, on a round code: a player's own card, which says nothing of the match it was looking at. */
async function phoneSaves(who: string, round: { stage: string; match: string }, card: Cell[], read: Cell[]): Promise<Said> {
  withCode(who, round.stage);
  return said(() => savePlayMatchCard(round.match, card, { read }));
}
async function phoneTaps(who: string, round: { stage: string; match: string }, holes: Won[], readHoles: Won[]): Promise<Said> {
  withCode(who, round.stage);
  return said(() => savePlayMatchHoles(round.match, holes, { readHoles }));
}
const cardHeld = async (id: string, slot: "A" | "B"): Promise<Card> => {
  const row = await prisma.matchScorecard.findUnique({ where: { matchId_slot: { matchId: id, slot } }, select: { strokes: true } });
  return row ? (JSON.parse(row.strokes) as Card) : EMPTY;
};

/** A transaction that holds the match's row until it is let go. */
function holding(matchId: string) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let ready!: (pid: number) => void;
  const pid = new Promise<number>((r) => (ready = r));
  const done = racer.$transaction(
    async (t) => {
      const [{ pid: mine }] = await t.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      await t.$queryRaw`SELECT id FROM "Match" WHERE id = ${matchId} FOR UPDATE`;
      ready(mine);
      await gate;
    },
    { timeout: 20_000 },
  );
  done.catch(() => ready(0));
  return { pid, release, done };
}
/** Until this many saves wait behind `pid`, one behind another counted; at most 5 s, then it fails in words. */
async function waitingBehind(pid: number, count: number) {
  const end = Date.now() + 5000;
  let behind = new Set<number>();
  while (Date.now() < end) {
    const rows = await prisma.$queryRaw<{ pid: number; by: number[] }[]>`
      SELECT a.pid, pg_blocking_pids(a.pid) AS by FROM pg_stat_activity a WHERE cardinality(pg_blocking_pids(a.pid)) > 0`;
    behind = new Set([pid]);
    for (let again = true; again; ) {
      const next = rows.filter((r) => !behind.has(r.pid) && r.by.some((b) => behind.has(b)));
      next.forEach((r) => behind.add(r.pid));
      again = next.length > 0;
    }
    if (behind.size - 1 >= count) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`${behind.size - 1} of ${count} saves were waiting on the match within 5 s: this step did not run.`);
}

/* ------------------------------------------------------------------ the locks, first */

describe("two phones' scores, saved in the same moment", () => {
  const doors = [
    { name: "a singles match", format: "" },
    { name: "a four-ball", format: "Four-Ball" },
    { name: "Best Ball, whose card has a transaction of its own", format: "Best Ball" },
  ];
  it.each(doors)("$name: both are kept, neither waits for ever, and the match is what the two cards make it", async ({ format }) => {
    const side = format ? await pairs(format) : null;
    const id = side?.match ?? one.match;
    const save = (who: "A" | "B", card: Card, read: Card): Promise<Said> => {
      if (!side) return said(() => actions.saveMatchScorecard(id, who, card, read));
      return said(() => actions.saveTeamScorecard(who === "A" ? side.blues : side.whites, who === "A" ? p.cal : p.eve, id, card, NO_PICKS, read));
    };
    let [a, b] = [EMPTY, EMPTY];
    // The first score each side has, then one hole more each time: a first card and a card there before are two different writes.
    for (let hole = 1; hole <= 6; hole += 1) {
      const next = [a.map((s, i) => (i === hole - 1 ? 4 : s)), b.map((s, i) => (i === hole - 1 ? 5 : s))];
      const answers = await Promise.all([save("A", next[0], a), save("B", next[1], b)]);
      expect(answers, `hole ${hole}: the locks are taken in two orders`).toEqual([OK, OK]);
      [a, b] = next;
      expect(await holesOf(id), `hole ${hole}`).toEqual(NONE.map((_, i) => (i < hole ? "A" : null)));
    }
    // And both taken off together.
    expect(await Promise.all([save("A", EMPTY, a), save("B", EMPTY, b)])).toEqual([OK, OK]);
    expect(await isBlank(id)).toBe(true);
  });

  it("the last score comes off while the other side's goes on: the result never stands over a score", async () => {
    const entered = await twoAndOne(one.match);
    expect(await deskSaves(one.match, "A", FIVE, EMPTY)).toEqual(OK);
    expect(await isBlank(one.match), "CONTROL: one score decides no hole").toBe(true);
    const held = holding(one.match);
    const saving: Promise<Said>[] = [];
    try {
      const pid = await held.pid;
      saving.push(said(() => actions.saveMatchScorecard(one.match, "A", EMPTY, FIVE, undefined, [NONE, cardOf(entered)])));
      await waitingBehind(pid, 1);
      saving.push(said(() => actions.saveMatchScorecard(one.match, "B", FIVE, EMPTY, undefined, [NONE, cardOf(entered)])));
      await waitingBehind(pid, 2);
    } finally {
      held.release();
      await held.done.catch(() => {});
    }
    expect(await Promise.all(saving)).toEqual([OK, OK]);
    expect(await cardHeld(one.match, "B")).toEqual(FIVE);
    expect(await isBlank(one.match), STILL_ON).toBe(true);
    expect(await deskSaves(one.match, "B", EMPTY, FIVE)).toEqual(OK);
    expect(await standing(one.match), BACK).toEqual(entered);
  });

  // A singles card's door holds the match before it asks anything. A side's card has no hold on it but the ruling's own (25 Dec 2026).
  it("a four-ball: the last score comes off while the other side's goes on, and the two holes tapped never stand over a score", async () => {
    const m = await pairs("Four-Ball");
    expect(await phoneTaps("eve", m, won("A", "B"), NONE)).toEqual(OK);
    const entered = await standing(m.match);
    desk();
    const save = (side: string, who: string, card: Card, read: Card) => said(() => actions.saveTeamScorecard(side, who, m.match, card, NO_PICKS, read));
    expect(await save(m.blues, p.cal, FIVE, EMPTY)).toEqual(OK);
    expect(await isBlank(m.match), "CONTROL: one score decides no hole").toBe(true);
    const held = holding(m.match);
    const saving: Promise<Said>[] = [];
    try {
      const pid = await held.pid;
      saving.push(save(m.blues, p.cal, EMPTY, FIVE));
      await waitingBehind(pid, 1);
      saving.push(save(m.whites, p.eve, FIVE, EMPTY));
      await waitingBehind(pid, 2);
    } finally {
      held.release();
      await held.done.catch(() => {});
    }
    expect(await Promise.all(saving)).toEqual([OK, OK]);
    expect(await isBlank(m.match), "the two holes stand with a score still on the card").toBe(true);
    expect(await save(m.whites, p.eve, EMPTY, FIVE)).toEqual(OK);
    expect(await standing(m.match), TWO_HOLES_BACK).toEqual(entered);
  });
});

/* ------------------------------------------------------------------ the rule, in one save */

describe("a result, one score on, the score off again", () => {
  it("comes back in the save that takes it off, as it was entered, and waits for approval", async () => {
    const entered = await twoAndOne(one.match);
    expect(await deskSaves(one.match, "A", FIVE, EMPTY)).toEqual(OK);
    expect(await isBlank(one.match), "the match is worked from the cards while the score is on").toBe(true);
    expect(await deskSaves(one.match, "A", EMPTY, FIVE)).toEqual(OK);
    expect(await standing(one.match), BACK).toEqual(entered);
    expect(await cardHeld(one.match, "A")).toEqual(EMPTY);
  });

  it("put on at the desk and taken off by the player's own phone, which names no match", async () => {
    const entered = await twoAndOne(one.match);
    expect(await deskSaves(one.match, "A", FIVE, EMPTY)).toEqual(OK);
    expect(await phoneSaves("ann", one, EMPTY, FIVE)).toEqual(OK);
    expect(await standing(one.match), BACK).toEqual(entered);
  });

  it("a page from before this, which names nothing: its score goes over holes nobody finished, and off again they are back", async () => {
    expect(await phoneTaps("bea", one, won("A", "B"), NONE)).toEqual(OK);
    const entered = await standing(one.match);
    desk();
    expect(await said(() => actions.saveMatchScorecard(one.match, "A", FIVE, EMPTY))).toEqual(OK);
    expect(await isBlank(one.match), "CONTROL: the score went over them").toBe(true);
    expect(await said(() => actions.saveMatchScorecard(one.match, "A", EMPTY, FIVE))).toEqual(OK);
    expect(await standing(one.match), TWO_HOLES_BACK).toEqual(entered);
  });

  it("a finished result no save names is not written over: the score is refused", async () => {
    const entered = await twoAndOne(one.match);
    const answer = await phoneSaves("ann", one, FIVE, EMPTY);
    expect(answer.ok).toBe(false);
    expect(answer.error).toContain(`${TAG} ann won 2&1`);
    expect([await standing(one.match), await cardHeld(one.match, "A")]).toEqual([entered, EMPTY]);
  });

  it("holes another phone tapped, on a screen that shows the match blank: the score is refused, and nothing is written", async () => {
    expect(await phoneTaps("bea", one, won("A", "B"), NONE)).toEqual(OK);
    const entered = await standing(one.match);
    desk();
    const answer = await said(() => actions.saveMatchScorecard(one.match, "A", FIVE, EMPTY, undefined, [NONE]));
    expect(await standing(one.match), "a score went over holes this screen had not seen").toEqual(entered);
    expect(answer.ok).toBe(false);
    expect(answer.error).toContain("you have not seen");
    expect(await cardHeld(one.match, "A")).toEqual(EMPTY);
  });

  it("the answer says what the club now holds, so a screen need remember nothing", async () => {
    const entered = await twoAndOne(one.match);
    type Carries = Answer & { match?: { holes: string; kept: { holes: string } | null } };
    const save = (card: Card, read: Card, named: Won[]): Promise<Carries> => actions.saveMatchScorecard(one.match, "A", card, read, undefined, [named]);
    const after = await save(FIVE, EMPTY, cardOf(entered));
    expect(after.match?.holes, "the answer does not carry the match").toBe(JSON.stringify(NONE));
    expect(after.match?.kept?.holes, "nor the result kept under it").toBe(entered.holes);
    const back = await save(EMPTY, FIVE, NONE);
    expect(back.match).toMatchObject({ holes: entered.holes, kept: null });
  });

  /** Two scores over the result: it comes back with the second of them, whichever that is. */
  it.each([
    { order: "the 5th, then the 6th", first: on({ 6: 6 }) },
    { order: "the 6th, then the 5th", first: FIVE },
  ])("two scores on, and off: $order", async ({ first }) => {
    const entered = await twoAndOne(one.match);
    const two = on({ 5: 5, 6: 6 });
    expect(await deskSaves(one.match, "A", FIVE, EMPTY)).toEqual(OK);
    expect(await deskSaves(one.match, "A", two, FIVE)).toEqual(OK);
    expect(await deskSaves(one.match, "A", first, two)).toEqual(OK);
    expect(await isBlank(one.match), STILL_ON).toBe(true);
    expect(await deskSaves(one.match, "A", EMPTY, first)).toEqual(OK);
    expect(await standing(one.match), BACK).toEqual(entered);
  });

  it("both players' scores on, one phone after another, and both off", async () => {
    const entered = await twoAndOne(one.match);
    expect(await deskSaves(one.match, "A", FIVE, EMPTY)).toEqual(OK);
    expect(await phoneSaves("bea", one, on({ 5: 4 }), EMPTY)).toEqual(OK);
    expect(await holesOf(one.match)).toEqual(won(null, null, null, null, "B"));
    expect(await deskSaves(one.match, "A", EMPTY, FIVE)).toEqual(OK);
    expect(await isBlank(one.match), STILL_ON).toBe(true);
    expect(await phoneSaves("bea", one, EMPTY, on({ 5: 4 }))).toEqual(OK);
    expect(await standing(one.match), BACK).toEqual(entered);
  });

  it("a score corrected under it and put back to what it was: 5 to 6 to 5 over an old 5", async () => {
    expect(await deskSaves(one.match, "A", FIVE, EMPTY)).toEqual(OK);
    const entered = await twoAndOne(one.match);
    expect(await deskSaves(one.match, "A", on({ 5: 6 }), FIVE)).toEqual(OK);
    expect(await isBlank(one.match), "the new 6 is a new score").toBe(true);
    expect(await deskSaves(one.match, "A", FIVE, on({ 5: 6 }))).toEqual(OK);
    expect(await standing(one.match), BACK).toEqual(entered);
  });

  it("an old score taken off under it and typed again is a new score: worked, and kept", async () => {
    expect(await deskSaves(one.match, "A", FIVE, EMPTY)).toEqual(OK);
    const entered = await twoAndOne(one.match);
    expect(await deskSaves(one.match, "A", EMPTY, FIVE)).toEqual(OK);
    expect(await standing(one.match), OFF_TOOK_IT).toEqual(entered);
    expect(await deskSaves(one.match, "A", FIVE, EMPTY)).toEqual(OK);
    expect(await isBlank(one.match), "typed again it counts as new").toBe(true);
    expect(await deskSaves(one.match, "A", EMPTY, FIVE)).toEqual(OK);
    expect(await standing(one.match), BACK).toEqual(entered);
  });
});

describe("a save that puts no new score on leaves the match alone", () => {
  const FOUR = on({ 5: 4 });

  it("the same card sent again under a result", async () => {
    expect(await deskSaves(one.match, "A", FOUR, EMPTY)).toEqual(OK);
    const entered = await twoAndOne(one.match);
    expect(await deskSaves(one.match, "A", FOUR, FOUR)).toEqual(OK);
    expect(await standing(one.match), NOTHING_CHANGED).toEqual(entered);
  });

  it("the same card sent again under two holes somebody tapped", async () => {
    expect(await deskSaves(one.match, "A", FOUR, EMPTY)).toEqual(OK);
    expect(await phoneTaps("bea", one, won("A", "B"), NONE)).toEqual(OK);
    const entered = await standing(one.match);
    expect(await deskSaves(one.match, "A", FOUR, FOUR)).toEqual(OK);
    expect(await standing(one.match), NOTHING_CHANGED).toEqual(entered);
  });

  it("an old score taken off under a result nobody on this phone has seen", async () => {
    expect(await deskSaves(one.match, "A", FOUR, EMPTY)).toEqual(OK);
    const entered = await twoAndOne(one.match);
    expect(await phoneSaves("ann", one, EMPTY, FOUR), OFF_TOOK_IT).toEqual(OK);
    expect(await standing(one.match), OFF_TOOK_IT).toEqual(entered);
    expect(await cardHeld(one.match, "A")).toEqual(EMPTY);
  });

  it("a score put on that never reached the club, then taken off", async () => {
    const entered = await twoAndOne(one.match);
    expect(await deskSaves(one.match, "A", EMPTY, EMPTY)).toEqual(OK);
    expect(await standing(one.match), NOTHING_CHANGED).toEqual(entered);
  });
});

/* ------------------------------------------------------------------ every kind of match and round */

describe("every kind of round gives its result back", () => {
  const shotgun = () =>
    JSON.stringify({ savedAt: "2026-12-10T18:00:00.000Z", startType: "shotgun", groups: [{ name: "Group 1", startHole: 10, time: "9:00 AM", half: "", playerIds: [p.ann, p.bea] }] });
  const kinds: Array<{ name: string; holes: number; data: () => Record<string, unknown>; round?: number }> = [
    { name: "nine holes", holes: 9, data: () => ({}) },
    { name: "the back nine", holes: 9, data: () => ({ nine: "back" }) },
    { name: "a shotgun start off the 10th", holes: 18, data: () => ({ teeSheet: shotgun() }) },
    { name: "a net round", holes: 18, data: () => ({ scoringBasis: "net" }) },
    { name: "a play-off for third", holes: 18, data: () => ({ type: "Bracket Stage", thirdPlace: true }), round: 0 },
    { name: "a singles session of a cup", holes: 18, data: () => ({ type: "Team Session" }) },
  ];
  it.each(kinds)("$name", async ({ name, holes, data, round }) => {
    const { match } = await singles(data(), holes, round ?? 1);
    const entered = await twoAndOne(match);
    const [none, five] = [on({}, holes), on({ 5: 5 }, holes)];
    expect(await deskSaves(match, "B", five, none)).toEqual(OK);
    expect(await isBlank(match), "CONTROL: the score went over it").toBe(true);
    expect(await deskSaves(match, "B", none, five)).toEqual(OK);
    expect(await standing(match), `${name}: did not come back. ${BACK}`).toEqual(entered);
  });

  it("a Nassau, with who won each nine", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { leaguePoints: "nassau" } });
    try {
      expect(await said(() => actions.applyMatchResult(one.match, "A", "2&1", { front: "A", back: "H" }))).toEqual(OK);
      const entered = await standing(one.match);
      expect(readResultOnly(entered), "CONTROL: the nines were kept").toMatchObject({ front: "A", back: "H" });
      expect(await deskSaves(one.match, "A", FIVE, EMPTY)).toEqual(OK);
      expect(await deskSaves(one.match, "A", EMPTY, FIVE)).toEqual(OK);
      expect(await standing(one.match), `the nines did not come back. ${BACK}`).toEqual(entered);
    } finally {
      await prisma.event.update({ where: { id: eventId }, data: { leaguePoints: "" } });
    }
  });

  it("two holes tapped on one phone, under a score from the other's, which says nothing of them", async () => {
    expect(await phoneTaps("bea", one, won("A", "B"), NONE)).toEqual(OK);
    const entered = await standing(one.match);
    expect(entered.enteredById, "CONTROL: they are bea's").toBe(p.bea);
    expect(await phoneSaves("ann", one, FIVE, EMPTY)).toEqual(OK);
    expect(await phoneSaves("ann", one, EMPTY, FIVE)).toEqual(OK);
    expect(await standing(one.match), TWO_HOLES_BACK).toEqual(entered);
  });

  const sides = [
    { name: "a four-ball, with a score", format: "Four-Ball", cell: 5 as Cell },
    { name: "a four-ball, with the ball picked up", format: "Four-Ball", cell: "P" as Cell },
    { name: "Best Ball", format: "Best Ball", cell: 5 as Cell },
    { name: "foursomes, one card for the side", format: "Foursomes", cell: 5 as Cell },
  ];
  describe.each(sides)("$name", ({ name, format, cell }) => {
    const ball: Cell[] = NONE.map((_, i) => (i === 4 ? cell : null));
    const picks = ball.map((c) => c === "P");
    const strokes: Card = ball.map((c) => (c === "P" ? null : c));
    const member = format === "Foursomes" ? "" : "cal";

    it("at the team entry", async () => {
      const m = await pairs(format);
      expect(await phoneTaps("eve", m, won("A", "B"), NONE)).toEqual(OK);
      const entered = await standing(m.match);
      desk();
      const save = (card: Card, picked: boolean[], read: Cell[]) => said(() => actions.saveTeamScorecard(m.blues, member ? p[member] : "", m.match, card, member ? picked : undefined, read));
      expect(await save(strokes, picks, EMPTY)).toEqual(OK);
      expect(await isBlank(m.match), "CONTROL: the score went over it").toBe(true);
      expect(await save(EMPTY, NO_PICKS, ball)).toEqual(OK);
      expect(await standing(m.match), `${name}: did not come back. ${TWO_HOLES_BACK}`).toEqual(entered);
    });

    it("on a partner's round code", async () => {
      const m = await pairs(format);
      expect(await phoneTaps("eve", m, won("A", "B"), NONE)).toEqual(OK);
      const entered = await standing(m.match);
      expect(await phoneSaves("cal", m, ball, EMPTY)).toEqual(OK);
      expect(await isBlank(m.match), "CONTROL: the score went over it").toBe(true);
      expect(await phoneSaves("cal", m, EMPTY, ball)).toEqual(OK);
      expect(await standing(m.match), `${name}: did not come back. ${TWO_HOLES_BACK}`).toEqual(entered);
    });
  });

  it("a four-ball with one partner's ball picked up and the other's score on: the score off alone does not bring it back", async () => {
    const m = await pairs("Four-Ball");
    const ball: Cell[] = NONE.map((_, i) => (i === 4 ? "P" : null));
    expect(await phoneTaps("eve", m, won("A", "B"), NONE)).toEqual(OK);
    const entered = await standing(m.match);
    expect(await phoneSaves("cal", m, ball, EMPTY)).toEqual(OK);
    expect(await phoneSaves("dee", m, FIVE, EMPTY)).toEqual(OK);
    expect(await phoneSaves("dee", m, EMPTY, FIVE)).toEqual(OK);
    expect(await isBlank(m.match), "the two holes came back with a ball picked up over them").toBe(true);
    expect(await phoneSaves("cal", m, EMPTY, ball)).toEqual(OK);
    expect(await standing(m.match), TWO_HOLES_BACK).toEqual(entered);
  });

  it("a match halved because a pair did not turn up: the halves and the reason both come back", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { leaguePoints: "holes-and-match", leagueAbsentPair: absentPairChanged("", "halve", []) } });
    try {
      const m = await pairs("Four-Ball", { type: "Round Robin" });
      await prisma.match.update({ where: { id: m.match }, data: { groupId } });
      desk();
      expect(await markAbsentPair(m.match, m.whites), "CONTROL: the league took the absence").toEqual({ ok: true });
      const halved = await standing(m.match);
      expect(halved.absentSide, "CONTROL: with the reason beside it").toBe(m.whites);
      expect(await phoneSaves("cal", m, FIVE, EMPTY)).toEqual(OK);
      expect((await standing(m.match)).absentSide).toBe("");
      expect(await phoneSaves("cal", m, EMPTY, FIVE)).toEqual(OK);
      expect(await standing(m.match), "the halve by absence did not come back").toEqual(halved);
    } finally {
      await prisma.event.update({ where: { id: eventId }, data: { leaguePoints: "", leagueAbsentPair: "" } });
    }
  });
});

/* ------------------------------------------------------------------ what ends it */

describe("another press on the match ends what was kept under it", () => {
  const tenOf = (n: number): Card => on(Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, n])));
  const id = () => one.match;
  type Press = { press: string; before?: () => Promise<Answer>; does: () => Promise<Answer> };
  const confirm = async () => actions.confirmMatch(id(), await asShown(id()));
  const presses: Press[] = [
    { press: "approved by itself", does: confirm },
    { press: "approved in a list", does: async () => actions.confirmMatches(await asListed(id())) },
    { press: "disputed", does: async () => actions.disputeMatch(id(), await asShown(id())) },
    { press: "opened again", before: confirm, does: () => actions.reopenMatch(id()) },
    { press: "another result entered", does: async () => actions.applyMatchResult(id(), "B", "3&2", null, [await holesOf(id())]) },
    { press: "cleared", does: async () => actions.clearMatch(id(), undefined, [await holesOf(id())], "", { A: [tenOf(4)], B: [tenOf(5)] }) },
  ];
  it.each(presses)("$press", async ({ before, does }) => {
    const entered = await twoAndOne(id());
    expect(await deskSaves(id(), "A", tenOf(4), EMPTY)).toEqual(OK);
    expect(await deskSaves(id(), "B", tenOf(5), EMPTY, cardOf(entered))).toEqual(OK);
    const kept = await underOf(id());
    expect(kept, "CONTROL: 2&1 is kept under ten holes of scores").not.toBe("");
    if (before) {
      expect((await said(before)).ok).toBe(true);
      // The press before it ended it already, so it is put there by hand: this row is about the next press.
      await prisma.match.update({ where: { id: id() }, data: { under: kept } });
    }
    expect(await said(does), "CONTROL: the press was taken").toEqual(OK);
    expect(await underOf(id()), "2&1 is still kept, and would come back over this").toBe("");
  });

  it("a concession recorded, and one taken back", async () => {
    await twoAndOne(id());
    expect(await deskSaves(id(), "A", FIVE, EMPTY)).toEqual(OK);
    const kept = await underOf(id());
    expect(kept, "CONTROL: 2&1 is kept").not.toBe("");
    expect(await said(() => actions.forfeitMatch(id(), p.ann))).toEqual(OK);
    expect(await underOf(id()), "2&1 is kept under a concession").toBe("");
    await prisma.match.update({ where: { id: id() }, data: { under: kept } });
    expect(await said(() => actions.forfeitMatch(id(), ""))).toEqual(OK);
    expect(await underOf(id()), "2&1 is kept once the concession is taken back").toBe("");
    expect(await deskSaves(id(), "A", EMPTY, FIVE)).toEqual(OK);
    expect(await isBlank(id())).toBe(true);
  });
});

describe("what somebody else did in between stands", () => {
  const score = async (entered: Standing) => {
    expect(await deskSaves(one.match, "A", FIVE, EMPTY, cardOf(entered))).toEqual(OK);
  };

  it("a Clear on another screen: the match stays blank", async () => {
    await score(await twoAndOne(one.match));
    expect(await said(() => actions.clearMatch(one.match, undefined, [NONE], "", { A: [FIVE], B: [EMPTY] }))).toEqual(OK);
    expect(await deskSaves(one.match, "A", EMPTY, FIVE)).toEqual(OK);
    expect(await isBlank(one.match), AFTER_A_CLEAR).toBe(true);
  });

  it("a Clear, and then the score typed again and taken off: still blank", async () => {
    await score(await twoAndOne(one.match));
    expect(await said(() => actions.clearMatch(one.match, undefined, [NONE], "", { A: [FIVE], B: [EMPTY] }))).toEqual(OK);
    expect(await deskSaves(one.match, "A", FIVE, EMPTY)).toEqual(OK);
    expect(await deskSaves(one.match, "A", EMPTY, FIVE)).toEqual(OK);
    expect(await isBlank(one.match), AFTER_A_CLEAR).toBe(true);
  });

  it("two holes another phone entered, over a score that never reached the club", async () => {
    await twoAndOne(one.match);
    expect(await said(async () => actions.clearMatch(one.match, undefined, [await holesOf(one.match)], ""))).toEqual(OK);
    expect(await phoneTaps("bea", one, won("A", "B"), NONE)).toEqual(OK);
    const theirs = await standing(one.match);
    expect(await deskSaves(one.match, "A", EMPTY, EMPTY)).toEqual(OK);
    expect(await standing(one.match), NEWER_ENTRY).toEqual(theirs);
  });

  it("a hole another phone tapped while the score was on: that hole stands", async () => {
    await score(await twoAndOne(one.match));
    expect(await phoneTaps("bea", one, won(null, null, "B"), NONE)).toEqual(OK);
    const theirs = await standing(one.match);
    expect(await deskSaves(one.match, "A", EMPTY, FIVE)).toEqual(OK);
    expect(await standing(one.match), NEWER_ENTRY).toEqual(theirs);
  });

  it("another result entered while the score was on, which this screen has not seen: the score comes off, and that result stands", async () => {
    await score(await twoAndOne(one.match));
    withCode("bea", one.stage);
    expect(await said(() => savePlayMatchResult(one.match, "B", "1 UP", { readHoles: NONE }))).toEqual(OK);
    const theirs = await standing(one.match);
    desk();
    expect(await said(() => actions.saveMatchScorecard(one.match, "A", EMPTY, FIVE, undefined, [NONE])), NEWER_ENTRY).toEqual(OK);
    expect(await standing(one.match), NEWER_ENTRY).toEqual(theirs);
  });

  it("a file of cards names no match: it replaces the result, and the one kept does not come back", async () => {
    const round = await singles({ scoreInput: "gross-cards" });
    const entered = await twoAndOne(round.match);
    expect(await deskSaves(round.match, "A", FIVE, EMPTY)).toEqual(OK);
    const [fours, fives]: Card[] = [new Array<number>(18).fill(4), new Array<number>(18).fill(5)];
    expect(await actions.importScores(round.stage, "strokes", [{ playerId: p.ann, strokes: fours }, { playerId: p.bea, strokes: fives }])).toMatchObject({ ok: true, written: 2 });
    expect(await holesOf(round.match)).toEqual(new Array(18).fill("A"));
    expect(await deskSaves(round.match, "A", EMPTY, fours)).toEqual(OK);
    expect(await deskSaves(round.match, "B", EMPTY, fives)).toEqual(OK);
    expect(await standing(round.match), "2&1 came back over a file of cards").not.toMatchObject({ holes: entered.holes });
    expect(await isBlank(round.match)).toBe(true);
  });

  it.each(["hole-results", "match-results"] as const)("a file of %s over a kept result is the result now", async (shape) => {
    const round = await singles();
    await twoAndOne(round.match);
    expect(await deskSaves(round.match, "A", FIVE, EMPTY)).toEqual(OK);
    const row = { aId: p.ann, bId: p.bea, winner: "B" as const, margin: "3&2", holes: won("B", "B") };
    expect(await actions.importScores(round.stage, shape, [row])).toMatchObject({ ok: true, written: 1 });
    const theirs = await standing(round.match);
    expect(await deskSaves(round.match, "A", EMPTY, FIVE)).toEqual(OK);
    expect(await standing(round.match), NEWER_ENTRY).toEqual(theirs);
  });

  it("the first signature on what the cards made of it: the result kept is gone with it", async () => {
    const round = await singles({ scoreKeeping: "group", endCheck: "on" });
    await prisma.event.update({ where: { id: eventId }, data: { attestBy: "all" } });
    try {
      const entered = await twoAndOne(round.match);
      const tenOf = (n: number): Card => on(Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, n])));
      expect(await deskSaves(round.match, "A", tenOf(4), EMPTY, cardOf(entered))).toEqual(OK);
      expect(await deskSaves(round.match, "B", tenOf(5), EMPTY, cardOf(entered))).toEqual(OK);
      withCode("bea", round.stage);
      const signed = await confirmPlayMatch(round.match, await asShown(round.match));
      expect(signed, "CONTROL: one of two has signed").toMatchObject({ ok: true, status: "pending" });
      expect(await deskSaves(round.match, "A", EMPTY, tenOf(4))).toEqual(OK);
      expect(await deskSaves(round.match, "B", EMPTY, tenOf(5))).toEqual(OK);
      expect(await isBlank(round.match), "2&1 came back after somebody signed another result").toBe(true);
    } finally {
      await prisma.event.update({ where: { id: eventId }, data: { attestBy: "marker" } });
    }
  });

  it("the match's course corrected while the score is on: the result is kept through it", async () => {
    const entered = await twoAndOne(one.match);
    await score(entered);
    const course = await prisma.course.create({
      data: {
        organizationId: orgId, name: `${TAG} links`, city: "", pars: JSON.stringify(new Array(18).fill(4)), yards: "",
        strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)), source: "imported",
      },
    });
    desk();
    try {
      expect(await said(() => setMatchCourse(one.match, course.id))).toEqual(OK);
      expect((await prisma.match.findUniqueOrThrow({ where: { id: one.match }, select: { courseId: true } })).courseId, "CONTROL: it moved").toBe(course.id);
      expect(await deskSaves(one.match, "A", EMPTY, FIVE)).toEqual(OK);
      expect(await standing(one.match), BACK).toEqual(entered);
    } finally {
      await prisma.match.update({ where: { id: one.match }, data: { courseId: null, teeId: null, nine: "full" } });
    }
  });

  it("a course corrected that changes who won the hole: what was written over the result moves with it, and the result is kept", async () => {
    const { match } = await singles({ scoringBasis: "net" });
    const course = await prisma.course.create({
      data: {
        organizationId: orgId, name: `${TAG} turned round`, city: "", pars: JSON.stringify(new Array(18).fill(4)), yards: "",
        strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => 18 - i)), source: "imported",
      },
    });
    const FOUR = on({ 5: 4 });
    // Nine shots to ann: one on the 5th where it is index 5, none where it is index 14.
    await prisma.player.update({ where: { id: p.ann }, data: { handicap: 9 } });
    try {
      const entered = await twoAndOne(match);
      expect(await deskSaves(match, "A", FIVE, EMPTY)).toEqual(OK);
      expect(await deskSaves(match, "B", FOUR, EMPTY, cardOf(entered))).toEqual(OK);
      expect(await holesOf(match), "CONTROL: 5 less a shot halves with 4").toEqual(won(null, null, null, null, "H"));
      expect(await said(() => setMatchCourse(match, course.id))).toEqual(OK);
      expect(await holesOf(match), "CONTROL: no shot there, so the hole is bea's").toEqual(won(null, null, null, null, "B"));
      expect(await deskSaves(match, "B", EMPTY, FOUR)).toEqual(OK);
      expect(await deskSaves(match, "A", EMPTY, FIVE)).toEqual(OK);
      expect(await standing(match), BACK).toEqual(entered);
    } finally {
      await prisma.player.update({ where: { id: p.ann }, data: { handicap: 0 } });
    }
  });
});

/* ------------------------------------------------------------------ holes over a result */

describe("a hole tapped at the desk over a result", () => {
  const tap = async (holes: Won[], ...alsoNames: Won[][]): Promise<Said> => {
    desk();
    const named = [await holesOf(one.match), ...alsoNames];
    return said(() => actions.saveMatchHoles(one.match, holes, named));
  };

  it("a card with no hole on it writes nothing over the result", async () => {
    const entered = await twoAndOne(one.match);
    expect(await tap(NONE)).toEqual(OK);
    expect(await standing(one.match), NOTHING_CHANGED).toEqual(entered);
  });

  it("the hole taken off again brings it back", async () => {
    const entered = await twoAndOne(one.match);
    expect(await tap(won("B"))).toEqual(OK);
    expect(await holesOf(one.match)).toEqual(won("B"));
    expect(await tap(NONE, cardOf(entered))).toEqual(OK);
    expect(await standing(one.match), BACK).toEqual(entered);
  });

  it("a second hole that names the result carries it on, and both off bring it back", async () => {
    const entered = await twoAndOne(one.match);
    expect(await tap(won("B"))).toEqual(OK);
    expect(await tap(won("B", "A"), cardOf(entered))).toEqual(OK);
    expect(await tap(won("B"), cardOf(entered))).toEqual(OK);
    expect(await holesOf(one.match), STILL_ON).toEqual(won("B"));
    expect(await tap(NONE, cardOf(entered))).toEqual(OK);
    expect(await standing(one.match), BACK).toEqual(entered);
  });

  it("another phone's tap ends it: what that phone entered stands, and the result does not come back", async () => {
    const entered = await twoAndOne(one.match);
    expect(await tap(won("B"))).toEqual(OK);
    expect(await phoneTaps("bea", one, won("B", "A"), won("B"))).toEqual(OK);
    expect(await tap(NONE, cardOf(entered))).toEqual(OK);
    expect(await isBlank(one.match), NEWER_ENTRY).toBe(true);
  });
});

/* ------------------------------------------------------------------ the result shown stands */

describe("a score saved with “the match shown stands over these scores”", () => {
  const stands = (named: Won[]): Promise<Said> => {
    desk();
    return said(() => actions.saveMatchScorecard(one.match, "A", FIVE, EMPTY, undefined, [named], true));
  };

  it("over the result it names: the card is stored, and the match left alone with nothing kept", async () => {
    const entered = await twoAndOne(one.match);
    expect(await stands(cardOf(entered))).toEqual(OK);
    expect([await standing(one.match), await cardHeld(one.match, "A"), await underOf(one.match)]).toEqual([entered, FIVE, ""]);
    expect(await deskSaves(one.match, "A", EMPTY, FIVE)).toEqual(OK);
    expect(await standing(one.match), OFF_TOOK_IT).toEqual(entered);
  });

  it("over a result it does not name: refused, and nothing is written", async () => {
    const entered = await twoAndOne(one.match);
    const answer = await stands(NONE);
    expect(answer.ok).toBe(false);
    expect(answer.error).toContain("2&1");
    expect([await standing(one.match), await cardHeld(one.match, "A")]).toEqual([entered, EMPTY]);
  });
});

/* ------------------------------------------------------------------ the gap between the card and the match */

describe("the score is stored, and the match is not worked yet", () => {
  it("what the row keeps in that moment: the result, the cards as they were, and no holes in its place yet", async () => {
    const THREE = on({ 3: 4 });
    expect(await phoneSaves("bea", one, THREE, EMPTY)).toEqual(OK);
    const entered = await twoAndOne(one.match);
    let then: { kept: string; row: Standing | null } = { kept: "", row: null };
    gap.run = async () => {
      then = { kept: await underOf(one.match), row: await standing(one.match) };
    };
    expect(await deskSaves(one.match, "A", FIVE, EMPTY)).toEqual(OK);
    expect([gap.ran, then.row], "the row holds the result itself until the match is worked").toEqual([1, entered]);
    expect(JSON.parse(then.kept || "null")).toEqual({ by: "cards", entry: entered, cards: { B: THREE }, over: null });
    const after = JSON.parse((await underOf(one.match)) || "null") as { over: unknown } | null;
    expect(after, "and then the holes written in its place").toEqual({ by: "cards", entry: entered, cards: { B: THREE }, over: (await standing(one.match)).holes });
  });

  it("the score comes off in that moment: the working-out that lands after it finds nothing to write over", async () => {
    const entered = await twoAndOne(one.match);
    let off: Said = { ok: false, error: "never pressed" };
    gap.run = async () => {
      off = await deskSaves(one.match, "A", EMPTY, FIVE, cardOf(entered));
    };
    await deskSaves(one.match, "A", FIVE, EMPTY);
    expect([gap.ran, off]).toEqual([1, OK]);
    expect(await cardHeld(one.match, "A")).toEqual(EMPTY);
    expect(await standing(one.match), BACK).toEqual(entered);
  });

  it("the other side's score lands in that moment: the result comes back with the second of them off, and not the first", async () => {
    const entered = await twoAndOne(one.match);
    let theirs: Said = { ok: false, error: "never pressed" };
    gap.run = async () => {
      theirs = await deskSaves(one.match, "B", FIVE, EMPTY, cardOf(entered));
    };
    expect(await deskSaves(one.match, "A", FIVE, EMPTY)).toEqual(OK);
    expect([gap.ran, theirs]).toEqual([1, OK]);
    expect(await holesOf(one.match), "both are in, and the hole is halved").toEqual(won(null, null, null, null, "H"));
    expect(await deskSaves(one.match, "B", EMPTY, FIVE)).toEqual(OK);
    expect(await isBlank(one.match), STILL_ON).toBe(true);
    expect(await deskSaves(one.match, "A", EMPTY, FIVE)).toEqual(OK);
    expect(await standing(one.match), BACK).toEqual(entered);
  });

  it("another result is entered in that moment: it stands, and the score taken off later leaves it", async () => {
    const entered = await twoAndOne(one.match);
    let theirs: Said = { ok: false, error: "never pressed" };
    gap.run = async () => {
      theirs = await said(() => actions.applyMatchResult(one.match, "B", "3&2", null, [cardOf(entered)]));
    };
    await deskSaves(one.match, "A", FIVE, EMPTY);
    expect([gap.ran, theirs]).toEqual([1, OK]);
    const now = await standing(one.match);
    expect(now.holes, "CONTROL: it is not 2&1").not.toBe(entered.holes);
    expect(await deskSaves(one.match, "A", EMPTY, FIVE)).toEqual(OK);
    expect(await standing(one.match), NEWER_ENTRY).toEqual(now);
  });

  it("the same result is entered again in that moment: it is the newest entry, and the score is not worked over it", async () => {
    const entered = await twoAndOne(one.match);
    let again: Said = { ok: false, error: "never pressed" };
    gap.run = async () => {
      again = await said(() => actions.applyMatchResult(one.match, "A", "2&1", null, [cardOf(entered)]));
    };
    expect((await deskSaves(one.match, "A", FIVE, EMPTY)).ok, "its own score did not go over it").toBe(false);
    expect([gap.ran, again]).toEqual([1, OK]);
    expect([await standing(one.match), await underOf(one.match)], NEWER_ENTRY).toEqual([entered, ""]);
  });

  it("the app stops there: the same card sent again finishes the match, and the score off brings the result back", async () => {
    const entered = await twoAndOne(one.match);
    gap.run = async () => {
      throw new Error("The app stopped.");
    };
    expect(await deskSaves(one.match, "A", FIVE, EMPTY)).toEqual({ ok: false, error: "The app stopped." });
    expect([gap.ran, await cardHeld(one.match, "A")], "CONTROL: the card is in").toEqual([1, FIVE]);
    expect(await standing(one.match), "CONTROL: and the result still stands").toEqual(entered);
    expect(await deskSaves(one.match, "A", FIVE, EMPTY)).toEqual(OK);
    expect(await isBlank(one.match), "the same card sent again did not finish the match").toBe(true);
    expect(await deskSaves(one.match, "A", EMPTY, FIVE)).toEqual(OK);
    expect(await standing(one.match), BACK).toEqual(entered);
  });

  it("the app stops there, and the same result is entered again: the last press wins, whatever becomes of the score", async () => {
    const entered = await twoAndOne(one.match);
    gap.run = async () => {
      throw new Error("The app stopped.");
    };
    expect(await deskSaves(one.match, "A", FIVE, EMPTY)).toEqual({ ok: false, error: "The app stopped." });
    expect([await cardHeld(one.match, "A"), (await underOf(one.match)) !== ""], "CONTROL: the card is in, and 2&1 is kept for it").toEqual([FIVE, true]);
    expect(await said(() => actions.applyMatchResult(one.match, "A", "2&1", null, [cardOf(entered)]))).toEqual(OK);
    expect([await standing(one.match), await underOf(one.match)], "2&1 was entered again, and is still kept under the score").toEqual([entered, ""]);
    expect(await deskSaves(one.match, "A", FIVE, FIVE)).toEqual(OK);
    expect(await standing(one.match), "a card sent again went over a result entered since").toEqual(entered);
    expect(await deskSaves(one.match, "A", EMPTY, FIVE)).toEqual(OK);
    expect(await standing(one.match), OFF_TOOK_IT).toEqual(entered);
  });

  it("a net round with no stroke index: refused, then the index is added and the same card finishes it", async () => {
    const course = await prisma.course.create({
      data: { organizationId: orgId, name: `${TAG} no index`, city: "", pars: JSON.stringify(new Array(18).fill(4)), yards: "", strokeIndex: JSON.stringify(new Array(18).fill(0)), source: "imported" },
    });
    const { match } = await singles({ scoringBasis: "net", courseId: course.id });
    const entered = await twoAndOne(match);
    const refused = await deskSaves(match, "A", FIVE, EMPTY);
    expect(refused.error).toContain("stroke index");
    expect([await standing(match), await cardHeld(match, "A")], "CONTROL: the card is in, the result stands").toEqual([entered, FIVE]);
    await prisma.course.update({ where: { id: course.id }, data: { strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)) } });
    expect(await deskSaves(match, "A", FIVE, FIVE)).toEqual(OK);
    expect(await isBlank(match), "the same card sent again did not finish the match").toBe(true);
    expect(await deskSaves(match, "A", EMPTY, FIVE)).toEqual(OK);
    expect(await standing(match), BACK).toEqual(entered);
  });
});

/* ------------------------------------------------------------------ a busy tournament, once the card is in */

describe("a Best Ball card is stored, and the round's handicaps cannot be fixed yet", () => {
  const WAIT_RAN_OUT = "canceling statement due to lock timeout";
  const FOUR = on({ 5: 4 });
  const asCal = () => Object.assign(session, { email: at("cal"), name: "cal", role: "player", viewRole: "player" });
  const doors: { door: string; save: (m: Pairs, card: Card, read: Card) => Promise<Said> }[] = [
    { door: "the desk's team entry", save: (m, card, read) => (desk(), said(() => actions.saveTeamScorecard(m.blues, p.cal, m.match, card, NO_PICKS, read))) },
    { door: "the player signed in, at the team entry", save: (m, card, read) => (asCal(), said(() => actions.saveTeamScorecard(m.blues, p.cal, m.match, card, NO_PICKS, read))) },
    { door: "the player signed in, on his match card", save: (m, card, read) => (asCal(), said(() => actions.keepMyMatchCard(m.match, card, read))) },
    { door: "his round code", save: (m, card, read) => phoneSaves("cal", m, card, read) },
  ];
  /** A Best Ball match where eve's 5 on the 5th is in, and nobody's handicap is fixed. */
  const begun = async (): Promise<Pairs> => {
    const m = await pairs("Best Ball");
    await prisma.teamScorecard.create({ data: { eventId, stageId: m.stage, matchId: m.match, teamId: m.whites, playerId: p.eve, strokes: JSON.stringify(FIVE) } });
    return m;
  };
  const cals = async (m: Pairs): Promise<string | undefined> =>
    (await prisma.teamScorecard.findFirst({ where: { matchId: m.match, playerId: p.cal }, select: { strokes: true } }))?.strokes;
  const fixed = (m: Pairs) => prisma.roundHandicap.count({ where: { eventId, stageId: m.stage, frozen: { not: null } } });

  it.each(doors)("$door: the save goes on, the hole is won, and the next card fixes them", async ({ save }) => {
    const m = await begun();
    turn.fault = WAIT_RAN_OUT;
    expect(await save(m, FOUR, EMPTY), "the card is in, and he was told the database's words").toEqual(OK);
    expect([turn.asked, await fixed(m)], "CONTROL: it was the freeze's wait that ran out").toEqual([1, 0]);
    expect([await cals(m), await holesOf(m.match)], "the card is in and its match was not worked").toEqual([JSON.stringify(FOUR), won(null, null, null, null, "A")]);
    turn.fault = "";
    expect(await save(m, on({ 5: 4, 6: 4 }), FOUR)).toEqual(OK);
    expect(await fixed(m), "the next card did not fix the round's handicaps").toBeGreaterThan(0);
  });

  it.each(doors)("CONTROL: $door: a fault of another kind is not let go", async ({ save }) => {
    const m = await begun();
    turn.fault = "zz another fault";
    expect(await save(m, FOUR, EMPTY)).toEqual({ ok: false, error: "zz another fault" });
    expect(turn.asked).toBe(1);
  });
});

/* ------------------------------------------------------------------ a match worked before the release */

/** The match as it is stored by the version before this one, which wrote the holes its cards made and no mark of where they came from. */
const withNoMark = (id: string) => prisma.match.update({ where: { id }, data: { resultOnly: "" } });
const FROM_THE_CARDS = "nobody entered that hole, and it stands without its scores";

describe("a match its cards made before the club marked such a match", () => {
  const [A, B] = [on({ 1: 4, 2: 5 }), on({ 1: 5, 2: 4 })];
  const A_FIRST_OFF = on({ 2: 5 });
  const toTheTenth = (strokes: number, last = 10): Card => on(Object.fromEntries(Array.from({ length: last }, (_, i) => [i + 1, strokes])));
  const played = async (a: Card, b: Card, gives: Won[]) => {
    expect(await deskSaves(one.match, "A", a, EMPTY)).toEqual(OK);
    expect(await deskSaves(one.match, "B", b, EMPTY)).toEqual(OK);
    expect(await holesOf(one.match), "CONTROL: what the two cards make").toEqual(gives);
    await withNoMark(one.match);
  };
  const theirMark = async () => isWorkedFromCards(await standing(one.match));

  it("the desk takes a score off: its hole is won by nobody, and the match says its cards made it", async () => {
    await played(A, B, won("A", "B"));
    expect(await deskSaves(one.match, "A", A_FIRST_OFF, A), FROM_THE_CARDS).toEqual(OK);
    expect(await holesOf(one.match), FROM_THE_CARDS).toEqual(won(null, "B"));
    expect([await theirMark(), await underOf(one.match)]).toEqual([true, ""]);
  });

  it("a player's round code does", async () => {
    await played(A, B, won("A", "B"));
    expect(await phoneSaves("ann", one, A_FIRST_OFF, A), FROM_THE_CARDS).toEqual(OK);
    expect(await holesOf(one.match), FROM_THE_CARDS).toEqual(won(null, "B"));
    expect([await theirMark(), await underOf(one.match)]).toEqual([true, ""]);
  });

  it("a finished match, 10&8, with the 10th taken off: 9 up with 9 to play, and not over", async () => {
    const nine = won(...new Array<Won>(9).fill("A"));
    await played(toTheTenth(4), toTheTenth(5), won(...new Array<Won>(10).fill("A")));
    expect(matchIsOver(await holesOf(one.match)), "CONTROL: it was over").toBe(true);
    expect(await deskSaves(one.match, "A", toTheTenth(4, 9), toTheTenth(4)), FROM_THE_CARDS).toEqual(OK);
    expect(await holesOf(one.match), FROM_THE_CARDS).toEqual(nine);
    expect(matchIsOver(nine)).toBe(false);
  });

  it("that match signed off, as the desk read it: the 10th is nobody's all the same", async () => {
    await played(toTheTenth(4), toTheTenth(5), won(...new Array<Won>(10).fill("A")));
    expect((await said(async () => actions.confirmMatch(one.match, await asShown(one.match)))).ok).toBe(true);
    expect(await standing(one.match), "CONTROL: signed off, with no mark").toMatchObject({ scoreStatus: "confirmed", resultOnly: "" });
    expect(await deskSaves(one.match, "A", toTheTenth(4, 9), toTheTenth(4)), FROM_THE_CARDS).toEqual(OK);
    expect(await holesOf(one.match), FROM_THE_CARDS).toEqual(won(...new Array<Won>(9).fill("A")));
  });

  /** Every kind of match, and every way a card changes. Side B has a score on one hole more, so one put on for side A decides it. */
  const kinds = [
    { kind: "singles", make: async () => ({ match: (await singles()).match, side: null }) },
    { kind: "singles in a cup", make: async () => ({ match: (await singles({ type: "Team Session" })).match, side: null }) },
    { kind: "a play-off for third", make: async () => ({ match: (await singles({ type: "Bracket Stage", thirdPlace: true }, 18, 0)).match, side: null }) },
    { kind: "sides", make: async () => { const side = await pairs("Four-Ball"); return { match: side.match, side }; } },
  ];
  const tenA = new Array<Won>(10).fill("A");
  const stages = [
    {
      stage: "not finished", a: A, b: on({ 1: 5, 2: 4, 3: 5 }), gives: won("A", "B"),
      presses: [
        { press: "a score put on", card: on({ 1: 4, 2: 5, 3: 4 }), makes: won("A", "B", "A") },
        { press: "a score changed", card: on({ 1: 6, 2: 5 }), makes: won("B", "B") },
        { press: "a score taken off", card: A_FIRST_OFF, makes: won(null, "B") },
      ],
    },
    {
      stage: "finished, 10&8", a: toTheTenth(4), b: toTheTenth(5, 11), gives: won(...tenA),
      presses: [
        { press: "a score put on", card: toTheTenth(4, 11), makes: won(...tenA, "A") },
        { press: "a score changed", card: toTheTenth(4).map((s, i) => (i === 9 ? 6 : s)), makes: won(...tenA.slice(1), "B") },
        { press: "a score taken off", card: toTheTenth(4, 9), makes: won(...tenA.slice(1)) },
      ],
    },
  ];
  const table = kinds.flatMap((k) => stages.flatMap(({ presses, ...s }) => presses.map((row) => ({ ...k, ...s, ...row }))));
  it.each(table)("$kind, $stage: $press", async ({ make, a, b, gives, card, makes }) => {
    const { match, side } = await make();
    const save = (slot: "A" | "B", now: Card, read: Card): Promise<Said> => {
      if (!side) return deskSaves(match, slot, now, read);
      desk();
      return said(() => actions.saveTeamScorecard(slot === "A" ? side.blues : side.whites, slot === "A" ? p.cal : p.eve, match, now, NO_PICKS, read));
    };
    expect([await save("A", a, EMPTY), await save("B", b, EMPTY)]).toEqual([OK, OK]);
    expect(await holesOf(match), "CONTROL: what the two cards make").toEqual(gives);
    await withNoMark(match);
    expect(await save("A", card, a), FROM_THE_CARDS).toEqual(OK);
    expect(await holesOf(match), FROM_THE_CARDS).toEqual(makes);
    expect([isWorkedFromCards(await standing(match)), await underOf(match)]).toEqual([true, ""]);
  });

  it("CONTROL: a hole tapped with no score under it is somebody's still, when a card for another hole arrives", async () => {
    expect(await phoneTaps("ann", one, won("A"), NONE)).toEqual(OK);
    const tapped = await standing(one.match);
    expect(tapped.resultOnly, "CONTROL: a tap leaves no mark").toBe("");
    desk();
    const unnamed = await said(() => actions.saveMatchScorecard(one.match, "B", FIVE, EMPTY, undefined, [NONE]));
    expect(unnamed.ok, "the desk was not shown the hole, and its card went over it").toBe(false);
    expect([await standing(one.match), await cardHeld(one.match, "B")]).toEqual([tapped, EMPTY]);
    // A player's own card may go over it, and the hole is kept as entered: it is back when the score is off.
    expect(await phoneSaves("bea", one, FIVE, EMPTY)).toEqual(OK);
    expect(await phoneSaves("bea", one, EMPTY, FIVE)).toEqual(OK);
    expect(await standing(one.match), "the hole somebody tapped was taken for one the cards made").toEqual(tapped);
  });
});

/* ------------------------------------------------------------------ how it stands when it is back */

describe("how the result stands when it is back", () => {
  it("it was signed off: it waits for approval again, with nobody's name on it", async () => {
    const entered = await twoAndOne(one.match);
    expect((await said(async () => actions.confirmMatch(one.match, await asShown(one.match)))).ok).toBe(true);
    expect((await standing(one.match)).scoreStatus, "CONTROL: signed off").toBe("confirmed");
    expect(await deskSaves(one.match, "A", FIVE, EMPTY)).toEqual(OK);
    expect(await deskSaves(one.match, "A", EMPTY, FIVE)).toEqual(OK);
    expect(await standing(one.match), BACK).toEqual(entered);
    const row = await prisma.match.findUniqueOrThrow({ where: { id: one.match }, select: { confirmedBy: true, confirmedById: true, attestedBy: true } });
    expect(row).toEqual({ confirmedBy: "", confirmedById: null, attestedBy: "[]" });
  });

  it("it was entered yesterday: it is not signed off by the clock the moment it is back", async () => {
    const entered = await twoAndOne(one.match);
    await prisma.match.update({ where: { id: one.match }, data: { scoredAt: new Date(Date.now() - 30 * 3_600_000) } });
    const read = async () => effectiveScoreStatus(await prisma.match.findUniqueOrThrow({ where: { id: one.match } }), true);
    expect(await read(), "CONTROL: left alone it confirms itself").toBe("auto-confirmed");
    expect(await deskSaves(one.match, "A", FIVE, EMPTY)).toEqual(OK);
    expect(await deskSaves(one.match, "A", EMPTY, FIVE)).toEqual(OK);
    expect(await standing(one.match), BACK).toEqual(entered);
    expect(await read(), "it came back signed off by the clock").toBe("pending");
  });

  /**
   * AN UNFINISHED MATCH IS NOBODY'S RESULT (golf ruling, 20 Dec 2026): it has no scored time, or a day later it reads signed off
   * where players approve results, and the players' next hole is refused.
   */
  describe("the time it is scored", () => {
    const scoredAt = async (id: string) => (await prisma.match.findUniqueOrThrow({ where: { id }, select: { scoredAt: true } })).scoredAt;
    const hoursPass = (id: string, hours: number) =>
      prisma.$executeRaw`UPDATE "Match" SET "scoredAt" = "scoredAt" - make_interval(hours => ${hours}::int) WHERE "id" = ${id}`;
    /** A stroke typed at the desk on this hole by mistake, and taken off. */
    const onAndOff = async (id: string, hole: number, holes = 18) => {
      const [none, five] = [on({}, holes), on({ [hole]: 5 }, holes)];
      expect(await deskSaves(id, "A", five, none)).toEqual(OK);
      expect(await isBlank(id), "CONTROL: the score went over it").toBe(true);
      expect(await deskSaves(id, "A", none, five)).toEqual(OK);
    };
    const datedSince = async (id: string, from: number) => {
      const at = (await scoredAt(id))?.getTime() ?? 0;
      return at >= from && at <= Date.now();
    };
    const offTheTenth = () =>
      JSON.stringify({ savedAt: "2026-12-10T18:00:00.000Z", startType: "shotgun", groups: [{ name: "Group 1", startHole: 10, time: "9:00 AM", half: "", playerIds: [p.ann, p.bea] }] });

    it("two holes tapped come back with none, and 25 hours later the next hole is taken", async () => {
      expect(await phoneTaps("bea", one, won("A", "B"), NONE)).toEqual(OK);
      const entered = await standing(one.match);
      expect(await scoredAt(one.match), "CONTROL: a tapped hole has no time until the match is over").toBeNull();
      await onAndOff(one.match, 3);
      expect(await standing(one.match), TWO_HOLES_BACK).toEqual(entered);
      expect(entered.scoreStatus).toBe("pending");
      expect(await scoredAt(one.match), "an unfinished match came back with a time, so the clock signs it off").toBeNull();
      await hoursPass(one.match, 25);
      expect(await phoneTaps("bea", one, won("A", "B", "A"), won("A", "B")), "the players' next hole was refused").toEqual(OK);
      expect(await holesOf(one.match)).toEqual(won("A", "B", "A"));
      // CONTROL: with a time on it, this is the refusal they met.
      await prisma.match.update({ where: { id: one.match }, data: { scoredAt: new Date() } });
      await hoursPass(one.match, 25);
      expect(await phoneTaps("bea", one, won("A", "B", "A", "B"), won("A", "B", "A"))).toEqual({ ok: false, error: SIGNED_OFF_MATCH_REFUSAL });
    });

    it("2&1 entered 30 hours ago comes back scored now", async () => {
      const entered = await twoAndOne(one.match);
      await hoursPass(one.match, 30);
      const from = Date.now();
      await onAndOff(one.match, 3);
      expect(await standing(one.match), BACK).toEqual({ ...entered, scoreStatus: "pending" });
      expect(await datedSince(one.match, from), "a result came back without the time it came back").toBe(true);
    });

    it("two holes tapped and then conceded: the concession comes back, scored now", async () => {
      expect(await phoneTaps("bea", one, won("A", "B"), NONE)).toEqual(OK);
      desk();
      expect(await said(() => actions.forfeitMatch(one.match, p.bea))).toEqual(OK);
      const entered = await standing(one.match);
      expect(entered, "CONTROL: conceded by bea, two holes played").toMatchObject({ forfeitedBy: p.bea, holes: JSON.stringify(won("A", "B")) });
      await hoursPass(one.match, 30);
      const from = Date.now();
      await onAndOff(one.match, 3);
      expect(await standing(one.match), "the concession did not come back").toEqual(entered);
      expect(await datedSince(one.match, from), "a concession is settled, and came back without a time").toBe(true);
    });

    /** Holes won by side A, in the order they were played. */
    const wonAt = (total: number, ...holes: number[]): Won[] => Array.from({ length: total }, (_, i) => (holes.includes(i + 1) ? "A" : null));
    const shapes = [
      { name: "off the 10th, two holes played", holes: 18, tenth: true, card: wonAt(18, 10, 11), over: false },
      { name: "off the 10th, nine up with nine to play", holes: 18, tenth: true, card: wonAt(18, 10, 11, 12, 13, 14, 15, 16, 17, 18), over: false },
      { name: "off the 10th, ten up with eight to play", holes: 18, tenth: true, card: wonAt(18, 10, 11, 12, 13, 14, 15, 16, 17, 18, 1), over: true },
      { name: "nine holes, two played", holes: 9, tenth: false, card: wonAt(9, 1, 2), over: false },
      { name: "nine holes, five up with four to play", holes: 9, tenth: false, card: wonAt(9, 1, 2, 3, 4, 5), over: true },
    ];
    it.each(shapes)("$name", async ({ holes, tenth, card, over }) => {
      const round = await singles(tenth ? { teeSheet: offTheTenth() } : {}, holes);
      expect(await phoneTaps("bea", round, card, NONE.slice(0, holes))).toEqual(OK);
      const entered = await standing(round.match);
      expect((await scoredAt(round.match)) !== null, "CONTROL: the tap itself dates it only where it is over").toBe(over);
      const from = Date.now();
      await onAndOff(round.match, 3, holes);
      expect(await standing(round.match), BACK).toEqual(entered);
      expect(over ? await datedSince(round.match, from) : await scoredAt(round.match)).toBe(over ? true : null);
    });

    it("a Final result off the 10th: read as it was entered, so it is over, and scored now", async () => {
      const { match } = await singles({ teeSheet: offTheTenth() });
      const entered = await twoAndOne(match);
      const from = Date.now();
      await onAndOff(match, 3);
      expect(await standing(match), BACK).toEqual(entered);
      expect(await datedSince(match, from), "its start was worked from the blank row, and 2&1 read as unfinished").toBe(true);
    });

    it("a Final result off the 10th, under a hole tapped at the desk and taken off: the same", async () => {
      const { match } = await singles({ teeSheet: offTheTenth() });
      const entered = await twoAndOne(match);
      const tap = async (holes: Won[]) => said(async () => actions.saveMatchHoles(match, holes, [await holesOf(match), cardOf(entered)]));
      const from = Date.now();
      expect(await tap(won("B"))).toEqual(OK);
      expect(await tap(NONE)).toEqual(OK);
      expect(await standing(match), BACK).toEqual(entered);
      expect(await datedSince(match, from)).toBe(true);
    });
  });

  it("it was disputed: it is disputed still", async () => {
    const entered = await twoAndOne(one.match);
    expect((await said(async () => actions.disputeMatch(one.match, await asShown(one.match)))).ok).toBe(true);
    expect(await deskSaves(one.match, "A", FIVE, EMPTY)).toEqual(OK);
    expect(await deskSaves(one.match, "A", EMPTY, FIVE)).toEqual(OK);
    expect(await standing(one.match), BACK).toEqual({ ...entered, scoreStatus: "disputed" });
  });

  it("a prize given on it is taken back once, and not again when it returns", async () => {
    const entered = await twoAndOne(one.match);
    const prize = await prisma.prize.create({ data: { eventId, category: `${TAG} best gross`, winnerId: p.ann } });
    const lines = () => prisma.auditLog.count({ where: { eventId, action: PRIZE_CONFIRM_AGAIN } });
    const before = await lines();
    try {
      expect(await deskSaves(one.match, "A", FIVE, EMPTY)).toEqual(OK);
      expect((await prisma.prize.findUniqueOrThrow({ where: { id: prize.id } })).winnerId).toBeNull();
      expect((await lines()) - before).toBe(1);
      expect(await deskSaves(one.match, "A", EMPTY, FIVE)).toEqual(OK);
      expect(await standing(one.match), BACK).toEqual(entered);
      expect((await lines()) - before, "the prize was taken back twice").toBe(1);
    } finally {
      await prisma.prize.delete({ where: { id: prize.id } });
    }
  });
});
