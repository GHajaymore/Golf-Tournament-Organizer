import "dotenv/config";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { HoleResult } from "@/lib/domain";
import { readResultOnly, type ResultOnly as Nines } from "@/lib/domain/result-only";

/**
 * A FINAL RESULT AND A CLEAR, IN THE ORDER THEY WERE PRESSED, ON REAL ROWS (24 Dec 2026; the rule is `domain/save-order.ts`).
 *
 * Each is one press on the whole match. `lost-scores-part-2.audit.test.ts` walks the holes and the cards; here are the doors it
 * does not press: an older press landing last writes nothing and is told which holes, a match written since the page last heard is
 * put to the person though it holds what it held, and a save that says no order, or none that can be read, is taken as it was
 * before there was one. And no ordinary read of a card or a match is handed what the club keeps of the presses.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-press-on-the-whole-match-in-its-order.audit.test.ts
 */
const prisma = new PrismaClient();
const MARK = "zz-whole-press";
const EMAIL = `${MARK}.desk@example.invalid`;
const session = { email: EMAIL, name: `${MARK} desk`, eventId: "", role: "admin", viewRole: "admin", userId: "", accountId: "" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => play, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));

const { applyMatchResult, clearMatch, keepMyMatchHoles, keepMyMatchResult, saveMatchHoles, saveMatchScorecard } = await import("@/app/actions/tournament");
const { savePlayMatchHoles, savePlayMatchResult } = await import("@/app/actions/play");
const { prisma: theApps } = await import("@/lib/db");

const ids = { event: "", taps: "", match: "", cards: "", cardMatch: "", nassauRound: "", nassau: "" };
/** The tapped round's length, read from the row the fixture made. */
let nine = 0;

