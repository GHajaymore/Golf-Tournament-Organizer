import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import * as pendingCard from "@/lib/domain/pending-card";
import { NOT_IN_OPEN_EVENT_WORDS } from "@/lib/domain/score-refusal";
import { readSource, readVerbatim } from "./source";

/**
 * 3-c, HARD CASES WRITTEN BEFORE THE BUILD (Test Engineer, 23 Dec 2026): A PLAY-OFF FOR THIRD TAKEN DOWN, AND A PHONE
 * STILL HOLDING IT. Design `design-redraw-race-final-2026-12-22.md`: section 1A (3-c's words), section 3 ("[23 Dec, 3-c]"),
 * section 10 rows 48, 9, 10, 11 and 44, and "Retry stop, Fable, 23 Dec" sections 1 and 6 (rows 48, R10, R11). Red on main until the cure; the
 * CONTROL rows are green on main and must stay green.
 *
 * THE COPY SAYS WHERE IT WAS MADE (Principal Engineer, 23 Dec, the ruling on PR 2's questions, section 1): beside `seen`, and
 * always after it, a save carries `madeIn`. On `/me/match` that is the event's id; at the round code it is the event's id, a
 * bar, and the round's id. 3-c is said to a copy made HERE; any other copy, and one that does not say (an old page), gets the
 * door's plain sentence and waits on the phone (rows P1 to P3 below).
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
/** One-shot: the first query that `when` matches runs `run` to its end, then goes on (R10); or, with `after`, is answered first (F1). */
const raced = vi.hoisted(() => ({ arms: [] as { when: Fires; run: () => Promise<void>; after?: true }[], ran: 0 }));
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
              if (arm.after) {
                const done = await query(args);
                await arm.run();
                return done;
              }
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

const { recordTieResult, createThirdPlaceMatch, keepMyMatchHoles, keepMyMatchResult, keepMyMatchCard, setBracketWinner, clearMatch } = await import("@/app/actions/tournament");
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
 * THE ONE ADAPTER: what a page opened on a pair sends with its save (design section 3's table, and section 1 of the ruling
 * on PR 2's questions: the pair, then where the copy was made; at the round code both are fields of `PlaySaveOptions`). A
 * cure that names either another way changes these lines only.
 */
const tapsSeen = keepMyMatchHoles as unknown as (matchId: string, holes: Won[], read: Won[], seen: string[], madeIn?: string) => Promise<Answer>;
const resultSeen = keepMyMatchResult as unknown as (matchId: string, w: "A" | "B" | "H", margin: string, nines: null, from: Won[][], seen: string[], madeIn?: string) => Promise<Answer>;
const cardSeen = keepMyMatchCard as unknown as (matchId: string, strokes: Cell[], read: Cell[] | undefined, seen: string[], madeIn?: string) => Promise<Answer>;
const playSeen = savePlayMatchHoles as unknown as (matchId: string, holes: Won[], opts: { readHoles: Won[]; seen: string[]; madeIn?: string }) => Promise<Answer>;
const playResultSeen = savePlayMatchResult as unknown as (matchId: string, w: "A" | "B" | "H", margin: string, opts: { readHoles: Won[]; seen: string[]; madeIn?: string }) => Promise<Answer>;
const playCardSeen = savePlayMatchCard as unknown as (matchId: string, strokes: Cell[], opts: { read?: Cell[]; seen: string[]; madeIn?: string }) => Promise<Answer>;
/** The desk's Clear on the play-off's card (`KnockoutTies`), from a page drawn on a pair. */
const clearSeen = clearMatch as unknown as (matchId: string, seen: string[]) => Promise<Answer>;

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
  expect((await recordTieResult({ key: first.key, players: pairOf(first), winnerId: ids.ann, how: "played", showed: "" })).ok).toBe(true);
  expect((await recordTieResult({ key: second.key, players: pairOf(second), winnerId: ids.bob, how: "played", showed: "" })).ok).toBe(true);
  expect(await createThirdPlaceMatch(stageId)).toEqual({ ok: true });
  const made = await watch.match.findFirstOrThrow({ where: { eventId, round: 0 } });
  expect([made.playerAId, made.playerBId].sort(), "CONTROL: the play-off for third is Dee v Cal").toEqual([ids.dee, ids.cal].sort());
  /** The pair as Dee's page drew it: the stamp a page from after the build sends. */
  const seen = [made.playerAId ?? "", made.playerBId ?? ""];
  /** Dee's hole, A-relative as everything stored: "A" if Dee is side A. */
  const deeWon: Won = made.playerAId === ids.dee ? "A" : "B";
  /** The secretary at THIS tournament: a row that builds two of them presses in each. */
  const atItsDesk = () => {
    asStaff();
    session.eventId = eventId;
  };
  const takeDown = async () => {
    atItsDesk();
    expect((await undoTieResult({ key: second.key, players: pairOf(second), showed: ids.bob })).ok, "CONTROL: the second semi-final was taken back").toBe(true);
  };
  /** The bracket's press on the other name: Cal beat Bob after all, so the beaten two are Dee and BOB. */
  const changeSemi = async () => {
    atItsDesk();
    return setBracketWinner(second.key, ids.cal, pairOf(second), ids.bob);
  };
  /** The play-off as it is NOW, found by its round: its sides, its holes and any strokes on its cards. */
  const now = async () => {
    const m = await watch.match.findFirst({ where: { eventId, round: 0 } });
    if (!m) return null;
    const cards = await watch.matchScorecard.findMany({ where: { matchId: m.id }, select: { strokes: true } });
    return {
      sides: [m.playerAId, m.playerBId],
      holes: JSON.parse(m.holes) as Won[],
      strokes: cards.flatMap((c) => (JSON.parse(c.strokes) as Cell[]).filter((s) => s !== null)),
    };
  };
  const gone = async () => (await watch.match.findFirst({ where: { id: made.id } })) === null;
  const lines = async () => (await watch.auditLog.findMany({ where: { eventId }, select: { detail: true } })).map((l) => l.detail);
  return { eventId, stageId, ids, oldId: made.id, seen, deeWon, takeDown, changeSemi, now, gone, lines };
}
type Playoff = Awaited<ReturnType<typeof playoff>>;

