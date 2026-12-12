import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE DESK'S CORRECTION OF A PARTNER'S HOLE STANDS WHEN THE GROUP'S SCORER SENDS THE NEXT HOLE
 * (12 Dec 2026, the committee expert's first test; ticket "a round-code phone writes over the committee's correction").
 *
 * The database half. The server already takes what the phone read (`savePlayCard`'s `read`, then `writeWhatChanged`),
 * so these hold the SERVER's side of the fix: given what the phone read, the club keeps both people's holes and
 * refuses a hole both changed. The phone's half, that it names what it read and moves that on with what it shows, is
 * the browser spec `e2e/expert-committee-first.spec.ts`; this file cannot see a phone.
 *
 * The card, worked by hand (gross strokes, holes 1 to 4; only the figures below matter):
 *
 *   Ben at the club              4 4 - -
 *   the desk puts hole 2 right   4 6 - -
 *   the scorer sends hole 3 = 5  4 6 5 -    read 4 4 - -  -> both stand
 *   a hole only the scorer sent  4 4 5 -    read 4 4 - -  -> goes, nothing else moves
 *   both changed hole 2          desk 6, scorer 3, read 4 -> refused, the club's 4 6 - - is returned and kept
 *
 * Driven through the real actions against real rows: the round-code save with a phone's cookie jar, and the desk's
 * `saveScorecard` with a staff session.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  getSession: async () => session,
}));

const { claimPlayerSlot, savePlayCard, keepGroup } = await import("@/app/actions/play");
const { saveScorecard } = await import("@/app/actions/tournament");
const { clearRateLimit } = await import("@/lib/rate-limit");
const { generateAccessCode } = await import("@/lib/codes");

const prisma = new PrismaClient();
const TAG = "zz-partner-correction";
const CODE = generateAccessCode();
const at = (who: string) => `${TAG}.${who}@example.invalid`;
let eventId = "";
let stageId = "";
let epoch = 0;
const p: Record<string, string> = {};

/** A card of 18 holes with these first holes in, as a phone sends it. */
const card = (...holes: (number | null)[]) => Array.from({ length: 18 }, (_, i) => holes[i] ?? null);
const clubHolds = async () => {
  const row = await prisma.scorecard.findFirstOrThrow({ where: { eventId, stageId, playerId: p.ben } });
  return (JSON.parse(row.strokes) as (number | null)[]).slice(0, 4);
};
async function benIs(...holes: (number | null)[]) {
  await prisma.scorecard.deleteMany({ where: { eventId, stageId, playerId: p.ben } });
  await prisma.scorecard.create({ data: { eventId, stageId, playerId: p.ben, strokes: JSON.stringify(card(...holes)), status: "entered" } });
}
/** The committee's desk: staff, through the console's own save, naming the card it read. */
async function deskSaves(read: (number | null)[], next: (number | null)[]) {
  session = { userId: "", accountId: "", eventId, name: "Organizer", email: at("organizer"), role: "admin", viewRole: "admin" };
  try {
    return await saveScorecard(stageId, p.ben, next, undefined, read);
  } finally {
    session = null;
  }
}

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} medal`,
      status: "live",
      shape: "single",
      format: "stroke",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${Date.now()}`,
      customPars: JSON.stringify([4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4]),
      playerAccess: "both",
      scoreEntryBy: "players",
      scoreEntryWindow: "during",
    },
  });
  eventId = event.id;
  for (const [i, who] of ["ann", "ben"].entries()) {
    p[who] = (await prisma.player.create({ data: { eventId, name: `${TAG} ${who}`, email: at(who), seed: i + 1, status: "confirmed", handicap: 0 } })).id;
  }
  const teeSheet = JSON.stringify({
    savedAt: new Date().toISOString(),
    startType: "tee",
    groups: [{ name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: [p.ann, p.ben] }],
  });
  stageId = (
    await prisma.stage.create({
      data: {
        eventId,
        position: 0,
        type: "Stroke Play Round",
        format: "Individual Stroke Play",
        holes: 18,
        scoringBasis: "gross",
        accessCode: CODE,
        teeSheet,
        teeSheetPublished: true,
        scoreKeeping: "group",
        endCheck: "on",
      },
    })
  ).id;
  // Ann's phone confirms the group: it keeps the card, and every save below carries that epoch.
  jar.clear();
  const claimed = await claimPlayerSlot(CODE, p.ann);
  expect(claimed.ok, claimed.error).toBe(true);
  const kept = await keepGroup({});
  expect(kept.ok, kept.error).toBe(true);
  epoch = kept.epoch ?? 0;
  expect(epoch, "Ann's phone was not made the group's scorer").toBeGreaterThan(0);
});

afterAll(async () => {
  try {
    await clearRateLimit("round-code", CODE);
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the desk puts a partner's hole right while the group's scorer is still sending", () => {
  it("the scorer's hole 3, sent with the card she read, leaves the desk's hole 2 alone: 4 6 5", async () => {
    await benIs(4, 4);
    const desk = await deskSaves(card(4, 4), card(4, 6));
    expect(desk.ok, "CONTROL: the desk's own save was refused").toBe(true);
    expect(await clubHolds(), "CONTROL: the desk's correction is not in the row").toEqual([4, 6, null, null]);

    const sent = await savePlayCard(card(4, 4, 5), { playerId: p.ben, epoch, read: card(4, 4) });
    expect(sent.ok, sent.error).toBe(true);
    expect((sent.card ?? []).slice(0, 4), "the answer does not carry the card the club now holds").toEqual([4, 6, 5, null]);
    expect(await clubHolds(), "the desk's hole 2 or the scorer's hole 3 was lost").toEqual([4, 6, 5, null]);
  });

  it("CONTROL: a hole only the scorer changed goes, and nothing else moves", async () => {
    await benIs(4, 4);
    const sent = await savePlayCard(card(4, 4, 5), { playerId: p.ben, epoch, read: card(4, 4) });
    expect(sent.ok, sent.error).toBe(true);
    expect(await clubHolds()).toEqual([4, 4, 5, null]);
  });

  it("a hole BOTH changed is refused, the club's card is sent back, and the desk's number stays", async () => {
    await benIs(4, 4);
    expect((await deskSaves(card(4, 4), card(4, 6))).ok, "CONTROL: the desk's own save was refused").toBe(true);

    const sent = await savePlayCard(card(4, 3), { playerId: p.ben, epoch, read: card(4, 4) });
    expect(sent.ok, "the scorer's 3 on hole 2 was taken over the desk's 6").toBe(false);
    expect((sent.card ?? []).slice(0, 4), "the refusal does not carry the club's card").toEqual([4, 6, null, null]);
    expect(await clubHolds(), "a refused save changed the row").toEqual([4, 6, null, null]);
  });

  it("the second send of the same card, now naming the card the club answered with, still leaves 4 6 5", async () => {
    await benIs(4, 4);
    expect((await deskSaves(card(4, 4), card(4, 6))).ok).toBe(true);
    const first = await savePlayCard(card(4, 4, 5), { playerId: p.ben, epoch, read: card(4, 4) });
    expect(first.ok, first.error).toBe(true);
    // The phone has taken in 4 6 5 and shows it; its next send names that card and sends that card.
    const again = await savePlayCard(card(4, 6, 5), { playerId: p.ben, epoch, read: card(4, 6, 5) });
    expect(again.ok, again.error).toBe(true);
    expect(await clubHolds()).toEqual([4, 6, 5, null]);
  });
});
