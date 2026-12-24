import { beforeEach, describe, expect, it, vi } from "vitest";
import { MATCH_CHANGED_ELSEWHERE } from "@/lib/domain/pending-card";

/**
 * WHAT THE COMMITTEE READS WHERE A CONCESSION LANDS AS IT TYPES A RESULT (24 Dec 2026), at the desk and on a phone.
 *
 * What is written, and what a player reads, is `a-concession-and-a-typed-result-meet.audit.test.ts`, on real rows. Here is what
 * those rows leave out: the sentence the desk is answered with (its screen asks first: `score-entry-says-what-is-waiting.test.tsx`); an
 * organizer keeping a match on a phone, whose card words its question from the holes and would ask without saying it; and a
 * league's pair that did not turn up, stored in the same column, which conceded nothing. The database is a stand-in of one match.
 */
type Row = Record<string, unknown>;
const held = vi.hoisted(() => ({ match: {} as Record<string, unknown>, lands: null as null | Record<string, unknown>, writes: 0, lines: [] as unknown[] }));
vi.mock("@/lib/services/course-not-chosen", async (orig) => ({ ...(await orig<object>()), courseNotChosenRefusal: async () => null }));
vi.mock("@/lib/db", () => {
  const NAMES = [{ id: "ann", name: "zz-Ann" }, { id: "bea", name: "zz-Bea" }];
  const answer = (model: string, op: string) => async (a: { data?: object; where?: Record<string, unknown> }) => {
    if (model === "match" && op.startsWith("find")) return op === "findMany" ? [held.match] : { ...held.match, stage: { type: "Round Robin" } };
    if (model === "match" && op === "updateMany") {
      if (held.lands) Object.assign(held.match, held.lands);
      held.lands = null;
      if (["holes", "forfeitedBy"].some((column) => a.where?.[column] !== undefined && a.where[column] !== held.match[column])) return { count: 0 };
      held.writes += 1;
      Object.assign(held.match, a.data);
      return { count: 1 };
    }
    if (model === "player" && op === "findMany") return a.where && "id" in a.where ? NAMES : [];
    if (model === "auditLog" && op === "create") return held.lines.push(a.data), {};
    if (model === "stage" && op !== "findMany") return { id: "s", eventId: "e", type: "Round Robin", format: "Match Play", holes: 18, closedAt: null };
    if (model === "event" && op !== "findMany") return { id: "e", organizationId: "o", status: "live", scoreEntryBy: "players", scoreEntryWindow: "during" };
    return op === "findMany" ? [] : op.endsWith("Many") ? { count: 0 } : op === "count" ? 0 : null;
  };
  const prisma: object = new Proxy({}, { get: (_t, m: string) => (m === "then" ? undefined : m === "$transaction" ? async (f: ((db: object) => unknown) | unknown[]) => (typeof f === "function" ? f(prisma) : Promise.all(f)) : m === "$executeRaw" || m === "$queryRaw" ? async () => [] : new Proxy({}, { get: (_u, op: string) => answer(m, op) })) });
  return { prisma };
});
vi.mock("@/lib/auth", () => ({ getSession: async () => ({ eventId: "e", email: "zz-desk@example.invalid", name: "zz-Dee", role: "admin", viewRole: "admin", userId: "", accountId: "" }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/services/tournament-status", async (orig) => ({ ...(await orig<object>()), refuseScoreWriteIfCompleted: async () => null }));
const { applyMatchResult, keepMyMatchResult } = await import("@/app/actions/tournament");

const TWO_HOLES: ("A" | "B" | null)[] = ["A", "B", ...new Array<null>(16).fill(null)];
const standing = (): Row => ({
  id: "m", eventId: "e", stageId: "s", playerAId: "ann", playerBId: "bea", teamAId: "", teamBId: "", holes: JSON.stringify(TWO_HOLES),
  resultOnly: "", forfeitedBy: "", under: "", absentSide: "", enteredBy: "", enteredById: "", scoreStatus: "pending", attestedBy: "[]",
});
beforeEach(() => Object.assign(held, { match: standing(), lands: null, writes: 0, lines: [] }));

const atTheDesk = () => applyMatchResult("m", "B", "2&1", null, [TWO_HOLES]);
/** The desk's yes to "Replace that?", asked of this side's concession. */
const aYesFor = (side: string) => applyMatchResult("m", "B", "2&1", null, [TWO_HOLES], undefined, side);
const onAPhone = () => keepMyMatchResult("m", "B", "2&1", null, [TWO_HOLES]);
const TOLD =
  "Not saved. This match has been entered somewhere else since you opened it: zz-Bea conceded. Reload to see it. If that is wrong, enter the result again.";

describe("zz-Bea's concession lands as somebody of the Committee types zz-Bea won 2&1", () => {
  it("at the desk: nothing is written, and the refusal says who conceded and what to do", async () => {
    held.lands = { forfeitedBy: "bea" };
    const answer = await atTheDesk();
    expect(answer).toMatchObject({ ok: false, error: TOLD, match: { forfeitedBy: "bea", holes: JSON.stringify(TWO_HOLES) } });
    expect([held.writes, held.match.forfeitedBy, held.match.holes]).toEqual([0, "bea", JSON.stringify(TWO_HOLES)]);
    // The line in Recent changes speaks of a player's phone.
    expect(held.lines).toEqual([]);
  });

  it("on a phone: told the same words, and never asked a question that does not say it; pressed again, it is replaced", async () => {
    held.lands = { forfeitedBy: "bea" };
    const answer = await onAPhone();
    expect(answer).toMatchObject({ ok: false, error: TOLD });
    expect(answer.changed).toBeUndefined();
    expect(held.writes).toBe(0);
    expect(await onAPhone()).toMatchObject({ ok: true });
    expect([held.writes, held.match.forfeitedBy]).toEqual([1, ""]);
  });

  it("a pair recorded as not turning up in that moment conceded nothing: the match has changed, and nothing is written", async () => {
    held.lands = { forfeitedBy: "bea", absentSide: "bea" };
    const answer = await atTheDesk();
    expect(answer).toMatchObject({ ok: false, error: MATCH_CHANGED_ELSEWHERE, match: { forfeitedBy: "bea" } });
    expect([held.writes, held.match.absentSide]).toEqual([0, "bea"]);
  });

  it("CONTROL: a hole tapped elsewhere in that moment is still asked about, on a phone too", async () => {
    held.lands = { holes: JSON.stringify(["A", "B", "A", ...new Array<null>(15).fill(null)]) };
    const answer = await onAPhone();
    expect(answer).toMatchObject({ ok: false, error: MATCH_CHANGED_ELSEWHERE, changed: { result: false } });
    expect(held.writes).toBe(0);
  });

  it("a yes at the desk carries who the question said conceded: that one comes off, with one line in Recent changes", async () => {
    held.lands = { forfeitedBy: "bea" };
    expect((await atTheDesk()).match?.forfeitedBy).toBe("bea");
    expect(await aYesFor("bea")).toMatchObject({ ok: true });
    expect([held.writes, held.match.forfeitedBy]).toEqual([1, ""]);
    expect(held.lines).toMatchObject([{ action: "match.forfeit.undo", detail: "zz-Ann v zz-Bea: zz-Bea's concession was replaced by zz-Bea won 2&1, entered by zz-Dee." }]);
  });

  it.each([
    ["before the club reads the yes", { now: { forfeitedBy: "ann" } }],
    ["between that read and the write", { now: { forfeitedBy: "bea" }, lands: { forfeitedBy: "ann" } }],
  ])("the concession is changed to zz-Ann's while the question is open, %s: asked again by her name, and the first yes writes nothing", async (_when, { now, lands }: { now: Row; lands?: Row }) => {
    Object.assign(held.match, now);
    held.lands = lands ?? null;
    expect(await aYesFor("bea")).toMatchObject({ ok: false, error: TOLD.replace("zz-Bea conceded", "zz-Ann conceded"), changed: { result: true, conceded: true }, match: { forfeitedBy: "ann" } });
    expect([held.writes, held.match.forfeitedBy, held.lines]).toEqual([0, "ann", []]);
    expect(await aYesFor("ann"), "CONTROL: a yes for hers").toMatchObject({ ok: true });
    expect([held.writes, held.match.forfeitedBy]).toEqual([1, ""]);
  });

  it("the concession is taken back while the question is open: the match has changed, and the yes writes nothing", async () => {
    expect(await aYesFor("bea")).toMatchObject({ ok: false, error: MATCH_CHANGED_ELSEWHERE, match: { forfeitedBy: "" } });
    expect([held.writes, held.lines]).toEqual([0, []]);
  });

  it("CONTROL: with nothing in between, 2&1 is saved", async () => {
    expect(await atTheDesk()).toMatchObject({ ok: true });
    expect(held.writes).toBe(1);
  });
});
