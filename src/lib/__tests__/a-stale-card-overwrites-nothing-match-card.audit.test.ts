import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { readSource } from "./source";

/**
 * THE ROUND-CODE MATCH CARD NAMES THE CARD IT READ (F1 part 2, 7 Dec 2026).
 *
 * The server's `savePlayMatchCard` has taken `opts.read` since #1506, but the phone never sent it, so a phone that
 * had been out of signal wrote its whole stale card over what another phone and the committee had saved since.
 * `MatchStrokeKeeper` now keeps the card the server last held, sends it as `read` and takes it into its screen (`match-card-base.ts`); `PlayClient` forwards it in both match-card saves.
 *
 * Two halves: the BEHAVIOUR on real rows (phone A and the committee both write; phone B's stale save, sending `read`,
 * keeps their holes and is refused a hole both changed; a control with nothing in between), and the WIRING (both
 * saves in PlayClient name `read`; the mutation is deleting it there). Without the wiring half the rows would prove
 * only the server, which already passed.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-stale-card-overwrites-nothing-match-card.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-STALEMATCH";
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

const { saveMatchScorecard } = await import("@/app/actions/tournament");
const { savePlayMatchCard } = await import("@/app/actions/play");

type Card = (number | null)[];
const FRONT: Card = new Array(18).fill(null).map((_, i) => (i < 9 ? 4 : null));
const withHole = (card: Card, index: number, value: number | null): Card => card.map((v, i) => (i === index ? value : v));

let eventId = "";
let matchStage = "";
let matchId = "";
let bea = "";
let fbStage = "";
let fbMatch = "";
let fbBea = "";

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
  matchStage = (
    await prisma.stage.create({
      data: { eventId, position: 0, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross", scoreInput: "gross-cards", lineupPublished: true },
    })
  ).id;
  const group = await prisma.group.create({ data: { eventId, name: "A", position: 0 } });
  const player = (who: string, seed: number) =>
    prisma.player.create({ data: { eventId, groupId: group.id, name: `${TAG} ${who}`, email: `${TAG}.${who}@example.invalid`.toLowerCase(), handicap: 0, seed, status: "confirmed" } });
  const ann = (await player("ann", 1)).id;
  bea = (await player("bea", 2)).id;
  matchId = (
    await prisma.match.create({
      data: { eventId, stageId: matchStage, groupId: group.id, round: 1, playerAId: ann, playerBId: bea, holes: JSON.stringify(new Array(18).fill(null)) },
    })
  ).id;
  // A four-ball: two sides of two, each player keeping their own ball on a stroke card.
  fbStage = (
    await prisma.stage.create({
      data: { eventId, position: 1, type: "Team Session", format: "Four-Ball", holes: 18, scoringBasis: "gross", matchKeptBy: "cards", lineupPublished: true },
    })
  ).id;
  const fbPlayers = await Promise.all(
    ["cal", "dee", "eve", "fay"].map((who, i) =>
      prisma.player.create({ data: { eventId, groupId: group.id, name: `${TAG} ${who}`, email: `${TAG}.${who}@example.invalid`.toLowerCase(), handicap: 0, seed: 10 + i, status: "confirmed" } }),
    ),
  );
  fbBea = fbPlayers[0].id;
  const carrier = await prisma.group.create({ data: { eventId, name: "Four-Ball", position: 1, stageId: fbStage, isCarrier: true } });
  const side = (name: string, members: string[]) =>
    prisma.team.create({ data: { eventId, stageId: fbStage, name, clubGroupId: group.id, members: { create: members.map((playerId, position) => ({ playerId, position })) } } });
  const sa = await side(`${TAG} blues`, [fbPlayers[0].id, fbPlayers[1].id]);
  const sb = await side(`${TAG} whites`, [fbPlayers[2].id, fbPlayers[3].id]);
  fbMatch = (
    await prisma.match.create({
      data: { eventId, stageId: fbStage, groupId: carrier.id, round: 1, playerAId: "", playerBId: "", teamAId: sa.id, teamBId: sb.id, holes: JSON.stringify(new Array(18).fill(null)) },
    })
  ).id;
  play = { eventId, stageId: matchStage, playerId: bea, playerName: `${TAG} bea`, roundLabel: "Round 1" };
}, 120_000);

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

async function given(card: Card) {
  await prisma.matchScorecard.deleteMany({ where: { matchId, slot: "B" } });
  await prisma.matchScorecard.create({ data: { eventId, matchId, slot: "B", strokes: JSON.stringify(card) } });
}
const stored = async () =>
  JSON.parse((await prisma.matchScorecard.findUniqueOrThrow({ where: { matchId_slot: { matchId, slot: "B" } } })).strokes) as Card;

describe("the phone's match card after phone A and the committee both wrote", () => {
  it("CONTROL: nothing changed between the read and the save, so it lands", async () => {
    await given(FRONT);
    const res = await savePlayMatchCard(matchId, withHole(FRONT, 9, 5), { read: FRONT });
    expect(res.ok, res.error).toBe(true);
    expect((await stored())[9]).toBe(5);
  });

  it("phone B, stale, keeps phone A's hole 10 and the committee's hole 4, and its own hole 14 lands", async () => {
    await given(FRONT);
    // Phone B read FRONT. Phone A then saves hole 10 (a legitimate save moves the row on)...
    const a = await savePlayMatchCard(matchId, withHole(FRONT, 9, 5), { read: FRONT });
    expect(a.ok, a.error).toBe(true);
    // ...and the committee corrects hole 4 on the console from the card it read after A's save.
    const committee = await saveMatchScorecard(matchId, "B", withHole(withHole(FRONT, 9, 5), 3, 6), withHole(FRONT, 9, 5));
    expect(committee.ok).toBe(true);
    // Phone B (signal back) sends its card with only hole 14 changed, naming what it read.
    const b = await savePlayMatchCard(matchId, withHole(FRONT, 13, 6), { read: FRONT });
    expect(b.ok, b.error).toBe(true);
    const row = await stored();
    expect(row[9], "phone A's hole survived").toBe(5);
    expect(row[3], "the committee's correction survived").toBe(6);
    expect(row[13], "phone B's own hole landed").toBe(6);
    expect(b.card?.[9], "the answer carries the card the row now holds").toBe(5);
  });

  it("a hole both changed is refused with the newer value, and nothing is written", async () => {
    await given(FRONT);
    await savePlayMatchCard(matchId, withHole(FRONT, 3, 6), { read: FRONT });
    const b = await savePlayMatchCard(matchId, withHole(FRONT, 3, 5), { read: FRONT });
    expect(b.ok).toBe(false);
    expect(b.error).toMatch(/hole 4 is now 6, you have 5/);
    expect(b.card?.[3]).toBe(6);
    expect(await stored()).toEqual(withHole(FRONT, 3, 6));
  });
});

/** The four-ball ball as its row holds it, set to `card` ("given"). */
async function givenBall(card: Card) {
  await prisma.teamScorecard.deleteMany({ where: { matchId: fbMatch } });
  const teamId = (await prisma.match.findUniqueOrThrow({ where: { id: fbMatch } })).teamAId;
  await prisma.teamScorecard.create({ data: { eventId, stageId: fbStage, matchId: fbMatch, teamId, playerId: fbBea, strokes: JSON.stringify(card), pickedUp: "[]" } });
}
const ballOf = async () => JSON.parse((await prisma.teamScorecard.findFirstOrThrow({ where: { matchId: fbMatch } })).strokes) as Card;

