import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * WHO SIGNS OFF A RESULT IS SHUT ONCE PLAY IS UNDER WAY, on real rows (Golf Product Lead's ruling, 7 Dec 2026).
 *
 * `scoreApproval` and `attestBy` were read live (`confirmMatch`, `play.ts`), so a change at 10 a.m. judged the morning's
 * pending results under a rule the players did not sign in under. `saveTournamentSettings` now refuses a CHANGE of either
 * while an open round has a result in it, or while any result waits for a signature, and says why:
 *
 *   (i)   no card yet: the change saves (a drawn match nobody has played is not a card)
 *   (ii)  a first card in an open round: both fields refused, nothing written, the exact sentence
 *   (iii) a closed round, nothing waiting: allowed
 *   (iv)  a closed round with results waiting: refused with the count
 *   (v)   a signed-off card is byte-identical after an allowed change
 *   (vi)  an unrelated partial save during play, and the same two values resent, still save
 *   (vii) a completed tournament is refused on its own sentence, whatever its rounds say
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-sign-off-setting-is-shut-once-play-is-under-way.audit.test.ts
 */

type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { saveTournamentSettings } = await import("@/app/actions/settings");
const { signOffSettingsState } = await import("@/lib/services/round-change");
const { SIGN_OFF_CARDS_IN_REFUSAL, signOffWaitingRefusal } = await import("@/lib/tournament-settings");

const prisma = new PrismaClient();
const TAG = "zz-signoff-lock";
const RUN = randomBytes(4).toString("hex");
const ids = { org: "", free: "", cards: "", closed: "", waiting: "", done: "", approvedCard: "", closedCard: "", match: "" };

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const makeEvent = (organizationId: string, label: string, extra: Record<string, unknown> = {}) =>
  prisma.event.create({
    data: {
      organizationId,
      name: `${TAG} ${label} ${RUN}`,
      status: "live",
      shape: "single",
      format: "stroke",
      formationRule: "balanced",
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      capacity: 40,
      shareToken: randomBytes(10).toString("hex"),
      scoreApproval: "staff",
      attestBy: "marker",
      ...extra,
    },
  });

const makeStage = (eventId: string, closedAt: Date | null) =>
  prisma.stage.create({
    data: { eventId, position: 0, holes: 18, scoringBasis: "net", type: "Stroke Play Round", format: "Stroke Play", closedAt },
  });

const makePlayer = (eventId: string, n: number) =>
  prisma.player.create({
    data: { eventId, name: `${TAG} Ottoline Brack ${n}`, email: `${TAG}-p${n}-${RUN}@example.invalid`, handicap: 12.4, handicapType: "18", seed: n, status: "confirmed" },
  });

const card = (eventId: string, stageId: string, playerId: string, status: string) =>
  prisma.scorecard.create({ data: { eventId, stageId, playerId, strokes: JSON.stringify(new Array(18).fill(5)), status } });

const rule = async (eventId: string) => {
  const e = await prisma.event.findUniqueOrThrow({ where: { id: eventId } });
  return { scoreApproval: e.scoreApproval, attestBy: e.attestBy };
};
const as = (eventId: string) => {
  session.current = { email: `${TAG}-sec-${RUN}@example.invalid`, name: `${TAG} secretary`, eventId, role: "admin", viewRole: "admin" };
};

beforeAll(async () => {
  await cleanup();
  ids.org = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;

  // free: an OPEN round with a match drawn and nobody played: arranged is not happened.
  const free = await makeEvent(ids.org, "free");
  ids.free = free.id;
  const freeStage = await makeStage(free.id, null);
  const group = await prisma.group.create({ data: { eventId: free.id, name: `${TAG} flight`, position: 0 } });
  const [a, b] = [await makePlayer(free.id, 1), await makePlayer(free.id, 2)];
  ids.match = (await prisma.match.create({ data: { eventId: free.id, stageId: freeStage.id, groupId: group.id, round: 1, playerAId: a.id, playerBId: b.id, holes: "[]" } })).id;

  // cards: an OPEN round with a first card in it.
  const cards = await makeEvent(ids.org, "cards");
  ids.cards = cards.id;
  await card(cards.id, (await makeStage(cards.id, null)).id, (await makePlayer(cards.id, 1)).id, "entered");

  // closed: a CLOSED round whose only card is signed off.
  const closed = await makeEvent(ids.org, "closed");
  ids.closed = closed.id;
  const closedStage = await makeStage(closed.id, new Date());
  ids.closedCard = (await card(closed.id, closedStage.id, (await makePlayer(closed.id, 1)).id, "approved")).id;

  // waiting: a CLOSED round with a certified card nobody has accepted, and a finished match nobody has confirmed.
  const waiting = await makeEvent(ids.org, "waiting");
  ids.waiting = waiting.id;
  const waitStage = await makeStage(waiting.id, new Date());
  await card(waiting.id, waitStage.id, (await makePlayer(waiting.id, 1)).id, "certified");
  const wGroup = await prisma.group.create({ data: { eventId: waiting.id, name: `${TAG} flight`, position: 0 } });
  const [wa, wb] = [await makePlayer(waiting.id, 2), await makePlayer(waiting.id, 3)];
  await prisma.match.create({
    data: { eventId: waiting.id, stageId: waitStage.id, groupId: wGroup.id, round: 1, playerAId: wa.id, playerBId: wb.id, holes: JSON.stringify([...new Array(10).fill("A"), ...new Array(8).fill(null)]), scoreStatus: "pending" },
  });

  // done: completed, every round closed (completing closes them), a signed-off card.
  const done = await makeEvent(ids.org, "done", { status: "completed", completedAt: new Date() });
  ids.done = done.id;
  await card(done.id, (await makeStage(done.id, new Date())).id, (await makePlayer(done.id, 1)).id, "approved");
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the two sentences are the exported constants", () => {
  it("the refusals the reader returns are the words the screen draws", async () => {
    expect((await signOffSettingsState(ids.cards)).door).toEqual({ why: "cards", says: SIGN_OFF_CARDS_IN_REFUSAL });
    expect((await signOffSettingsState(ids.waiting)).door).toEqual({ why: "waiting", says: signOffWaitingRefusal(2) });
    expect(signOffWaitingRefusal(1)).toBe("1 result is still waiting to be signed off. Settle them first, then change who signs off.");
    expect(signOffWaitingRefusal(3)).toBe("3 results are still waiting to be signed off. Settle them first, then change who signs off.");
  });
});

describe("who signs off a result, once play is under way", () => {
  it("(i) before the first card the change saves, even with a match drawn and unplayed", async () => {
    as(ids.free);
    expect((await signOffSettingsState(ids.free)).door, "the fixture's drawn match must not count as a card").toBeNull();
    expect(await saveTournamentSettings({ scoreApproval: "players", attestBy: "all" })).toEqual({ ok: true });
    expect(await rule(ids.free)).toEqual({ scoreApproval: "players", attestBy: "all" });
  });

  it("(ii) a first card in an open round refuses both fields, writes nothing, and says why", async () => {
    as(ids.cards);
    const voice = (await prisma.event.findUniqueOrThrow({ where: { id: ids.cards } })).voiceEntry;
    expect(await saveTournamentSettings({ scoreApproval: "players" })).toEqual({ ok: false, error: SIGN_OFF_CARDS_IN_REFUSAL });
    expect(await saveTournamentSettings({ attestBy: "opponent" })).toEqual({ ok: false, error: SIGN_OFF_CARDS_IN_REFUSAL });
    expect(await saveTournamentSettings({ scoreApproval: "players", attestBy: "all", voiceEntry: !voice })).toEqual({ ok: false, error: SIGN_OFF_CARDS_IN_REFUSAL });
    expect(await rule(ids.cards)).toEqual({ scoreApproval: "staff", attestBy: "marker" });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: ids.cards } })).voiceEntry, "a refused save wrote its other fields").toBe(voice);
  });

  it("(iii) a closed round with nothing waiting allows the change, and (v) leaves the signed-off card exactly as it was", async () => {
    as(ids.closed);
    expect((await signOffSettingsState(ids.closed)).door).toBeNull();
    const before = await prisma.scorecard.findUniqueOrThrow({ where: { id: ids.closedCard } });
    expect(await saveTournamentSettings({ scoreApproval: "players", attestBy: "opponent" })).toEqual({ ok: true });
    expect(await rule(ids.closed)).toEqual({ scoreApproval: "players", attestBy: "opponent" });
    expect(await prisma.scorecard.findUniqueOrThrow({ where: { id: ids.closedCard } })).toEqual(before);
    expect((await signOffSettingsState(ids.closed)).between, "between rounds the screen says it applies from the next card").toBe(true);
  });

  it("(iv) a closed round with results waiting refuses, with the count", async () => {
    as(ids.waiting);
    const refusal = { ok: false, error: signOffWaitingRefusal(2) };
    expect(await saveTournamentSettings({ scoreApproval: "players" })).toEqual(refusal);
    expect(await saveTournamentSettings({ attestBy: "all" })).toEqual(refusal);
    expect(await rule(ids.waiting)).toEqual({ scoreApproval: "staff", attestBy: "marker" });
  });

  it("(vi) an unrelated partial save, and the same two values resent, still save during play", async () => {
    as(ids.cards);
    const voice = (await prisma.event.findUniqueOrThrow({ where: { id: ids.cards } })).voiceEntry;
    expect(await saveTournamentSettings({ voiceEntry: !voice })).toEqual({ ok: true });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: ids.cards } })).voiceEntry).toBe(!voice);
    expect(await saveTournamentSettings({ scoreApproval: "staff", attestBy: "marker", voiceEntry: voice })).toEqual({ ok: true });
    as(ids.waiting);
    expect(await saveTournamentSettings({ scoreApproval: "staff", attestBy: "marker", scoreEntryWindow: "after" })).toEqual({ ok: true });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: ids.waiting } })).scoreEntryWindow).toBe("after");
  });

  it("(vii) a completed tournament is refused on its own sentence, not the open-round one", async () => {
    as(ids.done);
    const state = await signOffSettingsState(ids.done);
    expect(state.door?.why).toBe("completed");
    const res = await saveTournamentSettings({ scoreApproval: "players" });
    expect(res.ok).toBe(false);
    expect(res.error).toBe(state.door?.says);
    expect(res.error).toMatch(/completed/);
    expect(res.error).not.toBe(SIGN_OFF_CARDS_IN_REFUSAL);
    expect(await rule(ids.done)).toEqual({ scoreApproval: "staff", attestBy: "marker" });
  });
});
