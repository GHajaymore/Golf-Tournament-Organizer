import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A SCREEN THAT READ A CARD EARLIER OVERWRITES NOTHING A PHONE SAVED SINCE (6 Dec 2026, the data audit's item 2).
 *
 * Staff open Score entry, a player's phone then saves holes, and staff correct one hole and press Save. The console
 * wrote the WHOLE card it had loaded, so the phone's holes were gone and nobody was told. The round code's save did the
 * same, and so did a net match's side card. Each now names the card it READ (`writeWhatChanged`): only the holes the
 * screen changed are written, and only where the stored hole is still the one it read. Another hole survives; the same
 * hole changed by both is refused with the newer value, and nothing is written.
 *
 * Two writers race on real rows (a phone is a direct row write standing in for any other door): the STORED row decides.
 * For each door: the CONTROL (nobody wrote in between: it saves), the SURVIVAL (a phone's hole 10 outlives a save of
 * hole 14) and the REFUSAL (both changed hole 4: refused, the newer value returned, the row untouched).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-stale-card-overwrites-nothing.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-STALECARD";
const EMAIL = `${TAG}.sec@example.invalid`.toLowerCase();
const session = { email: EMAIL, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({
  getPlaySession: async () => play,
  createPlaySession: async () => {},
  destroyPlaySession: async () => {},
}));

const { saveScorecard, saveScorecards, saveMatchScorecard } = await import("@/app/actions/tournament");
const { savePlayCard, savePlayMatchCard } = await import("@/app/actions/play");

type Card = (number | null)[];
const FOURS: Card = new Array(18).fill(4);
/** The nine a player has walked: fours on the first nine, nothing after. */
const FRONT: Card = FOURS.map((v, i) => (i < 9 ? v : null));
const withHole = (card: Card, index: number, value: number | null): Card => card.map((v, i) => (i === index ? value : v));

let eventId = "";
let strokeStage = "";
let matchStage = "";
let ann = "";
let bea = "";
let matchId = "";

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
      shareToken: `${TAG}-${process.pid}`, format: "stroke", status: "live", scoreEntryBy: "players", scoreEntryWindow: "during",
      playerAccess: "code",
      customPars: JSON.stringify(new Array(18).fill(4)), customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  eventId = event.id;
  session.eventId = eventId;
  await prisma.account.create({ data: { eventId, email: EMAIL, name: `${TAG} secretary`, role: "admin" } });
  strokeStage = (
    await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" } })
  ).id;
  matchStage = (
    await prisma.stage.create({
      data: { eventId, position: 1, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross", scoreInput: "gross-cards", lineupPublished: true },
    })
  ).id;
  const group = await prisma.group.create({ data: { eventId, name: "A", position: 0 } });
  const player = (who: string, seed: number) =>
    prisma.player.create({ data: { eventId, groupId: group.id, name: `${TAG} ${who}`, email: `${TAG}.${who}@example.invalid`.toLowerCase(), handicap: 0, seed, status: "confirmed" } });
  ann = (await player("ann", 1)).id;
  bea = (await player("bea", 2)).id;
  matchId = (
    await prisma.match.create({
      data: { eventId, stageId: matchStage, groupId: group.id, round: 1, playerAId: ann, playerBId: bea, holes: JSON.stringify(new Array(18).fill(null)) },
    })
  ).id;
}, 120_000);

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

/** The stroke card as the row holds it, set to `card` ("given"), and read back. */
async function givenCard(playerId: string, card: Card) {
  await prisma.scorecard.deleteMany({ where: { stageId: strokeStage, playerId } });
  await prisma.scorecard.create({ data: { eventId, stageId: strokeStage, playerId, strokes: JSON.stringify(card), status: "entered" } });
}
const storedCardOf = async (playerId: string) =>
  JSON.parse((await prisma.scorecard.findFirstOrThrow({ where: { stageId: strokeStage, playerId } })).strokes) as Card;
/** ANOTHER DOOR saves: a phone writing straight to the row. */
const phoneSaves = (playerId: string, card: Card) =>
  prisma.scorecard.updateMany({ where: { stageId: strokeStage, playerId }, data: { strokes: JSON.stringify(card) } });

async function givenSide(slot: "A" | "B", card: Card) {
  await prisma.matchScorecard.deleteMany({ where: { matchId, slot } });
  await prisma.matchScorecard.create({ data: { eventId, matchId, slot, strokes: JSON.stringify(card) } });
}
const sideOf = async (slot: "A" | "B") =>
  JSON.parse((await prisma.matchScorecard.findUniqueOrThrow({ where: { matchId_slot: { matchId, slot } } })).strokes) as Card;

