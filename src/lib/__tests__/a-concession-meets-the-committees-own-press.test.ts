import { beforeEach, describe, expect, it, vi } from "vitest";
import { MATCH_CHANGED_ELSEWHERE } from "@/lib/domain/pending-card";
import type { ResultOnly } from "@/lib/domain/result-only";

/**
 * WHAT IS READ WHERE A TYPED RESULT MEETS A CONCESSION ITS PAGE DID NOT DRAW (24 Dec 2026), word for word.
 *
 * What is written is `a-concession-and-a-typed-result-meet.audit.test.ts`, on real rows; who may take a concession off is the
 * table in `concession-stands.test.ts`. Here are the sentences of the ruling (Golf Product Lead, sheet s, 1c), typed out: the
 * desk's (its screen asks first: `score-entry-says-what-is-waiting.test.tsx`), an organizer's on a phone, whose card words its
 * question from the holes and would ask without saying it, a player's, and for a league's pair that did not turn up, stored in
 * the same column, which conceded nothing. The same words, whether it was recorded three hours before the press or as it was
 * being saved. The database is a stand-in of one match.
 */
type Row = Record<string, unknown>;
const held = vi.hoisted(() => ({ match: {} as Record<string, unknown>, lands: null as null | Record<string, unknown>, writes: 0, lines: [] as unknown[], asked: [] as string[], noLine: "" }));
vi.mock("@/lib/services/course-not-chosen", async (orig) => ({ ...(await orig<object>()), courseNotChosenRefusal: async () => null }));
vi.mock("@/lib/db", () => {
  const NAMES = [{ id: "ann", name: "zz-Ann" }, { id: "bea", name: "zz-Bea" }];
  const answer = (model: string, op: string) => async (a: { data?: object; where?: Record<string, unknown> }) => {
    held.asked.push(`${model}.${op}`);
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
    if (model === "auditLog" && op === "create") {
      if (held.noLine !== "" && (a.data as { action?: string }).action === held.noLine) throw new Error("the line could not be written");
      return held.lines.push(a.data), {};
    }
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
// It remembers a round it has marked, so the second result of the same day would ask the database nothing.
vi.mock("@/lib/services/score-day", async (orig) => ({ ...(await orig<object>()), markScoreDay: async () => void held.asked.push("the day") }));
const { applyMatchResult, keepMyMatchResult } = await import("@/app/actions/tournament");
const { landedMeanwhile } = await import("@/lib/services/final-result");
const { concessionMark } = await import("@/lib/domain/concession-stands");
const { marginToHoles } = await import("@/lib/domain/match");
const { NO_NINES, resultOnlyColumn } = await import("@/lib/domain/result-only");

const TWO_HOLES: ("A" | "B" | null)[] = ["A", "B", ...new Array<null>(16).fill(null)];
const standing = (): Row => ({
  id: "m", eventId: "e", stageId: "s", playerAId: "ann", playerBId: "bea", teamAId: "", teamBId: "", holes: JSON.stringify(TWO_HOLES),
  resultOnly: "", forfeitedBy: "", under: "", absentSide: "", enteredBy: "", enteredById: "", scoreStatus: "pending", attestedBy: "[]",
});
beforeEach(() => Object.assign(held, { match: standing(), lands: null, writes: 0, lines: [], asked: [], noLine: "" }));

const atTheDesk = () => applyMatchResult("m", "B", "2&1", null, [TWO_HOLES]);
/** From a page that drew this side's concession, and the desk's yes to "Replace that?" about it: one meaning, and one argument. */
const aYesFor = (side: string) => applyMatchResult("m", "B", "2&1", null, [TWO_HOLES], undefined, side);
const onAPhone = (drew?: string) => keepMyMatchResult("m", "B", "2&1", null, [TWO_HOLES], undefined, undefined, drew);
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

  it("on a phone: told the same words, and never asked a question that does not say it; pressed again on the same page, told again", async () => {
    held.lands = { forfeitedBy: "bea" };
    for (const press of ["the first", "the same page again"]) {
      const answer = await onAPhone();
      expect(answer, press).toMatchObject({ ok: false, error: TOLD });
      expect(answer.changed, press).toBeUndefined();
    }
    expect([held.writes, held.match.forfeitedBy]).toEqual([0, "bea"]);
    // Reloaded, the page draws "Conceded by zz-Bea", and says so with the press.
    expect(await onAPhone("bea"), "reloaded").toMatchObject({ ok: true });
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

describe("recorded hours before, on a page from before it", () => {
  it("the desk is told the same words and may ask; the same press again is asked again", async () => {
    Object.assign(held.match, { forfeitedBy: "bea" });
    for (const press of ["the first", "and again"]) {
      expect(await atTheDesk(), press).toMatchObject({ ok: false, error: TOLD, changed: { holes: TWO_HOLES, result: true, conceded: true }, match: { forfeitedBy: "bea" } });
    }
    expect([held.writes, held.match.forfeitedBy, held.lines]).toEqual([0, "bea", []]);
  });

  it("from a page that drew it: saved with no question, and Recent changes names the concession that went (case 11)", async () => {
    Object.assign(held.match, { forfeitedBy: "bea" });
    expect(await aYesFor("bea")).toMatchObject({ ok: true });
    expect(held.lines).toMatchObject([{ action: "match.forfeit.undo", detail: "zz-Ann v zz-Bea: zz-Bea's concession was replaced by zz-Bea won 2&1, entered by zz-Dee." }]);
  });

  it("a page that drew a pair not turning up: saved, and no line says that anybody conceded", async () => {
    Object.assign(held.match, { forfeitedBy: "bea", absentSide: "bea" });
    expect(await aYesFor(concessionMark({ forfeitedBy: "bea", absentSide: "bea" }))).toMatchObject({ ok: true });
    expect([held.writes, held.match.forfeitedBy, held.lines]).toEqual([1, "", []]);
  });

  // The review of ac670efed, point 4: the result is stored by then, so a line that fails is not the press's failure.
  it("the line for Recent changes cannot be written: the result is stored and said to be, and all that follows a result still runs", async () => {
    /** What the club did after the result went in, but for the line itself. */
    const after = () => held.asked.slice(held.asked.indexOf("match.updateMany") + 1).filter((did) => did !== "auditLog.create");
    Object.assign(held.match, { forfeitedBy: "bea" });
    expect(await aYesFor("bea")).toMatchObject({ ok: true });
    const whole = after();
    expect(whole, "CONTROL: the day follows a result").toContain("the day");
    Object.assign(held, { match: { ...standing(), forfeitedBy: "bea" }, lines: [], asked: [], noLine: "match.forfeit.undo" });
    expect(await aYesFor("bea")).toMatchObject({ ok: true });
    expect([held.match.forfeitedBy, held.lines]).toEqual(["", []]);
    expect(after(), "the day, the prizes or the draw were not asked about").toEqual(whole);
  });
});

/* The one worder, handed the row as it stands: what a player reads, and what is written down of it. */
describe("a player's typed result", () => {
  const holes = marginToHoles("B", "2&1", 18);
  const aPlayers = (over: Row, nines: ResultOnly = NO_NINES) => {
    Object.assign(held.match, over);
    const match = { id: "m", eventId: "e", forfeitedBy: "", absentSide: "" };
    return landedMeanwhile({ match, total: 18, writing: { holes, resultOnly: resultOnlyColumn(holes, nines) }, startedFrom: [TWO_HOLES], pressed: true, by: "player", drew: "bea", cup: false, phoneOf: "zz-Bea" });
  };

  it("zz-Bea conceded: who conceded, who won, what to do; and one line for the Committee", async () => {
    const answer = await aPlayers({ forfeitedBy: "bea" });
    expect(answer?.error).toBe("Not saved. The organizer recorded that zz-Bea conceded this match, so zz-Ann is the winner. Reload to see it. If that is wrong, tell the organizer.");
    expect(answer?.changed, "a player is never asked").toBeUndefined();
    expect(held.lines).toMatchObject([
      { action: "match.result-not-taken", detail: "zz-Ann v zz-Bea: a result sent from zz-Bea's phone (zz-Bea won 2&1) was not taken, because the match had been conceded." },
    ]);
  });

  // The review of ac670efed, point 5: her phone forgets its copy, so what she typed is on the record or nowhere.
  it.each<[string, ResultOnly, string]>([
    ["both nines", { front: "A", back: "B" }, "zz-Bea won 2&1; front nine zz-Ann, back nine zz-Bea"],
    ["one nine, the other not known yet", { front: "H", back: null }, "zz-Bea won 2&1; front nine halved"],
  ])("with a Nassau's %s: the line says them too", async (_which, nines, said) => {
    await aPlayers({ forfeitedBy: "bea" }, nines);
    expect(held.lines).toMatchObject([{ detail: `zz-Ann v zz-Bea: a result sent from zz-Bea's phone (${said}) was not taken, because the match had been conceded.` }]);
  });

  it("zz-Bea's pair did not turn up (case 16): the ruling's other sentence, kept on the phone, and no line that says it was conceded", async () => {
    const answer = await aPlayers({ forfeitedBy: "bea", absentSide: "bea" });
    expect(answer).toMatchObject({ ok: false, stopped: "kept", error: "Not saved. The organizer recorded that zz-Bea did not turn up for this match. Reload to see it. If that is wrong, tell the organizer." });
    expect([answer?.changed, held.lines]).toEqual([undefined, []]);
  });
});
