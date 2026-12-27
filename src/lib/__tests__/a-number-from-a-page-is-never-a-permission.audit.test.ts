import "dotenv/config";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { HoleResult } from "@/lib/domain";
import { concessionUnder, keptUnder, withConcession } from "@/lib/domain/entry-under";
import { marginToHoles } from "@/lib/domain/match";
import { NO_NINES, readResultOnly, resultOnlyColumn } from "@/lib/domain/result-only";
import type { SaveFrom } from "@/lib/domain/save-order";

/**
 * WHAT A PAGE SAYS IT HAD SEEN CAN ONLY MAKE THE CLUB ASK, ON REAL ROWS (27 Dec 2026).
 *
 * A save says which number of the card its page had in front of it, and which card it had read. Both come from the phone, so neither may open a door:
 * a match that is signed off, conceded or entered as a result stands whatever number is named, a number the card has never had buys nothing, an
 * older card named as read makes the club ask, and nobody outside a group or a match is told a figure or a number of it.
 *
 * The last part is the desk's. A Final result with holes tapped over it is kept beneath them, and comes back when they are all taken off. The club
 * knows it by the card each save names, so a save that says what the desk had seen of one hole must still name that result as it is.
 *
 * Expectations are the rulings' ("the last score entered stands"; a result, a concession and a sign-off are the committee's to change), never read
 * off the code. Invented names, all marked, `@example.invalid`, removed in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-number-from-a-page-is-never-a-permission.audit.test.ts
 */
const prisma = new PrismaClient();
const MARK = "zz-number-no-permission";
const address = (who: string) => `${MARK}.${who.toLowerCase()}@example.invalid`;