describe("the console's Score entry, a card read before a phone saved", () => {
  it("CONTROL: nobody wrote in between, so the save lands", async () => {
    await givenCard(ann, FRONT);
    const res = await saveScorecard(strokeStage, ann, withHole(FRONT, 13, 6), undefined, FRONT);
    expect(res.ok).toBe(true);
    expect(await storedCardOf(ann)).toEqual(withHole(FRONT, 13, 6));
  });

  it("a phone's hole 10 survives staff correcting hole 14 from a card read before it", async () => {
    await givenCard(ann, FRONT);
    // Staff open Score entry here: they read FRONT. Then the phone saves hole 10.
    await phoneSaves(ann, withHole(FRONT, 9, 5));
    // Staff correct hole 14 and press Save: the screen sends its whole card, and says what it read.
    const sent = withHole(FRONT, 13, 6);
    const res = await saveScorecard(strokeStage, ann, sent, undefined, FRONT);
    expect(res.ok, "no conflict: they changed different holes").toBe(true);
    const row = await storedCardOf(ann);
    expect(row[9], "the phone's hole 10 is still there").toBe(5);
    expect(row[13], "and the staff's hole 14 landed").toBe(6);
    // The answer says what the row now holds, so the screen shows the phone's hole too.
    if (res.ok) expect(res.stored[9]).toBe(5);
  });

  it("the SAME hole changed by both is refused with the newer value, and nothing is written", async () => {
    await givenCard(ann, FRONT);
    await phoneSaves(ann, withHole(FRONT, 3, 5));
    const res = await saveScorecard(strokeStage, ann, withHole(FRONT, 3, 7), undefined, FRONT);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.conflict.strokes[3], "the newer value is shown").toBe(5);
    expect(res.conflict.words).toMatch(/hole 4 is now 5, you have 7/);
    expect(await storedCardOf(ann), "the phone's card is untouched").toEqual(withHole(FRONT, 3, 5));
  });

  it("the batch door (saveScorecards) keeps the phone's hole and returns the stored card", async () => {
    await givenCard(ann, FRONT);
    await givenCard(bea, FRONT);
    await phoneSaves(ann, withHole(FRONT, 9, 5));
    await phoneSaves(bea, withHole(FRONT, 3, 5));
    const out = await saveScorecards(strokeStage, [
      { playerId: ann, strokes: withHole(FRONT, 13, 6), read: FRONT },
      { playerId: bea, strokes: withHole(FRONT, 3, 7), read: FRONT },
    ]);
    expect(out[0].ok).toBe(true);
    expect(out[0].stored?.[9]).toBe(5);
    expect(out[1].ok, "bea's hole 4 was changed by both").toBe(false);
    expect(out[1].theirs?.[3]).toBe(5);
    expect(out[1].error).toMatch(/hole 4/);
    expect((await storedCardOf(ann))[9]).toBe(5);
    expect((await storedCardOf(bea))[3]).toBe(5);
  });

  it("two saves that read the same card at the same moment lose nothing a SUCCESSFUL save wrote", async () => {
    await givenCard(ann, FRONT);
    const results = await Promise.all([
      saveScorecard(strokeStage, ann, withHole(FRONT, 9, 5), undefined, FRONT),
      saveScorecard(strokeStage, ann, withHole(FRONT, 13, 6), undefined, FRONT),
    ]);
    const row = await storedCardOf(ann);
    if (results[0].ok) expect(row[9]).toBe(5);
    if (results[1].ok) expect(row[13]).toBe(6);
    expect(results.some((r) => r.ok), "at least one lands").toBe(true);
  });

  it("a card with nothing stored yet: a save that read nothing creates it, and a second one that read nothing is refused", async () => {
    await prisma.scorecard.deleteMany({ where: { stageId: strokeStage, playerId: ann } });
    const blank: Card = new Array(18).fill(null);
    const first = await saveScorecard(strokeStage, ann, withHole(blank, 0, 4), undefined, blank);
    expect(first.ok).toBe(true);
    const second = await saveScorecard(strokeStage, ann, withHole(blank, 0, 6), undefined, blank);
    expect(second.ok, "the first hole was saved by somebody else since it read a blank card").toBe(false);
    expect((await storedCardOf(ann))[0]).toBe(4);
  });

  it("refuses a read card that is not a card, at the boundary", async () => {
    await givenCard(ann, FRONT);
    await expect(saveScorecard(strokeStage, ann, FRONT, undefined, [99] as unknown as Card)).rejects.toThrow();
  });
});