/** Dee's phone, at the door it uses: signed in on `/me/match`, or holding the round's code. */
function asDee(w: Playoff, via: "me" | "code"): void {
  if (via === "me") {
    play = null;
    asPlayer("dee");
    session.eventId = w.eventId;
  } else {
    play = { eventId: w.eventId, stageId: w.stageId, playerId: w.ids.dee, playerName: `${TAG} dee`, roundLabel: "Play-off for third" };
  }
}

/** Where a copy made on this play-off says it was made, written BY HAND (never through the app's own `madeInOf`). */
const onMyMatch = (w: Playoff) => w.eventId;
const atTheCode = (w: Playoff) => `${w.eventId}|${w.stageId}`;
/** `id`: the play-off, unless a row names another match. `madeIn`: made here, unless a row says otherwise; null sends none. */
type Press = (w: Playoff, id?: string, madeIn?: string | null) => Promise<Answer>;
type Door = { door: string; via: "me" | "code"; kept: "holes" | "cards"; press: Press };
/** The six player doors that write a match (design section 3, "[23 Dec, 3-c]": the three `/me/match` ones, the three round-code ones). */
const DOORS: Door[] = [
  { door: "/me/match, a tap", via: "me", kept: "holes", press: (w, id = w.oldId, madeIn = onMyMatch(w)) => tapsSeen(id, won(w.deeWon), NONE, w.seen, madeIn ?? undefined) },
  { door: "/me/match, a result", via: "me", kept: "holes", press: (w, id = w.oldId, madeIn = onMyMatch(w)) => resultSeen(id, w.deeWon === "A" ? "A" : "B", "3&2", null, [NONE], w.seen, madeIn ?? undefined) },
  { door: "/me/match, a stroke card", via: "me", kept: "cards", press: (w, id = w.oldId, madeIn = onMyMatch(w)) => cardSeen(id, strokes(5), undefined, w.seen, madeIn ?? undefined) },
  { door: "the round code, a tap", via: "code", kept: "holes", press: (w, id = w.oldId, madeIn = atTheCode(w)) => playSeen(id, won(w.deeWon), { readHoles: NONE, seen: w.seen, madeIn: madeIn ?? undefined }) },
  { door: "the round code, a result", via: "code", kept: "holes", press: (w, id = w.oldId, madeIn = atTheCode(w)) => playResultSeen(id, w.deeWon === "A" ? "A" : "B", "3&2", { readHoles: NONE, seen: w.seen, madeIn: madeIn ?? undefined }) },
  { door: "the round code, a stroke card", via: "code", kept: "cards", press: (w, id = w.oldId, madeIn = atTheCode(w)) => playCardSeen(id, strokes(5), { seen: w.seen, madeIn: madeIn ?? undefined }) },
];
/** The door's plain refusal: no such match here, and nothing said about a card on this phone. No mark, so the copy waits. */
const PLAIN = { me: NOT_IN_OPEN_EVENT_WORDS.match, code: "That match isn't in your round." } as const;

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
    const bare = await answered(() => press(w, w.oldId, null));
    expect(bare, `${door}: a press that does not say where its copy was made (an old page) is the door's plain sentence, with no mark`).toEqual({ ok: false, error: PLAIN[via] });
  });

  const DESK_DOORS: Door[] = DOORS.filter((d) => d.via === "me");
  it.each(DESK_DOORS)("CONTROL, the desk ($door): staff are told the match is not in the open event, never 3-c and never the mark, wherever the page was made", async ({ door, kept, press }) => {
    const w = await playoff(kept);
    await w.takeDown();
    play = null;
    asStaff();
    for (const madeIn of [onMyMatch(w), null]) {
      expect(await answered(() => press(w, w.oldId, madeIn)), `${door}: the desk was told its card is on this phone`).toEqual({ ok: false, error: PLAIN.me });
    }
  });
});

