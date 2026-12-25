import { beforeEach, expect, it, vi } from "vitest";
import { marginToHoles } from "@/lib/domain/match";
import { NO_NINES, resultOnlyColumn } from "@/lib/domain/result-only";

/**
 * 3&2, CONCEDED BY MISTAKE, AND 3&2 TYPED AGAIN TO PUT IT RIGHT (the review of #1777, 13 Dec 2026).
 *
 * The desk answered "already there" because the holes were the same, the screen said Saved, and the match still stood as
 * conceded. The desk's real result takes off a concession its page drew (Golf Product Lead, 24 Dec 2026), everywhere but in a
 * cup, where it is the organizer's to undo. The desk's own action is pressed here, on a stand-in database of one match;
 * `a-final-result-asks-first.audit.test.ts` does it on rows.
 */
const held = vi.hoisted(() => ({ match: {} as Record<string, unknown>, type: "Round Robin", writes: 0 }));
vi.mock("@/lib/services/course-not-chosen", async (orig) => ({ ...(await orig<object>()), courseNotChosenRefusal: async () => null }));
vi.mock("@/lib/db", () => {
  const answer = (model: string, op: string) => async (a: { data?: object }) => {
    if (model === "match" && op.startsWith("find")) return op === "findMany" ? [held.match] : { ...held.match, stage: { type: held.type } };
    if (model === "match" && op === "updateMany") return (held.writes += 1), Object.assign(held.match, a.data), { count: 1 };
    if (model === "stage" && op !== "findMany") return { id: "s", eventId: "e", type: held.type, format: "Match Play", holes: 18, closedAt: null };
    if (model === "event" && op !== "findMany") return { id: "e", organizationId: "o", status: "live", scoreEntryBy: "players", scoreEntryWindow: "during" };
    return op === "findMany" ? [] : op.endsWith("Many") ? { count: 0 } : op === "count" ? 0 : null;
  };
  const prisma: object = new Proxy({}, { get: (_t, m: string) => (m === "then" ? undefined : m === "$transaction" ? async (f: ((db: object) => unknown) | unknown[]) => (typeof f === "function" ? f(prisma) : Promise.all(f)) : m === "$executeRaw" || m === "$queryRaw" ? async () => [] : new Proxy({}, { get: (_u, op: string) => answer(m, op) })) });
  return { prisma };
});
vi.mock("@/lib/auth", () => ({ getSession: async () => ({ eventId: "e", email: "zz-desk@example.invalid", name: "Desk", role: "admin", viewRole: "admin", userId: "", accountId: "" }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/services/tournament-status", async (orig) => ({ ...(await orig<object>()), refuseScoreWriteIfCompleted: async () => null }));
const { applyMatchResult } = await import("@/app/actions/tournament");

const card = marginToHoles("A", "3&2", 18);
/** From a page that draws "Conceded by Ben", or one that draws nobody conceding. */
const again = (drew = "ben") => applyMatchResult("m", "A", "3&2", null, [card], undefined, drew);
const match = (forfeitedBy: string) => ({
  id: "m", eventId: "e", stageId: "s", playerAId: "ann", playerBId: "ben", teamAId: "", teamBId: "", holes: JSON.stringify(card),
  resultOnly: resultOnlyColumn(card, NO_NINES), forfeitedBy, under: "", absentSide: "", enteredBy: "", enteredById: "", scoreStatus: "pending", attestedBy: '["ben"]',
});
beforeEach(() => Object.assign(held, { type: "Round Robin", writes: 0, match: match("ben") }));

it("the concession comes off, and the result is as typed", async () => {
  expect(await again()).toMatchObject({ ok: true });
  expect(held.match).toMatchObject({ forfeitedBy: "", holes: JSON.stringify(card) });
});
it("CONTROL: with no concession it is already there, so nothing is written and the other side's signature stands", async () => {
  held.match = match("");
  expect(await again("")).toMatchObject({ ok: true });
  expect([held.writes, held.match.attestedBy]).toEqual([0, '["ben"]']);
});
it("in a cup the concession is the organizer's to undo, so a result typed again changes nothing there", async () => {
  held.type = "Team Session";
  expect(await again()).toMatchObject({ ok: true });
  expect([held.writes, held.match.forfeitedBy]).toEqual([0, "ben"]);
});