describe("the round code's own card (savePlayCard)", () => {
  const as = (playerId: string) => {
    play = { eventId, stageId: strokeStage, playerId, playerName: `${TAG} player`, roundLabel: "Round 1" };
  };

  it("CONTROL: nobody wrote in between, so the save lands", async () => {
    as(ann);
    await givenCard(ann, FRONT);
    const res = await savePlayCard(withHole(FRONT, 9, 5), { read: FRONT });
    expect(res.ok, res.error).toBe(true);
    expect((await storedCardOf(ann))[9]).toBe(5);
  });

  it("the committee's correction made since the phone read survives the phone's next hole", async () => {
    as(ann);
    await givenCard(ann, FRONT);
    // The committee corrects hole 4 on the console while the phone still holds FRONT.
    await phoneSaves(ann, withHole(FRONT, 3, 6));
    const res = await savePlayCard(withHole(FRONT, 9, 5), { read: FRONT });
    expect(res.ok, res.error).toBe(true);
    const row = await storedCardOf(ann);
    expect(row[3], "the correction is kept").toBe(6);
    expect(row[9], "the phone's hole landed").toBe(5);
    expect(res.card?.[3]).toBe(6);
  });

  it("the same hole changed on both is refused in words with the newer card, and nothing is written", async () => {
    as(ann);
    await givenCard(ann, FRONT);
    await phoneSaves(ann, withHole(FRONT, 3, 6));
    const res = await savePlayCard(withHole(FRONT, 3, 5), { read: FRONT });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/hole 4 is now 6, you have 5/);
    expect(res.card?.[3]).toBe(6);
    expect(await storedCardOf(ann)).toEqual(withHole(FRONT, 3, 6));
  });
});

describe("a net match's side card", () => {
  it("CONTROL (console): nobody wrote in between, so the save lands", async () => {
    await givenSide("A", FRONT);
    const res = await saveMatchScorecard(matchId, "A", withHole(FRONT, 13, 6), FRONT);
    expect(res.ok).toBe(true);
    expect((await sideOf("A"))[13]).toBe(6);
  });

  it("console: a phone's hole survives, the same hole on both is refused with the newer value", async () => {
    await givenSide("A", FRONT);
    await prisma.matchScorecard.update({ where: { matchId_slot: { matchId, slot: "A" } }, data: { strokes: JSON.stringify(withHole(withHole(FRONT, 9, 5), 3, 5)) } });
    const kept = await saveMatchScorecard(matchId, "A", withHole(FRONT, 13, 6), FRONT);
    expect(kept.ok).toBe(true);
    const row = await sideOf("A");
    expect(row[9], "the phone's hole 10 survived").toBe(5);
    expect(row[13]).toBe(6);

    const refused = await saveMatchScorecard(matchId, "A", withHole(FRONT, 3, 7), FRONT);
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error).toMatch(/hole 4 is now 5, you have 7/);
    if (!("theirs" in refused)) throw new Error(`refused without the newer card: ${refused.error}`);
    expect(refused.theirs?.[3]).toBe(5);
    expect((await sideOf("A"))[3]).toBe(5);
  });

  it("round code: the same rule on the phone's side card", async () => {
    play = { eventId, stageId: matchStage, playerId: bea, playerName: `${TAG} bea`, roundLabel: "Round 1" };
    await givenSide("B", FRONT);
    await prisma.matchScorecard.update({ where: { matchId_slot: { matchId, slot: "B" } }, data: { strokes: JSON.stringify(withHole(FRONT, 9, 5)) } });
    const kept = await savePlayMatchCard(matchId, withHole(FRONT, 13, 6), { read: FRONT });
    expect(kept.ok, kept.error).toBe(true);
    expect((await sideOf("B"))[9]).toBe(5);
    expect((await sideOf("B"))[13]).toBe(6);

    const refused = await savePlayMatchCard(matchId, withHole(FRONT, 9, 7), { read: FRONT });
    expect(refused.ok).toBe(false);
    expect(refused.error).toMatch(/hole 10 is now 5, you have 7/);
    expect((await sideOf("B"))[9]).toBe(5);
  });
});