/** A made-up id: no match anywhere has it. */
const NOBODYS = "zz-a-match-nobody-holds";
/** Another club's event, with a round and a match of its own. */
async function matchElsewhere() {
  n += 1;
  const org = await watch.organization.create({ data: { name: `${TAG} ${n} other club`, kind: "club" } });
  const event = await watch.event.create({
    data: {
      organizationId: org.id, name: `${TAG} ${n} other`, status: "live", launchedAt: new Date(), dates: "", course: `${TAG} course`, city: "",
      address: "", regDeadline: "", shareToken: `${TAG}-${process.pid}-${n}-${Date.now()}`,
    },
  });
  const [eve, fay] = await Promise.all(["eve", "fay"].map((who, i) => watch.player.create({ data: { eventId: event.id, name: `${TAG} ${who}`, email: at(who), seed: i + 1, handicap: 10, status: "confirmed" } })));
  return matchInARound(event.id, [eve.id, fay.id], 0);
}
/** A round of match play in `eventId` holding one match, not started. `untouched`: nothing has been written on it. */
async function matchInARound(eventId: string, [a, b]: [string, string], position: number) {
  const stage = await watch.stage.create({ data: { eventId, position, type: "Round Robin", format: "Match Play", holes: 18 } });
  const group = await watch.group.create({ data: { eventId, name: `${TAG} flight`, position } });
  const made = await watch.match.create({ data: { eventId, stageId: stage.id, groupId: group.id, round: 1, playerAId: a, playerBId: b } });
  const untouched = async () => {
    const [match, cards] = await Promise.all([watch.match.findUniqueOrThrow({ where: { id: made.id } }), watch.matchScorecard.count({ where: { matchId: made.id } })]);
    return cards === 0 && JSON.stringify(match) === JSON.stringify(made);
  };
  return { eventId, stageId: stage.id, matchId: made.id, untouched };
}
/** An answer without its instant: two presses are never answered in the same millisecond. */
const withoutAt = (a: Answer) => Object.fromEntries(Object.entries(a).filter(([k]) => k !== "at"));
/** The club's instant on the answer (Kept copies, section 3): an ISO instant, as the server writes one. */
const isInstant = (v: unknown) => typeof v === "string" && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString() === v;

describe("P1. a match this event does not hold has one answer (RED on main)", () => {
  it.each(DOORS)("$door: 3-c's sentence and the mark, the same each time, and nothing written", async ({ door, via, kept, press }) => {
    const w = await playoff(kept);
    const other = await matchElsewhere();
    const before = await w.lines();
    asDee(w, via);
    const first = await answered(() => press(w, other.matchId));
    const second = await answered(() => press(w, NOBODYS));
    expect(withoutAt(first), `${door}: the two answers differ`).toEqual(withoutAt(second));
    for (const res of [first, second]) {
      expect(res.ok, `${door}: a press for a match this event does not hold was TAKEN`).toBe(false);
      expect(res.error, `${door}: a copy made here is not answered in 3-c's words`).toBe(THREE_C);
      expect(sendFate(res), `${door}: answered without the mark`).toBe("kept");
      expect(isInstant((res as Record<string, unknown>).at), `${door}: the answer does not carry the club's instant: ${JSON.stringify(res)}`).toBe(true);
    }
    expect(await other.untouched(), `${door}: the press wrote on another event's match`).toBe(true);
    expect(await w.lines(), `${door}: a line was written for a press that wrote nothing`).toEqual(before);
  });
});

describe("P2. a copy made in another event is not shelved (RED on main)", () => {
  it.each(DOORS)("$door: the door's plain sentence and no mark, whichever match it names, so the copy waits on the phone", async ({ door, via, kept, press }) => {
    const w = await playoff(kept);
    await w.takeDown();
    const other = await matchElsewhere();
    // Dee is in this one too, so nothing but the round the code opened keeps her press off it.
    const nextRound = await matchInARound(w.eventId, [w.ids.dee, w.ids.ann], 1);
    const code = via === "code";
    const made: { said: string; madeIn: string | null }[] = [
      { said: "made in another event", madeIn: code ? `${other.eventId}|${other.stageId}` : other.eventId },
      ...(code ? [{ said: "made in another round of this event", madeIn: `${w.eventId}|${nextRound.stageId}` }] : []),
      { said: "that does not say where it was made", madeIn: null },
    ];
    const named: { match: string; id: string }[] = [
      { match: "the play-off taken down", id: w.oldId },
      { match: "another event's match", id: other.matchId },
      { match: "a match nobody holds", id: NOBODYS },
      ...(code ? [{ match: "another round's match", id: nextRound.matchId }] : []),
    ];
    const before = await w.lines();
    asDee(w, via);
    for (const { said, madeIn } of made) {
      for (const { match, id } of named) {
        const res = await answered(() => press(w, id, madeIn));
        expect(res, `${door}, a copy ${said}, for ${match}: not the door's plain sentence, or it carries a mark`).toEqual({ ok: false, error: PLAIN[via] });
        expect(sendFate(res), `${door}, a copy ${said}, for ${match}: shelved, so it is never sent where it belongs`).toBe("again");
      }
    }
    expect([await other.untouched(), await nextRound.untouched()], `${door}: the press wrote on a match of another event, or of another round`).toEqual([true, true]);
    expect(await w.lines(), `${door}: a line was written for a press that wrote nothing`).toEqual(before);
  });
});