type SignedIn = { email: string; name: string; eventId: string; role: string; viewRole: string; userId: string; accountId: string };
const jar = vi.hoisted(() => new Map<string, string>());
let signedIn: SignedIn | null = null;
let code: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => ({ get: () => null }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/auth", async (original) => ({ ...(await original<typeof import("@/lib/auth")>()), getSession: async () => signedIn, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => code, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));

const { keepMyMatchCard, keepMyMatchHoles, saveMatchHoles, saveMatchScorecard, saveScorecard, saveTeamScorecard } = await import("@/app/actions/tournament");
const { savePlayCard, savePlayMatchCard, savePlayMatchHoles } = await import("@/app/actions/play");
const { ensurePass } = await import("@/lib/services/player-link");
const { setGuestCookie } = await import("@/lib/guest-auth");

type Cell = number | HoleResult;
type Card = Cell[];
const blank = (holes: number): null[] => new Array<null>(holes).fill(null);
const ids = { event: "", stroke: "", grouped: "", taps: "", match: "", cards: "", cardMatch: "", sides: "", sideMatch: "", annsSide: "", ann: "", ben: "", eve: "", gil: "" };

async function scrub() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  if (orgs.length === 0) return;
  await prisma.event.deleteMany({ where: { organizationId: { in: orgs.map((o) => o.id) } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
}

beforeAll(async () => {
  await scrub();
  const org = await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club", timeZone: "UTC" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${MARK} Winter Medal`, dates: "", course: "Home", city: "", address: "", regDeadline: "",
      shareToken: `${MARK}-${process.pid}-${Date.now()}`, format: "stroke", status: "live", scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "both",
      customPars: JSON.stringify(new Array(18).fill(4)), customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  ids.event = event.id;
  await prisma.account.create({ data: { eventId: event.id, email: address("desk"), name: `${MARK} desk`, role: "admin" } });
  const group = await prisma.group.create({ data: { eventId: event.id, name: `${MARK} flight`, position: 0 } });
  const player = async (who: string, seed: number, guest = false) => {
    const { id } = await prisma.player.create({
      data: { eventId: event.id, ...(guest ? {} : { groupId: group.id }), name: `${MARK} ${who}`, email: guest ? "" : address(who), standing: guest ? "guest" : "", handicap: 0, seed, status: "confirmed" },
    });
    if (!guest) await prisma.account.create({ data: { eventId: event.id, email: address(who), name: `${MARK} ${who}`, role: "player" } });
    return id;
  };
  ids.ann = await player("Ann", 1);
  ids.ben = await player("Ben", 2);
  ids.eve = await player("Eve", 3);
  ids.gil = await player("Gil", 4, true);
  const [cal, dee] = [await player("Cal", 5), await player("Dee", 6)];
  // Ann and Ben off the first tee together; Eve, who is in none of their matches, and Gil, a guest with a link, in the group behind.
  const teeSheet = JSON.stringify({
    savedAt: new Date().toISOString(),
    startType: "tee",
    groups: [
      { name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: [ids.ann, ids.ben] },
      { name: "Group 2", startHole: 1, time: "8:10 AM", playerIds: [ids.eve, ids.gil] },
    ],
  });
  const strokeRound = { eventId: event.id, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", teeSheet, teeSheetPublished: true };
  ids.stroke = (await prisma.stage.create({ data: { ...strokeRound, position: 0 } })).id;
  ids.grouped = (await prisma.stage.create({ data: { ...strokeRound, position: 1, scoreKeeping: "group" } })).id;
  ids.taps = (await prisma.stage.create({ data: { eventId: event.id, position: 2, type: "Round Robin", format: "Match Play", scoringBasis: "gross", holes: 9 } })).id;
  ids.cards = (
    await prisma.stage.create({
      data: { eventId: event.id, position: 3, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross", scoreInput: "gross-cards", lineupPublished: true },
    })
  ).id;
  const match = async (stageId: string, holes: number) =>
    (await prisma.match.create({ data: { eventId: event.id, stageId, groupId: group.id, round: 1, playerAId: ids.ann, playerBId: ids.ben, holes: JSON.stringify(blank(holes)) } })).id;
  ids.match = await match(ids.taps, 9);
  ids.cardMatch = await match(ids.cards, 18);
  // A four-ball, each partner's own ball on a card.
  ids.sides = (
    await prisma.stage.create({
      data: { eventId: event.id, position: 4, type: "Team Session", format: "Four-Ball", holes: 18, scoringBasis: "gross", matchKeptBy: "cards", lineupPublished: true },
    })
  ).id;
  const carrier = await prisma.group.create({ data: { eventId: event.id, name: "Four-Ball", position: 1, stageId: ids.sides, isCarrier: true } });
  const side = async (name: string, members: string[]) =>
    (
      await prisma.team.create({
        data: { eventId: event.id, stageId: ids.sides, name: `${MARK} ${name}`, clubGroupId: group.id, members: { create: members.map((playerId, position) => ({ playerId, position })) } },
      })
    ).id;
  ids.annsSide = await side("blues", [ids.ann, cal]);
  const whites = await side("whites", [ids.ben, dee]);
  ids.sideMatch = (
    await prisma.match.create({
      data: { eventId: event.id, stageId: ids.sides, groupId: carrier.id, round: 1, playerAId: "", playerBId: "", teamAId: ids.annsSide, teamBId: whites, holes: JSON.stringify(blank(18)) },
    })
  ).id;
  const link = await ensurePass(event.id, ids.gil, `${MARK} desk`);
  if (!link.ok) throw new Error("CONTROL: the guest has a link");
}, 120_000);

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

const asDesk = () => {
  signedIn = { email: address("desk"), name: `${MARK} desk`, eventId: ids.event, role: "admin", viewRole: "admin", userId: "", accountId: "" };
};
const as = (who: "Ann" | "Eve") => {
  signedIn = { email: address(who), name: `${MARK} ${who}`, eventId: ids.event, role: "player", viewRole: "player", userId: "", accountId: "" };
};
/** This phone opened the round's code as that player. */
const byCode = (who: "Ann" | "Eve", stageId: string) => {
  code = { eventId: ids.event, stageId, playerId: who === "Ann" ? ids.ann : ids.eve, playerName: `${MARK} ${who}`, roundLabel: "Round 1" };
};
/** This phone opened Gil's own player link, and nobody is signed in. */
const byGilsLink = async () => {
  signedIn = null;
  const pass = await prisma.playerPass.findUniqueOrThrow({ where: { playerId: ids.gil }, select: { id: true, version: true } });
  await setGuestCookie(pass.id, pass.version);
};
beforeEach(asDesk);
afterEach(() => {
  code = null;
  jar.clear();
});

/** These on the first holes, and nothing after. */
const first = (holes: number, ...cells: Card): Card => blank(holes).map((none, i) => cells[i] ?? none);
const inJson = (card: Card) => JSON.stringify(card);
let rows = 0;
beforeEach(() => {
  rows += 1;
});
/** What one page says of its presses, by hole number. Each row has pages of its own, for a card remembers the ones it has heard. */
const says = (holes: number, seen: number, presses: Record<number, number>, page = "page"): SaveFrom => ({
  p: `zz${page}${String(rows).padStart(6, "0")}`,
  seen,
  n: Array.from({ length: holes }, (_, i) => presses[i + 1] ?? null),
});
/** What came back, as the text of it: a door may answer, or throw its refusal in words. */
interface Told {
  ok: boolean;
  text: string;
  /** The holes it names as somebody else's since, by number. */
  disputed: number[];
}
async function told(save: Promise<unknown>): Promise<Told> {
  try {
    const answer = (await save) as { ok?: boolean; disputed?: number[] };
    return { ok: answer.ok === true, text: JSON.stringify(answer), disputed: answer.disputed ?? [] };
  } catch (e) {
    return { ok: false, text: e instanceof Error ? e.message : String(e), disputed: [] };
  }
}

/** One thing a phone keeps, at the club: laid out as a row, with who else writes it and how Ann's phone does, by the round's code. */
interface Kept {
  name: string;
  holes: number;
  /** What was there, what somebody else gives a hole, and what Ann gives it. */
  was: Cell;
  theirs: Cell;
  hers: Cell;
  lays: (card: Card) => Promise<void>;
  /** The row and every row it is worked from, whole: no column of it may move. */
  row: () => Promise<unknown>;
  held: () => Promise<Card>;
  writeNo: () => Promise<number>;
  /** Written straight into the row, with no number of its own: a results file, or a hand in the database. */
  file: (card: Card) => Promise<unknown>;
  /** Somebody else's press, from another screen. */
  other: (card: Card, read: Card) => Promise<unknown>;
  ann: (card: Card, read: Card, from: SaveFrom) => Promise<unknown>;
}
const strokeKey = () => ({ stageId_playerId: { stageId: ids.stroke, playerId: ids.ann } });
const OWN_CARD: Kept = {
  name: "her own stroke card",
  holes: 18,
  was: 4, theirs: 6, hers: 5,
  lays: async (card) => {
    await prisma.scorecard.deleteMany({ where: { stageId: ids.stroke, playerId: ids.ann } });
    await prisma.scorecard.create({ data: { eventId: ids.event, stageId: ids.stroke, playerId: ids.ann, strokes: inJson(card), status: "entered" } });
  },
  row: () => prisma.scorecard.findUniqueOrThrow({ where: strokeKey() }),
  held: async () => JSON.parse((await prisma.scorecard.findUniqueOrThrow({ where: strokeKey() })).strokes) as Card,
  writeNo: async () => (await prisma.scorecard.findUniqueOrThrow({ where: strokeKey(), select: { writeNo: true } })).writeNo,
  file: (card) => prisma.scorecard.update({ where: strokeKey(), data: { strokes: inJson(card) } }),
  other: (card, read) => saveScorecard(ids.stroke, ids.ann, card as (number | null)[], undefined, read as (number | null)[]),
  ann: (card, read, from) => {
    byCode("Ann", ids.stroke);
    return savePlayCard(card as (number | null)[], { read: read as (number | null)[], from });
  },
};
const OPEN_MATCH = { resultOnly: "", under: "", forfeitedBy: "", absentSide: "", scoreStatus: "pending", scoredAt: null, sends: "" };
const TAPPED: Kept = {
  name: "a match kept by who won each hole",
  holes: 9,
  was: "H", theirs: "B", hers: "A",
  lays: async (card) => void (await prisma.match.update({ where: { id: ids.match }, data: { ...OPEN_MATCH, holes: inJson(card) } })),
  row: () => prisma.match.findUniqueOrThrow({ where: { id: ids.match } }),
  held: async () => JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: ids.match } })).holes) as Card,
  writeNo: async () => (await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { writeNo: true } })).writeNo,
  file: (card) => prisma.match.update({ where: { id: ids.match }, data: { holes: inJson(card) } }),
  other: (card, read) => saveMatchHoles(ids.match, card as HoleResult[], undefined, read as HoleResult[]),
  ann: (card, read, from) => {
    byCode("Ann", ids.taps);
    return savePlayMatchHoles(ids.match, card as HoleResult[], { readHoles: read as HoleResult[], from });
  },
};
const matchCardKey = () => ({ matchId_slot: { matchId: ids.cardMatch, slot: "A" } });
const MATCH_CARD: Kept = {
  name: "her own card in a match",
  holes: 18,
  was: 4, theirs: 6, hers: 5,
  lays: async (card) => {
    await prisma.matchScorecard.deleteMany({ where: { matchId: ids.cardMatch } });
    await prisma.match.update({ where: { id: ids.cardMatch }, data: { ...OPEN_MATCH, holes: inJson(blank(18)) } });
    await prisma.matchScorecard.create({ data: { eventId: ids.event, matchId: ids.cardMatch, slot: "A", strokes: inJson(card) } });
  },
  row: async () => [await prisma.match.findUniqueOrThrow({ where: { id: ids.cardMatch } }), await prisma.matchScorecard.findMany({ where: { matchId: ids.cardMatch }, orderBy: { slot: "asc" } })],
  held: async () => JSON.parse((await prisma.matchScorecard.findUniqueOrThrow({ where: matchCardKey() })).strokes) as Card,
  writeNo: async () => (await prisma.matchScorecard.findUniqueOrThrow({ where: matchCardKey(), select: { writeNo: true } })).writeNo,
  file: (card) => prisma.matchScorecard.update({ where: matchCardKey(), data: { strokes: inJson(card) } }),
  other: (card, read) => saveMatchScorecard(ids.cardMatch, "A", card as (number | null)[], read as (number | null)[]),
  ann: (card, read, from) => {
    byCode("Ann", ids.cards);
    return savePlayMatchCard(ids.cardMatch, card as (number | null)[], { read: read as (number | null)[], from });
  },
};
const sideWhere = () => ({ matchId: ids.sideMatch, playerId: ids.ann });
/** Score entry's, and there is no phone of hers here: `ann` is the desk's own page. */
const SIDE_CARD: Kept = {
  name: "a side's card at Score entry",
  holes: 18,
  was: 4, theirs: 6, hers: 5,
  lays: async (card) => {
    await prisma.teamScorecard.deleteMany({ where: { matchId: ids.sideMatch } });
    await prisma.teamScorecard.create({ data: { eventId: ids.event, stageId: ids.sides, matchId: ids.sideMatch, teamId: ids.annsSide, playerId: ids.ann, strokes: inJson(card), pickedUp: "[]" } });
  },
  row: () => prisma.teamScorecard.findFirstOrThrow({ where: sideWhere() }),
  held: async () => JSON.parse((await prisma.teamScorecard.findFirstOrThrow({ where: sideWhere() })).strokes) as Card,
  writeNo: async () => (await prisma.teamScorecard.findFirstOrThrow({ where: sideWhere(), select: { writeNo: true } })).writeNo,
  file: (card) => prisma.teamScorecard.updateMany({ where: sideWhere(), data: { strokes: inJson(card) } }),
  other: (card, read) => saveTeamScorecard(ids.annsSide, ids.ann, ids.sideMatch, card as (number | null)[], undefined, read as (number | null)[]),
  ann: (card, read, from) => saveTeamScorecard(ids.annsSide, ids.ann, ids.sideMatch, card as (number | null)[], undefined, read as (number | null)[], undefined, from),
};

