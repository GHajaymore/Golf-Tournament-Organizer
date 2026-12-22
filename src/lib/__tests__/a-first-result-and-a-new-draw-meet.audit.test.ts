import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * n14 (S4), HARD CASES WRITTEN BEFORE THE BUILD (Test Engineer, 22 Dec 2026): A FIRST KNOCKOUT RESULT AND A NEW DRAW AT
 * THE SAME MOMENT. Red on main until the lock PR; the CONTROL rows are green on main and must stay green.
 *
 * `recordBracketWinner` (actions/tournament.ts) takes no lock: it reads the draw, writes it down UNCONDITIONALLY, then
 * writes the result. The doors that make a new draw on main (closing the qualifying round, `closingAsksTheDraw`; a card
 * corrected in a closed round, `drawAgainIfClosed`) ask "has anybody played?" by counting results, with no lock either.
 * And the draw's own press (`setBracketWinner`) sends only a tie's PLACE and a winner, so a page drawn before the new
 * draw records its winner against whoever now holds that place.
 *
 * THE DRAW, BY HAND (as `a-corrected-card-asks-the-draw-again.audit.test.ts`): one medal, then a bracket, top four.
 * Ann 70, Bob 72, Cal 74, Dee 77, Eve 78. First against fourth, second against third: ANN v DEE, Bob v Cal. Eve's card
 * was added up wrong and is a 71: Ann 70, Eve 71, Bob 72, Cal 74, so ANN v CAL, Eve v Bob, and Dee is out. The tie in
 * the first place ("winners-0-0") holds Ann in both draws; only her opponent changes.
 *
 * THE ABSOLUTE ROW: the secretary presses "Ann won" on the tie she was shown, Ann v Dee. Recorded on the new draw that
 * is ANN BEAT CAL, a match nobody played. Right (the brief, 22 Dec; PE review of build 2, S4; QA gate of build 2, "the
 * report that outlives the draw": "no result against somebody not played"):
 *   - a result is only ever recorded on the tie the person saw (Ann v Dee), or refused in words;
 *   - what the draw's own press SAYS is what the Bracket then holds: "The draw has changed" means the new draw stands;
 *   - the new draw is never undone by a result that read the old one.
 * The app already has the sentence for a stale tie, at two doors: "The draw has changed: that place now holds a
 * different tie. Reload and record it again." (`recordTieResult`) and "The draw has changed since that was reported, so
 * it was set aside." (`approveBracketReport`). The stale rows ask for that sentence family (/draw has changed/i); the
 * Golf Product Lead may word it (question 2 in the hard-cases table).
 *
 * WHAT A CURE MAY CHOOSE. The draw's press must learn which tie the page showed. The ONE adapter below passes the two
 * players the page drew (`seen`, as `recordTieResult` already takes them) as a third argument main ignores; a cure that
 * names them another way changes that adapter only. The races assert one truth whichever press wins.
 *
 * THE RACES ARE REAL, NOT SEQUENTIAL. The app's client (`@/lib/db`) is wrapped so the other press is STARTED at an
 * exact point of this one, then runs until it has finished OR is seen waiting on a lock in `pg_stat_activity`, so a
 * cure that locks is never deadlocked by the test:
 *   S1. the close lands between the result's read of the draw and its first write (the PE's S4, by the door main has);
 *   S2. Eve's correction lands between the result's write of the draw and the result's own row;
 *   S3. the result arrives while the close holds the tournament (after its checks, before its write), and its row is
 *       held until the close has asked the draw (or is waiting on the result's lock).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-first-result-and-a-new-draw-meet.audit.test.ts
 */

type Fires = (model: string, operation: string, args: unknown) => boolean;
/** One-shot: the first query that `when` matches runs `run` to its end, then goes on. */
const raced = vi.hoisted(() => ({ arms: [] as { when: Fires; run: () => Promise<void> }[], ran: 0 }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  return {
    prisma: new Client().$extends({
      query: {
        $allModels: {
          async $allOperations({ model, operation, args, query }) {
            const at = raced.arms.findIndex((a) => a.when(String(model), String(operation), args));
            if (at >= 0) {
              const [arm] = raced.arms.splice(at, 1);
              await arm.run();
              raced.ran += 1;
            }
            return query(args);
          },
        },
      },
    }),
  };
});

const TAG = "zz-draw-meets";
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();
let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { approveBracketReport, recordTieResult, reportBracketResult, saveScorecard, setBracketWinner, setRoundClosed } = await import("@/app/actions/tournament");
const { loadEventStateUncached } = await import("@/lib/services/tournament");

/** Fixtures, reads and the lock watch: a plain client, so nothing here ever fires an arm. */
const watch = new PrismaClient();

type Answer = { ok: boolean; error?: string; said?: string };
const ROUND = { Ann: 70, Bob: 72, Cal: 74, Dee: 77, Eve: 78 };
type Who = keyof typeof ROUND;
/** A whole card adding up to `total` on a par of 72: fours, with the odd strokes on the last holes. */
const card = (total: number) => Array.from({ length: 18 }, (_, i) => 4 + (17 - i < Math.abs(total - 72) ? Math.sign(total - 72) : 0));
const FIRST = "winners-0-0";
const OLD = ["Ann v Dee", "Bob v Cal"];
const NEW = ["Ann v Cal", "Eve v Bob"];

/** THE ONE ADAPTER: the draw's press, as a page that drew `seen` sends it. Main takes (key, winner) and ignores the rest. */
const pressOnTheDraw = setBracketWinner as unknown as (key: string, winnerId: string, seen: string[]) => Promise<Answer>;

async function answered(press: () => Promise<Answer>): Promise<Answer> {
  try {
    return await press();
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Refused, and in words that tell the person why: never a lookup's or a crash's sentence. */
const NOT_A_REASON = [/^That tie isn't in the draw\.$/, /something went wrong/i, /^Not authenticated$/, /prisma|P20\d\d|transaction/i];
function refusedInWords(a: Answer, who: string): void {
  expect(a.ok, `${who}: TAKEN, on a tie that no longer holds the two players the page showed`).toBe(false);
  const words = a.error ?? "";
  expect(words.trim().length, `${who}: refused with no words at all`).toBeGreaterThan(0);
  for (const bad of NOT_A_REASON) expect(words, `${who}: refused in words that do not say why`).not.toMatch(bad);
}

/** Until the other press has finished or is waiting on a lock (at most 8 s, then said, never thrown into the app). */
const timedOut: string[] = [];
async function somebodyWaits(): Promise<boolean> {
  const [row] = await watch.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`;
  return (row?.n ?? 0) > 0;
}
type Racer<T> = { done: Promise<T>; settled: boolean };
function start<T>(press: () => Promise<T>): Racer<T> {
  const r = { settled: false } as Racer<T>;
  r.done = press().finally(() => {
    r.settled = true;
  });
  r.done.catch(() => {});
  return r;
}
async function letItRun(r: { settled: boolean }, what: string): Promise<void> {
  const end = Date.now() + 8_000;
  while (!r.settled && !(await somebodyWaits())) {
    if (Date.now() > end) {
      timedOut.push(`TIMEOUT: ${what} neither finished nor waited on a lock within 8 s`);
      return;
    }
    await new Promise((res) => setTimeout(res, 25));
  }
}
const dataOf = (args: unknown) => (args as { data?: unknown } | undefined)?.data;
const writes = (args: unknown, column: string) => {
  const data = dataOf(args);
  return typeof data === "object" && data !== null && column in (data as Record<string, unknown>);
};
const WRITE = new Set(["create", "createMany", "upsert", "update", "updateMany"]);
/** The result's own row, by any write a cure may use. */
const resultRow: Fires = (model, op) => model === "BracketWinner" && WRITE.has(op);
/** The result's first write: the draw written down, or (a cure) the row itself. */
const resultFirstWrite: Fires = (model, op, args) => resultRow(model, op, args) || (model === "Event" && WRITE.has(op) && writes(args, "bracketDraw"));

const staff = (eventId: string) => {
  session = { eventId, email: at("staff"), viewRole: "admin", name: `${TAG} staff`, role: "admin", userId: `${TAG}-user`, accountId: "" };
};
const asPlayer = (eventId: string, who: Who) => {
  session = { eventId, email: at(`${eventId}.${who}`), viewRole: "player", name: `${TAG} ${who}`, role: "player" };
};

let organizationId = "";
let n = 0;
/** The medal closed and the draw published, Ann v Dee and Bob v Cal; nothing played. */
async function closedMedal() {
  n += 1;
  const { id: eventId } = await watch.event.create({
    data: {
      organizationId, name: `${TAG} ${n}`, status: "live", shape: "series", dates: "", course: "", city: "", address: "", regDeadline: "",
      format: "stroke", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", shareToken: `${TAG}-${process.pid}-${n}-${Date.now()}`,
    },
    select: { id: true },
  });
  const groupId = (await watch.group.create({ data: { eventId, name: "A", position: 0 } })).id;
  const medal = (await watch.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" } })).id;
  await watch.stage.create({ data: { eventId, position: 1, type: "Bracket Stage", format: "Match Play", holes: 18 } });
  const id = {} as Record<Who, string>;
  for (const [i, w] of (Object.keys(ROUND) as Who[]).entries()) {
    id[w] = (await watch.player.create({ data: { eventId, groupId, name: `${TAG} ${w}`, email: at(`${eventId}.${w}`), handicap: 0, seed: i + 1, status: "confirmed" } })).id;
    await watch.scorecard.create({ data: { eventId, stageId: medal, playerId: id[w], strokes: JSON.stringify(card(ROUND[w])) } });
  }
  staff(eventId);
  expect((await setRoundClosed(medal, true, true)).ok).toBe(true);
  expect(await ties(eventId), "CONTROL: closing the medal published Ann v Dee").toEqual(OLD);
  return { eventId, medal, id };
}
type World = Awaited<ReturnType<typeof closedMedal>>;

async function ties(eventId: string): Promise<string[]> {
  const state = (await loadEventStateUncached(eventId))!;
  return state.brackets.winners.rounds[0].matches.map((m) => [m.a.name, m.b.name].map((x) => x.replace(`${TAG} `, "")).join(" v "));
}
const results = (eventId: string) => watch.bracketWinner.findMany({ where: { eventId }, select: { key: true, winnerId: true, result: true } });
/** Eve's 71, and Round 1 reopened for it first when `open`: the draw stays as published while the round is open. */
async function eveCorrected(w: World, open: boolean) {
  if (open) expect((await setRoundClosed(w.medal, false)).ok).toBe(true);
  expect((await saveScorecard(w.medal, w.id.Eve, card(71))).ok).toBe(true);
}

/** The one truth after a race: a result only on the tie its press saw; what was said is what the Bracket holds. */
async function oneTruth(w: World, result: Answer, said: string[]) {
  expect(timedOut, timedOut.join(" ")).toEqual([]);
  const drawn = await ties(w.eventId);
  const rows = await results(w.eventId);
  for (const r of rows) {
    expect(r.key, "a result on a tie nobody pressed").toBe(FIRST);
    expect(r.winnerId).toBe(w.id.Ann);
    expect(drawn[0], `Ann is recorded as the winner of ${drawn[0]}, and she played Dee`).toBe("Ann v Dee");
  }
  if (rows.length === 0) refusedInWords(result, "the first result");
  const lines = await watch.auditLog.findMany({ where: { eventId: w.eventId, action: "round-closed" }, select: { detail: true } });
  const toldChanged = [...said, ...lines.map((l) => l.detail)].some((s) => /draw has changed/i.test(s));
  if (toldChanged) expect(drawn, "the close said (and Recent changes records) 'The draw has changed', but the Bracket holds the OLD draw: the first result wrote it back").toEqual(NEW);
  if (drawn.join() === NEW.join()) expect(rows, "the new draw stands, so no result read off the old one is in it").toEqual([]);
}

beforeAll(async () => {
  const clubs = await watch.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  await watch.event.deleteMany({ where: { organizationId: { in: clubs.map((c) => c.id) } } });
  await watch.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  organizationId = (await watch.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
}, 60_000);
beforeEach(() => {
  raced.arms = [];
  raced.ran = 0;
  timedOut.length = 0;
});
afterAll(async () => {
  try {
    const clubs = await watch.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
    await watch.event.deleteMany({ where: { organizationId: { in: clubs.map((c) => c.id) } } });
    await watch.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  } finally {
    await watch.$disconnect();
  }
});

describe("CONTROLS (green on main, and stay green)", () => {
  it("C1. nothing changed: 'Ann won' on Ann v Dee is recorded, on Ann v Dee", async () => {
    const w = await closedMedal();
    expect(await answered(() => pressOnTheDraw(FIRST, w.id.Ann, [w.id.Ann, w.id.Dee]))).toMatchObject({ ok: true });
    expect(await ties(w.eventId)).toEqual(OLD);
    expect(await results(w.eventId)).toMatchObject([{ key: FIRST, winnerId: w.id.Ann }]);
  });

  it("C2. Eve's card corrected first, then a page drawn AFTER it: 'Ann won' on Ann v Cal is recorded, on Ann v Cal", async () => {
    const w = await closedMedal();
    await eveCorrected(w, false);
    expect(await ties(w.eventId)).toEqual(NEW);
    expect(await answered(() => pressOnTheDraw(FIRST, w.id.Ann, [w.id.Ann, w.id.Cal]))).toMatchObject({ ok: true });
    expect(await ties(w.eventId)).toEqual(NEW);
    expect(await results(w.eventId)).toMatchObject([{ key: FIRST, winnerId: w.id.Ann }]);
  });

  it("C3. the To play list, from a page drawn before the correction: refused, 'The draw has changed', nothing recorded", async () => {
    const w = await closedMedal();
    await eveCorrected(w, false);
    const res = await answered(() => recordTieResult({ key: FIRST, players: [w.id.Ann, w.id.Dee], winnerId: w.id.Ann, how: "played", margin: "3&2" }));
    refusedInWords(res, "the To play list");
    expect(res.error).toMatch(/draw has changed/i);
    expect(await ties(w.eventId)).toEqual(NEW);
    expect(await results(w.eventId)).toEqual([]);
  });

  it("C4. Ann's report, nothing changed, approved: Ann beat Dee 3&2", async () => {
    const w = await closedMedal();
    asPlayer(w.eventId, "Ann");
    expect(await reportBracketResult(FIRST, w.id.Ann, "3&2")).toMatchObject({ ok: true });
    staff(w.eventId);
    expect(await approveBracketReport(FIRST)).toEqual({ ok: true });
    expect(await ties(w.eventId)).toEqual(OLD);
    expect(await results(w.eventId)).toMatchObject([{ key: FIRST, winnerId: w.id.Ann, result: "3&2" }]);
  });

  it("C5. the result first, then Eve's correction: the draw stands as played, Ann beat Dee", async () => {
    const w = await closedMedal();
    expect(await answered(() => pressOnTheDraw(FIRST, w.id.Ann, [w.id.Ann, w.id.Dee]))).toMatchObject({ ok: true });
    await eveCorrected(w, false);
    expect(await ties(w.eventId)).toEqual(OLD);
    expect(await results(w.eventId)).toMatchObject([{ key: FIRST, winnerId: w.id.Ann }]);
  });
});

describe("n14: a result from before the new draw, saved after it (RED on main)", () => {
  it("1. the draw's own press, on a page drawn before Eve's correction: refused, 'The draw has changed'; never Ann beat Cal", async () => {
    const w = await closedMedal();
    await eveCorrected(w, false);
    expect(await ties(w.eventId), "CONTROL: the correction drew again").toEqual(NEW);
    const res = await answered(() => pressOnTheDraw(FIRST, w.id.Ann, [w.id.Ann, w.id.Dee]));
    refusedInWords(res, "the draw's press");
    expect(res.error).toMatch(/draw has changed/i);
    expect(await ties(w.eventId), "the new draw was undone").toEqual(NEW);
    expect(await results(w.eventId), "Ann is recorded as beating Cal, whom she never played").toEqual([]);
  });

  it("2. QUEUED: Ann's report 'I beat Dee 3&2', filed before the correction and approved after it: refused; never Ann beat Cal", async () => {
    const w = await closedMedal();
    asPlayer(w.eventId, "Ann");
    expect(await reportBracketResult(FIRST, w.id.Ann, "3&2")).toMatchObject({ ok: true });
    staff(w.eventId);
    await eveCorrected(w, false);
    expect(await ties(w.eventId), "CONTROL: a waiting report is not a result, so the correction drew again").toEqual(NEW);
    const res = await answered(() => approveBracketReport(FIRST));
    refusedInWords(res, "Approve");
    expect(res.error).toMatch(/draw has changed/i);
    expect(await ties(w.eventId)).toEqual(NEW);
    expect(await results(w.eventId), "Ann is recorded as beating Cal 3&2, a match nobody played").toEqual([]);
  });
});

describe("n14: the first result and a new draw at the same moment (S1, S2, S3 RED on main)", () => {
  it("S1. the close (Eve's 71 in) lands between the result's read of the draw and its first write: one truth", async () => {
    const w = await closedMedal();
    await eveCorrected(w, true);
    expect(await ties(w.eventId), "CONTROL: open, the draw is as published").toEqual(OLD);
    const other: { close?: Racer<Answer> } = {};
    raced.arms.push({
      when: resultFirstWrite,
      run: async () => {
        const close = start(() => answered(() => setRoundClosed(w.medal, true, true)));
        other.close = close;
        await letItRun(close, "the close");
      },
    });
    const result = await answered(() => pressOnTheDraw(FIRST, w.id.Ann, [w.id.Ann, w.id.Dee]));
    expect(raced.ran, "the result never reached its write: this step did not run").toBe(1);
    expect(other.close, "the close was never pressed").toBeDefined();
    const closed = await other.close!.done;
    expect(closed.ok || /try again/i.test(closed.error ?? ""), `the close: ${JSON.stringify(closed)}`).toBe(true);
    await oneTruth(w, result, [closed.said ?? ""]);
  });

  it("S2. Eve's correction (round closed) lands between the result's write of the draw and its row: one truth", async () => {
    const w = await closedMedal();
    const other: { fix?: Racer<Answer> } = {};
    raced.arms.push({
      when: resultRow,
      run: async () => {
        const fix = start(() => answered(() => saveScorecard(w.medal, w.id.Eve, card(71))));
        other.fix = fix;
        await letItRun(fix, "Eve's correction");
      },
    });
    const result = await answered(() => pressOnTheDraw(FIRST, w.id.Ann, [w.id.Ann, w.id.Dee]));
    expect(raced.ran, "the result never reached its row: this step did not run").toBe(1);
    expect(other.fix, "the correction was never saved").toBeDefined();
    expect((await other.fix!.done).ok, "Eve's 71 is a card: it is kept, whatever the draw does").toBe(true);
    await oneTruth(w, result, []);
  });

  it("S3. the result arrives while the close holds the tournament, and its row waits for the close to ask the draw: one truth", async () => {
    const w = await closedMedal();
    await eveCorrected(w, true);
    const other: { result?: Racer<Answer>; close?: Racer<Answer> } = {};
    raced.arms.push({
      when: (model, op, args) => model === "Stage" && WRITE.has(op) && writes(args, "closedAt"),
      run: async () => {
        const result = start(() => answered(() => pressOnTheDraw(FIRST, w.id.Ann, [w.id.Ann, w.id.Dee])));
        other.result = result;
        await letItRun(result, "the result");
      },
    });
    raced.arms.push({
      when: resultRow,
      run: async () => {
        if (other.close) await letItRun(other.close, "the close's asking of the draw");
      },
    });
    const close = start(() => answered(() => setRoundClosed(w.medal, true, true)));
    other.close = close;
    const closed = await close.done;
    expect(other.result, "the close never reached its write: this step did not run").toBeDefined();
    const result = await other.result!.done;
    expect(closed.ok || /try again/i.test(closed.error ?? ""), `the close: ${JSON.stringify(closed)}`).toBe(true);
    await oneTruth(w, result, [closed.said ?? ""]);
  });
});