describe("a four-ball's own ball (the team-side branch)", () => {
  const asBall = () => {
    play = { eventId, stageId: fbStage, playerId: fbBea, playerName: `${TAG} cal`, roundLabel: "Round 1" };
  };

  it("CONTROL: nothing changed between the read and the save, so it lands", async () => {
    asBall();
    await givenBall(FRONT);
    const res = await savePlayMatchCard(fbMatch, withHole(FRONT, 9, 5), { read: FRONT });
    expect(res.ok, res.error).toBe(true);
    expect((await ballOf())[9]).toBe(5);
  });

  it("a stale phone keeps the other phone's hole and lands its own", async () => {
    asBall();
    await givenBall(FRONT);
    // Another phone saved hole 4 since this one read FRONT.
    await prisma.teamScorecard.updateMany({ where: { matchId: fbMatch }, data: { strokes: JSON.stringify(withHole(FRONT, 3, 6)) } });
    const res = await savePlayMatchCard(fbMatch, withHole(FRONT, 13, 6), { read: FRONT });
    expect(res.ok, res.error).toBe(true);
    const row = await ballOf();
    expect(row[3], "the other phone's hole survived").toBe(6);
    expect(row[13], "this phone's hole landed").toBe(6);
    expect(res.card?.[3]).toBe(6);
  });

  it("a hole both changed is refused in the same words, and nothing is written", async () => {
    asBall();
    await givenBall(FRONT);
    await prisma.teamScorecard.updateMany({ where: { matchId: fbMatch }, data: { strokes: JSON.stringify(withHole(FRONT, 3, 6)) } });
    const res = await savePlayMatchCard(fbMatch, withHole(FRONT, 3, 5), { read: FRONT });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/hole 4 is now 6, you have 5/);
    expect(res.card?.[3]).toBe(6);
    expect(await ballOf()).toEqual(withHole(FRONT, 3, 6));
  });
});