/** Holes 1 and 2 as they were, and the same with hole 2 changed. */
const two = (k: Kept, second: Cell): Card => first(k.holes, k.was, second);
/** Ann gives hole 2 hers, from the card as the club has it, with the club's own number: the best order there is. */
const withTheBestOrder = async (k: Kept): Promise<Told> => {
  const club = await k.held();
  return told(k.ann(club.map((v, i) => (i === 1 ? k.hers : v)), club, says(k.holes, await k.writeNo(), { 2: 1 })));
};

describe("row 1: what the committee has settled stands, however good the order of the save", () => {
  it.each([OWN_CARD, TAPPED, MATCH_CARD])("CONTROL: $name, open: the same save goes in", async (k) => {
    await k.lays(two(k, k.was));
    expect((await withTheBestOrder(k)).ok).toBe(true);
    expect(await k.held()).toEqual(two(k, k.hers));
  });

  it.each([OWN_CARD, TAPPED, MATCH_CARD])("the tournament is completed, $name: refused in words, and no column moves", async (k) => {
    await k.lays(two(k, k.was));
    const before = await k.row();
    await prisma.event.update({ where: { id: ids.event }, data: { status: "completed", completedAt: new Date() } });
    try {
      const answer = await withTheBestOrder(k);
      expect([answer.ok, answer.text.length > 0]).toEqual([false, true]);
      expect(await k.row()).toEqual(before);
    } finally {
      await prisma.event.update({ where: { id: ids.event }, data: { status: "live", completedAt: null } });
    }
  });

  const matchOf = (k: Kept) => (k === TAPPED ? ids.match : ids.cardMatch);
  it.each([TAPPED, MATCH_CARD])("the match is signed off, $name: refused in words, and no column moves", async (k) => {
    await k.lays(two(k, k.was));
    const over = marginToHoles("A", "3&2", k.holes);
    await prisma.match.update({ where: { id: matchOf(k) }, data: { ...(k === TAPPED ? { holes: inJson(over) } : {}), scoreStatus: "confirmed", confirmedBy: `${MARK} desk`, scoredAt: new Date() } });
    const before = await k.row();
    const answer = await withTheBestOrder(k);
    expect([answer.ok, answer.text.length > 0]).toEqual([false, true]);
    expect(await k.row()).toEqual(before);
  });

  // A concession ends the match (Rule 3.2b(1)). A hole may still be kept on the card; nothing on a phone takes the concession back.
  it.each([TAPPED, MATCH_CARD])("the match is conceded, $name: the concession stands, and Ben still conceded it", async (k) => {
    await k.lays(two(k, k.was));
    await prisma.match.update({ where: { id: matchOf(k) }, data: { forfeitedBy: ids.ben, scoredAt: new Date() } });
    await withTheBestOrder(k);
    const { forfeitedBy, absentSide } = await prisma.match.findUniqueOrThrow({ where: { id: matchOf(k) } });
    expect({ forfeitedBy, absentSide }).toEqual({ forfeitedBy: ids.ben, absentSide: "" });
  });

  /**
   * A FINAL RESULT. On stroke cards nothing the phone says goes over it. Where holes are tapped, a phone that had READ the result may start the match
   * again from a blank card, as it always might; so there the number is said by a phone that had not, and the number alone buys nothing.
   */
  it.each([TAPPED, MATCH_CARD])("the match is entered as a Final result, $name: refused in words, and no column moves", async (k) => {
    const result = marginToHoles("A", "3&2", k.holes);
    await k.lays(two(k, k.was));
    await prisma.match.update({ where: { id: matchOf(k) }, data: { holes: inJson(result), resultOnly: resultOnlyColumn(result, NO_NINES), scoredAt: new Date() } });
    const before = await k.row();
    const answer = k === MATCH_CARD ? await withTheBestOrder(k) : await told(k.ann(first(k.holes, null, k.hers), blank(k.holes), says(k.holes, await k.writeNo(), { 2: 1 })));
    expect([answer.ok, answer.text.length > 0]).toEqual([false, true]);
    expect(await k.row()).toEqual(before);
  });
});

