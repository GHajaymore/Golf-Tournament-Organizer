import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { bracketDraws } from "../domain/my-tie";

/**
 * n14, THE SECOND READ OF THE REDRAW PR (Principal Engineer, 23 Dec 2026), changes 2 and 3: written by the Test
 * Engineer BEFORE the correction, from the review and the final design (5.3, 5.3-b), never from the doors' code.
 * RED on the head the review read for the reason each first failing check prints; the correction makes them green.
 *
 * CHANGE 2. A REPORT WAITING IS A TIE PLAYED (Golf Product Lead, Q3, 22 Dec 2026), so a press that moves the draw is
 * refused while one waits, in 5.3-b's words ("A result has been reported for Ann v Dee, so the draw was not changed.
 * Approve or set aside the report first."). On that head three doors ask that question BEFORE the event's lock, or
 * take no lock at all, and then write:
 *   - `setBracketMode`, one arrangement to another that is not flights: a bare question, then a bare write;
 *   - `keepDivision` (into flights, out of them, the field divided again or cleared): the question bare, then the
 *     write under `lockEventForPrizes` with nothing asked again there;
 *   - `keepFlights` (`moveFlightPlayer`, `reseedFlight`): the question bare, then a bare write.
 * Each row lands a player's report BETWEEN the door's question and its lock (or, where it has none, its write), the
 * moment a phone in the field can file one. Right: the door asks again on its locked transaction, so it sees the
 * report, is refused in 5.3-b's words, and the draw is as it was, the report still waiting. A door that asks only
 * before its lock writes the new draw under the report: the very fault Q3 is there to stop.
 *
 * CHANGE 3. UNDO ON SCORE ENTRY ASKS THE TIE AGAIN UNDER THE LOCK, as the draw's own take-back does. Its page showed
 * Ann beat Dee; between its read and its lock another press took that result back, Eve's corrected card drew again (Ann
 * v Cal), and Ann beat Cal was recorded at the same place. Right: refused, "The draw has changed", and Ann beat Cal stands.
 * Deleting by the place alone takes back a result nobody asked to undo.
 *
 * AND ONE ROW ON A REPORT REFUSED AT FILING (5.2-b): the line the club's record keeps names the tie as the draw has held it.
 *
 * THE LANDING IS REAL. The app's client (`@/lib/db`) is wrapped so the other press STARTS at an exact point of this one:
 * the first time this door takes the event's row lock (`SELECT ... FROM "Event" ... FOR UPDATE`, whichever helper takes
 * it), or, where it takes none, its write of the arrangement or the draw. It runs until it has finished OR is seen
 * waiting on a lock in `pg_stat_activity`, so a door that does lock can never be deadlocked by the test.
 *
 * THE DRAWS, BY HAND. One medal, then a bracket, top four (as `a-first-result-and-a-new-draw-meet.audit.test.ts`): Ann
 * 70, Bob 72, Cal 74, Dee 77, Eve 78, first against fourth, second against third: ANN v DEE, Bob v Cal. Eve's card was
 * added up wrong and is a 71: Ann 70, Eve 71, Bob 72, Cal 74, so ANN v CAL, Eve v Bob. The flights: a straight knockout
 * of eight, P1 to P8 with handicaps 1 to 8, divided by handicap into two flights of four (P1 to P4, P5 to P8); P1's
 * tie is read off the draw as the page would show it.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-draw-moves-only-under-the-event-lock.audit.test.ts
 */

type Fires = (model: string, operation: string, args: unknown) => boolean;
/** One-shot: the first query that `when` matches runs `run` to its end, then goes on. */
const raced = vi.hoisted(() => ({ arms: [] as { when: Fires; run: () => Promise<void> }[], ran: 0 }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  return {
    prisma: new Client().$extends({
      query: {
        // Every operation, the raw ones too: the event's lock is a raw `SELECT ... FOR UPDATE`.
        async $allOperations({ model, operation, args, query }) {
          const at = raced.arms.findIndex((a) => a.when(String(model ?? ""), String(operation), args));
          if (at >= 0) {
            const [arm] = raced.arms.splice(at, 1);
            raced.ran += 1;
            await arm.run();
          }
          return query(args);
        },
      },
    }),
  };
});

const TAG = "zz-draw-under-lock";
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();
let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { clearFlights, divideIntoFlights, moveFlightPlayer, reportBracketResult, saveScorecard, setBracketMode, setBracketWinner, setRoundClosed } = await import(
  "@/app/actions/tournament"
);
const { undoTieResult } = await import("@/app/actions/knockout-results");
const { loadEventStateUncached } = await import("@/lib/services/tournament");

