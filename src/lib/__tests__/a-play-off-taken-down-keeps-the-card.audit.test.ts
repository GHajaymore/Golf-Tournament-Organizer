import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import * as pendingCard from "@/lib/domain/pending-card";

/**
 * 3-c, HARD CASES WRITTEN BEFORE THE BUILD (Test Engineer, 23 Dec 2026): A PLAY-OFF FOR THIRD TAKEN DOWN, AND A PHONE
 * STILL HOLDING IT. Design `design-redraw-race-final-2026-12-22.md`: section 1A (3-c's words), section 3 ("[23 Dec, 3-c]"),
 * section 10 row 48, and "Retry stop, Fable, 23 Dec" sections 1 and 6 (rows 48, R10, R11). Red on main until the cure; the
 * CONTROL rows are green on main and must stay green.
 *
 * THE KNOCKOUT, BY HAND: four players seeded 1 to 4, semi-finals 1 v 4 and 2 v 3. Seeds 1 and 2 win, so the play-off for
 * third is the two beaten semi-finalists, seed 4 (Dee) v seed 3 (Cal). The secretary then takes the second semi-final back
 * on Score entry: it has no result now, so no beaten semi-finalist comes from it and the play-off is TAKEN DOWN (its row
 * deleted, "Took down the play-off for third: a semi-final has no result now").
 *
 * THE ABSOLUTE ROW: Dee's phone still shows Dee v Cal and sends "hole 1 won by Dee". There is no match to write it to. By
 * 3-c the door answers, in place of "Match not found": `This match is no longer on the club's list, so nothing was saved.
 * Your card is still on this phone: show it to the club.` Nothing is written, so it never says the club has been told;
 * no `forGood` (the copy stays); and the answer carries the mark that stops the retry (`stopped: "kept"`, read by ONE
 * `sendFate`), RETURNED and never thrown (production strips a thrown message; Retry stop, section 1).
 *
 * The pair a page was drawn on (`seen`) goes through the ONE adapter below, as in
 * `a-final-drawn-again-takes-no-old-score.audit.test.ts`: main ignores the extra argument.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-play-off-taken-down-keeps-the-card.audit.test.ts
 */

type Fires = (model: string, operation: string, args: unknown) => boolean;
/** One-shot: the first query that `when` matches runs `run` to its end, then goes on (R10). */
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