describe("row 2: a number the card has never had", () => {
  const theirsIsIn = async (k: Kept) => {
    await k.lays(two(k, null));
    expect((await told(k.other(two(k, k.theirs), two(k, null)))).ok, "CONTROL: somebody else's is in").toBe(true);
    expect(await k.held()).toEqual(two(k, k.theirs));
  };
  const annGoesOverIt = async (k: Kept, past: number) => told(k.ann(two(k, k.hers), two(k, k.theirs), says(k.holes, (await k.writeNo()) + past, { 2: 1 })));

  it.each([OWN_CARD, TAPPED, MATCH_CARD])("$name: one above the card's own, over somebody else's figure: refused, and nothing is written", async (k) => {
    await theirsIsIn(k);
    const before = await k.row();
    expect((await annGoesOverIt(k, 1)).ok).toBe(false);
    expect(await k.row()).toEqual(before);
  });

  it.each([OWN_CARD, TAPPED, MATCH_CARD])("CONTROL: $name: the card's own number goes in", async (k) => {
    await theirsIsIn(k);
    expect((await annGoesOverIt(k, 0)).ok).toBe(true);
    expect(await k.held()).toEqual(two(k, k.hers));
  });
});

describe("row 3: somebody who is in neither the group nor the match", () => {
  /** Nothing of the card, and no number of it. The words may name no hole either. */
  const nothingOfIt = (answer: Told) => {
    expect(answer.ok).toBe(false);
    expect(answer.text.length, "CONTROL: it is said in words").toBeGreaterThan(0);
    expect(answer.text).not.toMatch(/"(?:card|cells|theirs|stored|strokes|holes|replaced|match|conflict|writeNo|disputed|notIn|revision|now)"/);
    expect(answer.text).not.toMatch(/\bhole \d/i);
  };
  const order = (k: Kept, seen: number) => says(k.holes, seen, { 2: 1 });
  const strokes = (card: Card) => card as (number | null)[];
  /** Ben's stroke card, for nobody here may keep it: the one she would write is not hers. */
  const bensCard = async () => {
    await prisma.scorecard.deleteMany({ where: { stageId: ids.stroke, playerId: ids.ben } });
    return prisma.scorecard.create({ data: { eventId: ids.event, stageId: ids.stroke, playerId: ids.ben, strokes: inJson(two(OWN_CARD, OWN_CARD.was)), status: "entered" } });
  };
  /** Every door an outsider may knock at, each with the club's own number and card. */
  const signedInDoors = {
    tapped: (seen: number) => keepMyMatchHoles(ids.match, two(TAPPED, "A") as HoleResult[], two(TAPPED, "H") as HoleResult[], undefined, undefined, order(TAPPED, seen)),
    matchCard: (seen: number) => keepMyMatchCard(ids.cardMatch, strokes(two(MATCH_CARD, 5)), strokes(two(MATCH_CARD, 4)), undefined, undefined, order(MATCH_CARD, seen)),
    stroke: (seen: number) => saveScorecard(ids.stroke, ids.ben, strokes(two(OWN_CARD, 5)), undefined, strokes(two(OWN_CARD, 4)), { from: order(OWN_CARD, seen) }),
  };
  const codeDoors = {
    tapped: (seen: number) => (byCode("Eve", ids.taps), savePlayMatchHoles(ids.match, two(TAPPED, "A") as HoleResult[], { readHoles: two(TAPPED, "H") as HoleResult[], from: order(TAPPED, seen) })),
    matchCard: (seen: number) => (byCode("Eve", ids.cards), savePlayMatchCard(ids.cardMatch, strokes(two(MATCH_CARD, 5)), { read: strokes(two(MATCH_CARD, 4)), from: order(MATCH_CARD, seen) })),
    stroke: (seen: number) => (byCode("Eve", ids.stroke), savePlayCard(strokes(two(OWN_CARD, 5)), { playerId: ids.ben, read: strokes(two(OWN_CARD, 4)), from: order(OWN_CARD, seen) })),
  };
  const WHO = [
    { who: "by the round's code", comes: async () => undefined, doors: codeDoors },
    { who: "signed in", comes: async () => as("Eve"), doors: signedInDoors },
    { who: "by a guest's own link", comes: byGilsLink, doors: signedInDoors },
  ];

  it.each(WHO)("$who, at a match by its holes: refused, told nothing of it, and nothing moves", async ({ comes, doors }) => {
    await TAPPED.lays(two(TAPPED, "H"));
    const before = await TAPPED.row();
    const seen = await TAPPED.writeNo();
    await comes();
    nothingOfIt(await told(doors.tapped(seen)));
    expect(await TAPPED.row()).toEqual(before);
  });

  it.each(WHO)("$who, at a card in a match: refused, told nothing of it, and nothing moves", async ({ comes, doors }) => {
    await MATCH_CARD.lays(two(MATCH_CARD, 4));
    const before = await MATCH_CARD.row();
    const seen = await MATCH_CARD.writeNo();
    await comes();
    nothingOfIt(await told(doors.matchCard(seen)));
    expect(await MATCH_CARD.row()).toEqual(before);
  });

  it.each(WHO)("$who, at a stroke card of another group: refused, told nothing of it, and nothing moves", async ({ comes, doors }) => {
    const before = await bensCard();
    await comes();
    nothingOfIt(await told(doors.stroke(before.writeNo)));
    expect(await prisma.scorecard.findUniqueOrThrow({ where: { id: before.id } })).toEqual(before);
  });

  it("CONTROL: the guest's link is a good one: it keeps his own card", async () => {
    await prisma.scorecard.deleteMany({ where: { stageId: ids.stroke, playerId: ids.gil } });
    await byGilsLink();
    expect((await told(saveScorecard(ids.stroke, ids.gil, strokes(two(OWN_CARD, 5)), undefined, strokes(blank(18))))).ok).toBe(true);
  });

  it("CONTROL: Ann, who is in the match, is told the number and the holes at the same door", async () => {
    await TAPPED.lays(two(TAPPED, "H"));
    const answer = await withTheBestOrder(TAPPED);
    expect(answer.ok).toBe(true);
    expect(answer.text).toMatch(/"writeNo"/);
    expect(answer.text).toMatch(/"holes"/);
  });
});