async function scrub() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  if (orgs.length === 0) return;
  await prisma.event.deleteMany({ where: { organizationId: { in: orgs.map((o) => o.id) } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
}

beforeAll(async () => {
  await scrub();
  const org = await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${MARK} Winter Medal`, dates: "", course: "Home", city: "", address: "", regDeadline: "",
      shareToken: `${MARK}-${process.pid}-${Date.now()}`, format: "stroke", status: "live", scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code",
      customPars: JSON.stringify(new Array(18).fill(4)), customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  ids.event = session.eventId = event.id;
  await prisma.account.create({ data: { eventId: event.id, email: EMAIL, name: `${MARK} desk`, role: "admin" } });
  const taps = await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Round Robin", format: "Match Play", scoringBasis: "gross", holes: 9 } });
  ids.taps = taps.id;
  nine = taps.holes;
  ids.cards = (
    await prisma.stage.create({
      data: { eventId: event.id, position: 1, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross", scoreInput: "gross-cards", lineupPublished: true },
    })
  ).id;
  ids.nassauRound = (await prisma.stage.create({ data: { eventId: event.id, position: 2, type: "Round Robin", format: "Match Play", scoringBasis: "gross", holes: 18 } })).id;
  await prisma.sideGame.create({ data: { eventId: event.id, stageId: ids.nassauRound, kind: "nassau", buyInCents: 1000 } });
  const group = await prisma.group.create({ data: { eventId: event.id, name: `${MARK} flight`, position: 0 } });
  const player = async (who: string, seed: number) =>
    (await prisma.player.create({ data: { eventId: event.id, groupId: group.id, name: `${MARK} ${who}`, email: `${MARK}.${who.toLowerCase()}@example.invalid`, handicap: 0, seed, status: "confirmed" } })).id;
  const [ann, ben] = [await player("Ann", 1), await player("Ben", 2)];
  play = { eventId: event.id, stageId: taps.id, playerId: ann, playerName: `${MARK} Ann`, roundLabel: "Round 1" };
  const match = async (stageId: string, holes: number) =>
    (await prisma.match.create({ data: { eventId: event.id, stageId, groupId: group.id, round: 1, playerAId: ann, playerBId: ben, holes: JSON.stringify(new Array(holes).fill(null)) } })).id;
  ids.match = await match(taps.id, nine);
  ids.cardMatch = await match(ids.cards, 18);
  ids.nassau = await match(ids.nassauRound, 18);
}, 120_000);

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

/** Each row's pages are its own: a match remembers the ones it has heard. */
let row = 0;
beforeEach(() => {
  row += 1;
});
const card = (...first: HoleResult[]): HoleResult[] => first.concat(new Array<HoleResult>(nine).fill(null)).slice(0, nine);
const held = async (id = ids.match) => JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id }, select: { holes: true } })).holes) as HoleResult[];
const numberOf = async (id = ids.match) => (await prisma.match.findUniqueOrThrow({ where: { id }, select: { writeNo: true } })).writeNo;
/** The match as somebody tapped it: laid on the row, and the number it is at. */
async function given(holes: HoleResult[]): Promise<number> {
  await prisma.match.update({ where: { id: ids.match }, data: { holes: JSON.stringify(holes), resultOnly: "", under: "", forfeitedBy: "", scoreStatus: "pending" } });
  return numberOf();
}
/** One press on every hole, or a tap on one of them, from the page Ann or the desk has open. */
const whole = (press: number, seen: number, holes = nine) => ({ p: `zzpage${String(row).padStart(4, "0")}`, seen, n: new Array<number>(holes).fill(press) });
const tap = (hole: number, press: number, seen: number, holes = nine) => ({ ...whole(press, seen, holes), n: Array.from({ length: holes }, (_, i) => (i + 1 === hole ? press : null)) });
/** Somebody else gives hole 1 to Ben and back to Ann: the match holds what it held, and has been written twice. */
async function changedAndPutBack() {
  expect((await saveMatchHoles(ids.match, card("B"), undefined, card("A"))).ok, "CONTROL: changed").toBe(true);
  expect((await saveMatchHoles(ids.match, card("A"), undefined, card("B"))).ok, "CONTROL: and put back").toBe(true);
  expect(await held(), "CONTROL: it holds what it held").toEqual(card("A"));
}

const RESULTS = [
  {
    name: "the desk's Final result (applyMatchResult)",
    send: (winner: "A" | "B", margin: string, read: HoleResult[], from?: unknown) => applyMatchResult(ids.match, winner, margin, null, [read], undefined, undefined, undefined, from),
    taps: (holes: HoleResult[], read: HoleResult[], from: unknown) => saveMatchHoles(ids.match, holes, undefined, read, undefined, undefined, from),
  },
  {
    name: "a round code's Final result (savePlayMatchResult)",
    send: (winner: "A" | "B", margin: string, read: HoleResult[], from?: unknown) => savePlayMatchResult(ids.match, winner, margin, { startedFrom: [read], from }),
    taps: (holes: HoleResult[], read: HoleResult[], from: unknown) => savePlayMatchHoles(ids.match, holes, { readHoles: read, from }),
  },
];
describe.each(RESULTS)("$name", ({ send, taps }) => {
  it("line 2: the first of two results lands last: the second stands, and the answer names holes", async () => {
    const at = await given(card());
    expect((await send("B", "2&1", card(), whole(2, at))).ok, "CONTROL: the newer one is in").toBe(true);
    const stands = await held();
    const late = await send("A", "3&2", card(), whole(1, at));
    expect(late.ok, "an older press is not put to a person").toBe(true);
    expect((late.notIn ?? []).length).toBeGreaterThan(0);
    expect(await held()).toEqual(stands);
  });

  it("the same result sent again, its answer lost: taken, and nothing is named", async () => {
    const at = await given(card());
    expect((await send("B", "2&1", card(), whole(1, at))).ok).toBe(true);
    const stands = await held();
    const again = await send("B", "2&1", card(), whole(1, at));
    expect([again.ok, again.notIn ?? []]).toEqual([true, []]);
    expect(await held()).toEqual(stands);
  });

  it("line 3: a result the match holds already is a press all the same: the one before it, arriving after, is older", async () => {
    const at = await given(card());
    expect((await send("B", "2&1", card())).ok, "CONTROL: somebody else enters it first").toBe(true);
    const stands = await held();
    expect((await send("B", "2&1", card(), whole(2, at))).ok, "CONTROL: the same result, nothing to write").toBe(true);
    expect((await send("A", "3&2", card(), whole(1, at))).ok).toBe(true);
    expect(await held()).toEqual(stands);
  });

  it("line 4: a tap on its blank card, the answer to the result lost, goes over this page's own result and nobody else's", async () => {
    const at = await given(card());
    expect((await send("B", "2&1", card(), whole(1, at))).ok).toBe(true);
    const stands = await held();
    const other = { ...tap(1, 2, at), p: `zzother${String(row).padStart(4, "0")}` };
    expect((await taps(card("A"), card(), other)).ok, "CONTROL: another page, which has not seen it").toBe(false);
    expect(await held()).toEqual(stands);
    expect((await taps(card("A"), card(), tap(1, 2, at))).ok).toBe(true);
    expect(await held()).toEqual(card("A"));
  });

  it("line 6: written by somebody else since, though it holds what it held: asked, and nothing written", async () => {
    const at = await given(card("A"));
    await changedAndPutBack();
    expect((await send("B", "2&1", card("A"), whole(1, at))).ok).toBe(false);
    expect(await held()).toEqual(card("A"));
  });

  it.each([["none", undefined], ["none that can be read", { p: "zz", seen: -1, n: "all" }]])("CONTROL: the same, saying no order (%s): written, as it always was", async (_, from) => {
    await given(card("A"));
    await changedAndPutBack();
    expect((await send("B", "2&1", card("A"), from)).ok).toBe(true);
    expect(await held()).not.toEqual(card("A"));
  });
});

/**
 * THE SAME RESULT AGAIN, AND OTHER NINES ON IT BY THEN (Golf's ruling d3, 25 Dec 2026). The answer holds the nines the row has, for the
 * screen to name; the row is not written. Two people enter 3&2 to Ann: this page a halved front and her back, the desk her front and
 * a halved back. A round of eighteen with a Nassau on it, or no nines are kept (`ninesAskedFor`).
 */
describe.each([
  { name: "the desk (applyMatchResult)", send: (read: HoleResult[], nines: Nines, from?: unknown, unpressed = false) => applyMatchResult(ids.nassau, "A", "3&2", nines, [read], undefined, undefined, unpressed, from), taps: (holes: HoleResult[], read: HoleResult[], from: unknown) => saveMatchHoles(ids.nassau, holes, undefined, read, undefined, undefined, from) },
  { name: "the player app (keepMyMatchResult)", send: (read: HoleResult[], nines: Nines, from?: unknown, unpressed = false) => keepMyMatchResult(ids.nassau, "A", "3&2", nines, [read], undefined, undefined, "", unpressed, from), taps: (holes: HoleResult[], read: HoleResult[], from: unknown) => keepMyMatchHoles(ids.nassau, holes, read, undefined, undefined, from) },
  { name: "a round code (savePlayMatchResult)", send: (read: HoleResult[], nines: Nines, from?: unknown, unpressed = false) => savePlayMatchResult(ids.nassau, "A", "3&2", { startedFrom: [read], from, unpressed }, nines), taps: (holes: HoleResult[], read: HoleResult[], from: unknown) => savePlayMatchHoles(ids.nassau, holes, { readHoles: read, from }) },
])("the nines of a result sent again: $name", ({ send, taps }) => {
  const MINE: Nines = { front: "H", back: "A" };
  const THEIRS: Nines = { front: "A", back: "H" };
  const BLANK = new Array<HoleResult>(18).fill(null);
  const nines = async () => readResultOnly(await prisma.match.findUniqueOrThrow({ where: { id: ids.nassau }, select: { holes: true, resultOnly: true } }));
  beforeEach(async () => {
    play = { ...play!, stageId: ids.nassauRound };
    await prisma.match.update({ where: { id: ids.nassau }, data: { holes: JSON.stringify(BLANK), resultOnly: "", under: "", forfeitedBy: "", scoreStatus: "pending" } });
  });
  afterEach(() => {
    play = { ...play!, stageId: ids.taps };
  });
  /** Somebody else, at the desk, with the match in front of them as the club has it. */
  const theDeskEnters = async (given = THEIRS) => {
    expect((await applyMatchResult(ids.nassau, "A", "3&2", given, [await held(ids.nassau)])).ok, "CONTROL: the desk's is in").toBe(true);
    expect(await nines()).toEqual(given);
  };

  it("mine is in, then theirs, and mine arrives again: taken, no hole named, nothing written, and the answer holds theirs", async () => {
    const at = await numberOf(ids.nassau);
    const first = await send(BLANK, MINE, whole(1, at, 18));
    expect({ ok: first.ok, nines: first.nines, changed: first.changed }, "CONTROL: mine is in, and the answer holds it").toEqual({ ok: true, nines: MINE, changed: undefined });
    await theDeskEnters();
    const again = await send(BLANK, MINE, whole(1, at, 18));
    expect({ ok: again.ok, notIn: again.notIn ?? [], changed: again.changed }).toEqual({ ok: true, notIn: [], changed: { holes: await held(ids.nassau), result: true, nines: THEIRS } });
    expect(await nines()).toEqual(THEIRS);
  });

  it("CONTROL: mine is in and arrives again with nothing between: nothing else stands, and the answer holds mine", async () => {
    const at = await numberOf(ids.nassau);
    expect((await send(BLANK, MINE, whole(1, at, 18))).ok).toBe(true);
    const again = await send(BLANK, MINE, whole(1, at, 18));
    expect({ ok: again.ok, nines: again.nines, changed: again.changed }).toEqual({ ok: true, nines: MINE, changed: undefined });
  });

  it("CONTROL: the desk has entered this very result, nines and all, and mine arrives after: taken, and the answer holds them", async () => {
    const at = await numberOf(ids.nassau);
    await theDeskEnters(MINE);
    const mine = await send(BLANK, MINE, whole(1, at, 18));
    expect({ ok: mine.ok, nines: mine.nines, changed: mine.changed }).toEqual({ ok: true, nines: MINE, changed: undefined });
  });

  it("theirs is in, and a screen puts mine back by itself: not written, whatever it has heard, and the answer names theirs; pressed, mine go in", async () => {
    await theDeskEnters();
    const [result, at] = [await held(ids.nassau), await numberOf(ids.nassau)];
    for (const [press, seen] of [[1, at - 1], [2, at]]) {
      const back = await send(result, MINE, whole(press, seen, 18), true);
      expect({ ok: back.ok, changed: back.changed }).toEqual({ ok: false, changed: { holes: result, result: true, nines: THEIRS } });
      expect(await nines()).toEqual(THEIRS);
    }
    expect((await send(result, MINE, whole(3, at, 18))).ok, "CONTROL: a person's press is taken").toBe(true);
    expect(await nines()).toEqual(MINE);
  });

  /** A hole tapped over the result takes it off with the nines the desk gave it, and the screen that puts it back knows only the older ones (F1, 26 Dec 2026). */
  it("theirs is in, a hole of mine takes the result off, and mine is put back by itself: theirs go back in, and the answer names them, then and when it is sent again; pressed, mine go in", async () => {
    await theDeskEnters();
    const [result, at] = [await held(ids.nassau), await numberOf(ids.nassau)];
    const ONE = BLANK.map((was, i): HoleResult => (i === 0 ? "B" : was));
    const takesItOff = async (press: number, seen: number) => {
      expect((await taps(ONE, result, tap(1, press, seen, 18))).ok, "CONTROL: the hole is in").toBe(true);
      expect([await held(ids.nassau), await nines()], "CONTROL: the result is off, and its nines").toEqual([ONE, null]);
    };
    await takesItOff(1, at);
    const back = await send(ONE, MINE, whole(2, at, 18), true);
    expect({ ok: back.ok, nines: back.nines }).toEqual({ ok: true, nines: THEIRS });
    expect([await held(ids.nassau), await nines()], "the desk's nines were lost to a phone, and nobody pressed Save result").toEqual([result, THEIRS]);
    const again = await send(ONE, MINE, whole(2, at, 18), true);
    expect({ ok: again.ok, nines: again.changed?.nines ?? again.nines }, "its answer was lost: named at the next try").toEqual({ ok: true, nines: THEIRS });
    expect(await nines()).toEqual(THEIRS);
    await takesItOff(3, await numberOf(ids.nassau));
    expect((await send(ONE, MINE, whole(4, await numberOf(ids.nassau), 18))).ok, "CONTROL: a person's press is taken").toBe(true);
    expect([await held(ids.nassau), await nines()]).toEqual([result, MINE]);
  });

  it("the other order: theirs is in and mine arrives after: not taken, and theirs stand", async () => {
    const at = await numberOf(ids.nassau);
    await theDeskEnters();
    expect((await send(BLANK, MINE, whole(1, at, 18))).ok).toBe(false);
    expect(await nines()).toEqual(THEIRS);
  });
});

describe("a Clear", () => {
  const clear = (shown: HoleResult[], from?: unknown) => clearMatch(ids.match, undefined, [shown], "", undefined, undefined, from);

  it("line 2: arriving after a later tap of its own page, it takes nothing off", async () => {
    const at = await given(card());
    expect((await saveMatchHoles(ids.match, card("A"), undefined, card(), undefined, undefined, tap(1, 2, at))).ok, "CONTROL: the tap is in").toBe(true);
    const late = await clear(card("A"), whole(1, at));
    expect([late.ok, late.notIn]).toEqual([true, [1]]);
    expect(await held()).toEqual(card("A"));
  });

  it("line 6: written since by somebody else, though it holds what it held: refused, and nothing is taken off", async () => {
    const at = await given(card("A"));
    await changedAndPutBack();
    expect((await clear(card("A"), whole(1, at))).ok).toBe(false);
    expect(await held()).toEqual(card("A"));
  });

  it("CONTROL: the same, saying no order: cleared, as it always was", async () => {
    await given(card("A"));
    await changedAndPutBack();
    expect((await clear(card("A"))).ok).toBe(true);
    expect(await held()).toEqual(card());
  });

  it("takes the stroke cards with it: a stroke from before it is an old press, and the numbers never begin again", async () => {
    const fives = Array.from({ length: 18 }, (_, i) => (i === 0 ? 5 : null));
    const blank = new Array<number | null>(18).fill(null);
    const at = await numberOf(ids.cardMatch);
    const stroke = () => saveMatchScorecard(ids.cardMatch, "A", fives, blank, undefined, undefined, undefined, undefined, tap(1, 1, at, 18));
    expect((await stroke()).ok, "CONTROL: the stroke is in").toBe(true);
    await prisma.matchScorecard.updateMany({ where: { matchId: ids.cardMatch }, data: { writeNo: 40 } });
    const cleared = await clearMatch(ids.cardMatch, undefined, [await held(ids.cardMatch)], "", { A: [fives], B: [] }, undefined, whole(2, await numberOf(ids.cardMatch), 18));
    expect(cleared.ok, "CONTROL: the club ran the Clear").toBe(true);
    expect(await prisma.matchScorecard.count({ where: { matchId: ids.cardMatch } }), "CONTROL: the card went with it").toBe(0);
    expect(await numberOf(ids.cardMatch), "above every number a card of it has had").toBeGreaterThan(40);
    const late = await stroke();
    expect([late.ok, (late as { notIn?: number[] }).notIn]).toEqual([true, [1]]);
    const now = await prisma.matchScorecard.findFirst({ where: { matchId: ids.cardMatch }, select: { strokes: true } });
    expect(now, "the stroke from before the Clear came back, or a blank card was made for it").toBeNull();
    const next = await saveMatchScorecard(ids.cardMatch, "A", fives, blank, undefined, undefined, undefined, undefined, tap(1, 3, 40, 18));
    expect(next.ok, "a stroke after the Clear is the next press").toBe(true);
    expect((await prisma.matchScorecard.findFirstOrThrow({ where: { matchId: ids.cardMatch }, select: { writeNo: true } })).writeNo).toBeGreaterThan(41);
  });
});

describe("a Clear of a match kept on stroke cards", () => {
  it("line 2: a later stroke of its own page is on a card it would take away: the card stays", async () => {
    await prisma.matchScorecard.deleteMany({ where: { matchId: ids.cardMatch } });
    const four = Array.from({ length: 18 }, (_, i) => (i === 0 ? 4 : null));
    const at = await numberOf(ids.cardMatch);
    const stroke = await saveMatchScorecard(ids.cardMatch, "A", four, new Array<number | null>(18).fill(null), undefined, undefined, undefined, undefined, tap(1, 2, at, 18));
    expect(stroke.ok, "CONTROL: the stroke is in").toBe(true);
    const late = await clearMatch(ids.cardMatch, undefined, [await held(ids.cardMatch)], "", { A: [four], B: [] }, undefined, whole(1, at, 18));
    expect(late.ok).toBe(true);
    const card = await prisma.matchScorecard.findFirst({ where: { matchId: ids.cardMatch }, select: { strokes: true } });
    expect(card === null ? null : JSON.parse(card.strokes)).toEqual(four);
  });

  // Pressed before the club had answered the page's own score: the match had moved since the number it knew (25 Dec 2026).
  it.each([["and nobody else's is there: cleared", false], ["CONTROL: and somebody else has scored the hole on the other card: asked, and both cards stand", true]])(
    "this page's own stroke moved the match since it last heard, %s",
    async (_, another) => {
      await prisma.matchScorecard.deleteMany({ where: { matchId: ids.cardMatch } });
      await prisma.match.update({ where: { id: ids.cardMatch }, data: { holes: JSON.stringify(new Array(18).fill(null)), sends: "", scoreStatus: "pending" } });
      const blank = new Array<number | null>(18).fill(null);
      const first = (n: number) => blank.map((_none, i) => (i === 0 ? n : null));
      const at = await numberOf(ids.cardMatch);
      expect((await saveMatchScorecard(ids.cardMatch, "A", first(6), blank, undefined, undefined, undefined, undefined, tap(1, 1, at, 18))).ok, "CONTROL: its own 6 is in").toBe(true);
      const other = { ...tap(1, 1, at, 18), p: `zzother${String(row).padStart(4, "0")}` };
      if (another) expect((await saveMatchScorecard(ids.cardMatch, "B", first(5), blank, undefined, undefined, undefined, undefined, other)).ok, "CONTROL: the other's 5 is in").toBe(true);
      expect(await numberOf(ids.cardMatch), "CONTROL: the match has moved since the page last heard").toBeGreaterThan(at);
      const cleared = await clearMatch(ids.cardMatch, undefined, [await held(ids.cardMatch)], "", { A: [first(6)], B: another ? [first(5)] : [] }, undefined, whole(2, at, 18));
      expect(cleared.ok).toBe(!another);
      expect(await prisma.matchScorecard.count({ where: { matchId: ids.cardMatch } })).toBe(another ? 2 : 0);
    },
  );
});

describe("what the club keeps of the presses stays at the club", () => {
  it("an ordinary read of the app's client is not handed it, and one that names it is", async () => {
    const at = await given(card());
    await saveMatchHoles(ids.match, card("A"), undefined, card(), undefined, undefined, tap(1, 1, at));
    const plain = await theApps.match.findFirstOrThrow({ where: { id: ids.match } });
    expect([Object.keys(plain).includes("holes"), Object.keys(plain).includes("sends")]).toEqual([true, false]);
    const inside = await theApps.stage.findFirstOrThrow({ where: { id: ids.taps }, include: { matches: true } });
    expect([inside.matches.length, inside.matches.some((m) => Object.keys(m).includes("sends"))], "nor one inside another row").toEqual([1, false]);
    const named = await theApps.match.findFirstOrThrow({ where: { id: ids.match }, select: { sends: true } });
    expect(named.sends).not.toBe("");
    expect((await theApps.match.findFirstOrThrow({ where: { id: ids.match }, omit: { sends: false } })).sends).toBe(named.sends);
  });
});