/**
 * STORED, THEN NOT WORKED OUT (19 Dec 2026). A net round whose course card has no stroke index: the card goes in, and who won each
 * hole cannot be said. The answer is a refusal, and the phone took it as one that wrote nothing.
 */
describe("a card stored, and the match then not worked out", () => {
  it("the answer says the club may hold the card; a refusal that wrote nothing does not", async () => {
    play = { eventId, stageId: matchStage, playerId: bea, playerName: `${TAG} bea`, roundLabel: "Round 1" };
    await given(FRONT);
    const { customStrokeIndex } = await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { customStrokeIndex: true } });
    await prisma.stage.update({ where: { id: matchStage }, data: { scoringBasis: "net" } });
    await prisma.event.update({ where: { id: eventId }, data: { customStrokeIndex: JSON.stringify(new Array(18).fill(0)) } });
    try {
      const res = await savePlayMatchCard(matchId, withHole(FRONT, 9, 5), { read: FRONT });
      expect((await stored())[9], "CONTROL: the card was stored").toBe(5);
      expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/course card/), mayHold: true });
      const changed = await savePlayMatchCard(matchId, withHole(FRONT, 9, 6), { read: FRONT });
      expect((await stored())[9], "CONTROL: nothing was written").toBe(5);
      expect(changed.ok).toBe(false);
      expect(changed).not.toHaveProperty("mayHold");
    } finally {
      await prisma.stage.update({ where: { id: matchStage }, data: { scoringBasis: "gross" } });
      await prisma.event.update({ where: { id: eventId }, data: { customStrokeIndex } });
    }
  });
});

describe("the phone sends what it read (wiring)", () => {
  it("both match-card saves in PlayMatchStep name `read`", () => {
    const src = readSource("src/components/PlayMatchStep.tsx");
    const calls = src.match(/savePlayMatchCard\([^;]*\);/g) ?? [];
    expect(calls.length, "the one place that calls it").toBe(1);
    expect(calls[0]).toMatch(/\bread\b/);
    // Both the single card and each ball of the group's scorer go through that one call, with the keeper's read.
    expect(src).toMatch(/keepMatchCard\(matchId, strokes, read, seen, madeIn, from\)/);
    expect(src).toMatch(/keepMatchCard\(matchId, strokes, read, seen, madeIn, from, \{ playerId: b\.id \}\)/);
    // The phone no longer keeps a second idea of the server's card: the keeper's is the only one.
    expect(src).not.toMatch(/matchRead/);
  });
});