describe("row 4: whoever keeps a partner's card is asked about a hole, and told that card's figures only", () => {
  const read = first(18, 4) as (number | null)[];
  const theirs = first(18, 4, 6) as (number | null)[];
  const hers = first(18, 4, 5) as (number | null)[];
  const benHas = async (stageId: string) => {
    await prisma.scorecard.deleteMany({ where: { stageId, playerId: ids.ben } });
    await prisma.scorecard.create({ data: { eventId: ids.event, stageId, playerId: ids.ben, strokes: inJson(read), status: "entered" } });
    const seen = (await prisma.scorecard.findUniqueOrThrow({ where: { stageId_playerId: { stageId, playerId: ids.ben } } })).writeNo;
    asDesk();
    expect((await told(saveScorecard(stageId, ids.ben, theirs, undefined, read))).ok, "CONTROL: the desk gives Ben a 6").toBe(true);
    return seen;
  };
  /** Every name and address in this file begins with the mark, so one of them anywhere in the answer is found. */
  const figuresOnly = async (answer: Told, stageId: string) => {
    expect([answer.ok, answer.disputed]).toEqual([false, [2]]);
    expect(answer.text, "CONTROL: the card's figures are in it").toContain(JSON.stringify(theirs));
    expect(answer.text, "a name or an address").not.toContain(MARK);
    expect(answer.text, "an address").not.toContain("@");
    expect(answer.text, "what the club keeps of who pressed what").not.toMatch(/"(?:sends|enteredBy|enteredById|by|changedBy|email|playerId)"/);
    const row = await prisma.scorecard.findUniqueOrThrow({ where: { stageId_playerId: { stageId, playerId: ids.ben } } });
    expect(JSON.parse(row.strokes)).toEqual(theirs);
  };

  it("a marker who is signed in", async () => {
    const seen = await benHas(ids.stroke);
    as("Ann");
    await figuresOnly(await told(saveScorecard(ids.stroke, ids.ben, hers, undefined, read, { from: says(18, seen, { 2: 1 }) })), ids.stroke);
  });

  it("the group's scorer, by the round's code", async () => {
    byCode("Ann", ids.grouped);
    const claims = (await savePlayCard(read)) as { ok: boolean; epoch?: number };
    expect(claims.ok, "CONTROL: her phone keeps the group's card").toBe(true);
    const seen = await benHas(ids.grouped);
    await figuresOnly(await told(savePlayCard(hers, { playerId: ids.ben, epoch: claims.epoch, read, from: says(18, seen, { 2: 1 }) })), ids.grouped);
  });
});

