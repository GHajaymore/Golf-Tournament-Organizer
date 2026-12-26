import "dotenv/config";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { completeAnyway } from "./complete-anyway";

/**
 * A SCORE CORRECTED WHILE THE ROUND IS BEING CLOSED (F1), OR WHILE THE TOURNAMENT IS BUSY (F2), and the published knockout
 * draw (Test Engineer, 23 Dec 2026). Both faults were found by reading. These rows show whether each is true, on real rows.
 *
 * THE MEDAL, BY HAND (as `a-corrected-card-asks-the-draw-again.audit.test.ts`): one medal, then a bracket for the top four.
 * Ann 70, Bob 72, Cal 74, Dee 77, Eve 78. First against fourth, second against third: Ann v Dee, Bob v Cal. Eve's card was
 * added up wrong and is a 71. In order: Ann 70, Eve 71, Bob 72, Cal 74, Dee 77. So Ann v Cal, Eve v Bob, and Dee is out.
 *
 * THE MATCHES, BY HAND: Ann, Bob and Cal play each other once, and the top two play the final. Ann beat Bob, Ann beat Cal,
 * Bob beat Cal: two wins, one, none, so Ann v Bob. Cal had really beaten Bob: Ann two, Cal one, Bob none, so Ann v Cal.
 *
 * F1. `drawAgainIfClosed` reads `closedAt` outside the event's lock. The close holds the lock, reads the scores and makes the
 * draw. Before it commits, a correction is saved and reads the round as still open, so it asks nothing. The correction here is
 * started at the close's own write of the draw: the scores have been read by then and nothing has been committed.
 *
 * F2. `askTheDrawAgain` waits 3 seconds for the event's row, gives up, and only the server's log says so. The ruling (Golf
 * Product Lead, 23 Dec 2026, "the busy lock's sentence"): the club is told, beside Saved and in Recent changes.
 *
 * WHAT WAITS BY ACCIDENT. A line of Recent changes is an INSERT that points at the event, and the database makes it wait for
 * whoever holds the event's row (FOR KEY SHARE against FOR UPDATE). So a correction that writes its line BEFORE it asks the
 * draw waits for the close, and reads the round after it. Two green rows show which corrections are kept safe that way.
 * The round's first save of the day writes such a line too, and the round's first card freezes handicaps, so every score
 * here goes in through the app before the race: that wait is spent, as it is by the time anybody closes a round.
 *
 * THE ROWS AFTER F2-d (Test Engineer, 23 Dec 2026) are the hard cases of the cure, written before it is built and by somebody who
 * is not building it: `design-corrected-card-asks-the-draw` section 8, and the Golf Product Lead's ruling of the same day, whose
 * words are written out here and never imported. Beside each is `BASE`: what it says of main with #1874 merged, and why.
 *
 * THE MARK (`Stage.drawOwedAt`: this round's draw is owed a check) is no column yet, so the typed client cannot name it. It is read
 * off the whole row as JSON (`owedACheck`): with no column that is null, which is "nobody kept a note of it", the fault itself.
 *
 * NOTHING HERE SLEEPS TO PROVE AN ORDER. The other press is started at a named query of this one and runs until it has
 * finished or is seen waiting on a lock, so a cure that waits is never deadlocked by the test.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-corrected-card-meets-a-close-or-a-busy-tournament.audit.test.ts
 */

type Fires = (model: string, operation: string, args: unknown) => boolean;
/** One-shot: at the first query `when` matches, `run` runs to its end, before that query or (`after`) once it has been answered. */
type Arm = { when: Fires; after?: boolean; run: () => Promise<void> };
const raced = vi.hoisted(() => ({ arms: [] as Arm[], ran: 0 }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const fire = async (after: boolean, model: string, operation: string, args: unknown) => {
    const at = raced.arms.findIndex((a) => (a.after ?? false) === after && a.when(model, operation, args));
    if (at < 0) return;
    const [arm] = raced.arms.splice(at, 1);
    raced.ran += 1;
    await arm.run();
  };
  return {
    prisma: new Client().$extends({
      query: {
        $allModels: {
          async $allOperations({ model, operation, args, query }) {
            await fire(false, String(model), String(operation), args);
            const answer = await query(args);
            await fire(true, String(model), String(operation), args);
            return answer;
          },
        },
      },
    }),
  };
});

let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
/** The round code's session: the phone that opened the round with its code. */
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => play, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { applyMatchResult, clearMatch, recordTieResult, reportBracketResult, saveMatchHoles, saveMatchScorecard, saveScorecard, saveTeamScorecard, setBracketWinner, setEventStatus, setRoundClosed } = await import("@/app/actions/tournament");
const { savePlayCard, savePlayMatchCard, savePlayMatchHoles, savePlayMatchResult } = await import("@/app/actions/play");
const { correctRoundStrokes } = await import("@/app/actions/committee-figure");
const { checkTheDraw } = await import("@/app/actions/knockout-results");
const { askTheDrawAgain } = await import("@/lib/services/knockout-result");
const { loadEventStateUncached } = await import("@/lib/services/tournament");
const { cutNowOf } = await import("@/lib/services/cut-now");
const { CHECK_THE_DRAW, drawFollowsTheScores } = await import("@/lib/domain/bracket");
const { readResultOnly } = await import("@/lib/domain/result-only");

/** Fixtures, reads, the other desk's hold and the lock watch: a plain client, so nothing here ever fires an arm. */
const watch = new PrismaClient();
const TAG = "zz-corrected-meets";
const RUN = randomBytes(4).toString("hex");
let made = 0;
let organizationId = "";

