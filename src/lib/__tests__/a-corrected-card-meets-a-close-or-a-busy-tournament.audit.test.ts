import "dotenv/config";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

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

const { saveMatchHoles, saveScorecard, setRoundClosed } = await import("@/app/actions/tournament");
const { savePlayCard } = await import("@/app/actions/play");
const { loadEventStateUncached } = await import("@/lib/services/tournament");
const { cutNowOf } = await import("@/lib/services/cut-now");

/** Fixtures, reads, the other desk's hold and the lock watch: a plain client, so nothing here ever fires an arm. */
const watch = new PrismaClient();
const TAG = "zz-corrected-meets";
const RUN = randomBytes(4).toString("hex");
let made = 0;
let organizationId = "";

type Answer = { ok: boolean; error?: string; said?: string };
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
/** The correction's own line in Recent changes, which a stroke card writes before it asks the draw. */
const itsLineIsWritten: Fires = (model, op, args) => model === "AuditLog" && op === "create" && column(args, "action") === "card.correct";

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
async function golfer(eventId: string, name: string, seed: number, groupId?: string): Promise<string> {
  const row = await watch.player.create({
    data: { eventId, name: `${TAG} ${name}`, email: `${TAG}.${made}.${RUN}.${name}@example.invalid`.toLowerCase(), handicap: 0, seed, status: "confirmed", ...(groupId ? { groupId } : {}) },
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

/** The medal open, every card in through the desk's own save, and the bracket after it. */
async function medal() {
  const eventId = await tournament({ qualifyOverall: 4 });
  const groupId = (await watch.group.create({ data: { eventId, name: "A", position: 0 } })).id;
  const stageId = (await watch.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" } })).id;
  await watch.stage.create({ data: { eventId, position: 1, type: "Bracket Stage", format: "Match Play", holes: 18 } });
  const id = {} as Record<Who, string>;
  for (const [i, w] of NAMES.entries()) id[w] = await golfer(eventId, w, i + 1, groupId);
  for (const w of NAMES) expect(await answered(() => saveScorecard(stageId, id[w], card(ROUND[w]))), `STAGING: ${w}'s card`).toMatchObject({ ok: true });
  await theDayIsMarked(eventId, stageId);
  expect(await watch.roundHandicap.count({ where: { eventId, stageId, frozen: { not: null } } }), "STAGING: the round is frozen").toBe(NAMES.length);
  return { eventId, stageId, id };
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
  return { eventId, stageId, bobCal };
}
type Matches = Awaited<ReturnType<typeof matches>>;
/** Cal beat Bob after all, as Score entry sends it: the card, and the one it started from. */
const calBeatBob = (w: Matches) => saveMatchHoles(w.bobCal, wonBy("B"), [wonBy("A")]);
async function calsWinIsStored(w: Matches) {
  const { holes } = await watch.match.findUniqueOrThrow({ where: { id: w.bobCal }, select: { holes: true } });
  expect(JSON.parse(holes), "STAGING: Cal's win over Bob is stored").toEqual(wonBy("B"));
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
    /** p5's 74 is really a 70: 70, 70, 71 are through, and p3's 72 is fourth. */
    const p5Corrected = () => saveScorecard(one, p[4], card(70), undefined, card(74));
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