describe("row 5: an older card named as read, over a figure that came with no number of its own", () => {
  const aFilePutTheirs = async (k: Kept) => {
    await k.lays(two(k, null));
    await k.file(two(k, k.theirs));
  };
  const goesOver = async (k: Kept, read: Card) => told(k.ann(two(k, k.hers), read, says(k.holes, await k.writeNo(), { 2: 1 })));

  it.each([OWN_CARD, SIDE_CARD, TAPPED])("$name: the hole is named, and nothing is written", async (k) => {
    await aFilePutTheirs(k);
    const before = await k.row();
    const answer = await goesOver(k, two(k, null));
    expect([answer.ok, answer.disputed]).toEqual([false, [2]]);
    expect(await k.row()).toEqual(before);
  });

  it.each([OWN_CARD, SIDE_CARD, TAPPED])("CONTROL: $name: read as it is, hers goes in", async (k) => {
    await aFilePutTheirs(k);
    expect((await goesOver(k, two(k, k.theirs))).ok).toBe(true);
    expect(await k.held()).toEqual(two(k, k.hers));
  });
});

/**
 * ROW 6. The desk taps the 3rd over a result, and then the 2nd just as somebody else's is drawn there. That save says what the desk had seen on the 2nd,
 * a blank, of the card the club holds; and names the result beneath as it is. That the page says it so: `the-desk-says-the-order-of-its-presses`.
 */
