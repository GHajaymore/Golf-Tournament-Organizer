import "dotenv/config";
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { asShown } from "./as-shown";
import { PrismaClient } from "@prisma/client";

/**
 * IN THE FIELD IS ONE ANSWER, AT EVERY DOOR (14 Dec 2026): a confirmed entry at your own address (`myPlayerIds`).
 *
 * Four people press. Ann is in the field. Wes was, and has withdrawn (or been disqualified). Pat is a member of the club who is
 * not in this event. And Kit withdrew once and was entered again, so there are two rows at Kit's address, the old one first and
 * spelled in capitals: whichever door asks, Kit is the confirmed one.
 *
 *   a round code's card   ends the moment its player leaves the field, and says what to do next
 *   a shared cost         is added by the people who share it, and by the organizers
 *   the messages          somebody who has left keeps the organizer's notices, to read, and their own line to the organizer
 *   everything else       a contest, a side game, a match to confirm: the confirmed entry signs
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
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: (...a: unknown[]) => unknown) => f }));

type Role = "admin" | "assistant" | "player";
let session: { userId: string; accountId: string; eventId: string; email: string; name: string; role: Role; viewRole: Role } | null = null;
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  getSession: async () => session,
}));

const { createPlaySession, getPlaySession } = await import("@/lib/play-auth");
const { NOT_IN_THIS_ROUND, playEndedWords } = await import("@/lib/play-ended");
const { savePlayCard } = await import("@/app/actions/play");
const { addExpense, recordSettlement, removeExpense, removeSettlement, updateExpense } = await import("@/app/actions/expenses");
const { requestContestEntry } = await import("@/app/actions/contests");
const { requestSideGameEntry } = await import("@/app/actions/side-games");
const { confirmMatch, disputeMatch } = await import("@/app/actions/tournament");
const { moneyFor } = await import("@/lib/services/expenses");
const { moneyShownTo } = await import("@/lib/services/money-shown");
const { membershipFor } = await import("@/lib/services/messaging");
const { canPostToScope, canReadScope, mutedWordsFor, visibleScopes } = await import("@/lib/domain/messaging");
const { generateAccessCode } = await import("@/lib/codes");

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-INTHEFIELD";
const CODE = generateAccessCode();
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();
const CARD = new Array(18).fill(4);

let eventId = "";
let stageId = "";
let matchId = "";
let flightId = "";
const id: Record<string, string> = {};

function signIn(who: string, role: Role = "player") {
  session = { userId: "", accountId: "", eventId, email: at(who), name: who, role, viewRole: role };
}
const leave = (who: string, status: "withdrawn" | "disqualified" | "confirmed") => prisma.player.update({ where: { id: id[who] }, data: { status } });

async function cleanup() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeEach(async () => {
  await cleanup();
  jar.clear();
  session = null;
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} medal`, status: "live", launchedAt: new Date(), shape: "single", format: "stroke", moneyMode: "split",
      scoreEntryBy: "players", scoreApproval: "players", attestBy: "opponent", playerAccess: "code",
      dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${Date.now()}`,
    },
  });
  eventId = event.id;
  stageId = (await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", accessCode: CODE } })).id;
  const pairs = await prisma.stage.create({ data: { eventId, position: 1, type: "Round Robin", format: "Match Play", holes: 18 } });
  flightId = (await prisma.group.create({ data: { eventId, name: "Flight A", position: 0 } })).id;
  const enter = async (key: string, name: string, email: string, status = "confirmed") =>
    void (id[key] = (await prisma.player.create({ data: { eventId, groupId: flightId, name: `${TAG} ${name}`, email, seed: Object.keys(id).length + 1, status } })).id);
  await enter("kit-before", "Kit Before", at("kit").toUpperCase(), "withdrawn");
  await enter("kit", "Kit Now", at("kit"));
  await enter("ann", "Ann", at("ann"));
  await enter("wes", "Wes", at("wes"));
  matchId = (
    await prisma.match.create({
      data: { eventId, stageId: pairs.id, groupId: flightId, round: 1, playerAId: id.ann, playerBId: id.kit, holes: JSON.stringify(new Array(18).fill("A")), scoreStatus: "pending", enteredById: id.ann, enteredBy: "ann" },
    })
  ).id;
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a card opened with the round's code", () => {
  const stored = async (who: string) => (await prisma.scorecard.findFirst({ where: { stageId, playerId: id[who] }, select: { strokes: true } }))?.strokes ?? null;

  it.each(["withdrawn", "disqualified"] as const)("ends when its player is %s, and the press says what to do next", async (status) => {
    await createPlaySession(stageId, id.wes, CODE);
    // CONTROL: in the field, the same phone keeps the card.
    expect((await getPlaySession())?.playerId).toBe(id.wes);
    expect((await savePlayCard(CARD)).ok).toBe(true);
    const before = await stored("wes");

    await leave("wes", status);
    expect(await getPlaySession()).toBeNull();
    const res = await savePlayCard(CARD.map(() => 3));
    expect(res).toMatchObject({ ok: false, error: "You're not in this round any more. Ask the organizer." });
    expect(await stored("wes"), "a score was written for somebody out of the field").toBe(before);

    // Put back in the field, the same phone goes on.
    await leave("wes", "confirmed");
    expect((await getPlaySession())?.playerId).toBe(id.wes);
  });

  it("tells somebody whose code was changed to enter the code again, which is what helps them", async () => {
    await createPlaySession(stageId, id.ann, CODE);
    await prisma.stage.update({ where: { id: stageId }, data: { accessCode: generateAccessCode() } });
    expect(await getPlaySession()).toBeNull();
    const words = await playEndedWords();
    expect(words).toContain("Enter the round code again");
    expect(words).not.toBe(NOT_IN_THIS_ROUND);
  });
});

describe("a shared cost", () => {
  const taxi = (paidBy: string) => addExpense({ description: "Taxi", amountCents: 3000, paidBy });
  const written = () => prisma.expense.count({ where: { eventId } });

  it("is refused from a member of the club who is not in this event, in words that say what to do, and nothing is written", async () => {
    signIn("pat");
    const res = await taxi(id.ann);
    expect(res.ok).toBe(false);
    expect(res.error).toContain("enter you first");
    expect(await written()).toBe(0);
    // The screen offers no box to somebody the press would refuse.
    expect((await moneyShownTo(session!, eventId)).canAddExpense).toBe(false);
  });

  it("CONTROL: is taken from a player, and from an organizer who does not play", async () => {
    signIn("ann");
    expect((await moneyShownTo(session!, eventId)).canAddExpense).toBe(true);
    expect((await taxi(id.ann)).ok).toBe(true);
    signIn("secretary", "admin");
    expect((await taxi(id.kit)).ok).toBe(true);
    expect(await written()).toBe(2);
  });

  describe("written by somebody who helped run the event, and does not now", () => {
    const changed = { description: "Minibus", amountCents: 9000 };
    let bill = "";
    let payment = "";
    beforeEach(async () => {
      signIn("rowan", "assistant");
      const added = await taxi(id.ann);
      expect(added.ok, added.error).toBe(true);
      bill = added.id!;
      const paid = await recordSettlement(id.kit, id.ann, 1000);
      expect(paid.ok, paid.error).toBe(true);
      payment = (await prisma.settlement.findFirstOrThrow({ where: { eventId }, select: { id: true } })).id;
    });

    it.each([
      ["changing the cost", () => updateExpense(bill, { ...changed, paidBy: id.ann })],
      ["removing the cost", () => removeExpense(bill)],
      ["undoing the payment", () => removeSettlement(payment)],
    ])("%s is refused in the words adding one is, and nothing moves", async (_what, press) => {
      signIn("rowan");
      const res = await press();
      expect(res.ok).toBe(false);
      expect(res.error).toContain("enter you first");
      expect(await prisma.expense.findUnique({ where: { id: bill }, select: { description: true, amountCents: true } })).toEqual({ description: "Taxi", amountCents: 3000 });
      expect(await prisma.settlement.count({ where: { id: payment } })).toBe(1);
    });

    it("no Edit and no Undo is offered that the press would refuse, and the staff are offered both", async () => {
      const offered = async (isStaff: boolean) => {
        const view = await moneyFor(eventId, at("rowan"), { name: "rowan", isStaff });
        return [view.expenses[0].canEdit, view.settlements[0].canRemove];
      };
      expect(await offered(false)).toEqual([false, false]);
      expect(await offered(true), "CONTROL: while they run it").toEqual([true, true]);
    });

    it("CONTROL: the same three presses are theirs while they run it", async () => {
      expect((await updateExpense(bill, { ...changed, paidBy: id.ann })).ok).toBe(true);
      expect((await removeSettlement(payment)).ok).toBe(true);
      expect((await removeExpense(bill)).ok).toBe(true);
    });
  });

  it("CONTROL: a player who has withdrawn still puts right, and takes away, the cost they wrote down", async () => {
    signIn("wes");
    const { id: own } = await taxi(id.wes);
    await leave("wes", "withdrawn");
    expect((await moneyFor(eventId, at("wes"), { name: "wes" })).expenses[0].canEdit).toBe(true);
    expect((await updateExpense(own!, { description: "Taxi back", amountCents: 2500, paidBy: id.wes })).ok).toBe(true);
    expect((await removeExpense(own!)).ok).toBe(true);
  });
});

describe("an old entry at the same address does not answer for the new one", () => {
  it("a contest and a side game are joined by the confirmed entry", async () => {
    const pin = await prisma.contest.create({ data: { eventId, stageId, kind: "closest-pin", name: "", hole: 7, entryMode: "opt-in" } });
    const twos = await prisma.sideGame.create({ data: { eventId, stageId, kind: "low-gross", buyInCents: 500, entryMode: "opt-in" } });
    signIn("kit");
    expect((await requestContestEntry(pin.id, true)).ok).toBe(true);
    expect((await requestSideGameEntry(twos.id, true)).ok).toBe(true);
    expect((await prisma.contestEntry.findMany({ where: { contestId: pin.id } })).map((e) => e.playerId)).toEqual([id.kit]);
    expect((await prisma.sideGameEntry.findMany({ where: { sideGameId: twos.id } })).map((e) => e.playerId)).toEqual([id.kit]);
  });

  it("a result is confirmed by the confirmed entry, and somebody who has left signs nothing", async () => {
    signIn("kit");
    const res = await confirmMatch(matchId, await asShown(matchId));
    expect(res, res.ok ? "" : res.error).toMatchObject({ ok: true, status: "confirmed" });

    await prisma.match.update({ where: { id: matchId }, data: { scoreStatus: "pending", attestedBy: "[]", confirmedById: null, confirmedBy: "" } });
    await leave("kit", "withdrawn");
    expect(await confirmMatch(matchId, await asShown(matchId))).toEqual({ ok: false, error: "You can only confirm a match you played in." });
    expect((await prisma.match.findUnique({ where: { id: matchId } }))?.scoreStatus).toBe("pending");
  });

  it.each(["withdrawn", "disqualified"] as const)("a result is disputed by the players in the match, and not by somebody %s", async (status) => {
    const standing = async () => (await prisma.match.findUnique({ where: { id: matchId } }))?.scoreStatus;
    signIn("kit");
    await leave("kit", status);
    expect(await disputeMatch(matchId, await asShown(matchId))).toEqual({ ok: false, error: "Only the players in a match, or the committee, can dispute its result." });
    expect(await standing()).toBe("pending");
    // CONTROL: in the field, the same press is theirs.
    await leave("kit", "confirmed");
    expect(await disputeMatch(matchId, await asShown(matchId))).toEqual({ ok: true });
    expect(await standing()).toBe("disputed");
  });

  it("the messages are the confirmed entry's", async () => {
    const ctx = await membershipFor({ email: at("kit"), role: "player" }, eventId);
    expect(ctx?.playerId).toBe(id.kit);
    expect(ctx?.leftPlayerId ?? null).toBeNull();
  });
});

describe("somebody who has left the field, in the messages", () => {
  it.each(["withdrawn", "disqualified"] as const)("%s: reads the organizer's notices, cannot post there, and is told why", async (status) => {
    await leave("wes", status);
    const ctx = (await membershipFor({ email: at("wes"), role: "player" }, eventId))!;
    expect(ctx.playerId).toBeNull();
    expect(canReadScope(ctx, "event:")).toBe(true);
    expect(canPostToScope(ctx, "event:")).toBe(false);
    expect(mutedWordsFor(ctx, "event:")).toBe("You're not playing in this event now, so you can read this but not post. Ask the organizer if that is wrong.");
    // Their own line to the organizer stays: it is where they are told to ask.
    expect(canPostToScope(ctx, `desk:${id.wes}`)).toBe(true);
    expect(mutedWordsFor(ctx, `desk:${id.wes}`)).toBe("");
    // And nothing a flight, a round or a match holds.
    expect(visibleScopes(ctx).filter((k) => /^(flight|round|match|team|foursome):/.test(k))).toEqual([]);
  });

  it("CONTROL: a player in the field is in their flight and their round, and is told no such thing", async () => {
    const ctx = (await membershipFor({ email: at("ann"), role: "player" }, eventId))!;
    expect(canReadScope(ctx, `flight:${flightId}`)).toBe(true);
    expect(visibleScopes(ctx).some((k) => k.startsWith("round:"))).toBe(true);
    expect(mutedWordsFor(ctx, "event:")).toBe("");
  });

  it("CONTROL: a member of the club who is not entered is in none of the event's conversations", async () => {
    const ctx = (await membershipFor({ email: at("pat"), role: "player" }, eventId))!;
    expect(canReadScope(ctx, "event:")).toBe(false);
  });
});