/** Fixtures, reads and the lock watch: a plain client, so nothing here ever fires an arm. */
const watch = new PrismaClient();

type Answer = { ok: boolean; error?: string; said?: string };

async function answered(press: () => Promise<Answer>): Promise<Answer> {
  try {
    return await press();
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Refused, and in words that tell the person why: never a lookup's or a crash's sentence. */
const NOT_A_REASON = [/something went wrong/i, /^Not authenticated$/, /prisma|P20\d\d|transaction/i];
function refusedInWords(a: Answer, why: string): void {
  expect(a.ok, `TAKEN: ${why}`).toBe(false);
  const words = a.error ?? "";
  expect(words.trim().length, `${why}: refused with no words at all`).toBeGreaterThan(0);
  for (const bad of NOT_A_REASON) expect(words, `${why}: refused in words that do not say why (${words})`).not.toMatch(bad);
}

/** A name as the app holds it, made safe to stand inside a pattern. */
const safe = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/* ── the landing ─────────────────────────────────────────────────────────────── */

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

/** The SQL of a raw query as the client hands it on (a template's parts and its values). */
function rawSql(args: unknown): { text: string; values: unknown[] } {
  if (Array.isArray(args) && Array.isArray(args[0])) return { text: (args[0] as string[]).join("?"), values: args.slice(1) };
  const sql = (args ?? {}) as { strings?: unknown; values?: unknown; sql?: unknown };
  const values: unknown[] = Array.isArray(sql.values) ? sql.values : [];
  if (Array.isArray(sql.strings)) return { text: (sql.strings as string[]).join("?"), values };
  if (typeof sql.sql === "string") return { text: sql.sql, values };
  return { text: "", values: [] };
}
/** The tournament's own row lock, by whichever helper takes it (`lockEventFirst`, `lockEventForPrizes`). */
const takesTheEventLock = (eventId: string): Fires => (_model, operation, args) => {
  if (!operation.startsWith("$queryRaw")) return false;
  const { text, values } = rawSql(args);
  return /\bFROM\s+"Event"/i.test(text) && /\bFOR\s+UPDATE\b/i.test(text) && values.includes(eventId);
};
const dataOf = (args: unknown) => (args as { data?: unknown } | undefined)?.data;
const writes = (args: unknown, column: string) => {
  const data = dataOf(args);
  return typeof data === "object" && data !== null && column in (data as Record<string, unknown>);
};
const WRITE = new Set(["create", "createMany", "upsert", "update", "updateMany"]);
/** A write of the draw or the arrangement: where a door takes no lock, the last moment before it. */
const writesTheDraw: Fires = (model, op, args) => model === "Event" && WRITE.has(op) && (writes(args, "bracketDraw") || writes(args, "bracketMode"));

/* ── who is pressing ─────────────────────────────────────────────────────────── */

const staff = (eventId: string) => {
  session = { eventId, email: at("staff"), viewRole: "admin", name: `${TAG} staff`, role: "admin", userId: `${TAG}-user`, accountId: "" };
};
const asEntrant = (eventId: string, email: string, name: string) => {
  session = { eventId, email, viewRole: "player", name, role: "player" };
};

/* ── the medal, then a bracket of four ───────────────────────────────────────── */

let organizationId = "";
let n = 0;
const ROUND = { Ann: 70, Bob: 72, Cal: 74, Dee: 77, Eve: 78 };
type Who = keyof typeof ROUND;
/** A whole card adding up to `total` on a par of 72: fours, with the odd strokes on the last holes. */
const card = (total: number) => Array.from({ length: 18 }, (_, i) => 4 + (17 - i < Math.abs(total - 72) ? Math.sign(total - 72) : 0));
const FIRST = "winners-0-0";
const OLD = ["Ann v Dee", "Bob v Cal"];
const NEW = ["Ann v Cal", "Eve v Bob"];
const called = (w: Who) => safe(`${TAG} ${w}`);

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
const results = (eventId: string) => watch.bracketWinner.findMany({ where: { eventId }, select: { key: true, winnerId: true } });
const waiting = (eventId: string) => watch.bracketReport.findMany({ where: { eventId }, select: { key: true, winnerId: true } });
const arrangement = (eventId: string) => watch.event.findUniqueOrThrow({ where: { id: eventId }, select: { bracketMode: true, bracketDraw: true } });
const recentLines = async (eventId: string) => (await watch.auditLog.findMany({ where: { eventId }, orderBy: { createdAt: "asc" }, select: { detail: true } })).map((l) => l.detail);
const asPlayer = (w: World, who: Who) => asEntrant(w.eventId, at(`${w.eventId}.${who}`), `${TAG} ${who}`);

/** A committee correction open on the rounds, so the arrangement may be changed in a live tournament (CP 5A, `locksOf`). */
async function roundsOpenForCorrection(eventId: string) {
  await watch.event.update({
    where: { id: eventId },
    data: { correctionScope: "rounds", correctionReason: `${TAG}: the arrangement`, correctionBy: `${TAG} staff`, correctionUntil: new Date(Date.now() + 3_600_000) },
  });
}

/* ── a straight knockout of eight, in two flights ────────────────────────────── */

type Seat = { id: string; email: string; name: string };
type Tie = { key: string; a: string; b: string; named: string };

/** Live, in flights, divided by handicap into two flights of four. Nothing played or reported. */
async function flighted() {
  n += 1;
  const { id: eventId } = await watch.event.create({
    data: {
      organizationId, name: `${TAG} ${n}`, status: "live", shape: "knockout", format: "match", dates: "", course: "", city: "", address: "", regDeadline: "",
      qualifyMode: "perFlight", qualifyPerGroup: 2, bracketMode: "flights", shareToken: `${TAG}-${process.pid}-${n}-${Date.now()}`,
    },
    select: { id: true },
  });
  await watch.stage.create({ data: { eventId, position: 0, type: "Bracket Stage", format: "Match Play", holes: 18 } });
  const seats: Seat[] = [];
  for (let i = 1; i <= 8; i += 1) {
    const email = at(`${eventId}.p${i}`);
    const name = `${TAG} P${i}`;
    const row = await watch.player.create({ data: { eventId, name, email, handicap: i, handicapSource: "manual", handicapType: "18", seed: i, status: "confirmed" } });
    seats.push({ id: row.id, email, name });
  }
  staff(eventId);
  expect(await divideIntoFlights("handicap", [4, 4]), "CONTROL: the field divides into two flights of four").toMatchObject({ ok: true });
  return { eventId, seats };
}

/** The first-round tie that holds this player, as a page would show it. */
async function tieOf(eventId: string, playerId: string): Promise<Tie | null> {
  const state = (await loadEventStateUncached(eventId))!;
  for (const d of bracketDraws(state.brackets)) {
    for (const m of d.view.rounds[0]?.matches ?? []) {
      if (!m.a.playerId || !m.b.playerId) continue;
      if (m.a.playerId === playerId || m.b.playerId === playerId) return { key: m.key, a: m.a.playerId, b: m.b.playerId, named: `${safe(m.a.name)} v ${safe(m.b.name)}` };
    }
  }
  return null;
}

/* ── one landing: a report filed between a door's question and its write ─────── */

type Landed = { door: Answer; report: Answer; at: string; staged: string };

/**
 * The door is pressed by the secretary; the first time it takes the event's lock (or, taking none, writes the draw or
 * the arrangement), the reporter files their report of `tie` from a page that drew it, and the door goes on.
 */
async function aReportLandsIn(eventId: string, reporter: Seat, tie: Tie, press: () => Promise<Answer>): Promise<Landed> {
  const other: { report?: Racer<Answer> } = {};
  const seen: string[] = [];
  const lock = takesTheEventLock(eventId);
  raced.arms.push({
    when: (model, op, args) => {
      const where = lock(model, op, args) ? "the event's lock" : writesTheDraw(model, op, args) ? "the write" : "";
      if (where) seen.push(where);
      return where !== "";
    },
    run: async () => {
      asEntrant(eventId, reporter.email, reporter.name);
      try {
        const report = start(() => answered(() => reportBracketResult(tie.key, reporter.id, "3&2", [tie.a, tie.b])));
        other.report = report;
        await letItRun(report, "the report");
      } finally {
        staff(eventId);
      }
    },
  });
  staff(eventId);
  const door = await answered(press);
  const staged = raced.ran !== 1 ? "the door never reached its lock or its write: this step did not run" : !other.report ? "the report was never filed" : "";
  const report = other.report ? await other.report.done : { ok: false, error: "not filed" };
  return { door, report, at: seen[0] ?? "", staged };
}

/** What every row of change 2 asks after the landing, the door's own words given. */
async function theDrawStood(landed: Landed, row: { eventId: string; reporterId: string; tie: Tie; words: RegExp; before: { bracketMode: string; bracketDraw: string } }) {
  expect(landed.staged, `STAGING: ${landed.staged}`).toBe("");
  expect(timedOut, timedOut.join(" ")).toEqual([]);
  expect(landed.report.ok, `STAGING: the report was not taken (${JSON.stringify(landed.report)}), so nothing landed between the door's question and its write`).toBe(true);
  refusedInWords(landed.door, "the draw was changed under a report filed between the door's question and its write (Q3, 5.3)");
  expect(landed.door.error, "the door does not say why in 5.3-b's words, naming the tie reported").toMatch(row.words);
  expect(await arrangement(row.eventId), "the arrangement or the draw moved under the waiting report").toEqual(row.before);
  expect(await tieOf(row.eventId, row.reporterId), "the reported tie no longer holds the two players who reported it").toEqual(row.tie);
  expect(await waiting(row.eventId), "the report no longer waits on the Approve list").toMatchObject([{ key: row.tie.key, winnerId: row.reporterId }]);
  expect(landed.at, "the door wrote with no event lock taken first: nothing it asked can be trusted at its write").toBe("the event's lock");
}

/** 5.3-b, the one-report form, in the words the door decides on ("draw" for the arrangement, "flights" for a division). */
const heldWords = (tie: Tie, what: "draw" | "flights" | "either") =>
  new RegExp(
    `^A result has been reported for ${tie.named}, so the ${what === "draw" ? "draw was" : what === "flights" ? "flights were" : "(draw was|flights were)"} not changed\\. Approve or set aside the report first\\.$`,
  );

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

describe("change 2: a report filed between a door's question and its write keeps the draw (RED before the correction)", () => {
  it("setBracketMode, one bracket to split (its own write): Ann's report of Ann v Dee lands before the write: refused in 5.3-b's words, still one bracket", async () => {
    const w = await closedMedal();
    await roundsOpenForCorrection(w.eventId);
    const tie = (await tieOf(w.eventId, w.id.Ann))!;
    expect(tie, "CONTROL: Ann is in the first tie, against Dee").toMatchObject({ key: FIRST, a: w.id.Ann, b: w.id.Dee });
    const before = await arrangement(w.eventId);
    const landed = await aReportLandsIn(w.eventId, { id: w.id.Ann, email: at(`${w.eventId}.Ann`), name: `${TAG} Ann` }, tie, () => setBracketMode("split"));
    await theDrawStood(landed, { eventId: w.eventId, reporterId: w.id.Ann, tie, words: heldWords(tie, "draw"), before });
    expect(await ties(w.eventId)).toEqual(OLD);
  });

  it("keepDivision, by setBracketMode into flights: Ann's report lands before its write: refused in 5.3-b's words, one bracket and the draw as published", async () => {
    const w = await closedMedal();
    await roundsOpenForCorrection(w.eventId);
    const tie = (await tieOf(w.eventId, w.id.Ann))!;
    const before = await arrangement(w.eventId);
    expect(before.bracketDraw, "CONTROL: the published draw is written down").not.toBe("");
    const landed = await aReportLandsIn(w.eventId, { id: w.id.Ann, email: at(`${w.eventId}.Ann`), name: `${TAG} Ann` }, tie, () => setBracketMode("flights"));
    await theDrawStood(landed, { eventId: w.eventId, reporterId: w.id.Ann, tie, words: heldWords(tie, "either"), before });
    expect(await ties(w.eventId)).toEqual(OLD);
  });

  it("keepDivision, by Clear flights: P1's report of their flight's tie lands before its write: refused in 5.3-b's words, the two flights as they were", async () => {
    const f = await flighted();
    const p1 = f.seats[0];
    const tie = (await tieOf(f.eventId, p1.id))!;
    expect(tie, "CONTROL: P1 is drawn in a tie of their flight").not.toBeNull();
    const before = await arrangement(f.eventId);
    const landed = await aReportLandsIn(f.eventId, p1, tie, () => clearFlights());
    await theDrawStood(landed, { eventId: f.eventId, reporterId: p1.id, tie, words: heldWords(tie, "either"), before });
  });

  it("keepFlights, by moving P1's opponent to the other flight: P1's report lands before its write: refused in 5.3-b's words, the flights as they were", async () => {
    const f = await flighted();
    const p1 = f.seats[0];
    const tie = (await tieOf(f.eventId, p1.id))!;
    const opponent = tie.a === p1.id ? tie.b : tie.a;
    const before = await arrangement(f.eventId);
    const landed = await aReportLandsIn(f.eventId, p1, tie, () => moveFlightPlayer(opponent, 1));
    await theDrawStood(landed, { eventId: f.eventId, reporterId: p1.id, tie, words: heldWords(tie, "flights"), before });
  });
});

describe("change 3: Undo asks the tie as it saw it, under the lock (RED before the correction)", () => {
  it("Undo from a page that showed Ann beat Dee; before its lock the draw changed and Ann beat Cal was recorded there: refused, 'The draw has changed', and Ann beat Cal stands", async () => {
    const w = await closedMedal();
    expect(await answered(() => setBracketWinner(FIRST, w.id.Ann, [w.id.Ann, w.id.Dee], "")), "CONTROL: Ann beat Dee is recorded").toMatchObject({ ok: true });
    const problems: string[] = [];
    raced.arms.push({
      when: takesTheEventLock(w.eventId),
      run: async () => {
        // Another press takes the result back; Eve's card in the closed round is corrected; Ann beat Cal is recorded.
        const back = await answered(() => undoTieResult({ key: FIRST, players: [w.id.Ann, w.id.Dee], showed: w.id.Ann }));
        if (!back.ok) problems.push(`the other press could not take Ann beat Dee back: ${JSON.stringify(back)}`);
        const fixed = await saveScorecard(w.medal, w.id.Eve, card(71)).catch((err: unknown) => ({ ok: false as const, thrown: String(err) }));
        if (!fixed.ok) problems.push(`Eve's 71 was not kept: ${JSON.stringify(fixed)}`);
        const drawn = await ties(w.eventId);
        if (drawn.join() !== NEW.join()) problems.push(`with nothing played, the correction did not draw again: ${drawn.join(", ")}`);
        const won = await answered(() => setBracketWinner(FIRST, w.id.Ann, [w.id.Ann, w.id.Cal], ""));
        if (!won.ok) problems.push(`Ann beat Cal was not recorded: ${JSON.stringify(won)}`);
      },
    });
    const undo = await answered(() => undoTieResult({ key: FIRST, players: [w.id.Ann, w.id.Dee], showed: w.id.Ann }));
    expect(raced.ran, "STAGING: the Undo never reached the event's lock: this step did not run").toBe(1);
    expect(problems, "STAGING").toEqual([]);
    expect(await results(w.eventId), "the Undo pressed on Ann v Dee took back Ann beat Cal, a result nobody asked to undo").toMatchObject([{ key: FIRST, winnerId: w.id.Ann }]);
    refusedInWords(undo, "Undo took back a result on a tie its page never showed");
    expect(undo.error, "the Undo does not say the draw has changed").toMatch(/draw has changed/i);
    expect(await ties(w.eventId)).toEqual(NEW);
  });
});

/** 5.2-b: the line a refused filing writes, Ann's report of Ann v Dee after the draw changed. */
const NOT_TAKEN_LINE = new RegExp(
  `^Report not taken: ${called("Ann")} reported beating ${called("Dee")} 3&2 at \\d{1,2}[:.]\\d{2}(\\s*[ap]\\.?m\\.?)?, after the draw changed; that place now holds ${called("Ann")} v ${called("Cal")}\\.$`,
  "i",
);

describe("a report refused at filing (5.2-b)", () => {
  it("a refused report records the draw as held", async () => {
    const w = await closedMedal();
    expect((await saveScorecard(w.medal, w.id.Eve, card(71))).ok).toBe(true);
    expect(await ties(w.eventId), "CONTROL: with nothing played, Eve's 71 drew again").toEqual(NEW);
    // Zed, entered in another zz- tournament of the club.
    const { id: otherEvent } = await watch.event.create({
      data: { organizationId, name: `${TAG} ${(n += 1)}`, status: "live", shape: "series", dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${process.pid}-${n}-${Date.now()}` },
      select: { id: true },
    });
    const zed = (await watch.player.create({ data: { eventId: otherEvent, name: `${TAG} Zed`, email: at(`${otherEvent}.Zed`), handicap: 0, seed: 1, status: "confirmed" } })).id;
    asPlayer(w, "Ann");
    for (const pair of [[w.id.Ann, w.id.Bob], [w.id.Ann, zed], [w.id.Ann, w.id.Dee]]) {
      refusedInWords(await answered(() => reportBracketResult(FIRST, w.id.Ann, "3&2", pair)), "a report from before the draw changed");
    }
    staff(w.eventId);
    expect(await waiting(w.eventId)).toEqual([]);
    expect(await results(w.eventId)).toEqual([]);
    const lines = (await recentLines(w.eventId)).filter((l) => /^Report not taken:/i.test(l));
    for (const line of lines) expect(line, "the club's record names a tie the draw has never held at that place").toMatch(NOT_TAKEN_LINE);
    expect(lines, "the filing from the page as it was drawn leaves its one line (5.2-b)").toHaveLength(1);
  });
});