const TAG = "zz-playoff-gone";
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();
const session = { eventId: "", email: at("secretary"), viewRole: "admin", name: `${TAG} secretary`, role: "admin", userId: `${TAG}-user`, accountId: "" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => play, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { recordTieResult, createThirdPlaceMatch, keepMyMatchHoles, keepMyMatchResult, keepMyMatchCard } = await import("@/app/actions/tournament");
const { undoTieResult } = await import("@/app/actions/knockout-results");
const { savePlayMatchHoles, savePlayMatchResult, savePlayMatchCard } = await import("@/app/actions/play");
const { loadEventState } = await import("@/lib/services/tournament");

/** Fixtures and reads: a plain client, so nothing here ever fires an arm. */
const watch = new PrismaClient();

type Won = "A" | "B" | "H" | null;
type Cell = number | "P" | null;
type Answer = { ok: boolean; error?: string };
const NONE: Won[] = new Array(18).fill(null);
const won = (...first: Won[]): Won[] => NONE.map((_, i) => first[i] ?? null);
const strokes = (...first: Cell[]): Cell[] => new Array(18).fill(null).map((_, i) => first[i] ?? null);
const PARS = new Array(18).fill(4);
const WHO = ["ann", "bob", "cal", "dee"] as const;
type Who = (typeof WHO)[number];

/** 3-c, word for word (design section 1A, kept unchanged by Golf's "Kept card, Fable, 23 Dec"). */
const THREE_C = "This match is no longer on the club's list, so nothing was saved. Your card is still on this phone: show it to the club.";

/**
 * THE ONE ADAPTER: what a page opened on a pair sends with its save (design section 3's table: the stamp is the LAST
 * argument, or a field of `PlaySaveOptions`). A cure that names the pair another way changes these lines only.
 */
const tapsSeen = keepMyMatchHoles as unknown as (matchId: string, holes: Won[], read: Won[], seen: string[]) => Promise<Answer>;
const resultSeen = keepMyMatchResult as unknown as (matchId: string, w: "A" | "B" | "H", margin: string, nines: null, from: Won[][], seen: string[]) => Promise<Answer>;
const cardSeen = keepMyMatchCard as unknown as (matchId: string, strokes: Cell[], read: Cell[] | undefined, seen: string[]) => Promise<Answer>;
const playSeen = savePlayMatchHoles as unknown as (matchId: string, holes: Won[], opts: { readHoles: Won[]; seen: string[] }) => Promise<Answer>;
const playResultSeen = savePlayMatchResult as unknown as (matchId: string, w: "A" | "B" | "H", margin: string, opts: { readHoles: Won[]; seen: string[] }) => Promise<Answer>;
const playCardSeen = savePlayMatchCard as unknown as (matchId: string, strokes: Cell[], opts: { read?: Cell[]; seen: string[] }) => Promise<Answer>;

/** THE ONE ADAPTER for the mark's one reader (Retry stop, section 1: `sendFate` in `pending-card.ts`). Not on main: said. */
function sendFate(res: unknown): string {
  const read = (pendingCard as unknown as Record<string, unknown>).sendFate;
  expect(typeof read, "pending-card.ts has no sendFate (Retry stop, section 1: ONE reader of the mark)").toBe("function");
  return (read as (r: unknown) => string)(res);
}
/** A thrown answer read as words (row 48 reads the words; R11 asks that nothing is thrown at all). */
async function answered(press: () => Promise<Answer>): Promise<Answer> {
  try {
    return await press();
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

const asStaff = () => void Object.assign(session, { email: at("secretary"), role: "admin", viewRole: "admin", name: `${TAG} secretary` });
const asPlayer = (who: Who) => void Object.assign(session, { email: at(who), role: "player", viewRole: "player", name: `${TAG} ${who}` });

async function cleanup() {
  const clubs = await watch.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  await watch.event.deleteMany({ where: { organizationId: { in: clubs.map((c) => c.id) } } });
  await watch.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
beforeAll(cleanup);
afterAll(async () => {
  await cleanup();
  await watch.$disconnect();
});

const pairOf = (m: { a: { playerId: string | null }; b: { playerId: string | null } }) => [m.a.playerId!, m.b.playerId!];
let n = 0;
/**
 * The knockout above with its play-off for third made: Dee v Cal. `keptBy`: "cards" puts the knockout on gross cards, so
 * the stroke-card doors are the ones a phone would use. `takeDown()` is the secretary's Undo on the second semi-final.
 */
async function playoff(keptBy: "holes" | "cards" = "holes") {
  n += 1;
  const org = await watch.organization.create({ data: { name: `${TAG} ${n} club`, kind: "club" } });
  const event = await watch.event.create({
    data: {
      organizationId: org.id, name: `${TAG} ${n}`, status: "live", launchedAt: new Date(), dates: "", course: `${TAG} course`, city: "",
      address: "", regDeadline: "", capacity: 0, shareToken: `${TAG}-${process.pid}-${n}-${Date.now()}`, bracketMode: "single",
      scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code",
      customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  const eventId = event.id;
  session.eventId = eventId;
  const stageId = (
    await watch.stage.create({
      data: { eventId, position: 0, type: "Bracket Stage", format: "Match Play", holes: 18, thirdPlace: true, ...(keptBy === "cards" ? { scoreInput: "gross-cards" } : {}) },
    })
  ).id;
  const ids = {} as Record<Who, string>;
  for (const [i, who] of WHO.entries()) {
    ids[who] = (await watch.player.create({ data: { eventId, name: `${TAG} ${who}`, email: at(who), handicap: 10, seed: i + 1, status: "confirmed" } })).id;
    await watch.account.create({ data: { eventId, email: at(who), name: `${TAG} ${who}`, role: "player" } });
  }
  await watch.account.create({ data: { eventId, email: at("secretary"), name: `${TAG} secretary`, role: "admin" } });
  asStaff();
  const [first, second] = (await loadEventState(eventId))!.brackets.winners.rounds[0].matches;
  expect(pairOf(first).sort(), "CONTROL: the first semi-final is seed 1 v seed 4").toEqual([ids.ann, ids.dee].sort());
  expect((await recordTieResult({ key: first.key, players: pairOf(first), winnerId: ids.ann, how: "played" })).ok).toBe(true);
  expect((await recordTieResult({ key: second.key, players: pairOf(second), winnerId: ids.bob, how: "played" })).ok).toBe(true);
  expect(await createThirdPlaceMatch(stageId)).toEqual({ ok: true });
  const made = await watch.match.findFirstOrThrow({ where: { eventId, round: 0 } });
  expect([made.playerAId, made.playerBId].sort(), "CONTROL: the play-off for third is Dee v Cal").toEqual([ids.dee, ids.cal].sort());
  /** The pair as Dee's page drew it: the stamp a page from after the build sends. */
  const seen = [made.playerAId ?? "", made.playerBId ?? ""];
  /** Dee's hole, A-relative as everything stored: "A" if Dee is side A. */
  const deeWon: Won = made.playerAId === ids.dee ? "A" : "B";
  const takeDown = async () => {
    asStaff();
    expect((await undoTieResult({ key: second.key, players: pairOf(second) })).ok, "CONTROL: the second semi-final was taken back").toBe(true);
  };
  const gone = async () => (await watch.match.findFirst({ where: { id: made.id } })) === null;
  const lines = async () => (await watch.auditLog.findMany({ where: { eventId }, select: { detail: true } })).map((l) => l.detail);
  return { eventId, stageId, ids, oldId: made.id, seen, deeWon, takeDown, gone, lines };
}
type Playoff = Awaited<ReturnType<typeof playoff>>;

/** Dee's phone, at the door it uses: signed in on `/me/match`, or holding the round's code. */
function asDee(w: Playoff, via: "me" | "code"): void {
  if (via === "me") {
    play = null;
    asPlayer("dee");
  } else {
    play = { eventId: w.eventId, stageId: w.stageId, playerId: w.ids.dee, playerName: `${TAG} dee`, roundLabel: "Play-off for third" };
  }
}

type Door = { door: string; via: "me" | "code"; kept: "holes" | "cards"; press: (w: Playoff) => Promise<Answer> };
/** The six player doors that write a match (design section 3, "[23 Dec, 3-c]": the three `/me/match` ones, the three round-code ones). */
const DOORS: Door[] = [
  { door: "/me/match, a tap", via: "me", kept: "holes", press: (w: Playoff) => tapsSeen(w.oldId, won(w.deeWon), NONE, w.seen) },
  { door: "/me/match, a result", via: "me", kept: "holes", press: (w: Playoff) => resultSeen(w.oldId, w.deeWon === "A" ? "A" : "B", "3&2", null, [NONE], w.seen) },
  { door: "/me/match, a stroke card", via: "me", kept: "cards", press: (w: Playoff) => cardSeen(w.oldId, strokes(5), undefined, w.seen) },
  { door: "the round code, a tap", via: "code", kept: "holes", press: (w: Playoff) => playSeen(w.oldId, won(w.deeWon), { readHoles: NONE, seen: w.seen }) },
  { door: "the round code, a result", via: "code", kept: "holes", press: (w: Playoff) => playResultSeen(w.oldId, w.deeWon === "A" ? "A" : "B", "3&2", { readHoles: NONE, seen: w.seen }) },
  { door: "the round code, a stroke card", via: "code", kept: "cards", press: (w: Playoff) => playCardSeen(w.oldId, strokes(5), { seen: w.seen }) },
];

/** Until the take-down has finished or is waiting on a lock (at most 8 s, then said, never thrown into the app). */
async function somebodyWaits(): Promise<boolean> {
  const [row] = await watch.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`;
  return (row?.n ?? 0) > 0;
}
type Racer = { done: Promise<void>; settled: boolean };
function start(press: () => Promise<void>): Racer {
  const r = { settled: false } as Racer;
  r.done = press().finally(() => {
    r.settled = true;
  });
  r.done.catch(() => {});
  return r;
}
async function letItRun(r: Racer): Promise<void> {
  const end = Date.now() + 8_000;
  while (!r.settled && !(await somebodyWaits()) && Date.now() < end) await new Promise((res) => setTimeout(res, 25));
}

describe("CONTROLS (green on main, and stay green)", () => {
  it("before it is taken down, the play-off takes Dee's tap; the Undo then takes it down", async () => {
    const w = await playoff();
    asDee(w, "me");
    expect(await tapsSeen(w.oldId, won(w.deeWon), NONE, w.seen), "CONTROL: the play-off as drawn takes Dee's hole 1").toMatchObject({ ok: true });
    // A played play-off holds the semi-final (`a-knockout-result-is-taken-back-on-the-record`): the take-down rows use a fresh one.
    const fresh = await playoff();
    await fresh.takeDown();
    expect(await fresh.gone(), "CONTROL: Undo on the second semi-final took the unplayed play-off down").toBe(true);
  });
});

describe("row 48 (3-c): a play-off taken down, then the old pair's press, at each door (RED on main: 'Match not found')", () => {
  it.each(DOORS)("$door: 3-c's sentence, nothing written, no 'club has been told', no forGood, and the mark (sendFate 'kept')", async ({ door, via, kept, press }) => {
    const w = await playoff(kept);
    await w.takeDown();
    expect(await w.gone(), "CONTROL: the play-off is gone").toBe(true);
    const before = await w.lines();
    asDee(w, via);
    const res = await answered(() => press(w));
    expect(res.ok, `${door}: a press for a match that is gone was TAKEN`).toBe(false);
    expect(res.error, `${door}: not 3-c's sentence (it replaces "Match not found" at the six player doors)`).toBe(THREE_C);
    expect(res.error, `${door}: nothing was written, so the club has NOT been told`).not.toMatch(/club has been told/i);
    expect((res as Record<string, unknown>).forGood, `${door}: the copy is the only record and must stay on the phone (no forGood)`).not.toBe(true);
    expect(sendFate(res), `${door}: 3-c answered without the mark: the phone sends it again every 15 s for ever`).toBe("kept");
    expect(await w.lines(), `${door}: a line was written for a press that wrote nothing`).toEqual(before);
    expect(await w.gone(), `${door}: the press brought the play-off back`).toBe(true);
  });
});

describe("R11 (Retry stop): 3-c at each of the six doors is RETURNED, never thrown (RED on main)", () => {
  it("every door answers 3-c as a value: a thrown answer loses its words in production and is no answer to the phone", async () => {
    const holes = await playoff("holes");
    const cards = await playoff("cards");
    await holes.takeDown();
    await cards.takeDown();
    const thrown: string[] = [];
    const worded: string[] = [];
    for (const d of DOORS) {
      const w = d.kept === "cards" ? cards : holes;
      asDee(w, d.via);
      try {
        const res = await d.press(w);
        if (res.error !== THREE_C) worded.push(`${d.door}: ${JSON.stringify(res.error)}`);
      } catch (err) {
        thrown.push(`${d.door}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    expect(thrown, "3-c was THROWN at these doors (Retry stop, section 1: only a returned answer carries the mark)").toEqual([]);
    expect(worded, "these doors returned something other than 3-c's sentence").toEqual([]);
  });
});

describe("R10 (Retry stop): the play-off taken down between a door's read and its write (RED on main)", () => {
  const RACED: Door[] = DOORS.filter((d) => d.kept === "holes");
  it.each(RACED)("$door: the take-down lands just before the write; the answer is 3-c with the mark, never 'Match not found' or a crash", async ({ door, via, press }) => {
    const w = await playoff();
    let down: Racer | null = null;
    raced.ran = 0;
    raced.arms.push({
      // The door's write of the holes (or the result, which replaces the card): the row the door read is still there.
      when: (model, op, args) =>
        model === "Match" && (op === "update" || op === "updateMany") && JSON.stringify((args as { where?: unknown }).where ?? {}).includes(w.oldId),
      run: async () => {
        down = start(() => w.takeDown());
        await letItRun(down);
        asDee(w, via);
      },
    });
    asDee(w, via);
    const res = await answered(() => press(w));
    raced.arms.length = 0;
    expect(raced.ran, `${door}: the press never reached its write of the match: this step did not run`).toBe(1);
    const took = down as Racer | null;
    expect(took?.settled, `${door}: the take-down waited on the door's lock: this row asks a row gone BETWEEN the read and an unlocked write (design section 3)`).toBe(true);
    await took?.done;
    expect(await w.gone(), `${door}: CONTROL: the play-off was taken down between the read and the write`).toBe(true);
    expect(res.ok, `${door}: the press was TAKEN for a match that went between its read and its write`).toBe(false);
    expect(res.error, `${door}: the row that went between the read and the write is not answered 3-c (design: it answers the same as a row already gone)`).toBe(THREE_C);
    expect(sendFate(res), `${door}: answered without the mark`).toBe("kept");
  });
});
