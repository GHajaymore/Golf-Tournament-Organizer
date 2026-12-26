import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * SATURDAY'S SCORES STAY SATURDAY'S (H9 F1, 13 Dec 2026), against real rows.
 *
 * A two-round medal with Sunday's tee sheet out. A card drawn for Saturday is refused for Sunday at all four doors that
 * save or sign a stroke card, in words, and neither round's row moves. On Saturday, My card stays on it until it is signed.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */
const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-OWNROUND";
const PARS = new Array(18).fill(4);
const SATURDAY = PARS.map((p, i) => p + (i % 3));

let signedIn: { eventId: string; email: string; viewRole: string; name: string; role: string } | null = null;
let code: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => signedIn }));
vi.mock("@/lib/play-auth", () => ({
  getPlaySession: async () => code,
  createPlaySession: async () => {},
  destroyPlaySession: async () => {},
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { saveScorecard, certifyScorecard } = await import("@/app/actions/tournament");
const { savePlayCard, certifyPlayCard } = await import("@/app/actions/play");
const { DRAWN_FOR_ANOTHER_ROUND } = await import("@/lib/domain/card-drawn-for");
const { loadEventState } = await import("@/lib/services/tournament");
const { meFor } = await import("@/lib/services/me");

let eventId = "";
let sat = "";
let sun = "";
let ann = "";
const annEmail = `${TAG}.ann@example.invalid`.toLowerCase();

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} medal`, status: "live", shape: "series", scoreEntryBy: "players", scoreEntryWindow: "during",
      playerAccess: "code", dates: "", course: "Home", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${process.pid}`,
      customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(PARS.map((_, i) => i + 1)),
    },
  });
  eventId = event.id;
  const round = (position: number) =>
    prisma.stage.create({ data: { eventId, position, type: "Stroke Play Round", format: "Stroke Play", holes: 18, teeSheetPublished: position === 1 } });
  sat = (await round(0)).id;
  sun = (await round(1)).id;
  ann = (await prisma.player.create({ data: { eventId, name: `${TAG} Ann`, email: annEmail, seed: 1, status: "confirmed" } })).id;
});
beforeEach(async () => {
  await prisma.scorecard.deleteMany({ where: { eventId } });
  signedIn = { eventId, email: annEmail, viewRole: "player", name: "Ann", role: "player" };
  code = { eventId, stageId: sun, playerId: ann, playerName: "Ann", roundLabel: "Round 2" };
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const held = async () =>
  Object.fromEntries(
    (await prisma.scorecard.findMany({ where: { eventId }, select: { stageId: true, strokes: true, status: true } })).map((c) => [
      c.stageId === sat ? "sat" : "sun",
      { strokes: JSON.parse(c.strokes), status: c.status },
    ]),
  );
const played = (status = "entered") =>
  prisma.scorecard.create({ data: { eventId, stageId: sat, playerId: ann, strokes: JSON.stringify(SATURDAY), status } });

describe("a card drawn for Saturday, sent to Sunday", () => {
  const drawnFor = () => ({ stageId: sat, playerId: ann });

  it("My card: the save is refused in words, with Sunday's own card, and nothing is written", async () => {
    await played();
    const res = await saveScorecard(sun, ann, SATURDAY, undefined, undefined, { drawnFor: drawnFor() });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.refused).toBe(DRAWN_FOR_ANOTHER_ROUND);
    expect(res.conflict.strokes.every((s) => s === null)).toBe(true);
    expect(await held()).toEqual({ sat: { strokes: SATURDAY, status: "entered" } });
  });

  it("My card: the signature is refused, and neither card is signed", async () => {
    await played();
    await prisma.scorecard.create({ data: { eventId, stageId: sun, playerId: ann, strokes: JSON.stringify(PARS), status: "entered" } });
    expect(await certifyScorecard(sun, ann, drawnFor())).toEqual({ ok: false, error: DRAWN_FOR_ANOTHER_ROUND });
    expect(await held()).toEqual({ sat: { strokes: SATURDAY, status: "entered" }, sun: { strokes: PARS, status: "entered" } });
  });

  it("the round code, where Sunday's code was typed in another tab: both refused, nothing written", async () => {
    await played();
    expect(await savePlayCard(SATURDAY, { drawnFor: drawnFor() })).toMatchObject({ ok: false, error: DRAWN_FOR_ANOTHER_ROUND });
    expect(await certifyPlayCard(drawnFor())).toMatchObject({ ok: false, error: DRAWN_FOR_ANOTHER_ROUND });
    expect(await held()).toEqual({ sat: { strokes: SATURDAY, status: "entered" } });
  });

  it("CONTROL: the card drawn for Sunday is saved and signed at both doors", async () => {
    const mine = { stageId: sun, playerId: ann };
    expect((await saveScorecard(sun, ann, PARS, undefined, undefined, { drawnFor: mine })).ok).toBe(true);
    expect(await certifyScorecard(sun, ann, mine)).toEqual({ ok: true, writeNo: expect.any(Number), opens: "approval" });
    await prisma.scorecard.deleteMany({ where: { eventId } });
    const saved = await savePlayCard(SATURDAY, { drawnFor: mine });
    expect(saved.ok, saved.error).toBe(true);
    const signed = await certifyPlayCard(mine);
    expect(signed.ok, signed.error).toBe(true);
    expect(await held()).toEqual({ sun: { strokes: SATURDAY, status: "certified" } });
  });
});

describe("My card, Saturday's card full and Sunday's sheet out", () => {
  /** Saturday is today at the club, which says what today is. */
  beforeEach(async () => {
    const { today } = (await loadEventState(eventId))!;
    await prisma.stage.update({ where: { id: sat }, data: { playedOn: today } });
    await prisma.stage.update({ where: { id: sun }, data: { playedOn: "" } });
  });
  const myCard = async (asked?: string) => {
    const me = await meFor((await loadEventState(eventId))!, annEmail, { asked });
    return { shown: me.round?.stageId === sat ? "sat" : "sun", onward: me.otherCards.onward?.stageId ?? null, unsigned: me.otherCards.unsigned?.stageId ?? null };
  };

  it("stays on Saturday until it is signed, and offers Sunday", async () => {
    await played();
    expect(await myCard()).toEqual({ shown: "sat", onward: sun, unsigned: null });
  });
  it("opens Sunday's where Saturday is another day, or has none, with Saturday's named and whether it can be signed", async () => {
    for (const playedOn of ["2020-01-04", ""]) {
      await prisma.stage.update({ where: { id: sat }, data: { playedOn } });
      await prisma.scorecard.deleteMany({ where: { eventId } });
      await played();
      expect(await myCard()).toEqual({ shown: "sun", onward: null, unsigned: sat });
      // The save and the signature draw the page again with Saturday in the address: the player is not moved off it.
      expect(await myCard(sat)).toEqual({ shown: "sat", onward: sun, unsigned: null });
    }
    const me = await meFor((await loadEventState(eventId))!, annEmail);
    expect(me.otherCards.unsigned).toMatchObject({ stageId: sat, finished: true });
  });
  it("nine holes left over from an earlier day, and today's round not begun: today's, and the earlier is named as not finished", async () => {
    const nine = JSON.stringify(SATURDAY.map((s, i) => (i < 9 ? s : null)));
    const { today } = (await loadEventState(eventId))!;
    await prisma.stage.update({ where: { id: sat }, data: { playedOn: "2020-01-04" } });
    await prisma.stage.update({ where: { id: sun }, data: { playedOn: today } });
    await prisma.scorecard.create({ data: { eventId, stageId: sat, playerId: ann, strokes: nine } });
    const me = await meFor((await loadEventState(eventId))!, annEmail, { asked: undefined });
    expect([me.round?.stageId, me.otherCards.onward]).toEqual([sun, null]);
    expect(me.otherCards.unsigned).toMatchObject({ stageId: sat, finished: false });
  });
  it("opens Sunday's when the player asks for it, and Saturday's is still named", async () => {
    await played();
    expect(await myCard(sun)).toEqual({ shown: "sun", onward: null, unsigned: sat });
  });
  it("opens Sunday's once Saturday's is signed", async () => {
    await played("certified");
    expect(await myCard()).toEqual({ shown: "sun", onward: null, unsigned: null });
  });
  it("Today is on Sunday either way, and names Saturday's card while it is not signed", async () => {
    await played();
    const me = await meFor((await loadEventState(eventId))!, annEmail);
    expect([me.round?.stageId, me.otherCards.unsigned?.stageId]).toEqual([sun, sat]);
  });
});