type Answer = { ok: boolean; error?: string; said?: string; draw?: string };
async function answered(press: () => Promise<Answer>): Promise<Answer> {
  try {
    return await press();
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/* ── The other press ─────────────────────────────────────────────────── */

type Racer = { done: Promise<Answer>; settled: boolean };
const running: Promise<unknown>[] = [];
function start(press: () => Promise<Answer>): Racer {
  const r = { settled: false } as Racer;
  r.done = answered(press).finally(() => {
    r.settled = true;
  });
  running.push(r.done);
  return r;
}
/** What is waiting on a lock now, by the statement it is waiting in. The audit suite's own turn-taking lock is not one. */
async function waitingOn(): Promise<string[]> {
  const rows = await watch.$queryRaw<{ query: string }[]>`
    SELECT query FROM pg_stat_activity
    WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0 AND query NOT ILIKE '%advisory%'`;
  return rows.map((r) => r.query.slice(0, 120));
}
/** Until the other press has finished, or is waiting on a lock: what it waits in, or [] where it finished. */
async function letItRun(r: Racer, what: string): Promise<string[]> {
  const end = Date.now() + 8_000;
  for (;;) {
    if (r.settled) return [];
    const on = await waitingOn();
    if (on.length > 0) return on;
    if (Date.now() > end) throw new Error(`STAGING: ${what} neither finished nor waited on a lock within 8 s`);
    await new Promise((res) => setTimeout(res, 25));
  }
}
/** Another press holding the tournament, until it is let go. */
const holds: (() => Promise<void>)[] = [];
async function holdTheTournament(eventId: string): Promise<() => Promise<void>> {
  let open = () => {};
  const held = new Promise<void>((r) => (open = r));
  let locked = () => {};
  const isLocked = new Promise<void>((r) => (locked = r));
  const holder = watch.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${eventId} FOR UPDATE`;
      locked();
      await held;
    },
    { maxWait: 5_000, timeout: 30_000 },
  );
  const over = holder.then(
    () => {},
    () => {},
  );
  const letGo = async () => {
    open();
    await over;
  };
  holds.push(letGo);
  await Promise.race([isLocked, holder]);
  return letGo;
}
/**
 * The other press keeps the tournament until the save has answered. The door gives up after 3 seconds, so 12 is far past its
 * limit: a cure that goes on asking is then let through, and is never deadlocked by the test.
 */
async function busyUntilAnswered(save: Racer, letGo: () => Promise<void>): Promise<Answer> {
  const end = Date.now() + 12_000;
  while (!save.settled && Date.now() < end) await new Promise((res) => setTimeout(res, 50));
  await letGo();
  return save.done;
}

/** An ask of the draw waiting its turn for the tournament (`lockEventFirst`). */
const WAITS_ITS_TURN = /FROM "Event" WHERE id = \$1 FOR UPDATE/i;
/**
 * With the tournament held by another press: until this one has answered, or its ask of the draw has waited and given up. The holder
 * lets go then and no later: the ask's 3 seconds are the app's own limit, and the line that says it gave up is an INSERT that waits
 * for the same row, so waiting for the answer would only wait for the holder.
 */
async function untilItsAskGivesUp(r: Racer) {
  const end = Date.now() + 10_000;
  let asking = false;
  while (!r.settled && Date.now() < end) {
    const asks = (await waitingOn()).some((q) => WAITS_ITS_TURN.test(q));
    if (asking && !asks) return;
    asking = asks;
    await new Promise((res) => setTimeout(res, 25));
  }
}

/* ── The moments ─────────────────────────────────────────────────────── */

const dataOf = (args: unknown): unknown => (args as { data?: unknown } | undefined)?.data;
const column = (args: unknown, name: string): unknown => {
  const data = dataOf(args);
  return typeof data === "object" && data !== null ? (data as Record<string, unknown>)[name] : undefined;
};
/** The close writes the draw it has just made from the scores (`keepPublishedDraw`): the scores are read, nothing is committed. */
const theDrawIsWritten: Fires = (model, op, args) => model === "Event" && op === "update" && Boolean(column(args, "bracketDraw"));
/** The close gives the next round's cards to the players through (`applyStrokeCut`): the cut is judged, nothing is committed. */
const theCutIsWritten = (next: string): Fires => (model, op, args) => {
  const data = dataOf(args);
  return model === "Scorecard" && op === "createMany" && Array.isArray(data) && data.some((d: { stageId?: string }) => d.stageId === next);
};
/** The close marks the round closed: it holds the tournament, and has not touched the round's row yet. */
const theRoundIsMarked: Fires = (model, op, args) => model === "Stage" && op === "updateMany" && column(args, "closedAt") instanceof Date;
/** The draw is being asked (`keepPublishedDraw`'s first read of the event), on a transaction that holds the tournament. */
const theDrawIsAsked: Fires = (model, op, args) => model === "Event" && op === "findUnique" && (args as { select?: Record<string, unknown> } | undefined)?.select?.bracketDrawWas === true;
/** The whole tournament's matches read, for the standings (`loadEventStateUncached`). */
const theResultsAreRead: Fires = (model, op, args) => model === "Match" && op === "findMany" && Object.keys((args as { where?: object } | undefined)?.where ?? {}).join() === "eventId";
/** The correction's own line in Recent changes, which a stroke card writes before it asks the draw. */
const itsLineIsWritten: Fires = (model, op, args) => model === "AuditLog" && op === "create" && column(args, "action") === "card.correct";

/** The round code's line, that a card came in: written before the draw could be asked, and it waits for a close. */
const thePhonesLineIsWritten: Fires = (model, op, args) => model === "AuditLog" && op === "create" && column(args, "action") === "score";

/** What the server's log was told, which nobody at the club reads. */
const log: string[] = [];
const inTheLog = () => (log.length ? log.join(" / ") : "nothing");

/** The round closed, and `correct` pressed at `moment` of the close. */
async function correctedInTheClose(stageId: string, moment: Fires, correct: () => Promise<Answer>) {
  const race: { fix?: Racer; waited?: string[] } = {};
  raced.arms.push({
    when: moment,
    run: async () => {
      race.fix = start(correct);
      race.waited = await letItRun(race.fix, "the correction");
    },
  });
  const close = await answered(() => setRoundClosed(stageId, true, true));
  expect(close, "STAGING: the close did not go through").toMatchObject({ ok: true });
  expect(raced.ran, "STAGING: the close never reached the moment the correction was to land at").toBe(1);
  const corrected = await race.fix!.done;
  const waited = race.waited ?? [];
  const how = waited.length === 0 ? "landed whole before the close committed, and waited for nothing" : `waited for the close in: ${waited.join(" | ")}`;
  return { corrected, waited, how };
}

/* ── The clubs ───────────────────────────────────────────────────────── */

const staff = (eventId: string) => {
  session = { eventId, email: `${TAG}.staff@example.invalid`, viewRole: "admin", name: `${TAG} staff`, role: "admin", userId: `${TAG}-user`, accountId: "" };
};
async function tournament(extra: { qualifyOverall?: number; scoreApproval?: string; customPars?: string; customStrokeIndex?: string }): Promise<string> {
  const { id } = await watch.event.create({
    data: {
      organizationId, name: `${TAG} ${made}`, status: "live", shape: "series", dates: "", course: "", city: "", address: "", regDeadline: "",
      format: "stroke", qualifyMode: "overall", bracketMode: "single", shareToken: `${TAG}-${made}-${RUN}`, ...extra,
    },
    select: { id: true },
  });
  staff(id);
  return id;
}
async function golfer(eventId: string, name: string, seed: number, groupId?: string, more: { handicapSource?: string } = {}): Promise<string> {
  const row = await watch.player.create({
    data: { eventId, name: `${TAG} ${name}`, email: `${TAG}.${made}.${RUN}.${name}@example.invalid`.toLowerCase(), handicap: 0, seed, status: "confirmed", ...(groupId ? { groupId } : {}), ...more },
    select: { id: true },
  });
  return row.id;
}
/** The day is marked and nothing is left to insert: a later save of this round has no line of its own to wait in. */
async function theDayIsMarked(eventId: string, stageId: string) {
  expect(await watch.auditLog.count({ where: { eventId, action: "score-day", detail: stageId } }), "STAGING: the round's first save marked the day").toBe(1);
}

/** A whole card adding up to `total` on a par of 72: fours, with the odd strokes on the last holes. */
const card = (total: number): (number | null)[] => Array.from({ length: 18 }, (_, i) => 4 + (17 - i < Math.abs(total - 72) ? Math.sign(total - 72) : 0));
const ROUND = { Ann: 70, Bob: 72, Cal: 74, Dee: 77, Eve: 78 };
type Who = keyof typeof ROUND;
const NAMES = Object.keys(ROUND) as Who[];
const OLD = ["Ann v Dee", "Bob v Cal"];
const NEW = ["Ann v Cal", "Eve v Bob"];
const plain = (name: string) => name.replace(`${TAG} `, "");

/**
 * The medal open, every card in through the desk's own save, and the bracket after it. `net`: scored net, everybody off nought, and
 * Eve with no handicap index. `later`: a second medal before the bracket, everybody round in 72. `without`: whose card is not in.
 */
async function medal(o: { net?: boolean; later?: boolean; without?: Who } = {}) {
  const eventId = await tournament({ qualifyOverall: 4, ...(o.net ? { customPars: JSON.stringify(new Array(18).fill(4)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)) } : {}) });
  const groupId = (await watch.group.create({ data: { eventId, name: "A", position: 0 } })).id;
  const round = { eventId, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: o.net ? "net" : "gross" };
  const stageId = (await watch.stage.create({ data: { ...round, position: 0 } })).id;
  const later = o.later ? (await watch.stage.create({ data: { ...round, position: 1 } })).id : "";
  await watch.stage.create({ data: { eventId, position: o.later ? 2 : 1, type: "Bracket Stage", format: "Match Play", holes: 18 } });
  const id = {} as Record<Who, string>;
  for (const [i, w] of NAMES.entries()) id[w] = await golfer(eventId, w, i + 1, groupId, o.net && w === "Eve" ? { handicapSource: "none" } : {});
  for (const w of NAMES.filter((n) => n !== o.without)) expect(await answered(() => saveScorecard(stageId, id[w], card(ROUND[w]))), `STAGING: ${w}'s card`).toMatchObject({ ok: true });
  if (later) for (const w of NAMES) expect(await answered(() => saveScorecard(later, id[w], card(72))), `STAGING: ${w}'s second card`).toMatchObject({ ok: true });
  await theDayIsMarked(eventId, stageId);
  expect(await watch.roundHandicap.count({ where: { eventId, stageId, frozen: { not: null } } }), "STAGING: the round is frozen").toBe(NAMES.length);
  return { eventId, stageId, later, id };
}
type Medal = Awaited<ReturnType<typeof medal>>;
const closed = async (stageId: string) => expect(await answered(() => setRoundClosed(stageId, true, true)), "STAGING: the close").toMatchObject({ ok: true });
/** Eve's 71 as Score entry sends it: her card, and the card the screen had read. */
const eveCorrected = (w: Medal, read = 78) => saveScorecard(w.stageId, w.id.Eve, card(71), undefined, card(read));

async function ties(eventId: string): Promise<string[]> {
  const state = (await loadEventStateUncached(eventId))!;
  return state.brackets.winners.rounds[0].matches.map((m) => `${plain(m.a.name)} v ${plain(m.b.name)}`);
}
/** Added up from the stored cards, by nothing of the app's: the four lowest, in order. */
async function lowestFour(w: Medal): Promise<string[]> {
  const cards = await watch.scorecard.findMany({ where: { eventId: w.eventId, stageId: w.stageId }, select: { playerId: true, strokes: true } });
  const total = (json: string) => (JSON.parse(json) as number[]).reduce((a, b) => a + b, 0);
  return cards
    .map((c) => ({ name: NAMES.find((n) => w.id[n] === c.playerId)!, total: total(c.strokes) }))
    .sort((a, b) => a.total - b.total)
    .slice(0, 4)
    .map((c) => `${c.name} ${c.total}`);
}
const CORRECTED = ["Ann 70", "Eve 71", "Bob 72", "Cal 74"];
const AS_IT_WAS = ["Ann 70", "Bob 72", "Cal 74", "Dee 77"];

/** One truth: Eve's 71 is stored and the draw is made on it, or it was refused in words and nothing was stored. */
async function theCardsAndTheDrawAgree(w: Medal, answer: Answer, why: string) {
  const four = await lowestFour(w);
  const drawn = await ties(w.eventId);
  if (answer.ok) {
    expect(four, "STAGING: the save answered ok, so Eve's 71 is stored").toEqual(CORRECTED);
    expect(drawn, `${why} The cards now put ${four.join(", ")} through, and the published draw is ${drawn.join(", ")}. The server's log says: ${inTheLog()}`).toEqual(NEW);
  } else {
    const words = textsIn(answer).join(" ");
    // Only for what is happening here: a refusal for any other reason is the fixture's fault, and no answer to F1.
    expect(words, "STAGING: refused, and not because the round is being closed or the tournament is busy").toMatch(/closed this round|busy|being saved/i);
    expect(four, `refused ("${words}"), and yet her 71 is stored`).toEqual(AS_IT_WAS);
    expect(drawn).toEqual(OLD);
  }
}

type Side = "A" | "B";
const wonBy = (side: Side): Side[] => new Array<Side>(18).fill(side);
/** Ann, Bob and Cal each play the other two, by tapping who won each hole; the top two play the final. */
async function matches() {
  const eventId = await tournament({ qualifyOverall: 2 });
  const groupId = (await watch.group.create({ data: { eventId, name: "A", position: 0 } })).id;
  const stageId = (await watch.stage.create({ data: { eventId, position: 0, type: "Round Robin", format: "Match Play", holes: 18 } })).id;
  await watch.stage.create({ data: { eventId, position: 1, type: "Bracket Stage", format: "Match Play", holes: 18 } });
  const ann = await golfer(eventId, "Ann", 1, groupId);
  const bob = await golfer(eventId, "Bob", 2, groupId);
  const cal = await golfer(eventId, "Cal", 3, groupId);
  const row = async (round: number, a: string, b: string) => {
    const holes = JSON.stringify(new Array(18).fill(null));
    const m = await watch.match.create({ data: { eventId, stageId, groupId, round, playerAId: a, playerBId: b, holes }, select: { id: true } });
    expect(await answered(() => saveMatchHoles(m.id, wonBy("A"))), "STAGING: a match saved").toMatchObject({ ok: true });
    return m.id;
  };
  await row(1, ann, bob);
  await row(2, ann, cal);
  const bobCal = await row(3, bob, cal);
  await theDayIsMarked(eventId, stageId);
  return { eventId, stageId, bobCal, cal };
}
type Matches = Awaited<ReturnType<typeof matches>>;
/** Cal beat Bob after all, as Score entry sends it: the card, and the one it started from. */
const calBeatBob = (w: Matches) => saveMatchHoles(w.bobCal, wonBy("B"), [wonBy("A")]);
async function calsWinIsStored(w: Matches) {
  const { holes } = await watch.match.findUniqueOrThrow({ where: { id: w.bobCal }, select: { holes: true } });
  expect(JSON.parse(holes), "STAGING: Cal's win over Bob is stored").toEqual(wonBy("B"));
}

/** The same three matches kept on stroke cards, saved at the desk: the winner round in fours, the loser in fives. */
async function matchesOnCards(): Promise<Matches> {
  const eventId = await tournament({ qualifyOverall: 2 });
  const groupId = (await watch.group.create({ data: { eventId, name: "A", position: 0 } })).id;
  const stageId = (await watch.stage.create({ data: { eventId, position: 0, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross", scoreInput: "gross-cards" } })).id;
  await watch.stage.create({ data: { eventId, position: 1, type: "Bracket Stage", format: "Match Play", holes: 18 } });
  const ann = await golfer(eventId, "Ann", 1, groupId);
  const bob = await golfer(eventId, "Bob", 2, groupId);
  const cal = await golfer(eventId, "Cal", 3, groupId);
  const row = async (round: number, a: string, b: string) => {
    const m = await watch.match.create({ data: { eventId, stageId, groupId, round, playerAId: a, playerBId: b, holes: JSON.stringify(new Array(18).fill(null)) }, select: { id: true } });
    expect(await answered(() => saveMatchScorecard(m.id, "A", card(72))), "STAGING: the winner's card").toMatchObject({ ok: true });
    expect(await answered(() => saveMatchScorecard(m.id, "B", card(90))), "STAGING: the loser's card").toMatchObject({ ok: true });
    return m.id;
  };
  await row(1, ann, bob);
  await row(2, ann, cal);
  const bobCal = await row(3, bob, cal);
  await theDayIsMarked(eventId, stageId);
  return { eventId, stageId, bobCal, cal };
}

/** Every sentence an answer carries, wherever in it the words sit: the field is the builder's to name. */
function textsIn(v: unknown): string[] {
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap(textsIn);
  return v && typeof v === "object" ? Object.values(v).flatMap(textsIn) : [];
}
/** The ruling's words (23 Dec 2026), as far as both its sentences share them. */
const COULD_NOT_BE_CHECKED = /knockout draw could not be checked/i;
/** The draw is asked, or the club is told it was not: in Recent changes, and beside Saved. */
async function askedOrTold(eventId: string, asked: string[], answer: Answer, why: string) {
  expect(answer, "STAGING: the correction itself is saved").toMatchObject({ ok: true });
  const drawn = await ties(eventId);
  if (drawn.join() === asked.join()) return;
  const lines = (await watch.auditLog.findMany({ where: { eventId }, orderBy: { createdAt: "asc" }, select: { action: true, detail: true } })).filter((l) => l.action !== "score-day");
  const seen = `The published draw is ${drawn.join(", ")} and the scores say ${asked.join(", ")}. The save answered ${JSON.stringify({ ok: answer.ok, words: textsIn(answer) })}. The server's log says: ${inTheLog()}`;
  expect(lines.some((l) => COULD_NOT_BE_CHECKED.test(l.detail)), `${why} Recent changes says nothing of it. ${seen}`).toBe(true);
  expect(textsIn(answer).some((t) => COULD_NOT_BE_CHECKED.test(t)), `${why} Nothing is said beside Saved. ${seen}`).toBe(true);
}

/* ── The mark, and what the record says of the draw ──────────────────── */

/**
 * Whether the round's draw is owed a check: `Stage.drawOwedAt`, read off the whole row as JSON, so this compiles and runs before the
 * column is there. No column reads as no mark, which is what it is.
 */
async function owedACheck(stageId: string): Promise<boolean> {
  const [row] = await watch.$queryRaw<{ owed: string | null }[]>`SELECT to_jsonb(s) ->> 'drawOwedAt' AS owed FROM "Stage" s WHERE s.id = ${stageId}`;
  return typeof row?.owed === "string";
}
/**
 * WHAT A BUSY TOURNAMENT LEAVES BEHIND, written to the rows: the score changed by `change`, nobody asked, and the round marked. Only for
 * a row about what happens NEXT. That the app itself leaves this is M1's to say, which waits the 3 seconds for it. With no column
 * there is nothing to mark, as on main.
 */
async function leftOwed(stageId: string, change: () => Promise<unknown>) {
  await change();
  const [{ n }] = await watch.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'Stage' AND column_name = 'drawOwedAt'`;
  if (n > 0) await watch.$executeRaw`UPDATE "Stage" SET "drawOwedAt" = now() WHERE id = ${stageId}`;
}
const evesCardIsNow71 = (w: Medal) => watch.scorecard.updateMany({ where: { eventId: w.eventId, stageId: w.stageId, playerId: w.id.Eve }, data: { strokes: JSON.stringify(card(71)) } });

/** Every line of Recent changes that speaks of the draw, oldest first. */
async function linesOfTheDraw(eventId: string) {
  const lines = await watch.auditLog.findMany({ where: { eventId }, orderBy: { createdAt: "asc" }, select: { actor: true, detail: true } });
  return lines.filter((l) => /\bdraw\b/i.test(l.detail));
}
/** The desk's `correct`, another press taking the tournament once its own line is written, and letting go when its ask has given up. */
async function correctedWhileBusy(eventId: string, correct: () => Promise<Answer>): Promise<Answer> {
  const other: { letGo?: () => Promise<void> } = {};
  const before = raced.ran;
  raced.arms.push({
    when: itsLineIsWritten,
    after: true,
    run: async () => {
      other.letGo = await holdTheTournament(eventId);
    },
  });
  const save = start(correct);
  await untilItsAskGivesUp(save);
  await other.letGo?.();
  const answer = await save.done;
  expect(raced.ran, "STAGING: the correction never wrote its line").toBe(before + 1);
  return answer;
}
/** The phone that opened the round with its code, as `who`. */
const atTheRoundCode = (w: { eventId: string; stageId: string }, playerId: string, who: string) => {
  play = { eventId: w.eventId, stageId: w.stageId, playerId, playerName: `${TAG} ${who}`, roundLabel: "Round 1" };
};

/* THE RULING'S WORDS (Golf Product Lead, 23 Dec 2026), written out. */
/** When a draw nobody could check is checked: the second pull request's, where every result asks first. */
const CHECKED_AT = "It is checked before the next knockout result is recorded.";
/** One sentence for a card, a match and a cut (Golf Product Lead, 24 Dec 2026, section 3). It named another save of the card, which a match has not. */
const STAFF_ARE_TOLD = "Saved. The knockout draw could not be checked just now, so the Bracket may be out of date. Press Check the draw on the Bracket.";
const NOT_CHECKED = `The knockout draw could not be checked after a card in Round 1 was corrected. ${CHECKED_AT}`;
const PHONE = "A phone at the round code";
const CAME_IN = "A card for Round 1 came in from the round code as the round was being closed.";
const CAME_IN_AND_CHANGED = `${CAME_IN} It is counted, and the knockout draw has changed. Look at the Bracket and tell the players.`;
const CAME_IN_AND_STANDS = `${CAME_IN} It is counted. The draw stands.`;
const CAME_IN_AND_NOT_CHECKED = `The knockout draw could not be checked after a card for Round 1 came in as the round was being closed. ${CHECKED_AT}`;
/** The player reads Saved, and nothing of the draw. */
const thePlayerIsToldNothing = (answer: Answer) => expect(textsIn(answer).join(" "), "the player's phone was told of the draw").not.toMatch(/\bdraw\b|bracket|knockout/i);

/* ── The clean-up ────────────────────────────────────────────────────── */

async function cleanup(startsWith: string) {
  const clubs = await watch.organization.findMany({ where: { name: { startsWith } }, select: { id: true } });
  await watch.event.deleteMany({ where: { organizationId: { in: clubs.map((c) => c.id) } } });
  await watch.organization.deleteMany({ where: { name: { startsWith } } });
}
/** One test in a club of its own, gone afterwards whatever happened in it. */
const inAClub = (name: string, body: () => Promise<void>) =>
  it(name, async () => {
    made += 1;
    const club = `${TAG} club ${made} ${RUN}`;
    try {
      organizationId = (await watch.organization.create({ data: { name: club, kind: "club" } })).id;
      await body();
    } finally {
      raced.arms = [];
      for (const letGo of holds.splice(0)) await letGo();
      await Promise.allSettled(running.splice(0));
      session = null;
      play = null;
      await cleanup(club);
    }
  });

beforeAll(() => cleanup(TAG));
beforeEach(() => {
  raced.arms = [];
  raced.ran = 0;
  log.length = 0;
  const real = console.error;
  vi.spyOn(console, "error").mockImplementation((...said: unknown[]) => {
    log.push(said.map(String).join(" "));
    real(...said);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  try {
    await cleanup(TAG);
  } finally {
    await watch.$disconnect();
  }
});

describe("CONTROLS: in the ordinary order the same correction changes who qualifies, and the draw follows it", () => {
  inAClub("C1. the medal: Eve's 71 puts her second and Dee out, saved before the close or after it", async () => {
    for (const [w, total] of Object.entries(ROUND)) expect(card(total).reduce<number>((a, b) => a + (b ?? 0), 0), w).toBe(total);
    const after = await medal();
    expect(await lowestFour(after)).toEqual(AS_IT_WAS);
    await closed(after.stageId);
    expect(await ties(after.eventId), "published on Eve's 78").toEqual(OLD);
    expect(await answered(() => eveCorrected(after))).toMatchObject({ ok: true });
    expect(await lowestFour(after)).toEqual(CORRECTED);
    expect(await ties(after.eventId), "corrected after the close: the draw is asked").toEqual(NEW);

    made += 1;
    const before = await medal();
    expect(await answered(() => eveCorrected(before))).toMatchObject({ ok: true });
    await closed(before.stageId);
    expect(await ties(before.eventId), "corrected before the close: the close draws on it").toEqual(NEW);
  });

  inAClub("C2. the matches: Cal's win over Bob puts Cal in the final and Bob out", async () => {
    const w = await matches();
    await closed(w.stageId);
    expect(await ties(w.eventId), "two wins, one, none").toEqual(["Ann v Bob"]);
    expect(await answered(() => calBeatBob(w))).toMatchObject({ ok: true });
    await calsWinIsStored(w);
    expect(await ties(w.eventId), "Ann two wins, Cal one, Bob none").toEqual(["Ann v Cal"]);
  });

  inAClub("C3. the round code: Eve's 71 from her phone is counted before the close, and refused in words after it", async () => {
    const w = await medal();
    play = { eventId: w.eventId, stageId: w.stageId, playerId: w.id.Eve, playerName: `${TAG} Eve`, roundLabel: "Round 1" };
    expect(await answered(() => savePlayCard(card(71), { read: card(78) }))).toMatchObject({ ok: true });
    await closed(w.stageId);
    expect(await ties(w.eventId)).toEqual(NEW);
    expect(await answered(() => savePlayCard(card(78), { read: card(71) }))).toMatchObject({ ok: false, error: expect.stringMatching(/closed this round/) });
    expect(await lowestFour(w)).toEqual(CORRECTED);
  });
});

describe("F1: a score corrected while the round is being closed", () => {
  inAClub("F1-a (RED if true). the desk saves Eve's 71 after the close has read the scores: the published draw is made on it", async () => {
    const w = await medal();
    const { corrected, how } = await correctedInTheClose(w.stageId, theDrawIsWritten, () => eveCorrected(w));
    await theCardsAndTheDrawAgree(w, corrected, `F1: the draw was made on Eve's old 78 and nobody asked it again. Her 71 ${how}.`);
  });

  inAClub("F1-b (RED if true). the desk saves Cal's win over Bob after the close has read the results: the final is made on it", async () => {
    const w = await matches();
    const { corrected, how } = await correctedInTheClose(w.stageId, theDrawIsWritten, () => calBeatBob(w));
    expect(corrected, "STAGING: the desk may correct a closed round").toMatchObject({ ok: true });
    await calsWinIsStored(w);
    const drawn = await ties(w.eventId);
    expect(drawn, `F1: the final was made on Bob's old win and nobody asked it again. Cal's win ${how}. The published final is ${drawn.join()}. The server's log says: ${inTheLog()}`).toEqual(["Ann v Cal"]);
  });

  inAClub("F1-c (RED if true). Eve's own phone, at the round code, saves her 71 after the close has read the scores: counted, or refused in words", async () => {
    const w = await medal();
    play = { eventId: w.eventId, stageId: w.stageId, playerId: w.id.Eve, playerName: `${TAG} Eve`, roundLabel: "Round 1" };
    const { corrected, how } = await correctedInTheClose(w.stageId, theDrawIsWritten, () => savePlayCard(card(71), { read: card(78) }));
    await theCardsAndTheDrawAgree(w, corrected, `F1, the round code: the draw was made on Eve's old 78, and this door never asks it. Her 71 was stored during the close; the press ${how}.`);
  });

  inAClub("F1-d (GREEN on main). Eve's card had been approved and reopened: her correction's line in Recent changes waits for the close, so the draw is asked", async () => {
    const w = await medal();
    // As Approve and then Reopen leave the card: open to change, and once approved (`reopenScorecard` keeps the date).
    await watch.scorecard.updateMany({ where: { eventId: w.eventId, stageId: w.stageId, playerId: w.id.Eve }, data: { status: "entered", approvedAt: new Date(), approvedBy: `${TAG}.staff@example.invalid` } });
    const { corrected, how } = await correctedInTheClose(w.stageId, theDrawIsWritten, () => eveCorrected(w));
    console.info(`F1-d: Eve's 71 ${how}`);
    await theCardsAndTheDrawAgree(w, corrected, `F1, a card approved before: the draw stands on Eve's old 78. Her 71 ${how}.`);
  });
});

describe("F1, THE CUT made in the same close", () => {
  /** Two medals and a cut to three between them. 70, 71, 72, 73, 74: p1, p2 and p3 are through. */
  async function cutToThree() {
    const eventId = await tournament({
      scoreApproval: "players", customPars: JSON.stringify(new Array(18).fill(4)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    });
    const base = { eventId, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18, scoringBasis: "gross" };
    const one = (await watch.stage.create({ data: { ...base, position: 0 } })).id;
    const two = (await watch.stage.create({ data: { ...base, position: 1, cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 3 } })).id;
    const p: string[] = [];
    for (let n = 1; n <= 5; n += 1) p.push(await golfer(eventId, `p${n}`, n));
    for (const [i, id] of p.entries()) expect(await answered(() => saveScorecard(one, id, card(70 + i))), "STAGING: a card").toMatchObject({ ok: true });
    await theDayIsMarked(eventId, one);
    // Signed by the players, whose signature is what makes a card final here: a cut is made on final cards only.
    await watch.scorecard.updateMany({ where: { eventId, stageId: one }, data: { status: "certified", certifiedAt: new Date(), certifiedBy: `${TAG} player` } });
    const through = async () => (await watch.scorecard.findMany({ where: { eventId, stageId: two }, select: { playerId: true } })).map((c) => p.indexOf(c.playerId) + 1).sort();
    /** p5's 74 is really a 70: 70, 70, 71 are through, and p3's 72 is fourth. The desk has said yes to changing a certified card. */
    const p5Corrected = () => saveScorecard(one, p[4], card(70), undefined, card(74), { certificate: "change" });
    return { eventId, one, two, through, p5Corrected };
  }
  const SAID = `${TAG} p5 goes through and has no Round 2 card, and ${TAG} p3 does not.`;

  inAClub("CUT (GREEN on main). p5 corrected during the close, or after it: the cut stands as made and the club is told by name, the same both ways", async () => {
    const after = await cutToThree();
    await closed(after.one);
    expect(await after.through()).toEqual([1, 2, 3]);
    expect(await cutNowOf(after.eventId), "made on these scores: nothing to say").toBeNull();
    expect(await answered(after.p5Corrected)).toMatchObject({ ok: true });
    expect(await after.through(), "after the close: a cut is never made again by a correction").toEqual([1, 2, 3]);
    expect((await cutNowOf(after.eventId))?.says).toBe(SAID);

    made += 1;
    const during = await cutToThree();
    const { corrected, how } = await correctedInTheClose(during.one, theCutIsWritten(during.two), during.p5Corrected);
    console.info(`CUT: p5's 70 ${how}`);
    expect(corrected).toMatchObject({ ok: true });
    const through = await during.through();
    const says = (await cutNowOf(during.eventId))?.says ?? "";
    if (through.join() === "1,2,5") expect(says, "the cut was made on the corrected card").toBe("");
    else expect({ through, says }, `F1, the cut: made on p5's old 74, and Home and Score entry say nothing. His 70 ${how}.`).toEqual({ through: [1, 2, 3], says: SAID });
  });
});

describe("F2: a score corrected in a closed round while the tournament is busy", () => {
  inAClub("F2-a (RED if true). another press takes the tournament just after Eve's line is written, and keeps it past 3 seconds: the draw is asked, or the club is told", async () => {
    const w = await medal();
    await closed(w.stageId);
    expect(await ties(w.eventId)).toEqual(OLD);
    const other: { letGo?: () => Promise<void> } = {};
    raced.arms.push({
      when: itsLineIsWritten,
      after: true,
      run: async () => {
        other.letGo = await holdTheTournament(w.eventId);
      },
    });
    const save = start(() => eveCorrected(w));
    await busyUntilAnswered(save, async () => other.letGo?.());
    expect(raced.ran, "STAGING: the correction never wrote its line").toBe(1);
    expect(await lowestFour(w), "STAGING: Eve's 71 is stored").toEqual(CORRECTED);
    await askedOrTold(w.eventId, NEW, await save.done, "F2: Eve's 71 is saved, the draw was not asked because the tournament was busy, and the club was not told.");
  });

  inAClub("F2-b (RED if true). another press has the tournament for longer than 3 seconds while Cal's win over Bob is saved: the draw is asked, or the club is told", async () => {
    const w = await matches();
    await closed(w.stageId);
    expect(await ties(w.eventId)).toEqual(["Ann v Bob"]);
    const letGo = await holdTheTournament(w.eventId);
    const save = start(() => calBeatBob(w));
    const answer = await busyUntilAnswered(save, letGo);
    await calsWinIsStored(w);
    await askedOrTold(w.eventId, ["Ann v Cal"], answer, "F2: Cal's win is saved, the draw was not asked because the tournament was busy, and the club was not told.");
  });

  inAClub("F2-c (GREEN on main). the tournament is already busy when Eve's 71 is saved: her line in Recent changes waits it out, and the draw is asked", async () => {
    const w = await medal();
    await closed(w.stageId);
    const letGo = await holdTheTournament(w.eventId);
    const save = start(() => eveCorrected(w));
    const waited = await letItRun(save, "Eve's correction");
    await letGo();
    console.info(`F2-c: Eve's 71 waited in: ${waited.join(" | ") || "nothing"}`);
    await askedOrTold(w.eventId, NEW, await save.done, "F2, busy from before the save: the draw was not asked and the club was not told.");
    expect(await lowestFour(w)).toEqual(CORRECTED);
  });

  inAClub("F2-d (GREEN on main). after F2-a, the same card saved again asks the draw (the ruling's acceptance)", async () => {
    const w = await medal();
    await closed(w.stageId);
    const other: { letGo?: () => Promise<void> } = {};
    raced.arms.push({
      when: itsLineIsWritten,
      after: true,
      run: async () => {
        other.letGo = await holdTheTournament(w.eventId);
      },
    });
    const save = start(() => eveCorrected(w));
    expect(await busyUntilAnswered(save, async () => other.letGo?.())).toMatchObject({ ok: true });
    expect(raced.ran, "STAGING: the correction never wrote its line").toBe(1);
    expect(await answered(() => eveCorrected(w, 71)), "Save pressed again on the same card").toMatchObject({ ok: true });
    expect(await ties(w.eventId), "the same card saved again asks the draw").toEqual(NEW);
  });
});

/* ════════════ THE HARD CASES OF THE CURE, FIRST PULL REQUEST (design section 8, rows 1 to 8, and the golf ruling, part 1) ════════════ */

describe("ROW 1. the round code's three match doors, a score landing while the round is being closed", () => {
  /** Golf's ruling, part 1: COUNTED, never refused; the draw asked again; one line for the staff; the player told nothing. */
  async function countedAndAsked(w: Matches, press: () => Promise<Answer>) {
    atTheRoundCode(w, w.cal, "Cal");
    const { corrected, how } = await correctedInTheClose(w.stageId, theDrawIsWritten, press);
    expect(corrected, `the round was open to him when he pressed, so his score is counted and never refused. It ${how}.`).toMatchObject({ ok: true });
    const drawn = await ties(w.eventId);
    expect(drawn, `the final was made on Bob's old win, and this door never asks it again. Cal's win ${how}. The published final is ${drawn.join()}.`).toEqual(["Ann v Cal"]);
    expect(await linesOfTheDraw(w.eventId), "Recent changes, for whoever published it").toEqual([{ actor: PHONE, detail: CAME_IN_AND_CHANGED }]);
    thePlayerIsToldNothing(corrected);
  }

  // BASE: RED at the draw ("Ann v Bob"). `savePlayMatchHoles` (play.ts) writes the match and never asks.
  inAClub("D1. Cal taps the holes he won (savePlayMatchHoles): counted, and the final is made on it", async () => {
    const w = await matches();
    await countedAndAsked(w, () => savePlayMatchHoles(w.bobCal, wonBy("B"), { readHoles: wonBy("A") }));
    await calsWinIsStored(w);
  });

  // BASE: RED at the draw, for the same reason, at `savePlayMatchResult`.
  inAClub("D2. Cal sends the result, 3&2 (savePlayMatchResult): counted, and the final is made on it", async () => {
    const w = await matches();
    await countedAndAsked(w, () => savePlayMatchResult(w.bobCal, "B", "3&2", { readHoles: wonBy("A") }));
  });

  // BASE: RED at the draw, for the same reason, at `savePlayMatchCard`. Bob is round in 72 and Cal in 54, not 90: Cal wins every hole.
  inAClub("D3. Cal sends his own card (savePlayMatchCard): counted, and the final is made on it", async () => {
    const w = await matchesOnCards();
    await countedAndAsked(w, () => savePlayMatchCard(w.bobCal, card(54), { read: card(90) }));
    const his = await watch.matchScorecard.findFirstOrThrow({ where: { matchId: w.bobCal, slot: "B" }, select: { strokes: true } });
    expect(JSON.parse(his.strokes)).toEqual(card(54));
  });
});

describe("ROW 2. the Committee's strokes for a player with no handicap index, given while the round is being closed", () => {
  /**
   * By hand: everybody plays off nought, so the net is the gross and Eve is fifth on 78. Given 7 strokes she is net 71 (at 95%, 6.65
   * is 7 too), second. A closed round refuses this press in words, so the draw may be asked, or the press refused with nothing given.
   */
  const strokesGiven = (w: Medal) => correctRoundStrokes(w.stageId, w.id.Eve, 7, `${TAG} handicap card shown at the desk`);
  const evesStrokes = async (w: Medal) => (await watch.roundHandicap.findUniqueOrThrow({ where: { stageId_playerId: { stageId: w.stageId, playerId: w.id.Eve } }, select: { frozen: true } })).frozen;

  // BASE: RED at the draw. The door reads "open", waits for the close in `whileSidesStand`, gives the strokes in a round that is
  // closed by then, and never asks. Its CONTROL half (given first, then closed) is green.
  inAClub("S1. Eve's 7 strokes are given after the close has read the scores: the draw is made on her net 71, or nothing is given", async () => {
    const before = await medal({ net: true });
    expect(await answered(() => strokesGiven(before)), "CONTROL: given while the round is open").toMatchObject({ ok: true });
    await closed(before.stageId);
    expect(await ties(before.eventId), "CONTROL: the close draws on her net 71").toEqual(NEW);

    made += 1;
    const w = await medal({ net: true });
    const { corrected, how } = await correctedInTheClose(w.stageId, theDrawIsWritten, () => strokesGiven(w));
    if (corrected.ok) {
      expect(await evesStrokes(w), "STAGING: the strokes are stored").toBe(7);
      expect(await ties(w.eventId), `the draw was made on Eve's net 78 and nobody asked it again. Her strokes ${how}.`).toEqual(NEW);
    } else {
      expect(textsIn(corrected).join(" "), "STAGING: refused, and not because the round is closed or the tournament is busy").toMatch(/is closed|busy|being saved/i);
      expect(await evesStrokes(w), "refused, and yet she has them").toBe(0);
      expect(await ties(w.eventId)).toEqual(OLD);
    }
  });
});

describe("ROW 3. a draw nobody could check is remembered, and the next press that asks it checks it", () => {
  // BASE: RED at the words beside Saved, at the line and at the mark. The card is stored, the ask gave up after 3 seconds, #1874
  // answers "" for a busy tournament, and nothing is kept to say the draw is owed a check. One wait of 3 seconds for all of them.
  // The screen says "Saved." and then the answer's `said` (`StrokePlayEntry`), so `said` is the ruling without its first word.
  inAClub("M1. Eve corrected while the tournament is busy and never saved again: the desk is told, the round is marked, and Dee's correction asks for both", async () => {
    const w = await medal();
    await closed(w.stageId);
    const answer = await correctedWhileBusy(w.eventId, () => eveCorrected(w));
    expect(answer).toMatchObject({ ok: true });
    expect(await lowestFour(w), "STAGING: Eve's 71 is stored").toEqual(CORRECTED);
    expect(await ties(w.eventId), "STAGING: the tournament was busy, so the draw is as it was").toEqual(OLD);
    expect.soft(["Saved.", answer.said ?? ""].join(" ").trim(), "beside the button").toBe(STAFF_ARE_TOLD);
    expect.soft((await linesOfTheDraw(w.eventId)).map((l) => l.detail), "in Recent changes, once").toEqual([NOT_CHECKED]);
    expect(await owedACheck(w.stageId), `the draw is owed a check and nothing says so. The server's log says: ${inTheLog()}`).toBe(true);
    // Dee's 77 is a 76: she is last either way, so this correction by itself moves nobody.
    expect(await answered(() => saveScorecard(w.stageId, w.id.Dee, card(76), undefined, card(77)))).toMatchObject({ ok: true });
    expect(await ties(w.eventId), "another player's correction asks the draw").toEqual(NEW);
    expect(await owedACheck(w.stageId), "the draw has been checked, and is still said to be owed it").toBe(false);
  });

  // BASE: RED at the mark: there is nowhere to keep it. After the build M2 is about the mark being taken off, and by a close.
  inAClub("M2. the same, and it is the close of a later round that asks", async () => {
    const w = await medal({ later: true });
    await closed(w.stageId);
    await closed(w.later);
    expect(await ties(w.eventId), "70, 72, 74 and 77, and 72 each").toEqual(OLD);
    expect(await answered(() => setRoundClosed(w.later, false)), "STAGING: Round 2 opened again").toMatchObject({ ok: true });
    await leftOwed(w.stageId, () => evesCardIsNow71(w));
    expect(await owedACheck(w.stageId), "Round 1's draw is owed a check and there is nowhere to say so").toBe(true);
    await closed(w.later);
    expect(await ties(w.eventId)).toEqual(NEW);
    expect(await owedACheck(w.stageId), "the close of Round 2 checked the draw, and Round 1 is still said to be owed it").toBe(false);
  });
});

describe("ROW 4. a mark made while the draw is being asked is not taken off by that ask", () => {
  /**
   * Another press asks the draw (`askTheDrawAgain`: the tie-breakers, the line). It has read the results when Cal's win over Bob is
   * saved in the closed round, and holds the tournament until Cal's own ask has given up. So it answers on Bob's old win, and only the
   * mark is left to say that Cal's has not been counted. A cure that takes the mark off AFTER its reads takes this one off with it.
   */
  // BASE: RED at the mark, there being none.
  inAClub("M3. Cal's win lands after an ask has read the results, and its own ask is held busy: the mark stands, and the next ask counts it", async () => {
    const w = await matches();
    await closed(w.stageId);
    expect(await ties(w.eventId)).toEqual(["Ann v Bob"]);
    const race: { fix?: Racer } = {};
    raced.arms.push({
      when: theDrawIsAsked,
      run: async () => {
        raced.arms.push({
          when: theResultsAreRead,
          after: true,
          run: async () => {
            race.fix = start(() => calBeatBob(w));
            await untilItsAskGivesUp(race.fix);
          },
        });
      },
    });
    expect(await askTheDrawAgain(w.eventId), "STAGING: the first ask read Bob's old win").toBe("stands");
    expect(raced.ran, "STAGING: the first ask never read the results").toBe(2);
    expect(await race.fix!.done).toMatchObject({ ok: true });
    await calsWinIsStored(w);
    expect(await ties(w.eventId), "STAGING: nobody has counted Cal's win yet").toEqual(["Ann v Bob"]);
    expect(await owedACheck(w.stageId), `the ask that did not count Cal's win left nothing to say it is owed. The server's log says: ${inTheLog()}`).toBe(true);
    expect(await askTheDrawAgain(w.eventId)).toBe("drawn");
    expect(await ties(w.eventId)).toEqual(["Ann v Cal"]);
    expect(await owedACheck(w.stageId)).toBe(false);
  });
});

describe("ROWS 5 AND 6. what the cure must not cost: a deadlock, and a wait in an open round", () => {
  /**
   * THE TRAP. A close holds the tournament and then wants the round's row; a first card, an INSERT, wants the tournament. A cure that
   * reads the round inside the score's own transaction holds the round's row meanwhile, and the two wait for each other: 40P01. It can
   * only be seen if the card starts BEFORE the close marks the round. At F1's moment the round is marked already, the card would wait
   * holding nothing, and the wrong build would be green.
   */
  // BASE: GREEN. The INSERT waits for the close, holding nothing, and the desk reads the round closed afterwards and asks. It goes red
  // with the round read FOR SHARE inside the first card's transaction, which can be planted today (see the fault list).
  inAClub("L1. Eve's FIRST card and the close of the same round at once: both answer, neither is thrown out for the other, and the draw counts her", async () => {
    const w = await medal({ without: "Eve" });
    const blank = card(72).map(() => null);
    const race: { first?: Racer; waited?: string[] } = {};
    raced.arms.push({
      when: theRoundIsMarked,
      run: async () => {
        race.first = start(() => saveScorecard(w.stageId, w.id.Eve, card(71), undefined, blank));
        race.waited = await letItRun(race.first, "Eve's first card");
      },
    });
    const close = await answered(() => setRoundClosed(w.stageId, true, true));
    expect(raced.ran, "STAGING: the close never marked the round").toBe(1);
    const first = await race.first!.done;
    expect(race.waited, "STAGING: Eve's first card waited for nothing, so the two never met").not.toEqual([]);
    const both = `the close answered ${JSON.stringify(close)} and Eve's first card ${JSON.stringify({ ok: first.ok, words: textsIn(first) })}. It was waiting in: ${race.waited!.join(" | ")}`;
    expect(close, `the close was thrown out for a card: ${both}`).toMatchObject({ ok: true });
    expect(first, `a first card was thrown out for the close: ${both}`).toMatchObject({ ok: true });
    expect(await lowestFour(w)).toEqual(CORRECTED);
    expect(await ties(w.eventId), "her card is in, so the draw counts it").toEqual(NEW);
  });

  // BASE: GREEN. An open round reads `closedAt` and stops. Red the day a save in an open round takes, or waits for, the tournament.
  inAClub("L2. another press has the tournament while scores are corrected in an OPEN round: neither correction waits for it, and nothing is said of a draw", async () => {
    const m = await matches();
    const letGoOfTheMatches = await holdTheTournament(m.eventId);
    const tap = start(() => calBeatBob(m));
    const tapWaited = await letItRun(tap, "Cal's win");
    await letGoOfTheMatches();
    expect(await tap.done).toMatchObject({ ok: true });
    expect(tapWaited, "a match put right in an open round waited for the tournament").toEqual([]);
    await calsWinIsStored(m);

    made += 1;
    const w = await medal();
    const letGo = await holdTheTournament(w.eventId);
    const save = start(() => eveCorrected(w));
    const waited = await letItRun(save, "Eve's correction");
    await letGo();
    expect(await save.done).toMatchObject({ ok: true });
    expect(waited, "a second save of a card in an open round waited for the tournament").toEqual([]);
    expect(await lowestFour(w)).toEqual(CORRECTED);
    for (const t of [m, w]) {
      expect(await owedACheck(t.stageId), "an open round has published nothing, so nothing is owed a check").toBe(false);
      expect(await linesOfTheDraw(t.eventId)).toEqual([]);
    }
  });
});

describe("ROW 7. a round opened again while its draw is owed a check", () => {
  // BASE: RED at the mark: there is nowhere to keep it.
  inAClub("M4. re-opened, Dee corrected in it, closed again: the mark waits through both, and the close asks for everybody and takes it off", async () => {
    const w = await medal();
    await closed(w.stageId);
    await leftOwed(w.stageId, () => evesCardIsNow71(w));
    expect(await answered(() => setRoundClosed(w.stageId, false)), "STAGING: the round opened again").toMatchObject({ ok: true });
    // Dee's 77 is a 69. In order: Dee 69, Ann 70, Eve 71, Bob 72. So Dee v Bob, Ann v Eve.
    expect(await answered(() => saveScorecard(w.stageId, w.id.Dee, card(69), undefined, card(77)))).toMatchObject({ ok: true });
    expect(await ties(w.eventId), "an open round asks nothing").toEqual(OLD);
    expect(await owedACheck(w.stageId), "nobody has checked the draw since Eve's card, and nothing says so").toBe(true);
    await closed(w.stageId);
    expect(await ties(w.eventId)).toEqual(["Dee v Bob", "Ann v Eve"]);
    expect(await owedACheck(w.stageId), "the close checked the draw, and it is still said to be owed it").toBe(false);
  });
});

describe("ROW 8. the words (the desk's own are in M1), and what they promise", () => {
  // The words no longer promise this (24 Dec 2026, section 3), and it stands: what is stored saved again asks the draw, unsaid.
  inAClub("W1. Cal's win saved again, unchanged, after the draw could not be checked: Save again checks it", async () => {
    const w = await matches();
    await closed(w.stageId);
    await leftOwed(w.stageId, () => watch.match.update({ where: { id: w.bobCal }, data: { holes: JSON.stringify(wonBy("B")) } }));
    expect(await answered(() => saveMatchHoles(w.bobCal, wonBy("B"), [wonBy("B")])), "Save pressed again on the same match").toMatchObject({ ok: true });
    expect(await ties(w.eventId), "saved again at the desk, and the draw was not checked").toEqual(["Ann v Cal"]);
  });

  /**
   * W1 for a typed RESULT. By hand: Cal beat Bob 3&2, so 16 holes were played, he won three more than Bob, and two were not played.
   * Ann has two wins, Cal one, Bob none: Ann v Cal. The first save is the desk's own, stored while another press has the tournament.
   * Bob then signs, and another of the staff, whose page opened since, types the same 3&2. Nothing has changed, so Bob's signature is
   * still of this result and the first of them still entered it; but the draw is owed a check, and whoever pressed is told what it did.
   */
  inAClub("W1-r. Cal's 3&2 typed again by another of the staff, after the draw could not be checked: the draw is made and said, and Bob's signature and who entered it stand", async () => {
    const w = await matches();
    await closed(w.stageId);
    const letGo = await holdTheTournament(w.eventId);
    const first = start(() => applyMatchResult(w.bobCal, "B", "3&2", null, [wonBy("A")]));
    await untilItsAskGivesUp(first);
    await letGo();
    expect(await first.done, "STAGING: the first save").toMatchObject({ ok: true });
    const theMatch = () => watch.match.findUniqueOrThrow({ where: { id: w.bobCal } });
    const { playerAId: bob } = await theMatch();
    await watch.match.update({ where: { id: w.bobCal }, data: { attestedBy: JSON.stringify([bob]) } });

    const before = await theMatch();
    const held = JSON.parse(before.holes) as (Side | "H" | null)[];
    const count = (of: Side | null) => held.filter((h) => h === of).length;
    expect([count("B") - count("A"), count(null)], "CONTROL: the club holds Cal's 3&2").toEqual([3, 2]);
    expect(readResultOnly(before), "CONTROL: as a result, and not as holes").not.toBeNull();
    expect([before.enteredBy, before.attestedBy], "CONTROL: entered by the first of them, and signed by Bob").toEqual([`${TAG} staff`, JSON.stringify([bob])]);
    expect(await ties(w.eventId), "CONTROL: the first save's draw was not made").toEqual(["Ann v Bob"]);
    expect(await owedACheck(w.stageId), "CONTROL: and it is owed a check").toBe(true);

    session = { ...session, email: `${TAG}.second@example.invalid`, name: `${TAG} second desk`, userId: `${TAG}-second` };
    const again = await answered(() => applyMatchResult(w.bobCal, "B", "3&2", null, [held]));
    expect(again, "the same result typed again").toMatchObject({ ok: true });
    expect(await ties(w.eventId), "typed again at the desk, and the draw was not checked").toEqual(["Ann v Cal"]);
    expect(again.said, "the draw has changed, and whoever pressed was not told").toBe("The draw has changed. Look at the Bracket and tell the players.");
    expect(await owedACheck(w.stageId), "the draw has been checked, and is still said to be owed it").toBe(false);

    const after = await theMatch();
    expect(after.attestedBy, "Bob signed this very result, and his signature is gone").toBe(before.attestedBy);
    expect([after.enteredBy, after.enteredById, after.scoredAt], "who entered it, and when, is the first save's").toEqual([before.enteredBy, before.enteredById, before.scoredAt]);
    expect([after.holes, after.resultOnly, after.scoreStatus], "the result itself").toEqual([before.holes, before.resultOnly, before.scoreStatus]);
  });

  // BASE (24 Dec 2026): RED at the words, which send her to save a card again, of a match that has none. The rest is as it is today.
  inAClub("W2. Cal's win over Bob, saved while the tournament is busy: the match is told in the same sentence as a card, and the button it names is on the Bracket and answers", async () => {
    const w = await matches();
    await closed(w.stageId);
    const letGo = await holdTheTournament(w.eventId);
    const save = start(() => calBeatBob(w));
    await untilItsAskGivesUp(save);
    await letGo();
    const answer = await save.done;
    await calsWinIsStored(w);
    expect(await ties(w.eventId), "STAGING: the tournament was busy, so the draw is as it was").toEqual(["Ann v Bob"]);
    expect.soft(["Saved.", answer.said ?? ""].join(" ").trim(), "beside the button").toBe(STAFF_ARE_TOLD);

    // The Bracket has its line and its button while a round is owed a check and the scores decide the draw (`bracket/page.tsx`).
    expect(await owedACheck(w.stageId)).toBe(true);
    const page = (await loadEventStateUncached(w.eventId))!;
    expect([page.event.status !== "completed", drawFollowsTheScores(page.event, page.stages)], "the Bracket has the button").toEqual([true, true]);
    expect(/Press (.+) on the Bracket\.$/.exec(answer.said ?? "")?.[1], "the button by the name it has").toBe(CHECK_THE_DRAW);
    expect(await answered(() => checkTheDraw())).toEqual({ ok: true, said: "The draw has changed. Look at the Bracket and tell the players." });
    expect(await ties(w.eventId)).toEqual(["Ann v Cal"]);
    expect(await owedACheck(w.stageId)).toBe(false);
  });

  /** Eve's phone sends `to` over her 78 as the round is being closed. */
  const fromEvesPhone = (w: Medal, to: number) => () => savePlayCard(card(to), { read: card(78) });

  // BASE: RED at the draw, as F1-c is: this door never asks.
  inAClub("P1. from the round code, the draw changes: counted, one line in the ruling's words and the phone's name, and the player told nothing", async () => {
    const w = await medal();
    atTheRoundCode(w, w.id.Eve, "Eve");
    const { corrected } = await correctedInTheClose(w.stageId, theDrawIsWritten, fromEvesPhone(w, 71));
    expect(corrected, "counted, never refused").toMatchObject({ ok: true });
    expect(await lowestFour(w)).toEqual(CORRECTED);
    expect(await ties(w.eventId), "the Bracket opened after her card is in has her in it").toEqual(NEW);
    expect(await linesOfTheDraw(w.eventId)).toEqual([{ actor: PHONE, detail: CAME_IN_AND_CHANGED }]);
    thePlayerIsToldNothing(corrected);
  });

  // BASE: RED at the line: there is none. Eve's 78 is really a 79, last either way, so the draw is rightly as it was.
  inAClub("P2. from the round code, the draw stands: one line says so, and the player is told nothing", async () => {
    const w = await medal();
    atTheRoundCode(w, w.id.Eve, "Eve");
    const { corrected } = await correctedInTheClose(w.stageId, theDrawIsWritten, fromEvesPhone(w, 79));
    expect(corrected, "counted, never refused").toMatchObject({ ok: true });
    expect(await lowestFour(w)).toEqual(AS_IT_WAS);
    expect(await ties(w.eventId)).toEqual(OLD);
    expect(await linesOfTheDraw(w.eventId)).toEqual([{ actor: PHONE, detail: CAME_IN_AND_STANDS }]);
    thePlayerIsToldNothing(corrected);
  });

  // BASE: RED at the line: there is none, no mark is kept, and the card answers without having asked.
  inAClub("P3. from the round code, and the tournament is busy as soon as the close lets go: the line says it was not checked, the mark stands, the player is told nothing", async () => {
    const w = await medal();
    atTheRoundCode(w, w.id.Eve, "Eve");
    const race: { card?: Racer; letGo?: () => Promise<void> } = {};
    raced.arms.push({
      when: theDrawIsWritten,
      run: async () => {
        race.card = start(fromEvesPhone(w, 71));
        await letItRun(race.card, "Eve's card");
      },
    });
    // Her line is written once the close has committed: the other press takes the tournament there, before anything can be asked.
    raced.arms.push({
      when: thePhonesLineIsWritten,
      after: true,
      run: async () => {
        race.letGo = await holdTheTournament(w.eventId);
      },
    });
    // Not waited for yet: the close's own line may be behind the other press.
    const close = start(() => setRoundClosed(w.stageId, true, true));
    while (!race.card && !close.settled) await new Promise((res) => setTimeout(res, 25));
    expect(race.card, "STAGING: the close never drew").toBeDefined();
    await untilItsAskGivesUp(race.card!);
    await race.letGo?.();
    const answer = await race.card!.done;
    expect(await close.done, "STAGING: the close did not go through").toMatchObject({ ok: true });
    expect(raced.ran, "STAGING: the phone's line was never written").toBe(2);
    expect(answer, "counted, never refused").toMatchObject({ ok: true });
    expect(await lowestFour(w)).toEqual(CORRECTED);
    expect(await ties(w.eventId), "STAGING: the tournament was busy, so the draw is as the close made it").toEqual(OLD);
    expect.soft(await linesOfTheDraw(w.eventId)).toEqual([{ actor: PHONE, detail: CAME_IN_AND_NOT_CHECKED }]);
    expect(await owedACheck(w.stageId), "the draw is owed a check and nothing says so").toBe(true);
    thePlayerIsToldNothing(answer);
  });
});

/* ════════════ THE SECOND PULL REQUEST (design section 8, row 9; the golf ruling, parts 2 to 4). The Bracket's line and button are
   `e2e/a-draw-owed-a-check.spec.ts`. ════════════ */

describe("ROW 9. a knockout result pressed while the draw is owed a check asks the draw first", () => {
  /** The tie the page drew, by its two names: its place in the draw, and the two players the page sends. */
  async function drawnTie(w: Medal, a: Who, b: Who) {
    const state = (await loadEventStateUncached(w.eventId))!;
    const tie = state.brackets.winners.rounds[0].matches.find((m) => plain(m.a.name) === a && plain(m.b.name) === b);
    expect(tie, `STAGING: ${a} v ${b} is on the Bracket`).toBeDefined();
    return { key: tie!.key, players: [w.id[a], w.id[b]] };
  }
  /** The medal closed, and Eve's 71 in with nobody asked. */
  async function owed() {
    const w = await medal();
    await closed(w.stageId);
    const tie = await drawnTie(w, "Ann", "Dee");
    return { w, tie };
  }
  /** Refused because the draw changed, nothing recorded, the draw made on the cards as they are, and nothing owed any more. */
  async function askedFirst(w: Medal, answer: Answer) {
    const results = await watch.bracketWinner.count({ where: { eventId: w.eventId } });
    const reports = await watch.bracketReport.count({ where: { eventId: w.eventId } });
    const how = `It answered ${JSON.stringify({ ok: answer.ok, words: textsIn(answer) })}, with ${results} result and ${reports} report on the row.`;
    expect({ results, reports }, `taken for Ann v Dee, a tie the cards no longer make. ${how}`).toEqual({ results: 0, reports: 0 });
    expect(answer, how).toMatchObject({ ok: false, error: expect.stringMatching(/^The draw has changed/) });
    expect(await ties(w.eventId)).toEqual(NEW);
    expect(await owedACheck(w.stageId), "the draw was checked, and is still said to be owed it").toBe(false);
  }

  // BASE: RED. `tieWriteUnderLock` judges the press on the draw as it is written down, and nothing tells it that draw is owed a check.
  inAClub("B1. the tournament was busy when Eve was corrected; then Ann's win over Dee is recorded from To play: refused, and the draw is made again", async () => {
    const { w, tie } = await owed();
    expect(await correctedWhileBusy(w.eventId, () => eveCorrected(w))).toMatchObject({ ok: true });
    expect(await ties(w.eventId), "STAGING: the draw was not checked").toEqual(OLD);
    await askedFirst(w, await answered(() => recordTieResult({ key: tie.key, players: tie.players, winnerId: w.id.Ann, how: "played", margin: "3&2", showed: "" })));
  });

  // BASE: RED, for the same reason, at the draw's own press.
  inAClub("B2. Ann tapped as the winner on the draw itself: refused, and the draw is made again", async () => {
    const { w, tie } = await owed();
    await leftOwed(w.stageId, () => evesCardIsNow71(w));
    await askedFirst(w, await answered(() => setBracketWinner(tie.key, w.id.Ann, tie.players, "")));
  });

  // BASE: RED, for the same reason, at `fileTieReportUnderLock`: Ann's report of a tie she is no longer in waits for the club.
  inAClub("B3. Ann reports that she beat Dee: not sent on, and the draw is made again", async () => {
    const { w, tie } = await owed();
    await leftOwed(w.stageId, () => evesCardIsNow71(w));
    session = { ...session, email: `${TAG}.${made}.${RUN}.ann@example.invalid`, viewRole: "player", role: "player", name: `${TAG} Ann`, userId: `${TAG}-ann` };
    await askedFirst(w, await answered(() => reportBracketResult(tie.key, w.id.Ann, "3&2", tie.players)));
  });

  // BASE: GREEN, there being no mark to act on. It is here for the build that refuses every result while a draw is owed a check.
  inAClub("B4. owed a check, and the cards still make the same draw: Ann's win over Dee is recorded, and nothing is owed any more", async () => {
    const { w, tie } = await owed();
    // Eve's 78 is a 79: last either way.
    await leftOwed(w.stageId, () => watch.scorecard.updateMany({ where: { eventId: w.eventId, stageId: w.stageId, playerId: w.id.Eve }, data: { strokes: JSON.stringify(card(79)) } }));
    const answer = await answered(() => recordTieResult({ key: tie.key, players: tie.players, winnerId: w.id.Ann, how: "played", margin: "3&2", showed: "" }));
    expect(answer).toMatchObject({ ok: true });
    expect(await watch.bracketWinner.findMany({ where: { eventId: w.eventId }, select: { key: true, winnerId: true } })).toEqual([{ key: tie.key, winnerId: w.id.Ann }]);
    expect(await ties(w.eventId)).toEqual(OLD);
    expect(await owedACheck(w.stageId)).toBe(false);
  });

  /**
   * COMPLETE CLOSES THE ROUND AND DOES NOT ASK THE DRAW (the ruling, part 2): what was published stays as it was, and the draw is left
   * owed a check, so that a result after Reopen asks it first.
   */
  // BASE: RED at the mark (Complete leaves none), and at the result, which is recorded on the old tie after Reopen.
  inAClub("B5. Round 1 opened again, Eve corrected, and the tournament completed: the draw is untouched and owed a check, and after Reopen a result asks it first", async () => {
    const { w, tie } = await owed();
    const published = async () => (await watch.event.findUniqueOrThrow({ where: { id: w.eventId }, select: { bracketDraw: true } })).bracketDraw;
    const before = await published();
    expect(await answered(() => setRoundClosed(w.stageId, false)), "STAGING: Round 1 opened again").toMatchObject({ ok: true });
    expect(await answered(() => eveCorrected(w)), "STAGING: Eve corrected while it is open").toMatchObject({ ok: true });
    // A card nobody has approved holds Complete up; whose approval is not what this is about.
    await watch.scorecard.updateMany({ where: { eventId: w.eventId }, data: { status: "approved", approvedAt: new Date(), approvedBy: `${TAG}.staff@example.invalid` } });
    expect(await answered(() => completeAnyway((yes) => setEventStatus(w.eventId, "completed", false, yes))), "STAGING: completed, the knockout not played").toMatchObject({ ok: true });
    expect(await published(), "Complete changed the draw the players hold").toBe(before);
    const closing = await watch.auditLog.findMany({ where: { eventId: w.eventId, detail: { startsWith: "Completing the tournament closed Round 1" } }, select: { detail: true } });
    expect(closing, "Complete's own line, once").toHaveLength(1);
    expect(await linesOfTheDraw(w.eventId), "Complete says nothing of the draw").toEqual([]);
    expect.soft(await owedACheck(w.stageId), "Round 1 was closed over a corrected card, the draw was not asked, and nothing says so").toBe(true);
    expect(await answered(() => setEventStatus(w.eventId, "live")), "STAGING: reopened").toMatchObject({ ok: true });
    await askedFirst(w, await answered(() => recordTieResult({ key: tie.key, players: tie.players, winnerId: w.id.Ann, how: "played", margin: "3&2", showed: "" })));
  });

  /**
   * THE TIE PRESSED IS IN THE NEW DRAW TOO (review of 24 Dec 2026, M1). Dee's 77 is an 80, so she is last and Eve, 78, is fourth: Ann v
   * Eve now, and Bob v Cal as before. Bob's win is recorded, and whoever pressed is told that Ann has another opponent.
   */
  const BOTH_DOORS: [string, (tie: { key: string; players: string[] }, winnerId: string) => Promise<Answer>][] = [
    ["B6. from To play", (tie, winnerId) => recordTieResult({ key: tie.key, players: tie.players, winnerId, how: "played", margin: "3&2", showed: "" })],
    ["B7. tapped on the draw itself", (tie, winnerId) => setBracketWinner(tie.key, winnerId, tie.players, "")],
  ];
  for (const [door, press] of BOTH_DOORS)
    inAClub(`${door}, Bob's win over Cal, whom the new draw leaves together: recorded, and the answer says that the draw has changed`, async () => {
      const { w } = await owed();
      const tie = await drawnTie(w, "Bob", "Cal");
      await leftOwed(w.stageId, () => watch.scorecard.updateMany({ where: { eventId: w.eventId, stageId: w.stageId, playerId: w.id.Dee }, data: { strokes: JSON.stringify(card(80)) } }));
      expect(await answered(() => press(tie, w.id.Bob))).toMatchObject({ ok: true, draw: "The draw has changed. Look at the Bracket and tell the players." });
      expect(await watch.bracketWinner.findMany({ where: { eventId: w.eventId }, select: { key: true, winnerId: true } })).toEqual([{ key: tie.key, winnerId: w.id.Bob }]);
      expect(await ties(w.eventId)).toEqual(["Ann v Eve", "Bob v Cal"]);
      expect(await owedACheck(w.stageId)).toBe(false);
    });
});

/* ════════════ SEVERAL CARDS IN ONE PRESS (Golf Product Lead, 24 Dec 2026, section 7). What each screen then shows is
   `what-one-press-says-of-the-draw.test.tsx`, which needs the club to answer what these rows ask of it. ════════════ */

describe("ROW 10. the draw asked, and it stands: the answer says that it was asked, so a screen can stop saying that it was not", () => {
  /** What an answer holds beside the card itself: the field that says it is the builder's to name. */
  const THE_CARD = ["stored", "storedPickUps", "revision", "status", "holes", "replaced", "match"];
  const beside = (answer: Answer) => Object.fromEntries(Object.entries(answer).filter(([k, v]) => v !== undefined && !THE_CARD.includes(k)));
  type Kept = { eventId: string; stageId: string };
  /** `there` is saved with the round closed and moves nobody; `back` is the same kind of save once the round is open again, where no draw is asked. */
  async function saysItWasAsked(w: Kept, there: () => Promise<Answer>, back: () => Promise<Answer>) {
    const before = await ties(w.eventId);
    const asked = await answered(there);
    expect([asked.ok, asked.said ?? ""], `CONTROL: taken, with nothing to tell. It answered ${JSON.stringify(asked)}`).toEqual([true, ""]);
    expect(await ties(w.eventId), "CONTROL: the draw stands").toEqual(before);
    expect(await owedACheck(w.stageId), "CONTROL: and it was asked").toBe(false);
    expect(await answered(() => setRoundClosed(w.stageId, false)), "STAGING: the round opened again").toMatchObject({ ok: true });
    const unasked = await answered(back);
    expect(unasked, "STAGING").toMatchObject({ ok: true });
    expect(beside(asked), "the screen cannot tell a draw that was checked and stands from one nobody asked").not.toEqual(beside(unasked));
  }

  // BASE: RED at the last line of it: the second card's answer is a plain yes, so the screen keeps the first one's sentence.
  inAClub("A1. TC-4 on real rows: Eve's 79 could not be checked, Dee's 76 is, and nobody moves", async () => {
    const w = await medal();
    await closed(w.stageId);
    const first = await correctedWhileBusy(w.eventId, () => saveScorecard(w.stageId, w.id.Eve, card(79), undefined, card(78)));
    expect.soft(["Saved.", first.said ?? ""].join(" ").trim(), "the first card").toBe(STAFF_ARE_TOLD);
    expect(await owedACheck(w.stageId), "STAGING: nobody has checked it").toBe(true);
    await saysItWasAsked(
      w,
      () => saveScorecard(w.stageId, w.id.Dee, card(76), undefined, card(77)),
      () => saveScorecard(w.stageId, w.id.Dee, card(77), undefined, card(76)),
    );
    expect(await ties(w.eventId)).toEqual(OLD);
  });

  // BASE: RED, both. Bob still beats Cal, by a hole less; Cal still loses, by a stroke less.
  inAClub("A2. a match, tapped", async () => {
    const w = await matches();
    await closed(w.stageId);
    const byOneLess: ("A" | "H")[] = ["H", ...new Array<"A">(17).fill("A")];
    await saysItWasAsked(w, () => saveMatchHoles(w.bobCal, byOneLess, [wonBy("A")]), () => saveMatchHoles(w.bobCal, wonBy("A"), [byOneLess]));
  });
  inAClub("A3. a match, on its cards", async () => {
    const w = await matchesOnCards();
    await closed(w.stageId);
    await saysItWasAsked(w, () => saveMatchScorecard(w.bobCal, "B", card(89)), () => saveMatchScorecard(w.bobCal, "B", card(90)));
  });

  /**
   * BASE: RED. A four-ball medal is played before the medal, everybody round in 72. Dee's 5 and 3 were on each other's holes: her
   * total and the side's are what they were, so nobody can move, whichever rounds the four are taken from.
   */
  inAClub("A4. a side's card", async () => {
    const w = await medal();
    await watch.stage.updateMany({ where: { eventId: w.eventId }, data: { position: { increment: 1 } } });
    const sides = (await watch.stage.create({ data: { eventId: w.eventId, position: 0, type: "Stroke Play Round", format: "Four-Ball", holes: 18, scoringBasis: "gross" } })).id;
    const side = async (name: string, a: string, b: string) =>
      (await watch.team.create({ data: { eventId: w.eventId, stageId: sides, name: `${TAG} ${name}`, members: { create: [{ playerId: a, position: 0 }, { playerId: b, position: 1 }] } }, select: { id: true } })).id;
    const one = await side("one", w.id.Ann, w.id.Bob);
    const two = await side("two", w.id.Cal, w.id.Dee);
    const fives = (first: number, second: number): (number | null)[] => [first, second, ...new Array<number>(16).fill(4)];
    for (const [team, who, strokes] of [[one, w.id.Ann, card(72)], [one, w.id.Bob, card(72)], [two, w.id.Cal, card(72)], [two, w.id.Dee, fives(5, 3)]] as const)
      expect(await answered(() => saveTeamScorecard(team, who, "", [...strokes])), "STAGING: a side's card").toMatchObject({ ok: true });
    await closed(sides);
    await closed(w.stageId);
    expect(await ties(w.eventId), "STAGING: the draw is the medal's").toEqual(OLD);
    await saysItWasAsked({ eventId: w.eventId, stageId: sides }, () => saveTeamScorecard(two, w.id.Dee, "", fives(3, 5)), () => saveTeamScorecard(two, w.id.Dee, "", fives(5, 3)));
  });
});

/* ════════════ WHAT FOLLOWS A CLEAR, AND A CARD WITH NOTHING ON IT (Test Engineer, 24 Dec 2026), written before the cure by somebody who
   is not building it. The rulings are the Golf Product Lead's of the same day. "ON THE JOIN" is what 97db8e512 gives. ════════════ */

/** The ruling's words, as an answer carries them: the screen says "Saved." first. */
const THE_DRAW_HAS_CHANGED = "The draw has changed. Look at the Bracket and tell the players.";
const NOT_CHECKED_BESIDE_SAVED = STAFF_ARE_TOLD.slice("Saved. ".length);
/** Every column of a match, so "nothing is written" is asked of all of them. */
const wholeMatch = (id: string) => watch.match.findUniqueOrThrow({ where: { id } });
const blankCard = (): null[] => new Array<null>(18).fill(null);
/** `press`, another press taking the tournament at `moment` of it, or before it, and letting go once this one's ask of the draw has given up. */
async function whileBusy(eventId: string, press: () => Promise<Answer>, moment?: Fires): Promise<Answer> {
  const other: { letGo?: () => Promise<void> } = {};
  const take = async () => {
    other.letGo = await holdTheTournament(eventId);
  };
  if (moment) raced.arms.push({ when: moment, after: true, run: take });
  else await take();
  const save = start(press);
  await untilItsAskGivesUp(save);
  await other.letGo?.();
  return save.done;
}

describe("ROW 11. a match cleared in a closed round, and what follows the Clear could wait no longer", () => {
  /**
   * BY HAND. Cal beat Bob, Cal and Ann halved, Bob beat Ann: Cal a win and a halve, Bob a win and a loss, Ann a halve and a loss. The top
   * two play the final: Cal v Bob. Bob's win over Ann is cleared: Cal a win and a halve, Ann a halve, Bob a loss. So Cal v Ann.
   *
   * Bob and Ann were on stroke cards, the only ones of the round, so the round's handicaps were fixed. With the two cards gone the
   * handicaps are let go again, once the Clear is stored. That is the step that waits too long here: the database ends it, in its words.
   */
  const WAIT_RAN_OUT = "canceling statement due to lock timeout";
  const [BEFORE, AFTER] = [["Cal v Bob"], ["Cal v Ann"]];
  /** The handicaps let go (`handicapsFollowAgain`): the first thing after the Clear is stored. */
  const theHandicapsAreLetGo: Fires = (model, op, args) => model === "RoundHandicap" && op === "updateMany" && column(args, "frozen") === null;
  /** The Clear's own line in Recent changes. */
  const itsClearIsWritten: Fires = (model, op, args) => model === "AuditLog" && op === "create" && column(args, "action") === "match.clear";
  const endedWith = (words: string) =>
    raced.arms.push({
      when: theHandicapsAreLetGo,
      run: async () => {
        throw new Error(words);
      },
    });

  async function bobAndAnnOnCards() {
    const eventId = await tournament({ qualifyOverall: 2 });
    const groupId = (await watch.group.create({ data: { eventId, name: "A", position: 0 } })).id;
    const stageId = (await watch.stage.create({ data: { eventId, position: 0, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross" } })).id;
    await watch.stage.create({ data: { eventId, position: 1, type: "Bracket Stage", format: "Match Play", holes: 18 } });
    const ann = await golfer(eventId, "Ann", 1, groupId);
    const bob = await golfer(eventId, "Bob", 2, groupId);
    const cal = await golfer(eventId, "Cal", 3, groupId);
    const drawn = async (round: number, a: string, b: string) =>
      (await watch.match.create({ data: { eventId, stageId, groupId, round, playerAId: a, playerBId: b, holes: JSON.stringify(blankCard()) }, select: { id: true } })).id;
    const calBob = await drawn(1, cal, bob);
    const calAnn = await drawn(2, cal, ann);
    const bobAnn = await drawn(3, bob, ann);
    expect(await answered(() => saveMatchHoles(calBob, wonBy("A"))), "STAGING: Cal beat Bob").toMatchObject({ ok: true });
    expect(await answered(() => saveMatchHoles(calAnn, new Array<"H">(18).fill("H"))), "STAGING: Cal and Ann halved").toMatchObject({ ok: true });
    expect(await answered(() => saveMatchScorecard(bobAnn, "A", card(72))), "STAGING: Bob's card").toMatchObject({ ok: true });
    expect(await answered(() => saveMatchScorecard(bobAnn, "B", card(90))), "STAGING: Ann's card").toMatchObject({ ok: true });
    await theDayIsMarked(eventId, stageId);
    expect(await watch.roundHandicap.count({ where: { eventId, stageId, frozen: { not: null } } }), "STAGING: the round's handicaps are fixed").toBe(3);
    await closed(stageId);
    expect(await ties(eventId), "STAGING: the draw before the Clear").toEqual(BEFORE);
    // The Clear names what its screen shows: the holes, no concession, and the two cards.
    const shown = JSON.parse((await wholeMatch(bobAnn)).holes);
    return { eventId, stageId, bobAnn, clear: (): Promise<Answer> => clearMatch(bobAnn, undefined, [shown], "", { A: [card(72)], B: [card(90)] }) };
  }
  type Cleared = Awaited<ReturnType<typeof bobAndAnnOnCards>>;

  const linesOfTheClear = (w: Cleared) => watch.auditLog.count({ where: { eventId: w.eventId, matchId: w.bobAnn, action: "match.clear" } });
  async function theMatchIsCleared(w: Cleared) {
    expect(JSON.parse((await wholeMatch(w.bobAnn)).holes), "STAGING: the match is cleared, whatever was answered").toEqual(blankCard());
    expect(await watch.matchScorecard.count({ where: { eventId: w.eventId, matchId: w.bobAnn } }), "STAGING: and its two cards are gone").toBe(0);
  }
  /** Told of the Clear that was made, and one line of it. Soft, so a red row prints every part of it that is wrong. */
  async function itIsToldAsCleared(w: Cleared, answer: Answer) {
    expect.soft(answer, "the match IS cleared, and whoever pressed was told that it failed").toMatchObject({ ok: true, match: { holes: JSON.stringify(blankCard()), forfeitedBy: "" } });
    expect.soft(await linesOfTheClear(w), "Recent changes says nothing of a match that was cleared").toBe(1);
  }

  inAClub("CONTROL: with nothing in the way: cleared, one line of it, and the draw follows it", async () => {
    const w = await bobAndAnnOnCards();
    const answer = await answered(w.clear);
    await theMatchIsCleared(w);
    await itIsToldAsCleared(w, answer);
    expect(answer.said).toBe(THE_DRAW_HAS_CHANGED);
    expect(await ties(w.eventId)).toEqual(AFTER);
    expect(await owedACheck(w.stageId)).toBe(false);
  });

  // RED UNTIL THE CURE. ON THE JOIN: the step's fault is thrown out of the Clear, so nothing after it is done: no line, no ask, no mark.
  inAClub("W1. the tournament was busy for that step alone: the desk is told of the Clear, the line is there, and the draw is asked", async () => {
    const w = await bobAndAnnOnCards();
    endedWith(WAIT_RAN_OUT);
    const answer = await answered(w.clear);
    expect(raced.ran, "STAGING: the step after the Clear was never reached").toBe(1);
    await theMatchIsCleared(w);
    await itIsToldAsCleared(w, answer);
    expect.soft(answer.said, "what became of the draw").toBe(THE_DRAW_HAS_CHANGED);
    expect.soft(await ties(w.eventId), "Bob is in the final on a win that has been cleared").toEqual(AFTER);
    expect(await owedACheck(w.stageId), "it was asked").toBe(false);
  });

  // RED UNTIL THE CURE, for the same reason. The other press takes the tournament once the Clear's line is in, as in M1.
  inAClub("W2. and it stays busy: the desk is told that the draw could not be checked, and the round is marked", async () => {
    const w = await bobAndAnnOnCards();
    endedWith(WAIT_RAN_OUT);
    const answer = await whileBusy(w.eventId, w.clear, itsClearIsWritten);
    await theMatchIsCleared(w);
    await itIsToldAsCleared(w, answer);
    expect.soft(answer.said, "what became of the draw").toBe(NOT_CHECKED_BESIDE_SAVED);
    expect.soft((await linesOfTheDraw(w.eventId)).map((l) => l.detail), "in Recent changes, once").toEqual([NOT_CHECKED]);
    expect.soft(await owedACheck(w.stageId), `the draw is owed a check and nothing says so. The server's log says: ${inTheLog()}`).toBe(true);
    expect(await ties(w.eventId), "nobody could check it").toEqual(BEFORE);
  });

  inAClub("CONTROL: the step goes through and only the draw's ask is busy: the same answer, and the same mark", async () => {
    const w = await bobAndAnnOnCards();
    const answer = await whileBusy(w.eventId, w.clear, itsClearIsWritten);
    expect(raced.ran, "STAGING: the Clear never wrote its line").toBe(1);
    await theMatchIsCleared(w);
    await itIsToldAsCleared(w, answer);
    expect(answer.said).toBe(NOT_CHECKED_BESIDE_SAVED);
    expect((await linesOfTheDraw(w.eventId)).map((l) => l.detail)).toEqual([NOT_CHECKED]);
    expect(await owedACheck(w.stageId)).toBe(true);
    expect(await ties(w.eventId)).toEqual(BEFORE);
  });

  inAClub("CONTROL: a fault of another kind in that step is not let go in silence", async () => {
    const w = await bobAndAnnOnCards();
    endedWith("zz another fault");
    expect(await answered(w.clear)).toEqual({ ok: false, error: "zz another fault" });
    expect(raced.ran).toBe(1);
    await theMatchIsCleared(w);
  });
});

describe("ROW 12. a match opened hole by hole over its Final result in a closed round, and saved with nothing on it", () => {
  /**
   * The ruling's section 1: the result stands and the draw is asked, as for any save that changed nothing. MISSING ROWS, NOT A FAULT: by
   * reading, all of these are GREEN ON THE JOIN. With the ask taken off that way out of `saveMatchHoles`, the first and the third go red.
   *
   * BY HAND: Ann beat Bob 3&2, entered as a result; Ann beat Cal; Bob beat Cal. So Ann v Bob. Cal had really beaten Bob: Ann v Cal.
   */
  async function annBeatBob3And2() {
    const eventId = await tournament({ qualifyOverall: 2 });
    const groupId = (await watch.group.create({ data: { eventId, name: "A", position: 0 } })).id;
    const stageId = (await watch.stage.create({ data: { eventId, position: 0, type: "Round Robin", format: "Match Play", holes: 18 } })).id;
    await watch.stage.create({ data: { eventId, position: 1, type: "Bracket Stage", format: "Match Play", holes: 18 } });
    const ann = await golfer(eventId, "Ann", 1, groupId);
    const bob = await golfer(eventId, "Bob", 2, groupId);
    const cal = await golfer(eventId, "Cal", 3, groupId);
    const drawn = async (round: number, a: string, b: string) =>
      (await watch.match.create({ data: { eventId, stageId, groupId, round, playerAId: a, playerBId: b, holes: JSON.stringify(blankCard()) }, select: { id: true } })).id;
    const annBob = await drawn(1, ann, bob);
    const annCal = await drawn(2, ann, cal);
    const bobCal = await drawn(3, bob, cal);
    expect(await answered(() => applyMatchResult(annBob, "A", "3&2")), "STAGING: 3&2 typed at the desk").toMatchObject({ ok: true });
    for (const id of [annCal, bobCal]) expect(await answered(() => saveMatchHoles(id, wonBy("A"))), "STAGING: a match saved").toMatchObject({ ok: true });
    await theDayIsMarked(eventId, stageId);
    await closed(stageId);
    expect(await ties(eventId), "STAGING: the draw on those results").toEqual(["Ann v Bob"]);
    const before = await wholeMatch(annBob);
    const holes: (string | null)[] = JSON.parse(before.holes);
    const of = (side: string | null) => holes.filter((h) => h === side).length;
    expect([of("A") - of("B"), of(null), before.resultOnly !== ""], "STAGING: three up with two to play, and a result, not a card").toEqual([3, 2, true]);
    const from = JSON.parse(before.holes);
    return { eventId, stageId, annBob, bobCal, bob, before, blank: (): Promise<Answer> => saveMatchHoles(annBob, blankCard(), [from]) };
  }
  type Entered = Awaited<ReturnType<typeof annBeatBob3And2>>;
  /** Cal's win over Bob, corrected a minute before while the tournament was busy: stored, and the draw owed a check. */
  const calsWinIsOwed = (w: Entered) =>
    leftOwed(w.stageId, () => watch.match.updateMany({ where: { id: w.bobCal, eventId: w.eventId }, data: { holes: JSON.stringify(wonBy("B")) } }));
  /** The match is as it was in every column, and the answer carries it: 3&2, for the screen to show again. */
  async function threeAndTwoStands(w: Entered, answer: Answer) {
    expect(await wholeMatch(w.annBob), "a card with nothing on it wrote over the result").toEqual(w.before);
    expect(answer).toMatchObject({ ok: true, match: { holes: w.before.holes, resultOnly: w.before.resultOnly, forfeitedBy: "", scoreStatus: w.before.scoreStatus } });
  }
  /** Counts the asks of the draw from here: `raced.ran` is how many there were, up to three. */
  const countTheAsks = () => {
    raced.ran = 0;
    for (let i = 0; i < 3; i += 1) raced.arms.push({ when: theDrawIsAsked, run: async () => {} });
  };

  inAClub("K1. another match's correction is owed a check: 3&2 stands, the draw is asked once, and one answer carries the match and what became of the draw", async () => {
    const w = await annBeatBob3And2();
    await calsWinIsOwed(w);
    const lines = (await linesOfTheDraw(w.eventId)).length;
    countTheAsks();
    const answer = await answered(w.blank);
    expect(raced.ran, "how many times the draw was asked").toBe(1);
    await threeAndTwoStands(w, answer);
    expect(answer.said).toBe(THE_DRAW_HAS_CHANGED);
    expect(await ties(w.eventId)).toEqual(["Ann v Cal"]);
    expect(await owedACheck(w.stageId), "it has been checked").toBe(false);
    expect(await linesOfTheDraw(w.eventId), "on the record, once").toHaveLength(lines + 1);
  });

  inAClub("K2. the draw stands: the desk reads Saved and no more", async () => {
    const w = await annBeatBob3And2();
    const lines = (await linesOfTheDraw(w.eventId)).length;
    const answer = await answered(w.blank);
    await threeAndTwoStands(w, answer);
    expect(["Saved.", answer.said ?? ""].join(" ").trim()).toBe("Saved.");
    expect(await ties(w.eventId)).toEqual(["Ann v Bob"]);
    expect(await owedACheck(w.stageId)).toBe(false);
    expect(await linesOfTheDraw(w.eventId)).toHaveLength(lines);
  });

  // Owed from before, on purpose: whether a press that wrote nothing may START a debt is a follow-up of the ruling, and no row here says.
  inAClub("K3. owed from before, and the tournament is busy: 3&2 stands, the desk is told, and the round is still marked", async () => {
    const w = await annBeatBob3And2();
    await calsWinIsOwed(w);
    const answer = await whileBusy(w.eventId, w.blank);
    await threeAndTwoStands(w, answer);
    expect(["Saved.", answer.said ?? ""].join(" ").trim()).toBe(STAFF_ARE_TOLD);
    expect(await owedACheck(w.stageId)).toBe(true);
    expect(await ties(w.eventId)).toEqual(["Ann v Bob"]);
  });

  inAClub("K4. Bob sends the blank card from his phone: nothing is written, nobody asks the draw, and he reads nothing of it", async () => {
    const w = await annBeatBob3And2();
    await calsWinIsOwed(w);
    const lines = (await linesOfTheDraw(w.eventId)).length;
    atTheRoundCode(w, w.bob, "Bob");
    countTheAsks();
    const answer = await answered(() => savePlayMatchHoles(w.annBob, blankCard(), { readHoles: blankCard() }));
    expect(raced.ran, "a player's blank card asked the draw").toBe(0);
    thePlayerIsToldNothing(answer);
    expect(await wholeMatch(w.annBob)).toEqual(w.before);
    expect(await owedACheck(w.stageId), "nobody has checked it").toBe(true);
    expect(await ties(w.eventId)).toEqual(["Ann v Bob"]);
    expect(await linesOfTheDraw(w.eventId)).toHaveLength(lines);
  });
});