/**
 * P3. A SWEEP OF SOURCE (comments out, `readSource`). Held: the six player doors, what they save through, and each look-up
 * they reach on the way to a refusal; and the desk's two that write a match by its id, a concession and Clear. The three
 * round-code doors hold the round as well, in their own bodies. Not held here: `clearsConcession`, `deriveMatchFromItsCards`,
 * `recomputeTeamMatch` and the two card readers beside them, which read again a match the door has already found. If a later
 * change calls one of them BEFORE a door's look-up, it joins the list.
 */
const MATCH_DOORS: { file: string; names: string[]; code?: true }[] = [
  { file: "src/app/actions/play.ts", names: ["savePlayMatchHoles", "savePlayMatchResult", "savePlayMatchCard"], code: true },
  { file: "src/app/actions/tournament.ts", names: ["keepMyMatchHoles", "keepMyMatchResult", "keepMyMatchCard", "saveMatchHoles", "applyMatchResult", "saveMatchScorecard", "saveTeamScorecard", "forfeitMatch", "clearMatch"] },
  { file: "src/lib/services/match-membership.ts", names: ["assertOwnMatch", "mayWriteMatch"] },
  { file: "src/lib/services/tapped-holes-write.ts", names: ["writeTappedHoles"] },
  { file: "src/lib/services/match-side-card.ts", names: ["writeMatchSideCard", "putSideCard"] },
  { file: "src/lib/services/match-from-cards.ts", names: ["storeFromCards"] },
  { file: "src/lib/services/final-result.ts", names: ["landedMeanwhile"] },
];
/** A top-level function, from its name to the brace that closes it in the first column. Null: no such function. */
function functionIn(src: string, name: string): string | null {
  const from = src.search(new RegExp(`(^|\\n)(export )?(async )?function ${name}\\(`));
  if (from < 0) return null;
  const rest = src.slice(from);
  const end = rest.search(/\n\}[ \t]*(\r?\n|$)/);
  return end < 0 ? rest : rest.slice(0, end + 2);
}
/** What stands between the bracket at `open` and the one that closes it. */
function inside(src: string, open: number): string {
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if ("([{".includes(src[i])) depth += 1;
    if (")]}".includes(src[i])) depth -= 1;
    if (depth === 0) return src.slice(open + 1, i);
  }
  return src.slice(open + 1);
}
const THE_EVENT = /\beventId\s*(,|\}|$|:\s*(session|input)\.eventId\b)/;
const THE_ROUND = /\bstageId\s*:\s*session\.stageId\b/;
/** Every read or write of a match in `body` that does not hold its own event (and, at a round-code door, its own round). */
function notItsOwn(name: string, body: string, code: boolean): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(/\.match\.(\w+)\s*\(/g)) {
    const args = inside(body, (m.index ?? 0) + m[0].length - 1);
    if (m[1].startsWith("findUnique")) out.push(`${name}: match.${m[1]} cannot hold the event`);
    if (!/^(findFirst|findMany|updateMany|deleteMany)/.test(m[1])) continue;
    const at = args.search(/\bwhere\s*:\s*\{/);
    const where = at < 0 ? "" : inside(args, args.indexOf("{", at));
    if (!THE_EVENT.test(where)) out.push(`${name}: match.${m[1]} does not hold the event`);
    if (code && !THE_ROUND.test(where)) out.push(`${name}: match.${m[1]} does not hold the round`);
  }
  // Where a copy says it was made is compared, and goes nowhere else: not into a look-up, not into the club's record.
  for (const m of body.matchAll(/(\.\w+\.(?:find|update|create|delete|count|upsert)\w*|\blogAudit)\s*\(/g)) {
    if (/\bmadeIn\b/.test(inside(body, (m.index ?? 0) + m[0].length - 1))) out.push(`${name}: madeIn is handed to ${m[1]}`);
  }
  return out;
}

describe("P3. the match doors read their own event (RED on main)", () => {
  it("CONTROL: the sweep sees each planted fault, and passes the same door written right", () => {
    const planted = (where: string, op = "findFirst") => `export async function zz(input: {\n  a: string;\n}): Promise<void> {\n  await prisma.match.${op}({ where: ${where}, select: { eventId: true } });\n}\nexport async function next() {\n  await prisma.match.findUnique({ where: { id } });\n}\n`;
    const read = (src: string, code = false) => notItsOwn("zz", functionIn(src, "zz") ?? "", code);
    expect(read(planted("{ id: matchId }", "findUnique"))).toEqual(["zz: match.findUnique cannot hold the event"]);
    expect(read(planted("{ id: matchId }"))).toEqual(["zz: match.findFirst does not hold the event"]);
    expect(read(planted("{ id: matchId, eventId: String(madeIn) }"))).toEqual(["zz: match.findFirst does not hold the event", "zz: madeIn is handed to .match.findFirst"]);
    expect(read(planted("{ id: matchId, eventId: session.eventId }"), true)).toEqual(["zz: match.findFirst does not hold the round"]);
    expect(read(planted("{ id: matchId, eventId, holes: row.holes }", "updateMany"))).toEqual([]);
    expect(read(planted("{ id: matchId, eventId: session.eventId, stageId: session.stageId }"), true)).toEqual([]);
    expect(functionIn("export async function other() {\n}\n", "zz"), "CONTROL: a door that is not there is not read as clean").toBeNull();
  });

  it.each(MATCH_DOORS)("$file: every look-up and write of a match holds the event it is for", ({ file, names, code }) => {
    const src = readSource(...file.split("/"));
    const wrong: string[] = [];
    for (const name of names) {
      const body = functionIn(src, name);
      expect(body, `CONTROL: ${file} has no function ${name}: the sweep would read nothing and pass`).not.toBeNull();
      wrong.push(...notItsOwn(name, body ?? "", code === true));
    }
    expect(wrong, `${file}: a match door does not read its own event`).toEqual([]);
  });

  it("the answer for a copy with no match here is worked from what the door holds: `noSuchMatchAnswer` reads nothing", () => {
    const home = ["src", "lib", "services", "drawn-again.ts"];
    expect(existsSync(join(process.cwd(), ...home)), "src/lib/services/drawn-again.ts does not exist (design section 3: the door-side verdict)").toBe(true);
    const body = functionIn(readSource(...home), "noSuchMatchAnswer");
    expect(body, "drawn-again.ts has no function noSuchMatchAnswer: ONE maker of 3-c's answer for the six doors").not.toBeNull();
    expect(body, "noSuchMatchAnswer reads or writes a row").not.toMatch(/\bprisma\b|\btx\b|\bawait\b/);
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

/**
 * ROW 9 (design sections 3 and 10): the take-down must not delete a play-off somebody is playing. Taking the second
 * semi-final back asks whether the play-off has begun, then deletes it. A hole that lands between the two went with the row,
 * with nobody told. One truth, whichever came first: the row and what Dee sent are kept, or the row is gone and Dee is told
 * so in 3-c's words. Never taken from Dee and then deleted.
 */
describe("row 9: a hole or a stroke lands as the play-off is being taken down (RED on main)", () => {
  const LANDS = DOORS.filter((d) => d.via === "code" && d.door !== "the round code, a result");
  it.each(LANDS)("$door: kept with what Dee sent, or gone and Dee told; never both taken and deleted", async ({ door, kept, press }) => {
    const w = await playoff(kept);
    // Dee holds the round's code, which is a session of its own: the secretary's press is not disturbed by it.
    asDee(w, "code");
    let told: Answer | null = null;
    let sent: Racer | null = null;
    raced.ran = 0;
    raced.arms.push({
      when: (model, op, args) =>
        model === "Match" && (op === "delete" || op === "deleteMany") && JSON.stringify((args as { where?: unknown } | undefined)?.where ?? {}).includes(w.oldId),
      run: async () => {
        sent = start(async () => void (told = await answered(() => press(w))));
        await letItRun(sent);
      },
    });
    await w.takeDown();
    raced.arms.length = 0;
    expect(raced.ran, `${door}: the take-down never reached its delete: this step did not run`).toBe(1);
    await (sent as Racer | null)?.done;
    play = null;
    const answer = told as Answer | null;
    const left = await w.now();
    if (left) {
      expect(answer?.ok, `${door}: the play-off stands, and Dee was told nothing was saved`).toBe(true);
      expect(kept === "cards" ? left.strokes : left.holes[0], `${door}: the play-off stands without what Dee sent`).toEqual(kept === "cards" ? [5] : w.deeWon);
    } else {
      expect(answer?.ok, `${door}: Dee's ${kept === "cards" ? "stroke" : "hole"} was TAKEN, and then deleted with the play-off`).toBe(false);
      expect(answer?.error, `${door}: the play-off went first, so Dee is told so in 3-c's words`).toBe(THREE_C);
    }
  });

  it("strokes on a card only (Dee's 5, no hole decided yet), then the semi-final is taken back: the play-off and Dee's card are kept", async () => {
    const w = await playoff("cards");
    asDee(w, "code");
    expect(await playCardSeen(w.oldId, strokes(5), { seen: w.seen, madeIn: atTheCode(w) }), "CONTROL: Dee's 5 on hole 1 is taken").toMatchObject({ ok: true });
    play = null;
    expect((await w.now())?.holes.every((h) => h === null), "CONTROL: one card of the two decides no hole").toBe(true);
    asStaff();
    await w.takeDown().catch(() => {}); // Refused, or taken with the play-off kept: either way the card stands.
    const left = await w.now();
    expect(left, "a play-off with a score on it was taken down, and the score with it (`matchHasBegun` asks the cards)").not.toBeNull();
    expect(left?.strokes, "Dee's stroke was deleted").toEqual([5]);
  });
});

/**
 * ROWS 10, 11 AND 44 (design sections 1A 1-g, 3 and 10): THE PLAY-OFF DRAWN AGAIN IN PLACE. By hand: Bob beat Cal, so third
 * was Dee v Cal. The secretary puts it right: Cal beat Bob. The beaten two are Dee and BOB, and the row is kept with its two
 * sides drawn again. Dee's page still shows Cal, so "hole 1 won by Dee" was won from Cal, not from Bob. The match is named
 * as the play-off for third in every sentence, never as the final.
 */
describe("rows 10, 11 and 44: a play-off for third drawn again after a semi-final is changed, then a page still showing the old pair", () => {
  const plain = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  async function drawnAgainInPlace() {
    const w = await playoff();
    expect(await w.changeSemi(), "CONTROL: the changed semi-final was taken").toMatchObject({ ok: true });
    const m = await w.now();
    expect([...(m?.sides ?? [])].sort(), "CONTROL (row 11): the play-off did not follow the changed semi-final (did the redraw answer busy, waiting on its own caller?)").toEqual([w.ids.dee, w.ids.bob].sort());
    const called = (ids: readonly (string | null)[]) => ids.map((id) => plain(`${TAG} ${WHO.find((who) => w.ids[who] === id) ?? "nobody"}`)).join(" v ");
    const blankFor = async (what: string) => {
      const after = await w.now();
      expect(after?.sides, `${what}: the new play-off was undone`).toEqual(m?.sides);
      expect(after?.holes.every((h) => h === null), `${what} is on ${called(m?.sides ?? [])}, who did not play it: ${JSON.stringify(after?.holes)}`).toBe(true);
    };
    return { ...w, was: called(w.seen), is: called(m?.sides ?? []), dee: plain(`${TAG} dee`), cal: plain(`${TAG} cal`), blankFor };
  }

  it("11. CONTROL: the semi-final changed, the play-off follows it at once, on the record", async () => {
    const w = await drawnAgainInPlace();
    expect((await w.lines()).filter((l) => /^The play-off for third is now /.test(l) && /after a semi-final was changed/.test(l)), "the redraw is not on the record").toHaveLength(1);
  });

  it("10/44. Dee's tap for Dee v Cal: refused as the PLAY-OFF FOR THIRD, nothing on the new pair, the club's line in the same words (RED on main)", async () => {
    const w = await drawnAgainInPlace();
    asDee(w, "me");
    const res = await answered(() => tapsSeen(w.oldId, won(w.deeWon), NONE, w.seen));
    expect(res.ok, "Dee's hole against Cal was TAKEN for the match against Bob").toBe(false);
    expect(res.error).toMatch(new RegExp(`^This play-off for third was drawn again: it is now ${w.is}\\. Your ["“]hole 1 won by ${w.dee}["”] was not saved, and the club has been told\\.$`, "i"));
    await w.blankFor("Dee's hole 1");
    const lines = (await w.lines()).filter((l) => /phone sent/i.test(l));
    expect(lines, "the answer says the club has been told: ONE line").toHaveLength(1);
    expect(lines[0]).toMatch(new RegExp(`^${w.dee}['’]s phone sent hole 1 won by ${w.dee} for ${w.was}, after the play-off for third was drawn again as ${w.is}\\. It was not saved\\.$`, "i"));
  });

  it("10/44. Cal, in the old play-off and not in the new one: 'and you are no longer in it', the club told (RED on main)", async () => {
    const w = await drawnAgainInPlace();
    play = null;
    asPlayer("cal");
    const res = await answered(() => tapsSeen(w.oldId, won(w.deeWon), NONE, w.seen));
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(new RegExp(`^This play-off for third was drawn again and you are no longer in it: it is now ${w.is}\\. Your ["“]hole 1 won by ${w.dee}["”] was not saved, and the club has been told\\.$`, "i"));
    await w.blankFor("Cal's phone's hole 1");
    expect((await w.lines()).filter((l) => new RegExp(`^${w.cal}['’]s phone sent hole 1 won by ${w.dee} for ${w.was}, `, "i").test(l))).toHaveLength(1);
  });

  /**
   * ROW 21's OTHER CASE (the ruling on PR 2's questions, section 6; 23 Dec). A play-off for third drawn again BEFORE this
   * shipped left a line of its own ("The play-off for third is now ...") that names no match, so A075 must mark it by that
   * line. Unmarked, a save with no pair from a page still showing Dee v Cal would be taken onto Dee v Bob. The migration's
   * own SQL is run, scoped to this row's two events, on the row as the database held it the moment before.
   */
  it("21. A075 marks a play-off for third drawn again before it shipped, and no other match; run twice, the same; Dee's save with no pair is then refused (RED on main)", async () => {
    const dir = join(process.cwd(), "prisma", "migrations");
    const folder = readdirSync(dir).find((f) => /^A075_/.test(f));
    expect(folder, "no prisma/migrations/A075_* folder (design section 2: A075_a_redrawn_match_remembers_its_sides)").toBeDefined();
    // Verbatim: this SQL is RUN, not searched.
    const updates = [...readVerbatim("prisma", "migrations", folder!, "migration.sql").matchAll(/UPDATE "Match" (?:AS )?(\w+)\s+SET "drawnFrom"[^;]*?\bWHERE\b([^;]*);/g)];
    expect(updates.length, "A075 has no backfill UPDATE of the form the design wrote").toBeGreaterThan(0);
    const never = await playoff();
    const w = await drawnAgainInPlace();
    expect((await w.lines()).filter((l) => l.startsWith("The play-off for third is now ")), "CONTROL: the line the backfill reads is not there").toHaveLength(1);
    const ours = `'${w.eventId}', '${never.eventId}'`;
    const [column] = await watch.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'Match' AND column_name = 'drawnFrom'`;
    expect(column?.n ?? 0, '"Match"."drawnFrom" does not exist: A075 is not applied').toBe(1);
    await watch.$executeRawUnsafe(`UPDATE "Match" SET "drawnFrom" = '' WHERE "eventId" IN (${ours})`);
    for (let i = 0; i < 2; i += 1) {
      for (const [sql, alias, where] of updates) await watch.$executeRawUnsafe(sql.slice(0, sql.length - where.length - 1) + ` ${alias}."eventId" IN (${ours}) AND (${where}\n);`);
      const marked = await watch.$queryRawUnsafe<{ id: string; drawnFrom: string }[]>(`SELECT id, "drawnFrom" FROM "Match" WHERE "eventId" IN (${ours}) AND "drawnFrom" <> ''`);
      expect(marked, `run ${i + 1}: not the drawn-again play-off, and it alone, marked "sides unknown"`).toEqual([{ id: w.oldId, drawnFrom: '[{"a":"","b":"","at":""}]' }]);
    }
    asDee(w, "me");
    const res = await answered(() => keepMyMatchHoles(w.oldId, won(w.deeWon), NONE));
    expect(res.ok, "a save with no pair, from a page that may still show Dee v Cal, was TAKEN for the match against Bob").toBe(false);
    expect(res.error).toMatch(new RegExp(`^This play-off for third was drawn again: it is now ${w.is}\\. Hole 1 was not saved, and the club has been told\\.$`, "i"));
    await w.blankFor("the save with no pair");
  });

  const DESK: { row: string; press: (w: Playoff) => Promise<Answer>; what: (dee: string) => string }[] = [
    { row: "the desk's result, Dee won 3&2", press: (w) => resultSeen(w.oldId, w.deeWon === "A" ? "A" : "B", "3&2", null, [NONE], w.seen), what: (dee) => `The result, ${dee} won 3&2, was not saved\\.` },
    { row: "the desk's Clear", press: (w) => clearSeen(w.oldId, w.seen), what: () => "Nothing was cleared\\." },
  ];
  it.each(DESK)("10/44. $row, from a knockout list drawn before: refused in the desk's words, the new pair untouched, no phone line (RED on main)", async ({ row, press, what }) => {
    const w = await drawnAgainInPlace();
    play = null;
    asStaff();
    const res = await answered(() => press(w));
    expect(res.ok, `${row}: TAKEN for a pair the page did not show`).toBe(false);
    expect(res.error).toMatch(new RegExp(`^This play-off for third was drawn again since this page was opened: it is now ${w.is}\\. ${what(w.dee)}$`, "i"));
    await w.blankFor(row);
    expect((await w.lines()).filter((l) => /phone sent/i.test(l)), "the desk is the club: it writes no line about itself").toEqual([]);
  });
});

/**
 * F1 (the code review, 23 Dec 2026): THE PLAY-OFF FOLLOWS A SEMI-FINAL THAT IS ALREADY SAVED. By hand: Bob beat Cal, so third is
 * Dee v Cal; the secretary puts it right, Cal beat Bob, so the beaten two are Dee and BOB. The result is written and recorded
 * first, and the play-off is moved after it, behind the event's lock. So somebody else's save holding that lock must not turn
 * a change that WAS made into a failure, and must not leave the play-off on Dee v Cal with nobody told.
 *
 * The other press is a real transaction. The semi-final's own write needs the same lock, so it takes the event's row only once
 * that write has committed: just after its line on the record ("knockout.result"), which the app writes next. The app's wait on
 * the row runs out after 3 s. It is let go in the first row once a SECOND wait is seen (so the first ran out), and in the second
 * only when no wait has been seen for a second: whatever the number of tries, they are spent.
 */
describe("F1: the event is held by another save just as a changed semi-final's play-off is moved", () => {
  /** Worded here by hand, never read from the app. */
  const NOT_CHECKED = "The play-off for third could not be checked after a semi-final was changed. Open Rounds to check who plays it";
  const pause = (ms: number) => new Promise((res) => setTimeout(res, ms));
  type OtherSave = { pid: number; letGo: () => void; ended: Promise<void> };
  /** Another save of this event, holding its row until told to let go (60 s at most: the database then ends it). */
  async function holdsTheEvent(eventId: string): Promise<OtherSave> {
    const save: OtherSave = { pid: 0, letGo: () => {}, ended: Promise.resolve() };
    const until = new Promise<void>((res) => {
      save.letGo = res;
    });
    await new Promise<void>((taken, failed) => {
      save.ended = watch.$transaction(
        async (tx) => {
          const [me] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
          save.pid = me.pid;
          await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${eventId} FOR UPDATE`;
          taken();
          await until;
        },
        { maxWait: 5_000, timeout: 60_000 },
      );
      save.ended.catch(failed);
    });
    return save;
  }
  /** How many separate waits for the event's row the other save has met: until there are `enough`, or the app has stopped waiting, or it has answered. */
  async function waitsSeen(other: OtherSave, press: Racer, enough: number): Promise<number> {
    const waits = new Set<string>();
    let last = Date.now();
    const end = Date.now() + 40_000;
    while (Date.now() < end) {
      const blocked = await watch.$queryRaw<{ query: string; since: string }[]>`
        SELECT a.query, a.xact_start::text AS since FROM pg_stat_activity a WHERE ${other.pid}::int = ANY(pg_blocking_pids(a.pid))`;
      // The app's own lines on the record wait on that row too (they belong to the event): they are not tries.
      const tries = blocked.filter((b) => b.query.includes('"Event"') && b.query.includes("FOR UPDATE"));
      for (const t of tries) waits.add(t.since);
      if (tries.length > 0) last = Date.now();
      if (press.settled || waits.size >= enough || (waits.size > 0 && Date.now() - last > 1_000)) return waits.size;
      await pause(50);
    }
    throw new Error("TIMEOUT: the changed semi-final neither waited for the event nor answered within 40 s");
  }
  async function changedWhileHeld(w: Playoff, letGoAt: number): Promise<{ res: Answer; waits: number }> {
    const other: { save?: OtherSave } = {};
    const told: { res?: Answer } = {};
    raced.ran = 0;
    raced.arms.push({
      after: true,
      when: (model, op, args) => model === "AuditLog" && op === "create" && (args as { data?: { action?: unknown } } | undefined)?.data?.action === "knockout.result",
      run: async () => {
        other.save = await holdsTheEvent(w.eventId);
      },
    });
    const press = start(async () => {
      told.res = await answered(w.changeSemi);
    });
    try {
      const end = Date.now() + 20_000;
      while (!other.save && !press.settled && Date.now() < end) await pause(25);
      expect(other.save, "nothing held the event once the semi-final was on the record: this step did not run").toBeDefined();
      const waits = await waitsSeen(other.save!, press, letGoAt);
      other.save!.letGo();
      await press.done;
      return { res: told.res!, waits };
    } finally {
      raced.arms.length = 0;
      other.save?.letGo();
      await other.save?.ended.catch(() => {});
      await press.done;
    }
  }
  const semiFinalWonByCal = async (w: Playoff) => (await watch.bracketWinner.findMany({ where: { eventId: w.eventId, winnerId: w.ids.cal } })).length;
  const inAnyOrder = (sides: readonly (string | null)[] | undefined) => [...(sides ?? [])].sort();

  it("let go while the app is still trying: the press is ok, the play-off is Dee v Bob, and no line says it was not checked", async () => {
    const w = await playoff();
    const { res, waits } = await changedWhileHeld(w, 2);
    expect(res, "a semi-final that WAS changed is answered as a failure").toMatchObject({ ok: true });
    expect(waits, "CONTROL: the first try had run out and a second was waiting when the event was let go").toBe(2);
    expect(await semiFinalWonByCal(w), "CONTROL: the semi-final's new winner is Cal").toBe(1);
    expect(inAnyOrder((await w.now())?.sides), "the play-off for third was left on Dee v Cal, who won his semi-final").toEqual(inAnyOrder([w.ids.dee, w.ids.bob]));
    const lines = await w.lines();
    expect(lines.filter((l) => /^The play-off for third is now /.test(l)), "the redraw is not on the record, once").toHaveLength(1);
    expect(lines.filter((l) => l === NOT_CHECKED), "it was checked, and the record says it was not").toEqual([]);
  });

  it("held past every try: the press is still ok, Cal is stored as the semi-final's winner, and ONE line says the play-off was not checked", async () => {
    const w = await playoff();
    const { res, waits } = await changedWhileHeld(w, Number.POSITIVE_INFINITY);
    expect(waits, "CONTROL: the app never waited for the held event: this step did not run").toBeGreaterThan(0);
    expect(res, "a semi-final that WAS changed is answered as a failure").toMatchObject({ ok: true });
    expect(await semiFinalWonByCal(w), "the semi-final's new winner is not stored").toBe(1);
    expect((await w.now())?.sides, "CONTROL: the play-off could not be moved while the event was held").toEqual(w.seen);
    const lines = await w.lines();
    expect(lines.filter((l) => l === NOT_CHECKED), `the play-off still shows the old pair and nothing says so: ${JSON.stringify(lines)}`).toHaveLength(1);
    expect(lines.filter((l) => /^The play-off for third is now /.test(l)), "the record says it moved, and it did not").toEqual([]);
  });
});
