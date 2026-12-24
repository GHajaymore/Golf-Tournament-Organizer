import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { reportOnThePage } from "./report-on-the-page";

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
 * it was set aside." (`approveBracketReport`). The stale rows ask for that sentence family (/draw has changed/i).
 *
 * THE GOLF PRODUCT LEAD'S RULING (22 Dec 2026, "a redraw and a score in the same moment"):
 *   Q2. Staff surfaces keep "The draw has changed", name the tie as it is now, and drop "record it again" (it invites
 *       recording a match nobody played). A CONTROL asks only the family (/draw has changed/), never today's sentence.
 *   Q3. A WAITING REPORT COUNTS AS PLAYED: Ann's report of Ann v Dee keeps the draw through the close and a corrected card,
 *       as a result does, and the close says "The draw was kept: a result has been reported for Ann v Dee. Approve or set
 *       aside the report first if the draw should change." So row 2 now asks that the draw is KEPT and Approve records it.
 *   Q4. A report whose tie changed is SET ASIDE: off the waiting list, and on record in Recent changes ("Report set
 *       aside: Ann reported beating Dee 3&2 at 14:05; the draw changed and that place now holds Ann v Cal.").
 *   A report filed from a page drawn before the change (2b) is refused at filing; filed at the moment of the close (S4),
 *   one truth: the close counts it, or the filing is refused in words. Never a report waiting on a tie without Dee.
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
              // Counted first: an arm may THROW in place of the query (row 50, "the line cannot be written").
              raced.ran += 1;
              await arm.run();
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

const { approveBracketReport, recordTieResult, rejectBracketReport, reportBracketResult, saveScorecard, setBracketWinner, setRoundClosed } = await import("@/app/actions/tournament");
const { loadEventStateUncached } = await import("@/lib/services/tournament");
const { undoTieResult } = await import("@/app/actions/knockout-results");
const { setBracketMode } = await import("@/app/actions/tournament");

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

/**
 * THE ONE ADAPTER: the draw's press, as a page that drew `seen` sends it. Such a page also says who it showed as the winner of the tie
 * (24 Dec 2026), and every page that presses here was drawn before anybody had won it: nobody.
 */
const pressOnTheDraw = (key: string, winnerId: string, seen: string[]): Promise<Answer> => setBracketWinner(key, winnerId, seen, "");
/** The same for a player's report, filed from a page that drew `seen` (main takes key, winner, margin). */
const reportSeen = reportBracketResult as unknown as (key: string, winnerId: string, margin: string, seen: string[]) => Promise<Answer>;

/** A player's name as the app holds it, made safe to stand inside a pattern. */
const called = (w: Who) => `${TAG} ${w}`.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Q3: what the close says beside the tick when a waiting report kept the draw. */
const KEPT_FOR_A_REPORT = new RegExp(
  `The draw was kept: a result has been reported for ${called("Ann")} v ${called("Dee")}\\. Approve or set aside the report first if the draw should change\\.`,
);
/** Q4: the Recent changes line of a report set aside: who reported what, when, and the tie that place holds now. */
const setAsideLine = (reporter: Who, beat: Who) =>
  new RegExp(
    `Report set aside: ${called(reporter)} reported beating ${called(beat)} 3&2 at \\d{1,2}[:.]\\d{2}(\\s*[ap]\\.?m\\.?)?; the draw changed and that place now holds ${called("Ann")} v ${called("Cal")}\\.`,
    "i",
  );
/** Q2: what Approve says of a report whose tie has changed (the belt). */
const approveSetAside = (reporter: Who, beat: Who) =>
  new RegExp(
    `The draw has changed since ${called(reporter)} reported beating ${called(beat)} 3&2: that place now holds ${called("Ann")} v ${called("Cal")}, so the report was set aside and nothing was recorded\\.`,
  );

/** The time a line carries ("14:05", "2:05 pm"): the club's clock, whatever its zone. */
const CLOCK = "\\d{1,2}[:.]\\d{2}(\\s*[ap]\\.?m\\.?)?";
/** 5.2-a (Design sentences, Fable, 23 Dec): Ann's report refused at filing, Ann still in that place (now v Cal). */
const NOT_TAKEN_ANSWER = new RegExp(
  `^The draw has changed: your match is now ${called("Ann")} v ${called("Cal")}, so your result, ${called("Ann")} beat ${called("Dee")} 3&2, was not sent on\\. The club has been told\\.$`,
);
/** 5.2-a, second sentence: the reporter is no longer in the draw. */
const notTakenOut = (reporter: Who, beat: Who) =>
  new RegExp(`^The draw has changed and you are no longer in that tie, so your result, ${called(reporter)} beat ${called(beat)} 3&2, was not sent on\\. The club has been told\\.$`);
/** 5.2-b: the Recent changes line a refused filing writes BEFORE its answer. */
const NOT_TAKEN_LINE = new RegExp(
  `^Report not taken: ${called("Ann")} reported beating ${called("Dee")} 3&2 at ${CLOCK}, after the draw changed; that place now holds ${called("Ann")} v ${called("Cal")}\\.$`,
  "i",
);
const ANY_NOT_TAKEN = /^Report not taken:/i;
/** 7-b: the out-of-date family (a press or report with no pair the door can read). */
const OUT_OF_DATE = {
  press: /^This page is out of date, so nothing was recorded\. Reload it to see the draw as it is\.$/,
  report: /^This page is out of date, so your result was not sent on\. Reload it to see your match as it is\.$/,
};
/** 5.2-c: the reporter LOST (Ann reported losing to Dee), Approve's belt, its line, and Ann's own screen. */
const LOST_APPROVE = new RegExp(
  `^The draw has changed since ${called("Ann")} reported losing to ${called("Dee")} 3&2: that place now holds ${called("Ann")} v ${called("Cal")}, so the report was set aside and nothing was recorded\\.$`,
);
/**
 * Her own screen's sentence (5.2-c, "Your report, zz-Dee beat zz-Ann 3&2, was set aside ...") is NOT asked: design
 * section 11 keeps "Q4's line on the reporter's own screen" as a follow-up (`BracketReport.setAsideAt`), not this build.
 */
const LOST_LINE = new RegExp(`^Report set aside: ${called("Ann")} reported losing to ${called("Dee")} 3&2 at ${CLOCK}; `, "i");
/** 5.2-d: Set aside says which it did (the second half is `drawAskedWords`). */
const SET_ASIDE = {
  changed: /^Report set aside\. The draw has changed\. Look at the Bracket and tell the players\.$/,
  stands: /^Report set aside\. The draw stands\.$/,
};
/** 5.3-a: several reports kept the draw at a close. */
const KEPT_FOR_TWO = new RegExp(
  `The draw was kept: results have been reported for ${called("Ann")} v ${called("Dee")} and ${called("Bob")} v ${called("Cal")}\\. Approve or set aside the reports first if the draw should change\\.`,
);
/** Every sentence an answer carries, wherever in it the words sit: the field is the builder's to name. */
function textsIn(v: unknown): string[] {
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap(textsIn);
  return v && typeof v === "object" ? Object.values(v).flatMap(textsIn) : [];
}
/** The club's record of Ann's report being set aside (main's "Turned down ...'s report", or Q4's "Report set aside: ... reported"). */
const ANNS_REPORT_SET_ASIDE = new RegExp(`(turned down|set aside)[^.]*${called("Ann")}(['’]s report| reported)`, "i");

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
/**
 * The medal and its bracket, every card in, nothing played. Closed (`close`): the draw is published, Ann v Dee and Bob
 * v Cal. Left open: the draw is unpublished and written down nowhere, so the Bracket reads it off the cards as they stand.
 */
async function medalWithCards(close: boolean) {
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
  if (close) {
    expect((await setRoundClosed(medal, true, true)).ok).toBe(true);
    expect(await ties(eventId), "CONTROL: closing the medal published Ann v Dee").toEqual(OLD);
  }
  return { eventId, medal, id };
}
/** The medal closed and the draw published, Ann v Dee and Bob v Cal; nothing played. */
const closedMedal = () => medalWithCards(true);
type World = Awaited<ReturnType<typeof closedMedal>>;

/** Approve and Turn down on the first tie, as a page loaded this moment sends them: with the report it shows. */
const approves = async (w: World) => approveBracketReport(FIRST, await reportOnThePage(watch, w.eventId, FIRST));
const turnsDown = async (w: World) => rejectBracketReport(FIRST, await reportOnThePage(watch, w.eventId, FIRST));

async function ties(eventId: string): Promise<string[]> {
  const state = (await loadEventStateUncached(eventId))!;
  return state.brackets.winners.rounds[0].matches.map((m) => [m.a.name, m.b.name].map((x) => x.replace(`${TAG} `, "")).join(" v "));
}
const results = (eventId: string) => watch.bracketWinner.findMany({ where: { eventId }, select: { key: true, winnerId: true, result: true } });
/** The reports waiting on the Approve list. */
const waiting = (eventId: string) => watch.bracketReport.findMany({ where: { eventId }, select: { key: true, winnerId: true, result: true } });
/** Eve's 71, and Round 1 reopened for it first when `open`: the draw stays as published while the round is open. */
async function eveCorrected(w: World, open: boolean) {
  if (open) expect((await setRoundClosed(w.medal, false)).ok).toBe(true);
  expect((await saveScorecard(w.medal, w.id.Eve, card(71))).ok).toBe(true);
}

/** Eve's 71 as the closed round holds it before the draw is asked about it: her correction saved, its question still to come. */
const eveStored = (w: World) =>
  watch.scorecard.update({ where: { stageId_playerId: { stageId: w.medal, playerId: w.id.Eve } }, data: { strokes: JSON.stringify(card(71)) } });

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

/**
 * The one truth after Ann's report meets the close (Q3, S4): a report waits only on Ann v Dee, and then the close kept the
 * draw for it and said so; or none waits, and her filing was refused in words. No result is recorded by either press.
 */
async function oneReportTruth(w: World, report: Answer, said: string[]) {
  expect(timedOut, timedOut.join(" ")).toEqual([]);
  const drawn = await ties(w.eventId);
  const left = await waiting(w.eventId);
  for (const r of left) {
    expect(r.key, "a report on a tie nobody reported").toBe(FIRST);
    expect(drawn[0], `Ann's report that she beat Dee waits on ${drawn[0]}: Approve would record a match nobody played`).toBe("Ann v Dee");
    expect(drawn, "a waiting report counts as played (Q3): the close kept the draw").toEqual(OLD);
    expect(said.join(" "), "the close kept the draw for Ann's report, and says so beside the tick (Q3)").toMatch(KEPT_FOR_A_REPORT);
  }
  if (left.length === 0) {
    refusedInWords(report, "Ann's report");
    expect(report.error).toMatch(/draw has changed/i);
    expect(drawn, "Ann's report was refused, so the close was free to draw again").toEqual(NEW);
  }
  expect(await results(w.eventId), "nobody approved anything: no result").toEqual([]);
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
    const res = await answered(() => recordTieResult({ key: FIRST, players: [w.id.Ann, w.id.Dee], winnerId: w.id.Ann, how: "played", margin: "3&2", showed: "" }));
    refusedInWords(res, "the To play list");
    // The FAMILY only (ruling Q2): the cure changes this sentence's tail, and a CONTROL must stay green through it.
    expect(res.error).toMatch(/draw has changed/i);
    expect(await ties(w.eventId)).toEqual(NEW);
    expect(await results(w.eventId)).toEqual([]);
  });

  it("C4. Ann's report, nothing changed, approved: Ann beat Dee 3&2", async () => {
    const w = await closedMedal();
    asPlayer(w.eventId, "Ann");
    expect(await reportSeen(FIRST, w.id.Ann, "3&2", [w.id.Ann, w.id.Dee])).toMatchObject({ ok: true });
    staff(w.eventId);
    expect(await approves(w)).toEqual({ ok: true, winnerId: w.id.Ann });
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

describe("n14: a result or a report from before the new draw, saved after it (RED on main)", () => {
  it("1. the draw's own press, on a page drawn before Eve's correction: refused, 'The draw has changed'; never Ann beat Cal", async () => {
    const w = await closedMedal();
    await eveCorrected(w, false);
    expect(await ties(w.eventId), "CONTROL: the correction drew again").toEqual(NEW);
    const res = await answered(() => pressOnTheDraw(FIRST, w.id.Ann, [w.id.Ann, w.id.Dee]));
    refusedInWords(res, "the draw's press");
    expect(res.error).toMatch(/draw has changed/i);
    expect(await ties(w.eventId), "the new draw was undone").toEqual(NEW);
    expect(await results(w.eventId), "Ann is recorded as beating Cal, whom she never played").toEqual([]);
    expect(res.error, "the press names the tie as it is now, and says nothing was recorded (ruling Q2)").toMatch(
      new RegExp(`that place now holds ${called("Ann")} v ${called("Cal")}, so nothing was recorded`),
    );
    expect(res.error, "'record it again' sends the secretary to record Ann beat Cal, a match nobody played (Q2)").not.toMatch(/record (it|the tie)/i);
  });

  it("2. Ann's report 'I beat Dee 3&2', filed before Eve's correction: the report counts as played, the draw is KEPT, and Approve records Ann beat Dee 3&2", async () => {
    const w = await closedMedal();
    asPlayer(w.eventId, "Ann");
    expect(await reportSeen(FIRST, w.id.Ann, "3&2", [w.id.Ann, w.id.Dee])).toMatchObject({ ok: true });
    staff(w.eventId);
    await eveCorrected(w, false);
    expect(await ties(w.eventId), "a waiting report counts as played (ruling Q3), and the corrected card drew again over Ann's report of Ann v Dee").toEqual(OLD);
    expect(await waiting(w.eventId), "Ann's report still waits on the Approve list").toMatchObject([{ key: FIRST, winnerId: w.id.Ann, result: "3&2" }]);
    expect(await answered(() => approves(w))).toMatchObject({ ok: true });
    expect(await ties(w.eventId)).toEqual(OLD);
    expect(await results(w.eventId), "Approve records the match Ann and Dee played").toMatchObject([{ key: FIRST, winnerId: w.id.Ann, result: "3&2" }]);
  });

  it("2c. the same by the close: reported, Round 1 reopened for Eve's 71 and closed again: the draw is KEPT, the close says why, and Approve records Ann beat Dee 3&2", async () => {
    const w = await closedMedal();
    asPlayer(w.eventId, "Ann");
    expect(await reportSeen(FIRST, w.id.Ann, "3&2", [w.id.Ann, w.id.Dee])).toMatchObject({ ok: true });
    staff(w.eventId);
    await eveCorrected(w, true);
    const closed = await answered(() => setRoundClosed(w.medal, true, true));
    expect(closed.ok, `the close: ${JSON.stringify(closed)}`).toBe(true);
    expect(await ties(w.eventId), "a waiting report counts as played (ruling Q3), and the close drew again over Ann's report of Ann v Dee").toEqual(OLD);
    expect(closed.said ?? "", "the close kept the draw for a report: it says so beside the tick (Q3)").toMatch(KEPT_FOR_A_REPORT);
    expect(await answered(() => approves(w))).toMatchObject({ ok: true });
    expect(await results(w.eventId), "Approve records the match Ann and Dee played").toMatchObject([{ key: FIRST, winnerId: w.id.Ann, result: "3&2" }]);
  });

  /**
   * 2d (second read, 22 Dec, section 3, addition 1, DECIDED): the draw was kept only for Ann's waiting report (2c). The
   * secretary sets it aside (on main the press is "Turn down", `rejectBracketReport`). That asks the draw again there and
   * then, judged under the draw as it is at that moment: Eve's 71 is in, nothing is played or reported, so the draw becomes
   * Ann v Cal and Eve v Bob, and the answer says which it did ("The draw has changed"). Two ways to the same state:
   *   after 2c's own steps (the secretary's journey; on main this stops at 2c's fault, the close drawing over the report);
   *   the state 2c leaves, written with the plain client (Eve's 71 stored, the draw as published, the report waiting), so
   *   that on main the red is THIS row's own: the press takes the report off and leaves the draw as it was.
   */
  const KEPT_FOR_ANNS_REPORT: { row: string; reach: (w: World) => Promise<void> }[] = [
    {
      row: "2d, after row 2c's own steps",
      reach: async (w) => {
        asPlayer(w.eventId, "Ann");
        expect(await reportSeen(FIRST, w.id.Ann, "3&2", [w.id.Ann, w.id.Dee])).toMatchObject({ ok: true });
        staff(w.eventId);
        await eveCorrected(w, true);
        expect((await answered(() => setRoundClosed(w.medal, true, true))).ok, "the close was refused").toBe(true);
        expect(await ties(w.eventId), "2d cannot start: the close drew again over Ann's report of Ann v Dee (row 2c's fault, not this row's)").toEqual(OLD);
      },
    },
    {
      row: "2d, from the state row 2c leaves, written directly",
      reach: async (w) => {
        await watch.scorecard.update({ where: { stageId_playerId: { stageId: w.medal, playerId: w.id.Eve } }, data: { strokes: JSON.stringify(card(71)) } });
        await watch.bracketReport.create({
          data: { eventId: w.eventId, key: FIRST, winnerId: w.id.Ann, result: "3&2", reportedById: w.id.Ann, reportedBy: `${TAG} Ann`, createdAt: new Date("2026-12-22T19:05:00Z") },
        });
        staff(w.eventId);
        expect(await ties(w.eventId), "CONTROL: written directly, the draw is as published").toEqual(OLD);
      },
    },
  ];
  it.each(KEPT_FOR_ANNS_REPORT)("$row: setting Ann's report aside asks the draw again: Ann v Cal, Eve v Bob, said, on record, no result", async ({ reach }) => {
    const w = await closedMedal();
    await reach(w);
    expect(await waiting(w.eventId), "CONTROL: Ann's report waits").toMatchObject([{ key: FIRST, winnerId: w.id.Ann }]);
    const aside = await answered(() => turnsDown(w));
    expect(aside.ok, `setting the report aside was refused: ${JSON.stringify(aside)}`).toBe(true);
    expect(await ties(w.eventId), "setting Ann's report aside did not ask the draw again: the Bracket still holds Ann v Dee, a draw kept only for the report that is gone").toEqual(NEW);
    expect(textsIn(aside).join(" "), "the press does not say which it did: the draw has changed").toMatch(/draw has changed/i);
    expect(textsIn(aside).join(" "), "the press says the draw was kept, and it was made again").not.toMatch(/draw was kept/i);
    expect(await waiting(w.eventId), "set aside means off the waiting list").toEqual([]);
    expect(await results(w.eventId), "nobody approved anything: no result").toEqual([]);
    const lines = (await watch.auditLog.findMany({ where: { eventId: w.eventId }, select: { detail: true } })).map((l) => l.detail);
    expect(lines.filter((l) => ANNS_REPORT_SET_ASIDE.test(l)), `Recent changes has no line (or more than one) for Ann's report set aside: ${JSON.stringify(lines)}`).toHaveLength(1);
  });

  it("2b. Ann's report from a page drawn BEFORE Eve's correction, reaching the club after it: refused at filing, 'The draw has changed'; nothing waits", async () => {
    const w = await closedMedal();
    await eveCorrected(w, false);
    expect(await ties(w.eventId), "CONTROL: with nothing reported, the correction drew again").toEqual(NEW);
    asPlayer(w.eventId, "Ann");
    const res = await answered(() => reportSeen(FIRST, w.id.Ann, "3&2", [w.id.Ann, w.id.Dee]));
    refusedInWords(res, "Ann's report");
    expect(res.error).toMatch(/draw has changed/i);
    // 5.2-a (23 Dec): the tie as it is now, what was not sent on, and the club told (a line WAS written: 5.2-b).
    expect(res.error, "Ann is not told her match as it is now, her result, and that the club has been told (5.2-a)").toMatch(NOT_TAKEN_ANSWER);
    staff(w.eventId);
    expect(await waiting(w.eventId), "a report that Ann beat Dee waits on Ann v Cal: Approve would record a match nobody played").toEqual([]);
    expect(await ties(w.eventId)).toEqual(NEW);
    expect(await results(w.eventId)).toEqual([]);
    // 5.2-b (23 Dec): the strongest sign the old tie was played (Q3) leaves ONE Recent changes line, with the time.
    const lines = (await watch.auditLog.findMany({ where: { eventId: w.eventId }, select: { detail: true } })).map((l) => l.detail);
    expect(lines.filter((l) => NOT_TAKEN_LINE.test(l)), `Recent changes holds no line (or more than one) for Ann's refused filing (5.2-b): ${JSON.stringify(lines)}`).toHaveLength(1);
  });

  /**
   * A REPORT LEFT WAITING ON A TIE THAT HAS CHANGED: the row main's S4 race leaves behind, or one already waiting when
   * the cure ships. Written with the plain client, because under the cure no door can leave one. Approve is the belt
   * (ruling Q2, Q4): refused, set aside, nothing recorded, and Recent changes keeps who reported what, when, and the tie.
   *   belt: Ann's own report, Ann still in tie 0-0 (now v Cal). Red on main: Approve records Ann beat Cal 3&2.
   *   SA:   Dee's report that he beat Ann, Dee now out. Main sets it aside, so the red is the record: no line is written.
   */
  const LEFT_WAITING: { row: string; reporter: Who; beat: Who }[] = [
    { row: "belt", reporter: "Ann", beat: "Dee" },
    { row: "SA", reporter: "Dee", beat: "Ann" },
  ];
  it.each(LEFT_WAITING)("$row. $reporter's report of beating $beat, left waiting after the draw changed: Approve sets it aside, on record", async ({ reporter, beat }) => {
    const w = await closedMedal();
    await eveCorrected(w, false);
    expect(await ties(w.eventId), "CONTROL: with nothing reported, the correction drew again").toEqual(NEW);
    await watch.bracketReport.create({
      data: { eventId: w.eventId, key: FIRST, winnerId: w.id[reporter], result: "3&2", reportedById: w.id[reporter], reportedBy: `${TAG} ${reporter}`, createdAt: new Date("2026-12-22T19:05:00Z") },
    });
    const res = await answered(() => approves(w));
    refusedInWords(res, "Approve");
    expect(res.error).toMatch(/draw has changed/i);
    expect(await waiting(w.eventId), "set aside means off the waiting list (Q4)").toEqual([]);
    expect(await results(w.eventId), `${reporter} is recorded as the winner of Ann v Cal, a match nobody played`).toEqual([]);
    const lines = (await watch.auditLog.findMany({ where: { eventId: w.eventId }, select: { detail: true } })).map((l) => l.detail);
    expect(
      lines.filter((l) => setAsideLine(reporter, beat).test(l)),
      `the report was set aside with no record of who reported what, when, and the tie that place holds now (Q4): ${JSON.stringify(lines)}`,
    ).toHaveLength(1);
    expect(res.error, "Approve names the report and the tie as it is now (Q2)").toMatch(approveSetAside(reporter, beat));
    expect(res.error, "'Record the tie on the draw' invites recording a match nobody played (Q2)").not.toMatch(/record (it|the tie)/i);
  });
});

describe("n14: the first result, or a report, and a new draw at the same moment (S1, S2, S3, S4 RED on main)", () => {
  // The round is closed already, and the close is a second screen's: while a round is OPEN no first result is recorded at all
  // (ruling of 24 Dec 2026, KO-1), so an open one has no result to race. S3 is that one: the result waits for the close.
  it("S1. the close (Eve's 71 in) lands between the result's read of the draw and its first write: one truth", async () => {
    const w = await closedMedal();
    await eveStored(w);
    expect(await ties(w.eventId), "CONTROL: not asked yet, the draw is as published").toEqual(OLD);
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

  it("S4. Ann's report (from a page that drew Ann v Dee) and the close (Eve's 71 in) at the same moment: one truth, never a report waiting on a tie without Dee", async () => {
    const w = await closedMedal();
    await eveStored(w);
    expect(await ties(w.eventId), "CONTROL: not asked yet, the draw is as published").toEqual(OLD);
    const other: { close?: Racer<Answer> } = {};
    raced.arms.push({
      // The report's own row, by any write a cure may use: the close starts just before it lands.
      when: (model, op) => model === "BracketReport" && WRITE.has(op),
      run: async () => {
        staff(w.eventId);
        const close = start(() => answered(() => setRoundClosed(w.medal, true, true)));
        other.close = close;
        await letItRun(close, "the close");
      },
    });
    asPlayer(w.eventId, "Ann");
    const report = await answered(() => reportSeen(FIRST, w.id.Ann, "3&2", [w.id.Ann, w.id.Dee]));
    expect(raced.ran, "Ann's report never reached its write: this step did not run").toBe(1);
    expect(other.close, "the close was never pressed").toBeDefined();
    const closed = await other.close!.done;
    expect(closed.ok || /try again/i.test(closed.error ?? ""), `the close: ${JSON.stringify(closed)}`).toBe(true);
    await oneReportTruth(w, report, [closed.said ?? ""]);
  });
});

/**
 * DESIGN SECTION 10 (final design, amended 23 Dec), THE n14 DATABASE ROWS THIS FIXTURE REACHES. Numbered as the design
 * numbers them; RED on main for the reason the first failing check prints, unless it says CONTROL.
 */
const SECOND = "winners-0-1";
const recentLines = async (eventId: string) => (await watch.auditLog.findMany({ where: { eventId }, orderBy: { createdAt: "asc" }, select: { detail: true } })).map((l) => l.detail);
/** A report already waiting on the Approve list, written by the plain client (the state an older phone or a race leaves). */
const leftWaiting = (w: World, key: string, reporter: Who, winner: Who) =>
  watch.bracketReport.create({
    data: { eventId: w.eventId, key, winnerId: w.id[winner], result: "3&2", reportedById: w.id[reporter], reportedBy: `${TAG} ${reporter}`, createdAt: new Date("2026-12-22T19:05:00Z") },
  });
async function eventColumn(eventId: string, column: string, migration: string): Promise<string> {
  const [has] = await watch.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'Event' AND column_name = ${column}`;
  expect(has?.n ?? 0, `"Event"."${column}" does not exist: ${migration} is not applied (design section 2)`).toBe(1);
  const [row] = await watch.$queryRawUnsafe<Record<string, string>[]>(`SELECT "${column}" AS v FROM "Event" WHERE id = $1`, eventId);
  return row?.v ?? "";
}

describe("section 10, n14 rows (RED on main unless CONTROL)", () => {
  it("23/46. NO pair: the draw's press and a player's report, nothing changed: refused in 7-b's two sentences, nothing recorded or waiting, no line", async () => {
    const w = await closedMedal();
    const press = await answered(() => setBracketWinner(FIRST, w.id.Ann));
    refusedInWords(press, "the draw's press with no pair");
    expect(press.error, "a knockout press with no pair is refused as out of date (7-b), not taken on whoever holds the place").toMatch(OUT_OF_DATE.press);
    asPlayer(w.eventId, "Ann");
    const report = await answered(() => reportBracketResult(FIRST, w.id.Ann, "3&2"));
    refusedInWords(report, "Ann's report with no pair");
    expect(report.error, "a report with no pair: 7-b's report sentence").toMatch(OUT_OF_DATE.report);
    staff(w.eventId);
    expect(await results(w.eventId)).toEqual([]);
    expect(await waiting(w.eventId)).toEqual([]);
    expect((await recentLines(w.eventId)).filter((l) => ANY_NOT_TAKEN.test(l)), "a filing with no pair writes nothing: the door does not know which tie it was for (5.2-a/b)").toEqual([]);
  });

  it("24. a report writes the draw down: after Ann's report the event holds the draw, and the correction then does not move her tie", async () => {
    const w = await closedMedal();
    asPlayer(w.eventId, "Ann");
    expect(await reportSeen(FIRST, w.id.Ann, "3&2", [w.id.Ann, w.id.Dee])).toMatchObject({ ok: true });
    const drawn = await watch.event.findUniqueOrThrow({ where: { id: w.eventId }, select: { bracketDraw: true } });
    expect(drawn.bracketDraw, "the report did not write the draw down, so the draw is 'unasked' and the tie moves under the report (5.3)").not.toBe("");
    staff(w.eventId);
    await eveCorrected(w, false);
    expect(await ties(w.eventId)).toEqual(OLD);
  });

  /**
   * Row 24 above starts from a PUBLISHED draw, which the close has already written down, so the report's own write has
   * nothing to do there (design 5.3: "a report writes it down only where there is none"). Here there is none: the medal
   * was closed before closing it wrote the draw down, and the Bracket is read off the cards. (Until 24 Dec 2026 the medal was
   * open here; since then a report waits until it is closed, KO-2.) Ann reports Ann v Dee; the report is what writes the
   * draw down. Eve's 71 is then stored: with the draw written down the Bracket still holds Ann v Dee, and her report waits on the tie
   * she played. Without it the Bracket is read off the cards again: Ann 70, Eve 71, Bob 72, Cal 74, so Ann v Cal and
   * Eve v Bob, and Ann's report that she beat Dee sits on a tie with no Dee in it.
   */
  it("24, the draw written down nowhere: Ann's report is what writes it down, so Eve's 71 moves nobody under it", async () => {
    const w = await medalWithCards(false);
    await watch.stage.update({ where: { id: w.medal }, data: { closedAt: new Date() } });
    const unwritten = await watch.event.findUniqueOrThrow({ where: { id: w.eventId }, select: { bracketDraw: true } });
    expect(unwritten.bracketDraw, "CONTROL: closed by no press, so nothing has written the draw down").toBe("");
    expect(await ties(w.eventId), "CONTROL: read off the cards, Ann v Dee and Bob v Cal").toEqual(OLD);
    asPlayer(w.eventId, "Ann");
    expect(await reportSeen(FIRST, w.id.Ann, "3&2", [w.id.Ann, w.id.Dee])).toMatchObject({ ok: true });
    const drawn = await watch.event.findUniqueOrThrow({ where: { id: w.eventId }, select: { bracketDraw: true } });
    expect(drawn.bracketDraw, "Ann's report on a draw written down nowhere did not write it down (5.3), so the next card moves her tie under it").not.toBe("");
    staff(w.eventId);
    await eveStored(w);
    expect(await ties(w.eventId), "Eve's 71 moved Ann's tie under her waiting report: the report never wrote the draw down").toEqual(OLD);
    expect(await waiting(w.eventId), "Ann's report still waits, on the tie she reported").toMatchObject([{ key: FIRST, winnerId: w.id.Ann, result: "3&2" }]);
  });

  it("25/53. a report waiting, then the draw's arrangement changed (single into split): refused in 5.3-b's words, the arrangement unchanged", async () => {
    const w = await closedMedal();
    asPlayer(w.eventId, "Ann");
    expect(await reportSeen(FIRST, w.id.Ann, "3&2", [w.id.Ann, w.id.Dee])).toMatchObject({ ok: true });
    staff(w.eventId);
    const res = await answered(() => setBracketMode("split"));
    refusedInWords(res, "the arrangement");
    expect(res.error).toMatch(
      new RegExp(`^A result has been reported for ${called("Ann")} v ${called("Dee")}, so the draw was not changed\\. Approve or set aside the report first\\.$`),
    );
    expect((await watch.event.findUniqueOrThrow({ where: { id: w.eventId }, select: { bracketMode: true } })).bracketMode, "the arrangement moved under a waiting report").toBe("single");
    expect(await ties(w.eventId)).toEqual(OLD);
  });

  it("25/53. two reports waiting, the arrangement: 5.3-b's several form names both ties", async () => {
    const w = await closedMedal();
    asPlayer(w.eventId, "Ann");
    expect(await reportSeen(FIRST, w.id.Ann, "3&2", [w.id.Ann, w.id.Dee])).toMatchObject({ ok: true });
    asPlayer(w.eventId, "Bob");
    expect(await reportSeen(SECOND, w.id.Bob, "3&2", [w.id.Bob, w.id.Cal])).toMatchObject({ ok: true });
    staff(w.eventId);
    const res = await answered(() => setBracketMode("split"));
    expect(res.error).toMatch(
      new RegExp(`^Results have been reported for ${called("Ann")} v ${called("Dee")} and ${called("Bob")} v ${called("Cal")}, so the draw was not changed\\. Approve or set aside the reports first\\.$`),
    );
  });

  it("26/53. the last result undone while a report waits on another tie: the draw is not re-opened (Eve's correction then leaves it), and Undo says nothing new", async () => {
    const w = await closedMedal();
    expect(await answered(() => pressOnTheDraw(SECOND, w.id.Bob, [w.id.Bob, w.id.Cal]))).toMatchObject({ ok: true });
    asPlayer(w.eventId, "Ann");
    expect(await reportSeen(FIRST, w.id.Ann, "3&2", [w.id.Ann, w.id.Dee])).toMatchObject({ ok: true });
    staff(w.eventId);
    const undone = await answered(() => undoTieResult({ key: SECOND, players: [w.id.Bob, w.id.Cal], showed: w.id.Bob }));
    expect(undone.ok, `Undo: ${JSON.stringify(undone)}`).toBe(true);
    expect(textsIn(undone).join(" "), "Undo of the last result needs no sentence about reports (5.3-b)").not.toMatch(/reported/i);
    expect(await results(w.eventId)).toEqual([]);
    await eveCorrected(w, false);
    expect(await ties(w.eventId), "the last result undone re-opened the draw under Ann's waiting report").toEqual(OLD);
  });

  /**
   * Row 26 above starts from a PUBLISHED draw, which taking the last result back never re-opens whatever else is
   * waiting (G1), so the report's part in the rule is not reached there. Here the medal is closed and the tournament is not
   * launched, so its players have been shown nothing: the draw is the one Bob's result wrote down, and taking the last result
   * back would re-open it, but for Ann's report waiting on Ann v Dee (Q3: a report counts as played). So after the Undo the
   * draw is still written down, and Eve's 71 leaves Ann v Dee. Re-opened, the Bracket is read off the cards again: Ann v Cal, Eve v Bob.
   */
  it("26/53, the draw not yet published: the last result undone while Ann's report waits does not re-open the draw Bob's result wrote down", async () => {
    const w = await medalWithCards(false);
    await watch.stage.update({ where: { id: w.medal }, data: { closedAt: new Date() } });
    await watch.event.update({ where: { id: w.eventId }, data: { status: "draft" } });
    const unwritten = await watch.event.findUniqueOrThrow({ where: { id: w.eventId }, select: { bracketDraw: true } });
    expect(unwritten.bracketDraw, "CONTROL: nothing has written the draw down").toBe("");
    expect(await answered(() => pressOnTheDraw(SECOND, w.id.Bob, [w.id.Bob, w.id.Cal]))).toMatchObject({ ok: true });
    const written = await watch.event.findUniqueOrThrow({ where: { id: w.eventId }, select: { bracketDraw: true } });
    expect(written.bracketDraw, "CONTROL: the first result wrote the draw down").not.toBe("");
    await leftWaiting(w, FIRST, "Ann", "Ann");
    const undone = await answered(() => undoTieResult({ key: SECOND, players: [w.id.Bob, w.id.Cal], showed: w.id.Bob }));
    expect(undone.ok, `Undo: ${JSON.stringify(undone)}`).toBe(true);
    expect(await results(w.eventId), "CONTROL: Bob's result was taken back").toEqual([]);
    const after = await watch.event.findUniqueOrThrow({ where: { id: w.eventId }, select: { bracketDraw: true } });
    expect(after.bracketDraw, "taking the last result back re-opened the draw (wiped it) while Ann's report waits on Ann v Dee (Q3)").toBe(written.bracketDraw);
    await eveStored(w);
    expect(await ties(w.eventId), "Eve's 71 moved Ann's tie under her waiting report: the Undo re-opened the draw").toEqual(OLD);
    expect(await waiting(w.eventId), "Ann's report still waits, on the tie she reported").toMatchObject([{ key: FIRST, winnerId: w.id.Ann, result: "3&2" }]);
  });

  it("27/52. Set aside with NOTHING changed: 'Report set aside. The draw stands.', word for word; the draw as it was", async () => {
    const w = await closedMedal();
    asPlayer(w.eventId, "Ann");
    expect(await reportSeen(FIRST, w.id.Ann, "3&2", [w.id.Ann, w.id.Dee])).toMatchObject({ ok: true });
    staff(w.eventId);
    const aside = await answered(() => turnsDown(w));
    expect(aside.ok).toBe(true);
    expect(textsIn(aside), "Set aside does not say which it did (5.2-d)").toContainEqual(expect.stringMatching(SET_ASIDE.stands));
    expect(await ties(w.eventId)).toEqual(OLD);
    expect(await waiting(w.eventId)).toEqual([]);
  });

  it("27/52. Set aside after Eve's correction was kept for the report (2d's written state): 'Report set aside. The draw has changed. Look at the Bracket and tell the players.'", async () => {
    const w = await closedMedal();
    // As 2d's second way in: Eve's 71 stored, the draw as published, Ann's report waiting.
    await watch.scorecard.update({ where: { stageId_playerId: { stageId: w.medal, playerId: w.id.Eve } }, data: { strokes: JSON.stringify(card(71)) } });
    await leftWaiting(w, FIRST, "Ann", "Ann");
    staff(w.eventId);
    expect(await ties(w.eventId), "CONTROL: written directly, the draw is as published").toEqual(OLD);
    const aside = await answered(() => turnsDown(w));
    expect(aside.ok).toBe(true);
    expect(textsIn(aside), "Set aside's answer is not 5.2-d's, word for word").toContainEqual(expect.stringMatching(SET_ASIDE.changed));
  });

  it("28/51. 5.2-c, Approve where the reporter LOST (Ann reported losing to Dee), left waiting after the draw changed: set aside in 5.2-c's words, its line", async () => {
    const w = await closedMedal();
    await eveCorrected(w, false);
    expect(await ties(w.eventId), "CONTROL: with nothing reported, the correction drew again").toEqual(NEW);
    await leftWaiting(w, FIRST, "Ann", "Dee");
    const res = await answered(() => approves(w));
    refusedInWords(res, "Approve");
    expect(res.error, "Approve's belt where the reporter lost (5.2-c)").toMatch(LOST_APPROVE);
    expect(await results(w.eventId), "Dee is recorded as beating Ann in a tie that now holds Ann v Cal").toEqual([]);
    expect(await waiting(w.eventId)).toEqual([]);
    expect((await recentLines(w.eventId)).filter((l) => LOST_LINE.test(l)), "no Recent changes line in 5.2-c's form").toHaveLength(1);
  });

  it("28/53. two reports waiting at a close (Ann beat Dee, Bob beat Cal), Eve's 71 in: the draw is KEPT and 5.3-a names both ties", async () => {
    const w = await closedMedal();
    asPlayer(w.eventId, "Ann");
    expect(await reportSeen(FIRST, w.id.Ann, "3&2", [w.id.Ann, w.id.Dee])).toMatchObject({ ok: true });
    asPlayer(w.eventId, "Bob");
    expect(await reportSeen(SECOND, w.id.Bob, "3&2", [w.id.Bob, w.id.Cal])).toMatchObject({ ok: true });
    staff(w.eventId);
    await eveCorrected(w, true);
    const closed = await answered(() => setRoundClosed(w.medal, true, true));
    expect(closed.ok, JSON.stringify(closed)).toBe(true);
    expect(await ties(w.eventId), "two waiting reports count as played (Q3)").toEqual(OLD);
    expect(closed.said ?? "", "the close names both ties (5.3-a)").toMatch(KEPT_FOR_TWO);
  });

  it("30. CONTROL: a later score in an OPEN Stroke Play round takes no event lock of the app's own (the closedAt read stays outside): with the day marked and the round frozen, it lands while another press holds the event", async () => {
    const w = await closedMedal();
    expect((await setRoundClosed(w.medal, false)).ok).toBe(true);
    // The round's first save of the day, nothing held. It INSERTs the rows that point at the event (the day's mark, the
    // round's frozen handicaps), and an INSERT waits on the event row by the DATABASE's foreign-key lock (FOR KEY SHARE
    // against a press's FOR UPDATE). That wait is on main and is not this row's question, so it is spent here.
    expect((await saveScorecard(w.medal, w.id.Dee, card(76))).ok).toBe(true);
    expect(await watch.auditLog.count({ where: { eventId: w.eventId, action: "score-day", detail: w.medal } }), "CONTROL: the first save marked the day").toBe(1);
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    let locked = () => {};
    const isLocked = new Promise<void>((r) => (locked = r));
    const holder = watch.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${w.eventId} FOR UPDATE`;
        locked();
        await held;
      },
      { timeout: 20_000 },
    );
    await isLocked;
    const save = answered(() => saveScorecard(w.medal, w.id.Dee, card(75)));
    const landed = await Promise.race([save.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 2_500))]);
    const waitedOn = landed
      ? []
      : await watch.$queryRaw<{ query: string }[]>`SELECT query FROM pg_stat_activity WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`;
    release();
    await holder;
    const saved = await save;
    expect(landed, `a later score in an OPEN round waited behind the event lock, on: ${waitedOn.map((x) => x.query.slice(0, 160)).join(" | ") || "nothing the database names"}`).toBe(true);
    expect(saved.ok, JSON.stringify(saved)).toBe(true);
  });

  it("50. 5.2-a, the reporter no longer in the draw: Dee's report from the old page is refused in 5.2-a's second sentence, ONE line", async () => {
    const w = await closedMedal();
    await eveCorrected(w, false);
    asPlayer(w.eventId, "Dee");
    const res = await answered(() => reportSeen(FIRST, w.id.Dee, "3&2", [w.id.Ann, w.id.Dee]));
    refusedInWords(res, "Dee's report");
    expect(res.error).toMatch(notTakenOut("Dee", "Ann"));
    staff(w.eventId);
    expect(await waiting(w.eventId)).toEqual([]);
    expect((await recentLines(w.eventId)).filter((l) => ANY_NOT_TAKEN.test(l))).toHaveLength(1);
  });

  it("50. the same refused filing twice: ONE line (deduplicated on event, tie, reporter and result)", async () => {
    const w = await closedMedal();
    await eveCorrected(w, false);
    asPlayer(w.eventId, "Ann");
    for (let i = 0; i < 2; i += 1) await answered(() => reportSeen(FIRST, w.id.Ann, "3&2", [w.id.Ann, w.id.Dee]));
    staff(w.eventId);
    expect((await recentLines(w.eventId)).filter((l) => NOT_TAKEN_LINE.test(l)), "a second press of the same report wrote a second line").toHaveLength(1);
  });

  it("50. the line cannot be written: the filing THROWS, and nothing says 'The club has been told'", async () => {
    const w = await closedMedal();
    await eveCorrected(w, false);
    raced.arms.push({
      when: (model, op, args) => model === "AuditLog" && ["create", "createMany"].includes(op) && /Report not taken/i.test(JSON.stringify(dataOf(args) ?? "")),
      run: async () => {
        throw new Error(`${TAG}: the line could not be written`);
      },
    });
    asPlayer(w.eventId, "Ann");
    let answer: unknown = null;
    let thrown = false;
    try {
      answer = await reportSeen(FIRST, w.id.Ann, "3&2", [w.id.Ann, w.id.Dee]);
    } catch {
      thrown = true;
    }
    expect(raced.ran, "no line was ever attempted for the refused filing (5.2-b)").toBe(1);
    expect(thrown, `the filing answered (${JSON.stringify(answer)}) though its line was never written`).toBe(true);
    staff(w.eventId);
    expect(await waiting(w.eventId)).toEqual([]);
  });

  it("50. a filing with NO pair after the change: 7-b's report sentence, no line", async () => {
    const w = await closedMedal();
    await eveCorrected(w, false);
    asPlayer(w.eventId, "Ann");
    const res = await answered(() => reportBracketResult(FIRST, w.id.Ann, "3&2"));
    refusedInWords(res, "Ann's pair-less report");
    expect(res.error).toMatch(OUT_OF_DATE.report);
    staff(w.eventId);
    expect(await waiting(w.eventId)).toEqual([]);
    expect((await recentLines(w.eventId)).filter((l) => ANY_NOT_TAKEN.test(l))).toEqual([]);
  });

  it("22 (A074). a changed draw keeps bracketDrawWas; a plain-client result with no players is refused (TQ014) only there", async () => {
    const fresh = await closedMedal();
    await watch.bracketWinner.create({ data: { eventId: fresh.eventId, key: FIRST, winnerId: fresh.id.Ann, result: "3&2" } });
    expect(await results(fresh.eventId), "CONTROL: on a draw never changed, a plain result is taken").toHaveLength(1);
    const w = await closedMedal();
    await watch.event.update({ where: { id: w.eventId }, data: { bracketDraw: `${TAG}-draw-one` } });
    await watch.event.update({ where: { id: w.eventId }, data: { bracketDraw: `${TAG}-draw-two` } });
    expect(await eventColumn(w.eventId, "bracketDrawWas", "A074"), "trigger 1 did not keep the draw as it was before the change").toBe(`${TAG}-draw-one`);
    let refused = "";
    try {
      await watch.bracketWinner.create({ data: { eventId: w.eventId, key: FIRST, winnerId: w.id.Ann, result: "3&2" } });
    } catch (err) {
      refused = String(err);
    }
    expect(refused, "the database took a result with no players on an event whose draw has changed (an OLD build's write)").toMatch(/TQ014/);
  });
});