describe("row 6: a Final result kept beneath tapped holes comes back when they are all taken off", () => {
  const RESULT = marginToHoles("A", "3&2", 9);
  const card = (...cells: HoleResult[]) => first(9, ...cells) as HoleResult[];
  const row = () => prisma.match.findUniqueOrThrow({ where: { id: ids.match } });
  const tap = (holes: HoleResult[], startedFrom: HoleResult[][], from?: SaveFrom) => saveMatchHoles(ids.match, holes, startedFrom, undefined, undefined, undefined, from);

  /** The result, Ben's concession beneath it where the row says so, and the desk's H on the 3rd over it. Answers the number the desk then has. */
  const tappedOver = async (conceded: boolean): Promise<number> => {
    const holes = inJson(RESULT);
    await prisma.match.update({
      where: { id: ids.match },
      data: { ...OPEN_MATCH, holes, resultOnly: resultOnlyColumn(RESULT, NO_NINES), scoredAt: new Date(), under: conceded ? withConcession("", ids.ben, holes) : "" },
    });
    expect((await tap(card(null, null, "H"), [RESULT], says(9, await TAPPED.writeNo(), { 3: 1 }))).ok).toBe(true);
    expect(keptUnder(await row())?.entry.holes, "CONTROL: the result is beneath it").toBe(holes);
    return TAPPED.writeNo();
  };
  const everyHoleIsTakenOff = async () => {
    const now = await TAPPED.held();
    expect((await tap(card(), [now as HoleResult[], RESULT], says(9, await TAPPED.writeNo(), { 2: 8, 3: 9 }))).ok).toBe(true);
  };
  /** What stands: the result by its mark, and whose concession is beneath it. */
  const stands = async () => {
    const now = await row();
    return { holes: JSON.parse(now.holes) as HoleResult[], isAResult: readResultOnly(now) !== null, forfeitedBy: now.forfeitedBy, beneath: concessionUnder(now) };
  };
  const theResult = (conceded: boolean) => ({ holes: RESULT, isAResult: true, forfeitedBy: "", beneath: conceded ? ids.ben : "" });

  /** Somebody else's B on the 2nd, from a desk that names the result as well. */
  const theirsComesIn = async () => {
    expect((await tap(card(null, "B", "H"), [card(null, null, "H"), RESULT])).ok, "CONTROL: theirs is in").toBe(true);
    expect(keptUnder(await row()), "CONTROL: and the result is still beneath").not.toBeNull();
  };

  it.each([{ conceded: false }, { conceded: true }])("tapped at once, and the club's hole agrees (a concession beneath the result: $conceded)", async ({ conceded }) => {
    const older = await tappedOver(conceded);
    await theirsComesIn();
    const at = await TAPPED.writeNo();
    expect((await tap(card(null, "B", "H"), [card(null, null, "H"), RESULT], says(9, older, { 2: 2, 3: 1 }))).ok).toBe(true);
    expect(await TAPPED.writeNo(), "CONTROL: nothing was written").toBe(at);
    await everyHoleIsTakenOff();
    expect(await stands()).toEqual(theResult(conceded));
  });

  /** The 2nd is this page's own press, and it is changed by a save that names a blank there. `result`: what that save says the result is. */
  const changesItsOwn = async (conceded: boolean, result: HoleResult[]) => {
    const older = await tappedOver(conceded);
    expect((await tap(card(null, "A", "H"), [card(null, null, "H"), RESULT], says(9, older, { 2: 2, 3: 1 }))).ok, "CONTROL: the page's own A is in").toBe(true);
    expect((await tap(card(null, "B", "H"), [card(null, null, "H"), result], says(9, older, { 2: 3, 3: 1 }))).ok).toBe(true);
    expect(await TAPPED.held(), "CONTROL: it went in").toEqual(card(null, "B", "H"));
    await everyHoleIsTakenOff();
  };

  it.each([{ conceded: false }, { conceded: true }])("tapped at once, and the club's hole is this page's own (a concession beneath the result: $conceded)", async ({ conceded }) => {
    await changesItsOwn(conceded, RESULT);
    expect(await stands()).toEqual(theResult(conceded));
  });

  it("CONTROL: the same tap half a second later, from the card as it is: the result comes back", async () => {
    await tappedOver(false);
    await theirsComesIn();
    expect((await tap(card(null, "A", "H"), [card(null, "B", "H"), RESULT], says(9, await TAPPED.writeNo(), { 2: 2, 3: 1 }))).ok).toBe(true);
    expect(await TAPPED.held(), "CONTROL: it went over theirs").toEqual(card(null, "A", "H"));
    await everyHoleIsTakenOff();
    expect(await stands()).toEqual(theResult(false));
  });

  // Why the page must name it as it is: with the older 2nd put on the result too, the club no longer knows it, and it is gone.
  it("CONTROL: had the save put the blank on the result as well, the result would be lost", async () => {
    await changesItsOwn(false, RESULT.map((v, i) => (i === 1 ? null : v)));
    expect((await stands()).isAResult).toBe(false);
  });
});
