import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { AsyncLocalStorage } from "node:async_hooks";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import * as pendingCard from "@/lib/domain/pending-card";
import { readVerbatim } from "./source";

/**
 * n13, HARD CASES WRITTEN BEFORE THE BUILD (Test Engineer, 22 Dec 2026): A FINAL DRAWN AGAIN TAKES NO SCORE SENT FOR
 * THE OLD PAIR. Red on main until the cure; the CONTROL rows are green on main and must stay green.
 *
 * `redrawSingleMatch` gives the match already made the two players the rule gives now, and KEEPS THE ROW (its id, its
 * tee time). Nothing a phone sends names the pair it was showing, so a phone still holding the old pair saves onto the
 * new one, and a hole result is a SIDE, not a person: "A" is whoever is in slot A of the row at the moment it is written.
 *
 * THE FINAL, BY HAND (par 4 on all eighteen, gross, the seeds rule 1 v 2):
 *   Ann 72, Bea 73 (37 out, 36 home), Cat 73 (36 out, 37 home), Dan 80. Level on 73, the last nine decides: Bea. So
 *   ANN v BEA (Ann is side A). Cat's card corrected to 71 and Round 1 closed again: Cat 1st, Ann 2nd, so CAT v ANN (Cat
 *   is side A, Ann side B) once the secretary presses Draw again.
 *
 * THE ABSOLUTE ROW: Ann's phone, opened on Ann v Bea, taps "Ann won hole 1". It sends "A". Written on Cat v Ann that is
 * CAT 1 up (Rule 3.2a(1): a hole is won by a side), a hole Cat never won against a player he never played. Right
 * (the brief, 22 Dec, and the precedent of `lock-scopes.md`, "A redraw and a tap at the same moment": a tap that meets a
 * redraw is "told, never silently lost"): the save is REFUSED in words the person understands, nothing is written, and
 * the new draw stands.
 *
 * THE GOLF PRODUCT LEAD'S RULING (22 Dec 2026, "a redraw and a score in the same moment"):
 *   Q1. One sentence per audience (`drawnAgainWords`, beside `tapConflictWords`): the match as it is now, what was not
 *       saved, and that the club has been told. Never "enter it again": hole 1 was won against Bea, not Cat. (`SAID`.)
 *   Q3. The new draw stands and the press is refused, AND the club records it: the secretary reads, by name, on the
 *       final's place and in Recent changes, what Ann's phone sent for Ann v Bea after the final was drawn again (1b).
 *   The phone side (the refused tap leaves the send queue; the hole reads Not saved) is
 *   `a-tap-on-a-final-drawn-again-is-not-sent-again.test.tsx`.
 *
 * WHAT A CURE MAY CHOOSE, AND WHAT THESE ROWS ASK OF ANY CHOICE. A new row on every redraw (the old id dies), or the same
 * row with the pair (or a version) that a phone sends with each save. So:
 *   - the match is found by its ROUND, never by the old id (a new row passes);
 *   - a phone opened before the redraw sends what it was showing through the ONE adapter below (`seen`, the pair as the
 *     page drew it). It is passed today as an extra argument main ignores. A builder whose cure names the pair another
 *     way changes that adapter, and nothing else in this file;
 *   - the QUEUED save is sent exactly as a phone's queue holds it today (no pair): a phone opened before the cure was
 *     shipped holds that shape, and it must still be refused once the match has been drawn again;
 *   - the two races assert ONE TRUTH, whichever press wins: the hole on the pair it was tapped for, or the new pair with
 *     a blank card and the tap refused in words. Never the tap on the new pair.
 *
 * THE RACES ARE REAL, NOT SEQUENTIAL. The app's database client is wrapped (`@/lib/db`, as `two-phones-one-match`
 * does) so the other press is STARTED at an exact point of this one: just before Ann's write of the hole (R1), or just
 * before the redraw's write of the pair, while it holds the tournament and the match `FOR UPDATE` (R2). The other press
 * then runs until it has finished OR is seen waiting on a lock in `pg_stat_activity` (`pg_blocking_pids`), so a cure that
 * locks is never deadlocked by the test, and main's unlocked write lands where the fault says it does.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-final-drawn-again-takes-no-old-score.audit.test.ts
 */

type Fires = (model: string, operation: string, args: unknown) => boolean;
/** One-shot: the first query that `when` matches runs `run` to its end, then goes on. `after` looks once that query is done, before the app hears of it. */
const raced = vi.hoisted(() => ({ arms: [] as { when: Fires; run: () => Promise<void>; after?: () => Promise<void> }[], ran: 0 }));
// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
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
              // Counted first: an arm may THROW in place of the query (row 19, "the line cannot be written").
              raced.ran += 1;
              await arm.run();
              if (arm.after) {
                const done = await query(args);
                await arm.after();
                return done;
              }
            }
            return query(args);
          },
        },
      },
    }),
  };
});

const TAG = "zz-final-again";
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();
const session = { eventId: "", email: at("secretary"), viewRole: "admin", name: `${TAG} secretary`, role: "admin", userId: `${TAG}-user`, accountId: "" };
/**
 * A PRESS STARTED BESIDE ANOTHER KEEPS ITS OWN SESSION (`start`), as each request does in the app. The rows name who is
 * pressing on the one object above; read late, by a press still waiting its turn, it would name whoever pressed after it.
 */
const request = new AsyncLocalStorage<typeof session>();
vi.mock("@/lib/auth", () => ({ getSession: async () => request.getStore() ?? session, setActiveEvent: async () => {} }));
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => play, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const tournamentDoors = await import("@/app/actions/tournament");
const { createSingleMatch, setRoundClosed, keepMyMatchHoles, keepMyMatchResult, saveMatchHoles } = tournamentDoors;
const { applyMatchResult, clearMatch, forfeitMatch, keepMyMatchCard, saveMatchScorecard } = tournamentDoors;
const { savePlayMatchHoles, savePlayMatchResult, savePlayMatchCard } = await import("@/app/actions/play");
const { singleMatchFor } = await import("@/lib/services/single-match");

/** Fixtures, reads and the lock watch: a plain client, so nothing here ever fires an arm. */
const watch = new PrismaClient();

type Won = "A" | "B" | "H" | null;
type Answer = { ok: boolean; error?: string };
const NONE: Won[] = new Array(18).fill(null);
const won = (...first: Won[]): Won[] => NONE.map((_, i) => first[i] ?? null);

const PARS = new Array(18).fill(4);
const card = (...over: number[]) => JSON.stringify(PARS.map((p, i) => p + (over.includes(i + 1) ? 1 : 0)));
const CARDS = { ann: card(), bea: card(3), cat: card(12), dan: card(1, 2, 3, 4, 5, 6, 7, 8) } as const;
const CAT_71 = JSON.stringify(PARS.map((p, i) => (i === 0 ? 3 : p)));

/**
 * THE ONE ADAPTER: what a page opened on a pair sends with its save. Today no door takes the pair, so main ignores the
 * extra argument; a cure that names it another way changes these four lines only.
 */
const tapsSeen = keepMyMatchHoles as unknown as (matchId: string, holes: Won[], read: Won[], seen: string[]) => Promise<Answer>;
const deskSeen = saveMatchHoles as unknown as (matchId: string, holes: Won[], from: Won[][], read: undefined, seen: string[]) => Promise<Answer>;
const resultSeen = keepMyMatchResult as unknown as (matchId: string, w: "A" | "B" | "H", margin: string, nines: null, from: Won[][], seen: string[]) => Promise<Answer>;
/** The round code's stamped save: the pair rides in `PlaySaveOptions.seen` (design section 3's table). */
const playSeen = savePlayMatchHoles as unknown as (matchId: string, holes: Won[], opts: { readHoles: Won[]; seen: string[] }) => Promise<Answer>;
/** The rest of section 3's table (23 Dec rows): the stamp is always the LAST argument, or a field of `PlaySaveOptions`. */
type Cell = number | "P" | null;
const playResultSeen = savePlayMatchResult as unknown as (matchId: string, w: "A" | "B" | "H", margin: string, opts: { readHoles: Won[]; seen: string[] }) => Promise<Answer>;
const playCardSeen = savePlayMatchCard as unknown as (matchId: string, strokes: Cell[], opts: { read?: Cell[]; seen: string[]; playerId?: string }) => Promise<Answer>;
const cardSeen = keepMyMatchCard as unknown as (matchId: string, strokes: Cell[], read: Cell[] | undefined, seen: string[]) => Promise<Answer>;
const deskCardSeen = saveMatchScorecard as unknown as (matchId: string, slot: "A" | "B", strokes: Cell[], read: undefined, seen: string[]) => Promise<Answer>;
const deskResultSeen = applyMatchResult as unknown as (matchId: string, w: "A" | "B" | "H", margin: string, nines: null, from: Won[][], seen: string[]) => Promise<Answer>;
const forfeitSeen = forfeitMatch as unknown as (matchId: string, forfeitedBy: string, seen: string[]) => Promise<Answer>;
const clearSeen = clearMatch as unknown as (matchId: string, seen: string[], from?: Won[][], concession?: string, cards?: { A: Cell[][]; B: Cell[][] }) => Promise<Answer>;
/** Staff's press **Got it** on the notice (design section 3, 3-d). Not on main: the row says so, it does not crash. */
async function dismissOldPairNotice(stageId: string): Promise<Answer> {
  const door = (tournamentDoors as unknown as Record<string, unknown>).dismissOldPairNotice;
  expect(typeof door, "actions/tournament.ts has no dismissOldPairNotice (design section 3: the staff press Got it)").toBe("function");
  return answered(() => (door as (stageId: string) => Promise<Answer>)(stageId));
}

/**
 * THE ONE ADAPTER for the mark's one reader (Retry stop, section 1: `sendFate(res): "taken" | "again" | "forgotten" |
 * "kept"` in `pending-card.ts`). Not on main: the row says so.
 */
function sendFate(res: unknown): string {
  const read = (pendingCard as unknown as Record<string, unknown>).sendFate;
  expect(typeof read, "pending-card.ts has no sendFate (Retry stop, section 1: ONE reader of the mark)").toBe("function");
  return (read as (r: unknown) => string)(res);
}

/** Some doors throw their refusal (Score entry), the others return it: one shape to read. */
async function answered(press: () => Promise<Answer>): Promise<Answer> {
  try {
    return await press();
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Refused, and in words that tell the person why: never a lookup's, a crash's, or another phone's sentence. And never
 * what the Golf Product Lead ruled out (22 Dec, Q1): "enter it again" (hole 1 was played against Bea, not Cat), the word
 * "error", "invalid", or "somebody else".
 */
const NOT_A_REASON = [
  /^Match not found\.$/,
  /^This match is not in the event that is open/,
  /^Couldn't save\.$/,
  /something went wrong/i,
  /^You can only enter scores for your own match\.$/,
  /^That match isn't in your round\.$/,
  /being changed on another phone/i,
  /prisma|P20\d\d|transaction/i,
  /(enter|tap|record) it again|open the match again/i,
  /\berror\b/i,
  /invalid/i,
  /somebody else/i,
];

/** A player's name as the app holds it, made safe to stand inside a pattern. */
const called = (who: keyof typeof CARDS) => `${TAG} ${who}`.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** "<lead>: it is now Cat v Ann. <what>", the shape of every sentence in ruling Q1. Straight or curly quotes. */
const drawnAgain = (lead: string, what: string) => new RegExp(`${lead}: it is now ${called("cat")} v ${called("ann")}\\. ${what}`, "i");
const quoted = (tap: string) => `Your ["“]${tap}["”] was not saved, and the club has been told\\.`;
/**
 * WHO A CARD AT THE ROUND CODE IS SAID TO BE FROM (Golf, 23 Dec evening, sections 3a and 4). A tapped match opens there as its first
 * player whoever holds the phone, so the phone says "This phone's", never "Your", and the club's line names nobody. Where the
 * phone was asked its name (its own stroke card, or the one phone that keeps the group), and at My match, the names stay.
 */
const quotedAtTheCode = (tap: string) => `This phone['’]s ["“]${tap}["”] was not saved, and the club has been told\\.`;
/** What each phone is told (ruling Q1): the match as it is now, what was not saved, and that the club has it. */
const SAID = {
  annHole: drawnAgain("This final was drawn again", quoted(`hole 1 won by ${called("ann")}`)),
  halvedAtTheCode: drawnAgain("^This final was drawn again", quotedAtTheCode("hole 1 halved")),
  annHoles: drawnAgain("This final was drawn again", "Holes 1 to 3 were not saved, and the club has been told\\."),
  annResult: drawnAgain("This final was drawn again", `Your result, ${called("ann")} won 3&2, was not saved, and the club has been told\\.`),
  resultAtTheCode: drawnAgain("^This final was drawn again", `This phone['’]s result, ${called("ann")} won 3&2, was not saved, and the club has been told\\.`),
  bea: drawnAgain("This final was drawn again and you are no longer in it", quoted(`hole 1 won by ${called("ann")}`)),
  desk: drawnAgain("This final was drawn again since this page was opened", "Hole 1 was not saved\\."),
  /**
   * 1-k (Design sentences, Fable, 23 Dec; design section 1A): NO pair came with the save, so the door does not know whose
   * hole it was (the holes may be the CURRENT pair's, an old page during a build: 7-e). The hole NUMBER only, never a
   * winner's name, never "halved".
   */
  noPair: drawnAgain("This final was drawn again", "Hole 1 was not saved, and the club has been told\\."),
};
/** 1-k: a phone that sent no pair names no winner and no result, and nobody is called "side A" or "the pair drawn before". */
const NAMES_NO_RESULT = /won by|halved|side [AB]\b|pair drawn before/i;
/** Ruling Q3, 1-a (23 Dec): what the secretary reads on the final's place and in Recent changes. NO quotation marks. */
const NOTICE = new RegExp(
  `${called("ann")}['’]s phone sent hole 1 won by ${called("ann")} for ${called("ann")} v ${called("bea")}, after the final was drawn again as ${called("cat")} v ${called("ann")}\\. It was not saved\\.`,
  "i",
);
/**
 * 1-k's club line, ONE hole, no pair sent. CONFIRMED by Golf, 23 Dec (Five assumptions, items 1 and 2): one hole reads
 * "The phone did not say which pair it was for. It was not saved."; and the last sentence carries no pronoun ("which
 * match that phone was scoring"), because no rule says which pronoun the club's record may use for a player.
 */
const NOTICE_NO_PAIR = new RegExp(
  `${called("ann")}['’]s phone sent hole 1 won by the first-named player on its card, from a page opened before the final was drawn again as ${called("cat")} v ${called("ann")}\\. The phone did not say which pair it was for\\. It was not saved\\. Ask ${called("ann")} which match that phone was scoring\\.`,
  "i",
);
/**
 * 1b-m (second read, 22 Dec, section 3; 1-a, 23 Dec): THREE holes refused in one send leave the phone, so the club's line
 * is the only record of them. It holds EACH hole's result as sent (won by Ann, halved, won by Bea), never only "holes 1
 * to 3", with no quotation marks, and several holes end "They were not saved."
 */
const HOLES_NOTICE = new RegExp(
  `${called("ann")}['’]s phone sent hole 1 won by ${called("ann")}, hole 2 halved, hole 3 won by ${called("bea")} for ${called("ann")} v ${called("bea")}, after the final was drawn again as ${called("cat")} v ${called("ann")}\\. They were not saved\\.`,
  "i",
);
/**
 * 1-k's club line, three holes, no pair sent (ruled form). Side B's hole: CONFIRMED by Golf, 23 Dec (item 2,
 * "won by the second-named player on its card"); the last sentence: CONFIRMED (item 1: no he or she on any screen or record, for every form).
 */
const HOLES_NOTICE_NO_PAIR = new RegExp(
  `${called("ann")}['’]s phone sent hole 1 won by the first-named player on its card, hole 2 halved, hole 3 won by the second-named player on its card, from a page opened before the final was drawn again as ${called("cat")} v ${called("ann")}\\. The phone did not say which pair they were for\\. They were not saved\\. Ask ${called("ann")} which match that phone was scoring\\.`,
  "i",
);
/** No club line holds a quotation mark (1-a). */
const QUOTES = /["“”]/;
/** 1-b: the tail is said on the draw's place only, never in a Recent changes line. */
const ANY_DECIDE = /decide which match/i;
/** Any line of the club's record for a press Ann's phone sent: one per refused SEND, never one per hole. */
const ANNS_PHONE_SENT = new RegExp(`${called("ann")}['’]s phone sent`, "i");
/** ANY club line for a refused press, in both its first words: "<name>'s phone sent …" and "A phone at the round code sent …". */
const PHONE_SENT = /phone (?:at the round code )?sent/i;
const DECIDE = new RegExp(`If ${called("ann")} v ${called("bea")} had already begun, decide which match is the final\\.`, "i");
/** Every sentence a reader hands its screen, wherever in the answer it sits: the field is the builder's to name. */
function textsIn(v: unknown): string[] {
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap(textsIn);
  return v && typeof v === "object" ? Object.values(v).flatMap(textsIn) : [];
}
function refusedInWords(a: Answer, who: string): void {
  expect(a.ok, `${who}: the save was TAKEN for a pair that is no longer drawn`).toBe(false);
  const words = a.error ?? "";
  expect(words.trim().length, `${who}: refused with no words at all`).toBeGreaterThan(0);
  for (const bad of NOT_A_REASON) expect(words, `${who}: refused in words that do not say the match was drawn again`).not.toMatch(bad);
}
/** Refused in the ruled words for this door (Q1). */
function toldDrawnAgain(a: Answer, who: string, said: RegExp): void {
  refusedInWords(a, who);
  expect(a.error, `${who}: not the ruled sentence (the match as it is now, what was not saved, the club has been told)`).toMatch(said);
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
  r.done = request.run({ ...session }, press).finally(() => {
    r.settled = true;
  });
  r.done.catch(() => {});
  return r;
}
/** `whole`: to its end and nothing less, for a press that has no lock to wait on. */
async function letItRun(r: { settled: boolean }, what: string, whole = false): Promise<void> {
  const end = Date.now() + 8_000;
  while (!r.settled && (whole || !(await somebodyWaits()))) {
    if (Date.now() > end) {
      timedOut.push(`TIMEOUT: ${what} neither finished nor waited on a lock within 8 s`);
      return;
    }
    await new Promise((res) => setTimeout(res, 25));
  }
}
const writes = (data: unknown, column: string) => typeof data === "object" && data !== null && column in (data as Record<string, unknown>);
const dataOf = (args: unknown) => (args as { data?: unknown } | undefined)?.data;

const asStaff = () => void Object.assign(session, { email: at("secretary"), role: "admin", viewRole: "admin", name: `${TAG} secretary` });
const asPlayer = (who: string) => void Object.assign(session, { email: at(who), role: "player", viewRole: "player", name: `${TAG} ${who}` });

async function cleanup() {
  const clubs = await watch.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  await watch.event.deleteMany({ where: { organizationId: { in: clubs.map((c) => c.id) } } });
  await watch.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

let n = 0;
/**
 * The final drawn Ann v Bea off a closed Round 1. `corrected`: Cat's 71 is in and Round 1 closed again, so the rule now
 * gives Cat v Ann and the press Draw again is waiting (`drawn.state === "redraw"`); the match itself is not touched yet.
 */
async function final(corrected: boolean, keptBy: "holes" | "cards" = "holes") {
  n += 1;
  const org = await watch.organization.create({ data: { name: `${TAG} ${n} club`, kind: "club" } });
  const event = await watch.event.create({
    data: {
      organizationId: org.id, name: `${TAG} ${n}`, status: "live", launchedAt: new Date(), shape: "single", format: "stroke",
      dates: "", course: `${TAG} course`, city: "", address: "", regDeadline: "", shareToken: `${TAG}-${process.pid}-${n}-${Date.now()}`,
      scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code",
      customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  const eventId = event.id;
  session.eventId = eventId;
  const r1 = (await watch.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" } })).id;
  const finalId = (
    await watch.stage.create({
      data: { eventId, position: 1, type: "Single Match Stage", format: "Match Play", holes: 18, scoringBasis: "gross", singleMatchRule: JSON.stringify({ kind: "seeds", a: 1, b: 2 }), ...(keptBy === "cards" ? { scoreInput: "gross-cards" } : {}) },
    })
  ).id;
  const groupId = (await watch.group.create({ data: { eventId, name: "Flight 1", position: 0 } })).id;
  const ids = {} as Record<keyof typeof CARDS, string>;
  for (const [i, who] of (Object.keys(CARDS) as (keyof typeof CARDS)[]).entries()) {
    ids[who] = (await watch.player.create({ data: { eventId, groupId, name: `${TAG} ${who}`, email: at(who), seed: i + 1, handicap: 10, status: "confirmed" } })).id;
    await watch.account.create({ data: { eventId, email: at(who), name: `${TAG} ${who}`, role: "player" } });
  }
  await watch.account.create({ data: { eventId, email: at("secretary"), name: `${TAG} secretary`, role: "admin" } });
  const put = (who: keyof typeof CARDS, strokes: string) =>
    watch.scorecard.upsert({
      where: { stageId_playerId: { stageId: r1, playerId: ids[who] } },
      create: { eventId, stageId: r1, playerId: ids[who], strokes, status: "approved" },
      update: { strokes, status: "approved" },
    });
  for (const who of Object.keys(CARDS) as (keyof typeof CARDS)[]) await put(who, CARDS[who]);

  asStaff();
  expect(await setRoundClosed(r1, true, true)).toMatchObject({ ok: true });
  expect(await createSingleMatch(finalId)).toEqual({ ok: true });
  const made = await watch.match.findFirstOrThrow({ where: { eventId, stageId: finalId } });
  expect([made.playerAId, made.playerBId], "CONTROL: the final is Ann v Bea, Ann side A").toEqual([ids.ann, ids.bea]);
  if (corrected) {
    expect(await setRoundClosed(r1, false)).toMatchObject({ ok: true });
    await put("cat", CAT_71);
    expect(await setRoundClosed(r1, true, true)).toMatchObject({ ok: true });
    const view = await singleMatchFor(eventId, finalId);
    expect(view?.drawn?.state, "CONTROL: the rule now gives Cat v Ann and Draw again is offered").toBe("redraw");
    expect(view?.resolution.pairing).toEqual({ playerAId: ids.cat, playerBId: ids.ann });
  }
  /** The final's one match as it is NOW, found by its round: a cure may give it a new row. */
  const now = async () => {
    const rows = await watch.match.findMany({ where: { eventId, stageId: finalId } });
    expect(rows, "the final has one match").toHaveLength(1);
    return { ...rows[0], tapped: JSON.parse(rows[0].holes) as Won[] };
  };
  const drawAgain = () => answered(() => createSingleMatch(finalId, true));
  return { eventId, r1, finalId, ids, oldId: made.id, now, drawAgain, put };
}
type Final = Awaited<ReturnType<typeof final>>;

/** The new draw stands: Cat v Ann, and not one hole on it. */
async function newDrawStandsBlank(w: Final, what: string) {
  const m = await w.now();
  expect([m.playerAId, m.playerBId], "the new draw was undone").toEqual([w.ids.cat, w.ids.ann]);
  expect(m.tapped.every((h) => h === null), `${what} was written on Cat v Ann, where side A is Cat: ${m.holes}`).toBe(true);
}

/** Whichever press won the race, one truth: never Ann's tap on Cat v Ann. */
async function oneTruth(w: Final, tap: Answer, press: Answer, said: RegExp = SAID.annHole) {
  expect(timedOut, timedOut.join(" ")).toEqual([]);
  const m = await w.now();
  if (m.playerAId === w.ids.cat) {
    expect(m.playerBId).toBe(w.ids.ann);
    expect(m.tapped.every((h) => h === null), `Ann's hole 1, tapped as hers against Bea, is on Cat v Ann as CAT's hole (side A): ${m.holes}`).toBe(true);
    toldDrawnAgain(tap, "Ann's tap, sent for Ann v Bea", said);
  } else {
    expect([m.playerAId, m.playerBId], "neither the old pair nor the new").toEqual([w.ids.ann, w.ids.bea]);
    expect(m.tapped[0], "the tap was refused and the redraw too: nothing happened and both were told").toBe("A");
    expect(press.ok, "Ann's hole stands on Ann v Bea, so the redraw must have been refused").toBe(false);
    expect((press.error ?? "").trim().length, "the redraw was refused with no words").toBeGreaterThan(0);
  }
}

beforeAll(cleanup, 60_000);
beforeEach(() => {
  raced.arms = [];
  raced.ran = 0;
  timedOut.length = 0;
  play = null;
  asStaff();
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await watch.$disconnect();
  }
});

describe("CONTROLS (green on main, and stay green)", () => {
  it("C1. nothing drawn again: Ann's tap on Ann v Bea lands, as hers (side A)", async () => {
    const w = await final(false);
    asPlayer("ann");
    expect(await answered(() => keepMyMatchHoles(w.oldId, won("A"), NONE))).toMatchObject({ ok: true });
    const m = await w.now();
    expect([m.playerAId, m.playerBId]).toEqual([w.ids.ann, w.ids.bea]);
    expect(m.tapped).toEqual(won("A"));
  });

  it("C2. a phone opened AFTER the redraw: Ann's tap on Cat v Ann lands, as hers (side B)", async () => {
    const w = await final(true);
    expect(await w.drawAgain()).toEqual({ ok: true });
    const m = await w.now();
    asPlayer("ann");
    expect(await answered(() => tapsSeen(m.id, won("B"), NONE, [w.ids.cat, w.ids.ann]))).toMatchObject({ ok: true });
    expect((await w.now()).tapped).toEqual(won("B"));
  });

  it("C3. Ann's tap lands first, then Draw again is pressed: refused, the match has begun and stands", async () => {
    const w = await final(true);
    asPlayer("ann");
    expect(await answered(() => keepMyMatchHoles(w.oldId, won("A"), NONE))).toMatchObject({ ok: true });
    asStaff();
    const press = await w.drawAgain();
    expect(press.ok).toBe(false);
    expect(press.error).toContain("stands");
    const m = await w.now();
    expect([m.playerAId, m.playerBId]).toEqual([w.ids.ann, w.ids.bea]);
    expect(m.tapped).toEqual(won("A"));
  });
});

describe("n13: a phone still holding Ann v Bea, after the final is drawn again as Cat v Ann (RED on main)", () => {
  const redrawn = async () => {
    const w = await final(true);
    expect(await w.drawAgain()).toEqual({ ok: true });
    expect((await w.now()).tapped, "CONTROL: drawn again on a blank card").toEqual(NONE);
    return w;
  };

  it("1. Ann's phone, signal fine, opened before the redraw: 'Ann won hole 1' is refused in words, Cat v Ann stays blank", async () => {
    const w = await redrawn();
    asPlayer("ann");
    const tap = await answered(() => tapsSeen(w.oldId, won("A"), NONE, [w.ids.ann, w.ids.bea]));
    toldDrawnAgain(tap, "Ann's phone", SAID.annHole);
    await newDrawStandsBlank(w, "Ann's hole 1");
  });

  it("2. the tap QUEUED offline before the redraw, sent after it as the phone's queue holds it today: refused, nothing written", async () => {
    const w = await redrawn();
    asPlayer("ann");
    const replay = await answered(() => keepMyMatchHoles(w.oldId, won("A"), NONE));
    // 1-k (23 Dec): no pair came, so the door names the hole only; "hole 1 won by Ann" may be a claim about the wrong pair.
    toldDrawnAgain(replay, "the queued tap", SAID.noPair);
    expect(replay.error, "the phone sent no pair, so the door cannot know whose hole it was (1-k): it names no winner").not.toMatch(NAMES_NO_RESULT);
    await newDrawStandsBlank(w, "the queued hole 1");
  });

  it("2m. THREE holes queued offline before the redraw (won, halved, lost), sent after it: refused, 'Holes 1 to 3 were not saved', nothing written", async () => {
    const w = await redrawn();
    asPlayer("ann");
    const replay = await answered(() => keepMyMatchHoles(w.oldId, won("A", "H", "B"), NONE));
    toldDrawnAgain(replay, "the queued holes", SAID.annHoles);
    await newDrawStandsBlank(w, "the queued holes 1 to 3");
  });

  it("3. the round code, hole 1 halved, sent with NO pair: refused in 1-k's words (hole 1 only, never 'halved'), nothing written", async () => {
    const w = await redrawn();
    play = { eventId: w.eventId, stageId: w.finalId, playerId: w.ids.ann, playerName: `${TAG} ann`, roundLabel: "Final" };
    const tap = await answered(() => savePlayMatchHoles(w.oldId, won("H"), { readHoles: NONE }));
    toldDrawnAgain(tap, "the round code", SAID.noPair);
    expect(tap.error, "the round code sent no pair, so the door names no result (1-k)").not.toMatch(NAMES_NO_RESULT);
    await newDrawStandsBlank(w, "the round code's hole 1");
  });

  it("3s. the round code's STAMPED save, hole 1 halved, sent with Ann v Bea: refused, told that this phone's \"hole 1 halved\" was not saved (Golf 3a: never \"Your\"), nothing written", async () => {
    const w = await redrawn();
    play = { eventId: w.eventId, stageId: w.finalId, playerId: w.ids.ann, playerName: `${TAG} ann`, roundLabel: "Final" };
    const tap = await answered(() => playSeen(w.oldId, won("H"), { readHoles: NONE, seen: [w.ids.ann, w.ids.bea] }));
    toldDrawnAgain(tap, "the round code, stamped", SAID.halvedAtTheCode);
    await newDrawStandsBlank(w, "the round code's stamped hole 1");
  });

  it("4. Score entry, the secretary's page drawn before the redraw: refused, nothing written", async () => {
    const w = await redrawn();
    const saved = await answered(() => deskSeen(w.oldId, won("A"), [NONE], undefined, [w.ids.ann, w.ids.bea]));
    toldDrawnAgain(saved, "Score entry", SAID.desk);
    await newDrawStandsBlank(w, "Score entry's hole 1");
  });

  it("5. Ann's phone reports the result, Ann won 3&2: refused, no result on Cat v Ann", async () => {
    const w = await redrawn();
    asPlayer("ann");
    const res = await answered(() => resultSeen(w.oldId, "A", "3&2", null, [NONE], [w.ids.ann, w.ids.bea]));
    toldDrawnAgain(res, "Ann's result", SAID.annResult);
    expect((res as Record<string, unknown>).open, "Ann is in the match as it is now, and the club offered her phone no press to open it").toBeTypeOf("string");
    expect((res as Record<string, unknown>).open, "CONTROL: Ann is in the match as it is now, and the club names it for her one press").toMatch(new RegExp(`^${called("cat")} v ${called("ann")}$`));
    await newDrawStandsBlank(w, "Ann's 3&2");
    expect((await w.now()).scoreStatus).not.toBe("confirmed");
  });

  it("6. Bea's phone, no longer in the final: refused (as on main) and TOLD the final was drawn again (red on main for the words only)", async () => {
    const w = await redrawn();
    asPlayer("bea");
    // Bea's phone records "Ann won hole 1" (side A), the hole of the ruling's own sentence for her.
    const tap = await answered(() => tapsSeen(w.oldId, won("A"), NONE, [w.ids.ann, w.ids.bea]));
    toldDrawnAgain(tap, "Bea's phone", SAID.bea);
    expect((tap as Record<string, unknown>).open, "Bea is no longer in it, and the club offered her phone a press to open a match that is not hers").toBeUndefined();
    await newDrawStandsBlank(w, "Bea's hole 1");
  });

  /**
   * 1b. THE CLUB IS TOLD (ruling Q3). Every press refused for the old pair is evidence the old pair is out on the course,
   * so the secretary reads it by name, on the final's place on the draw (until dismissed) and in one Recent changes line
   * (which carries the time it reached the club). The final's place is what `singleMatchFor` hands the Rounds screen; a
   * cure that hands the notice to that place through another reader changes `finalsPlaceSays` only.
   */
  const finalsPlaceSays = async (w: Final) => textsIn(await singleMatchFor(w.eventId, w.finalId));
  /**
   * 23 Dec: a send WITH the pair is named from its own ids (1-a, no quotation marks) and the place ends on 1-b's tail; a
   * send with NO pair is 1-k's line (the phone did not say which pair; no "for Ann v Bea") and, by Golf's CONFIRMED item 5
   * (23 Dec, "Five assumptions": the tail names a pair, so a notice of 1-k lines only has none), the place holds no tail.
   * Neither Recent changes line ever holds the tail (1-b).
   */
  const SENT_FOR_THE_OLD_PAIR: { row: string; line: RegExp; tail: boolean; send: (w: Final) => Promise<Answer> }[] = [
    { row: "1b, after row 1 (Ann's phone, signal fine)", line: NOTICE, tail: true, send: (w) => tapsSeen(w.oldId, won("A"), NONE, [w.ids.ann, w.ids.bea]) },
    { row: "1b, after row 2 (the queued tap, no pair: 1-k)", line: NOTICE_NO_PAIR, tail: false, send: (w) => keepMyMatchHoles(w.oldId, won("A"), NONE) },
  ];
  it.each(SENT_FOR_THE_OLD_PAIR)("$row: the secretary is told by name, on the final's place and in Recent changes", async ({ line, tail, send }) => {
    const w = await redrawn();
    asPlayer("ann");
    await answered(() => send(w));
    asStaff();
    const lines = (await watch.auditLog.findMany({ where: { eventId: w.eventId }, select: { detail: true } })).map((l) => l.detail);
    expect(lines.filter((l) => line.test(l)), `Recent changes has no line, in the ruled words, for Ann's refused hole 1: ${JSON.stringify(lines)}`).toHaveLength(1);
    expect(lines.filter((l) => ANNS_PHONE_SENT.test(l) && QUOTES.test(l)), "a club line holds quotation marks (1-a)").toEqual([]);
    expect(lines.filter((l) => ANY_DECIDE.test(l)), "Recent changes is a record, not an instruction: the tail is said on the draw's place only (1-b)").toEqual([]);
    if (!tail) expect(lines.filter((l) => ANNS_PHONE_SENT.test(l) && new RegExp(`for ${called("ann")} v ${called("bea")}`, "i").test(l)), "no pair came, yet the line says the hole was for Ann v Bea (1-k)").toEqual([]);
    const place = await finalsPlaceSays(w);
    expect(place.some((t) => line.test(t)), `the final's place on the draw does not tell the secretary what Ann's phone sent: ${JSON.stringify(place)}`).toBe(true);
    expect(place.filter((t) => DECIDE.test(t)).length, tail ? "the notice does not ask, ONCE, to decide which match is the final (1-b)" : "a notice of 1-k lines only names no pair, so it has no tail (Golf, 23 Dec, item 5)").toBe(tail ? 1 : 0);
  });

  /**
   * 1b-m. After row 2m: the three holes Ann and Bea played (hole 1 won by Ann, hole 2 halved, hole 3 won by Bea) are
   * refused in ONE send and leave the phone. The club's record holds each hole's result as sent, in ONE line for that
   * send. Two shapes of the same queued send: as a phone's queue holds it today (no pair), and as a cured phone's queue
   * holds it (the pair stamped at push, design section 4).
   */
  const THREE_HOLES_SENT: { row: string; line: RegExp; tail: boolean; send: (w: Final) => Promise<Answer> }[] = [
    { row: "1b-m, after row 2m (the queue as it is today, no pair: 1-k)", line: HOLES_NOTICE_NO_PAIR, tail: false, send: (w) => keepMyMatchHoles(w.oldId, won("A", "H", "B"), NONE) },
    { row: "1b-m, after row 2m (a queue that stamps the pair it drew)", line: HOLES_NOTICE, tail: true, send: (w) => tapsSeen(w.oldId, won("A", "H", "B"), NONE, [w.ids.ann, w.ids.bea]) },
  ];
  it.each(THREE_HOLES_SENT)("$row: ONE line holds each hole's result as sent, on the final's place and in Recent changes", async ({ line, tail, send }) => {
    const w = await redrawn();
    asPlayer("ann");
    await answered(() => send(w));
    asStaff();
    const lines = (await watch.auditLog.findMany({ where: { eventId: w.eventId }, select: { detail: true } })).map((l) => l.detail);
    const sent = lines.filter((l) => ANNS_PHONE_SENT.test(l));
    expect(sent, `Recent changes must hold ONE line for Ann's refused send of holes 1 to 3 (none is no record; one per hole is a stale phone writing eighteen): ${JSON.stringify(lines)}`).toHaveLength(1);
    expect(sent[0], "the club's line does not hold each hole's result as sent, in the ruled words: once the phone lets them go, it is all that is left").toMatch(line);
    expect(sent[0], "a club line holds quotation marks (1-a)").not.toMatch(QUOTES);
    expect(lines.filter((l) => ANY_DECIDE.test(l)), "Recent changes is a record, not an instruction: the tail is said on the draw's place only (1-b)").toEqual([]);
    const place = await finalsPlaceSays(w);
    expect(place.some((t) => line.test(t)), `the final's place on the draw does not tell the secretary each hole Ann's phone sent: ${JSON.stringify(place)}`).toBe(true);
    expect(place.filter((t) => DECIDE.test(t)).length, tail ? "the notice does not ask, ONCE, to decide which match is the final (1-b)" : "a notice of 1-k lines only names no pair, so it has no tail (Golf, 23 Dec, item 5)").toBe(tail ? 1 : 0);
  });
});

describe("n13: Draw again and Ann's tap at the same moment (RED on main)", () => {
  it("R1. the redraw lands between Ann's read of the match and her write of hole 1: one truth, never her hole on Cat v Ann", async () => {
    const w = await final(true);
    const other: { press?: Racer<Answer> } = {};
    raced.arms.push({
      when: (model, op, args) => model === "Match" && (op === "update" || op === "updateMany") && writes(dataOf(args), "holes"),
      run: async () => {
        asStaff();
        const press = start(w.drawAgain);
        other.press = press;
        await letItRun(press, "Draw again");
        asPlayer("ann");
      },
    });
    asPlayer("ann");
    const tap = await answered(() => tapsSeen(w.oldId, won("A"), NONE, [w.ids.ann, w.ids.bea]));
    expect(raced.ran, "Ann's tap never reached its write: this step did not run").toBe(1);
    expect(other.press, "Draw again was never pressed").toBeDefined();
    const pressed = await other.press!.done;
    await oneTruth(w, tap, pressed);
  });

  it("R2. Ann's tap arrives while the redraw holds the match (after its check, before its write): one truth", async () => {
    const w = await final(true);
    const other: { tap?: Racer<Answer> } = {};
    raced.arms.push({
      when: (model, op, args) => model === "Match" && (op === "update" || op === "updateMany") && writes(dataOf(args), "playerAId"),
      run: async () => {
        asPlayer("ann");
        const tap = start(() => answered(() => tapsSeen(w.oldId, won("A"), NONE, [w.ids.ann, w.ids.bea])));
        other.tap = tap;
        await letItRun(tap, "Ann's tap");
        asStaff();
      },
    });
    asStaff();
    const press = await w.drawAgain();
    expect(raced.ran, "the redraw never reached its write of the pair: this step did not run").toBe(1);
    expect(other.tap, "Ann's tap was never sent").toBeDefined();
    const tapped = await other.tap!.done;
    await oneTruth(w, tapped, press);
  });
});

/**
 * DESIGN SECTION 10 (final design, amended 23 Dec), THE DATABASE ROWS THIS FILE'S FIXTURE REACHES. Numbered as the
 * design numbers them. Each is RED on main for the reason its first failing check prints, unless it says CONTROL.
 * Sentences are 1A's (the ONE list of words); where the design ASSUMED past the ruling, the row says "ASSUMPTION — Golf
 * to confirm" beside it.
 */
/** The final's place on the draw (as 1b reads it), for the rows below. */
const finalsPlaceSays23 = async (w: Final) => textsIn(await singleMatchFor(w.eventId, w.finalId));
const recentLines = async (w: Final) => (await watch.auditLog.findMany({ where: { eventId: w.eventId }, orderBy: { createdAt: "asc" }, select: { detail: true } })).map((l) => l.detail);
/** A club line for a send WITH the pair (1-a, 1-c, 1-d, 1-h, 1-i): `what` carries its own comma where 1A writes one. */
const sentFor = (who: keyof typeof CARDS, what: string, ends: "It was" | "They were") =>
  new RegExp(
    `^${called(who)}['’]s phone sent ${what} for ${called("ann")} v ${called("bea")}, after the final was drawn again as ${called("cat")} v ${called("ann")}\\. ${ends} not saved\\.$`,
    "i",
  );
/** The same line for a phone nobody gave a name to: "A phone at the round code sent …" (Golf 3a). */
const sentAtTheCode = (what: string, ends: "It was" | "They were", was = `${called("ann")} v ${called("bea")}`) =>
  new RegExp(`^A phone at the round code sent ${what} for ${was}, after the final was drawn again as ${called("cat")} v ${called("ann")}\\. ${ends} not saved\\.$`, "i");
/** 1-k's club line, one hole, sent by `who` (CONFIRMED by Golf 23 Dec, items 1 and 2). */
const sentNoPair = (who: keyof typeof CARDS) =>
  new RegExp(
    `^${called(who)}['’]s phone sent hole 1 won by the first-named player on its card, from a page opened before the final was drawn again as ${called("cat")} v ${called("ann")}\\. The phone did not say which pair it was for\\. It was not saved\\. Ask ${called(who)} which match that phone was scoring\\.$`,
    "i",
  );
const SAID23 = {
  holes2and3: drawnAgain("This final was drawn again", "Holes 2 and 3 were not saved, and the club has been told\\."),
  cleared2: drawnAgain("This final was drawn again", "Your change to hole 2 was not saved, and the club has been told\\."),
  scores: drawnAgain("This final was drawn again", "Your scores for holes 1 to 3 were not saved, and the club has been told\\."),
  deskScore: drawnAgain("This final was drawn again since this page was opened", `${called("ann")}['’]s score for hole 1 was not saved\\.`),
  halved: drawnAgain("This final was drawn again", "Your result, match halved, was not saved, and the club has been told\\."),
  deskConcession: drawnAgain("This final was drawn again since this page was opened", `The concession by ${called("bea")} was not recorded\\.`),
  deskConcessionAnn: drawnAgain("This final was drawn again since this page was opened", `The concession by ${called("ann")} was not recorded\\.`),
  deskClear: drawnAgain("This final was drawn again since this page was opened", "Nothing was cleared\\."),
  deskResult: drawnAgain("This final was drawn again since this page was opened", `The result, ${called("ann")} won 3&2, was not saved\\.`),
  /** 1-l: a match drawn again before this shipped (sides unknown), pressed by a player not in it now. */
  notInIt: drawnAgain("This final was drawn again and you are not in it", "Nothing was saved\\."),
};
/** 1-m / 7-b: a pair the door cannot read. */
const OUT_OF_DATE = /^This page is out of date, so nothing was saved\. Reload it to see the match as it is\.$/;
const OWN_MATCH = /^You can only enter scores for your own match\.$/;
const BEA_71 = JSON.stringify(PARS.map((p, i) => (i === 0 ? 3 : p)));
/** Strokes on the first three holes, the rest blank. */
const strokes = (...first: Cell[]): Cell[] => new Array(18).fill(null).map((_, i) => first[i] ?? null);
/** A match's stored cards, by the plain client. */
const cardsOf = (matchId: string) => watch.matchScorecard.findMany({ where: { matchId }, select: { slot: true, strokes: true } });
const blankCard = (s: string) => (JSON.parse(s) as Cell[]).every((x) => x === null);
/** A column the migrations add: asked first, so a red on main says which migration is missing, not a raw SQL error. */
async function columnIs(table: string, column: string, migration: string): Promise<void> {
  const [row] = await watch.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = ${table} AND column_name = ${column}`;
  expect(row?.n ?? 0, `"${table}"."${column}" does not exist: ${migration} is not applied (design section 2)`).toBe(1);
}
async function drawnFromOf(matchId: string): Promise<string> {
  await columnIs("Match", "drawnFrom", "A075");
  const [row] = await watch.$queryRawUnsafe<{ drawnFrom: string }[]>(`SELECT "drawnFrom" FROM "Match" WHERE id = $1`, matchId);
  return row?.drawnFrom ?? "";
}
/** The backfilled entry A075 writes on a match drawn again before it shipped: sides unknown (design section 2). */
const BACKFILLED = '[{"a":"","b":"","at":""}]';
async function backfill(matchId: string): Promise<void> {
  await columnIs("Match", "drawnFrom", "A075");
  await watch.$executeRawUnsafe(`UPDATE "Match" SET "drawnFrom" = $1 WHERE id = $2`, BACKFILLED, matchId);
}

describe("section 10, n13 rows, a press refused for the old pair (RED on main unless CONTROL)", () => {
  const redrawn = async (keptBy: "holes" | "cards" = "holes") => {
    const w = await final(true, keptBy);
    expect(await w.drawAgain()).toEqual({ ok: true });
    expect((await w.now()).tapped, "CONTROL: drawn again on a blank card").toEqual(NONE);
    return w;
  };

  it("2. 1b-read: the phone's read already held hole 1, it sends holes 1 to 3: the line lists holes 2 and 3 only (1-f: 'Holes 2 and 3')", async () => {
    const w = await redrawn();
    asPlayer("ann");
    const tap = await answered(() => tapsSeen(w.oldId, won("A", "H", "B"), won("A"), [w.ids.ann, w.ids.bea]));
    toldDrawnAgain(tap, "Ann's phone, hole 1 already read", SAID23.holes2and3);
    await newDrawStandsBlank(w, "holes 2 and 3");
    const lines = (await recentLines(w)).filter((l) => ANNS_PHONE_SENT.test(l));
    expect(lines, "ONE line for the send, holding the holes the phone CHANGED, worked against its read (design 1, 'changed')").toHaveLength(1);
    expect(lines[0]).toMatch(sentFor("ann", `hole 2 halved, hole 3 won by ${called("bea")}`, "They were"));
  });

  it("2. 1b-read, a send with NO read (a copy from before 12 Dec): the line lists every hole it holds", async () => {
    const w = await redrawn();
    asPlayer("ann");
    await answered(() => tapsSeen(w.oldId, won("A", "H", "B"), undefined as unknown as Won[], [w.ids.ann, w.ids.bea]));
    const lines = (await recentLines(w)).filter((l) => ANNS_PHONE_SENT.test(l));
    expect(lines, "ONE line, every hole the send holds").toHaveLength(1);
    expect(lines[0]).toMatch(HOLES_NOTICE);
  });

  it("42. 1-c: the read held hole 2 halved, the send clears it: club 'hole 2 cleared', phone 'Your change to hole 2 was not saved'", async () => {
    const w = await redrawn();
    asPlayer("ann");
    const tap = await answered(() => tapsSeen(w.oldId, NONE, won(null, "H"), [w.ids.ann, w.ids.bea]));
    toldDrawnAgain(tap, "Ann's clear of hole 2", SAID23.cleared2);
    const lines = (await recentLines(w)).filter((l) => ANNS_PHONE_SENT.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(sentFor("ann", "hole 2 cleared", "It was"));
  });

  it("CONTROL (3, 43): the cards fixture IS a final kept by cards: Ann's card on a final never drawn again is kept", async () => {
    const w = await final(false, "cards");
    asPlayer("ann");
    expect(await answered(() => keepMyMatchCard(w.oldId, strokes(5, 4, 5), undefined))).toMatchObject({ ok: true });
    const cards = await cardsOf(w.oldId);
    expect(cards.some((c) => !blankCard(c.strokes)), "CONTROL: Ann's strokes were not kept: this is not a final kept by cards").toBe(true);
  });

  /**
   * 3 / 43. 1-d, 1-e: the stroke card on a final kept by cards, drawn again. A pick-up is NOT asked here: on a singles
   * card `keepMyMatchCard` refuses a "P" as no scorecard (its own comment), so a pick-up reaches 1-d only on a side's card.
   */
  it("3/43. /me/match, Ann's own card 5, 4, 5 for Ann v Bea: refused (1-e), no card on Cat v Ann, ONE line holding each stroke (1-d)", async () => {
    const w = await redrawn("cards");
    asPlayer("ann");
    const res = await answered(() => cardSeen(w.oldId, strokes(5, 4, 5), undefined, [w.ids.ann, w.ids.bea]));
    toldDrawnAgain(res, "Ann's card", SAID23.scores);
    const m = await w.now();
    expect((await cardsOf(m.id)).filter((c) => !blankCard(c.strokes)), "Ann's strokes for Ann v Bea are on Cat v Ann").toEqual([]);
    const lines = (await recentLines(w)).filter((l) => ANNS_PHONE_SENT.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0], "the club's line is the only place those strokes are (1-d)").toMatch(sentFor("ann", `${called("ann")}['’]s scores, hole 1: 5, hole 2: 4, hole 3: 5,`, "They were"));
  });

  it("3/43. the round code, Ann's own card: refused in 1-e's words, no card on Cat v Ann", async () => {
    const w = await redrawn("cards");
    play = { eventId: w.eventId, stageId: w.finalId, playerId: w.ids.ann, playerName: `${TAG} ann`, roundLabel: "Final" };
    const res = await answered(() => playCardSeen(w.oldId, strokes(5, 4, 5), { seen: [w.ids.ann, w.ids.bea] }));
    toldDrawnAgain(res, "the round code's card", SAID23.scores);
    expect((await cardsOf((await w.now()).id)).filter((c) => !blankCard(c.strokes))).toEqual([]);
  });

  /** The round code's own session: Ann holds the phone. */
  const annAtTheCode = (w: Final) => void (play = { eventId: w.eventId, stageId: w.finalId, playerId: w.ids.ann, playerName: `${TAG} ann`, roundLabel: "Final" });

  it("43. the round code, Ann's phone keeping BEA's card, sent with its pair: 1-e names Bea on the phone, and the club's ONE line names her scores and not whose phone it was (Golf 4, item 2)", async () => {
    const w = await redrawn("cards");
    annAtTheCode(w);
    const res = await answered(() => playCardSeen(w.oldId, strokes(5, 4), { seen: [w.ids.ann, w.ids.bea], playerId: w.ids.bea }));
    toldDrawnAgain(res, "Bea's card on Ann's phone", drawnAgain("This final was drawn again", `${called("bea")}['’]s scores for holes 1 and 2 were not saved, and the club has been told\\.`));
    expect((await cardsOf((await w.now()).id)).filter((c) => !blankCard(c.strokes)), "Bea's strokes are on Cat v Ann").toEqual([]);
    const lines = (await recentLines(w)).filter((l) => PHONE_SENT.test(l));
    expect(lines, "ONE line for the refused card").toHaveLength(1);
    expect(lines[0], "the club's line does not say whose scores they were").toMatch(sentAtTheCode(`${called("bea")}['’]s scores, hole 1: 5, hole 2: 4,`, "They were"));
  });

  /**
   * Ruled 23 Dec (the ruling on PR 2's questions, 8.2): no page can draw a card for a player outside its own pair, so it is
   * the out-of-date page's sentence, word for word; the club gets NO line (the name came from the request, and the door
   * cannot say what the press was for); a plain refusal, with no `forGood` and no mark. Asked of any singles match a pair
   * AND a player are both sent for, drawn again or not.
   */
  it.each([
    { row: "drawn again as Cat v Ann", again: true },
    { row: "never drawn again (still Ann v Bea)", again: false },
  ])("43. the same phone naming a player who is NOT in the pair it sends (Dan, for Ann v Bea), on a final $row: told the page is out of date; no card, no line, Dan named nowhere", async ({ again }) => {
    const w = again ? await redrawn("cards") : await final(false, "cards");
    annAtTheCode(w);
    const res = await answered(() => playCardSeen(w.oldId, strokes(5, 4), { seen: [w.ids.ann, w.ids.bea], playerId: w.ids.dan }));
    expect(res.ok, "a card for a player outside its own pair was TAKEN").toBe(false);
    expect(res.error, "not the out-of-date page's sentence (8.2): the player named was not checked against the pair sent").toMatch(OUT_OF_DATE);
    expect((res as Record<string, unknown>).forGood, "a plain refusal carries no forGood").not.toBe(true);
    expect(sendFate(res), "a plain refusal carries no mark").toBe("again");
    expect((await cardsOf((await w.now()).id)).filter((c) => !blankCard(c.strokes)), "the strokes are on a card of the match").toEqual([]);
    const lines = await recentLines(w);
    expect(lines.filter((l) => PHONE_SENT.test(l)), "the club was given a line for a card no page can draw").toEqual([]);
    expect([res.error ?? "", ...lines].filter((t) => (PHONE_SENT.test(t) || /out of date/i.test(t)) && new RegExp(called("dan"), "i").test(t)), "the name was not checked against the pair sent").toEqual([]);
  });

  it("3/43. Score entry, slot A (Ann on the page drawn before), hole 1: 5: refused in the desk's 1-e words, no card on Cat v Ann", async () => {
    const w = await redrawn("cards");
    const res = await answered(() => deskCardSeen(w.oldId, "A", strokes(5), undefined, [w.ids.ann, w.ids.bea]));
    toldDrawnAgain(res, "Score entry's card", SAID23.deskScore);
    expect((await cardsOf((await w.now()).id)).filter((c) => !blankCard(c.strokes)), "Ann's 5 is on Cat's card (slot A of Cat v Ann)").toEqual([]);
  });

  it("1-k, Score entry's card with NO pair (an old page), slot A, hole 1: 5: refused by hole number, nobody named as its player, no line, no card on Cat v Ann", async () => {
    const w = await redrawn("cards");
    const res = await answered(() => saveMatchScorecard(w.oldId, "A", strokes(5) as (number | null)[]));
    // Slot A is Cat today and was Ann on that page: the desk sent no pair, so neither may be named as the player.
    toldDrawnAgain(res, "Score entry's pair-less card", drawnAgain("^This final was drawn again since this page was opened", "Hole 1 was not saved\\.$"));
    expect(res.error, "a slot was read as a player").not.toMatch(/['’]s score/i);
    expect((await cardsOf((await w.now()).id)).filter((c) => !blankCard(c.strokes)), "the 5 is on Cat's card (slot A of Cat v Ann)").toEqual([]);
    expect((await recentLines(w)).filter((l) => PHONE_SENT.test(l)), "the desk is the club: no 'phone sent' line").toEqual([]);
  });

  it("4. stroke card RACE: Draw again lands between Ann's card read and its write: one truth (her card on Ann v Bea, or Cat v Ann with no card and Ann told)", async () => {
    const w = await final(true, "cards");
    const other: { press?: Racer<Answer> } = {};
    raced.arms.push({
      when: (model, op) => model === "MatchScorecard" && ["create", "upsert", "update", "updateMany"].includes(op),
      run: async () => {
        asStaff();
        const press = start(w.drawAgain);
        other.press = press;
        await letItRun(press, "Draw again");
        asPlayer("ann");
      },
    });
    asPlayer("ann");
    const res = await answered(() => cardSeen(w.oldId, strokes(5, 4, 5), undefined, [w.ids.ann, w.ids.bea]));
    expect(raced.ran, "Ann's card never reached its write: this step did not run").toBe(1);
    const pressed = await other.press!.done;
    expect(timedOut, timedOut.join(" ")).toEqual([]);
    const m = await w.now();
    const kept = (await cardsOf(m.id)).filter((c) => !blankCard(c.strokes));
    if (m.playerAId === w.ids.cat) {
      expect(kept, "Ann's strokes for Ann v Bea are on Cat v Ann").toEqual([]);
      toldDrawnAgain(res, "Ann's card", SAID23.scores);
    } else {
      expect([m.playerAId, m.playerBId]).toEqual([w.ids.ann, w.ids.bea]);
      expect(kept.length, "neither the card nor the redraw: nothing happened").toBeGreaterThan(0);
      // Because the match has begun, and not because the database ended one of two presses that waited for each other (40P01),
      // which the desk reads as "being saved right now": then it could as well have been Ann's card that was ended.
      expect(pressed, "Ann's card stands on Ann v Bea, so the redraw is refused for that and nothing else").toEqual({
        ok: false,
        error: "This match has begun, so it stands and is not drawn again.",
      });
    }
  });

  it("4b. stroke card, Draw again lands AFTER the door has answered for the pair and before it reads the match: the club's line names Ann's card, never Bea's", async () => {
    const w = await final(true, "cards");
    raced.arms.push({
      // `keepMyMatchCard`'s own read of the whole match: neither the verdict's nor the sink's, which say what they want of it.
      when: (model, op, args) => model === "Match" && op === "findFirst" && !("select" in (args as object)) && !("include" in (args as object)),
      run: async () => {
        asStaff();
        expect(await w.drawAgain(), "fixture: drawn again between the two").toEqual({ ok: true });
        asPlayer("ann");
      },
    });
    asPlayer("ann");
    const res = await answered(() => cardSeen(w.oldId, strokes(5, 4, 5), undefined, [w.ids.ann, w.ids.bea]));
    expect(raced.ran, "the door never read the match: this step did not run").toBe(1);
    // By hand: Ann is side A of the pair her card was made for and side B of Cat v Ann. Side B of the old pair is Bea.
    toldDrawnAgain(res, "Ann's own card", SAID23.scores);
    expect((await cardsOf((await w.now()).id)).filter((c) => !blankCard(c.strokes)), "Ann's strokes for Ann v Bea are on Cat v Ann").toEqual([]);
    const lines = (await recentLines(w)).filter((l) => ANNS_PHONE_SENT.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0], "the line names the player by a slot read after the final was drawn again").toMatch(sentFor("ann", `${called("ann")}['’]s scores, hole 1: 5, hole 2: 4, hole 3: 5,`, "They were"));
  });

  it("5. CONTROL: two phones saving slots A and B of one match at once: both land, no deadlock", async () => {
    const w = await final(false, "cards");
    const [a, b] = await Promise.all([
      answered(() => saveMatchScorecard(w.oldId, "A", strokes(5, 4, 5) as (number | null)[])),
      answered(() => saveMatchScorecard(w.oldId, "B", strokes(4, 4, 4) as (number | null)[])),
    ]);
    expect([a.ok, b.ok], `${a.error ?? ""} ${b.error ?? ""}`).toEqual([true, true]);
    const cards = await cardsOf(w.oldId);
    expect(cards.filter((c) => !blankCard(c.strokes)).map((c) => c.slot).sort(), "one of the two cards was lost").toEqual(["A", "B"]);
  });

  it("12/45. desk forfeitMatch from a page drawn before: Bea's concession refused (1-i), nobody stored as conceding", async () => {
    const w = await redrawn();
    const res = await answered(() => forfeitSeen(w.oldId, w.ids.bea, [w.ids.ann, w.ids.bea]));
    toldDrawnAgain(res, "the desk's concession", SAID23.deskConcession);
    expect((await w.now()).forfeitedBy, "an old-pair player is stored as conceding the new final").toBe("");
  });

  it("12/45. desk forfeitMatch by Ann (in both pairs) from a page drawn before: refused, Ann is NOT stored as conceding Cat v Ann", async () => {
    const w = await redrawn();
    const res = await answered(() => forfeitSeen(w.oldId, w.ids.ann, [w.ids.ann, w.ids.bea]));
    toldDrawnAgain(res, "the desk's concession", SAID23.deskConcessionAnn);
    expect((await w.now()).forfeitedBy, "Ann's concession of Ann v Bea is stored on Cat v Ann").toBe("");
  });

  it("12/45. desk clearMatch from a page drawn before: refused in 1-j's words, the new pair untouched", async () => {
    const w = await redrawn();
    const res = await answered(() => clearSeen(w.oldId, [w.ids.ann, w.ids.bea]));
    toldDrawnAgain(res, "the desk's Clear", SAID23.deskClear);
    await newDrawStandsBlank(w, "the desk's Clear");
  });

  it("45. desk result from a page drawn before, Ann won 3&2: refused (1-j), no result on Cat v Ann, and the desk writes no phone line", async () => {
    const w = await redrawn();
    const res = await answered(() => deskResultSeen(w.oldId, "A", "3&2", null, [NONE], [w.ids.ann, w.ids.bea]));
    toldDrawnAgain(res, "the desk's result", SAID23.deskResult);
    expect((await w.now()).scoreStatus).not.toBe("confirmed");
    expect((await recentLines(w)).filter((l) => PHONE_SENT.test(l)), "the desk is the club: no 'phone sent' line").toEqual([]);
  });

  it("13/45. the round code's stamped result, Ann won 3&2: refused as this phone's result (Golf 3a); the club's line keeps the margin (1-h) and names no phone", async () => {
    const w = await redrawn();
    play = { eventId: w.eventId, stageId: w.finalId, playerId: w.ids.ann, playerName: `${TAG} ann`, roundLabel: "Final" };
    const res = await answered(() => playResultSeen(w.oldId, "A", "3&2", { readHoles: NONE, seen: [w.ids.ann, w.ids.bea] }));
    toldDrawnAgain(res, "the round code's result", SAID.resultAtTheCode);
    expect((await w.now()).scoreStatus).not.toBe("confirmed");
    const lines = (await recentLines(w)).filter((l) => PHONE_SENT.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(sentAtTheCode(`a result, ${called("ann")} won 3&2,`, "It was"));
  });

  it("45. a margin the result form takes with more spaces, 3  &  2, is on the club's line: the phone is told to forget it", async () => {
    const w = await redrawn();
    asPlayer("ann");
    const res = await answered(() => resultSeen(w.oldId, "A", "3  &  2", null, [NONE], [w.ids.ann, w.ids.bea]));
    expect(res.ok).toBe(false);
    expect(sendFate(res), "CONTROL: the phone forgets this result, so the club's line is the only record of it").toBe("forgotten");
    const lines = (await recentLines(w)).filter((l) => ANNS_PHONE_SENT.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0], "the margin was left out, and the phone told to forget it").toMatch(sentFor("ann", `a result, ${called("ann")} won 3 & 2,`, "It was"));
  });

  it("45. a margin no door takes is refused in the door's own words: none of what was typed is on the club's record, and nothing is forgotten", async () => {
    const w = await redrawn();
    asPlayer("ann");
    const res = await answered(() => resultSeen(w.oldId, "A", "zz ring the club", null, [NONE], [w.ids.ann, w.ids.bea]));
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/isn't a margin/);
    expect(sendFate(res), "told to forget a result whose margin the club has not got").toBe("again");
    await newDrawStandsBlank(w, "a result with no margin");
    const lines = await recentLines(w);
    expect(lines.filter((l) => PHONE_SENT.test(l) || /zz ring the club/i.test(l)), "what somebody typed is on the club's record").toEqual([]);
  });

  /**
   * 13, /entry (ruled 23 Dec, section 5): staff keep a match there through My match's own two doors, and are answered by
   * MEMBERSHIP like a player. In it now, or in a known earlier pair: Q1's words and the club's one line. In neither: the desk's
   * words, and no line, because the desk is the club. All staff below, on the page drawn as Ann v Bea.
   */
  const asStaffWhoPlays = (who: keyof typeof CARDS) => void Object.assign(session, { email: at(who), role: "admin", viewRole: "admin", name: `${TAG} ${who}` });
  const ENTRY: { row: string; staff: () => void; by: keyof typeof CARDS | null; tap: RegExp; result: RegExp }[] = [
    { row: "Ann, who is staff and in the final now", staff: () => asStaffWhoPlays("ann"), by: "ann", tap: SAID.annHole, result: SAID.annResult },
    {
      row: "Bea, who is staff and was in the final before", staff: () => asStaffWhoPlays("bea"), by: "bea", tap: SAID.bea,
      result: drawnAgain("This final was drawn again and you are no longer in it", `Your result, ${called("ann")} won 3&2, was not saved, and the club has been told\\.`),
    },
    { row: "Dan, who is staff, a player, and never in the final", staff: () => asStaffWhoPlays("dan"), by: null, tap: SAID.desk, result: SAID23.deskResult },
    { row: "the secretary, who does not play", staff: asStaff, by: null, tap: SAID.desk, result: SAID23.deskResult },
  ];
  it.each(ENTRY)("13, /entry: $row: refused in the words for them, a tap and a result, Cat v Ann untouched, and the club's lines only for a side of it", async ({ staff, by, tap, result }) => {
    const w = await redrawn();
    const pair = [w.ids.ann, w.ids.bea];
    staff();
    toldDrawnAgain(await answered(() => tapsSeen(w.oldId, won("A"), NONE, pair)), "the tap from /entry", tap);
    toldDrawnAgain(await answered(() => resultSeen(w.oldId, "A", "3&2", null, [NONE], pair)), "the result from /entry", result);
    await newDrawStandsBlank(w, "a press from /entry");
    expect((await w.now()).scoreStatus, "the 3&2 was stored on Cat v Ann").not.toBe("confirmed");
    const lines = (await recentLines(w)).filter((l) => PHONE_SENT.test(l));
    if (by === null) return void expect(lines, "the desk is the club: no 'phone sent' line").toEqual([]);
    expect(lines, "one line for each refused press").toHaveLength(2);
    expect(lines[0], "the tap's line is not the ruled one").toMatch(sentFor(by, `hole 1 won by ${called("ann")}`, "It was"));
    expect(lines[1], "the result's line is not the ruled one").toMatch(sentFor(by, `a result, ${called("ann")} won 3&2,`, "It was"));
  });

  it("45. /me/match, a HALVED result: phone 'Your result, match halved, was not saved'; club 'sent a result, match halved, for ...' (1-h)", async () => {
    const w = await redrawn();
    asPlayer("ann");
    const res = await answered(() => resultSeen(w.oldId, "H", "", null, [NONE], [w.ids.ann, w.ids.bea]));
    toldDrawnAgain(res, "Ann's halved result", SAID23.halved);
    const lines = (await recentLines(w)).filter((l) => ANNS_PHONE_SENT.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(sentFor("ann", "a result, match halved,", "It was"));
  });

  it.each([
    { bad: "one id", seen: (w: Final) => [w.ids.ann] },
    { bad: "the same id twice", seen: (w: Final) => [w.ids.ann, w.ids.ann] },
    { bad: "three ids", seen: (w: Final) => [w.ids.ann, w.ids.bea, w.ids.cat] },
    { bad: "a number", seen: () => 7 },
    { bad: "65 characters", seen: (w: Final) => ["z".repeat(65), w.ids.bea] },
  ])("14/46. cleanSeen 'bad' ($bad) at each match door, on a final NEVER drawn again: refused in 7-b's match words, nothing written, never read as none", async ({ seen }) => {
    const w = await final(false);
    const bad = seen(w) as unknown as string[];
    asPlayer("ann");
    const presses: [string, () => Promise<Answer>][] = [
      ["/me/match tap", () => tapsSeen(w.oldId, won("A"), NONE, bad)],
      ["/me/match result", () => resultSeen(w.oldId, "A", "3&2", null, [NONE], bad)],
      ["/me/match card", () => cardSeen(w.oldId, strokes(5), undefined, bad)],
    ];
    for (const [door, press] of presses) {
      const res = await answered(press);
      refusedInWords(res, door);
      expect(res.error, `${door}: a pair the door cannot read is the out-of-date sentence (1-m), never "Couldn't save: reload this page."`).toMatch(OUT_OF_DATE);
    }
    play = { eventId: w.eventId, stageId: w.finalId, playerId: w.ids.ann, playerName: `${TAG} ann`, roundLabel: "Final" };
    const viaCode = await answered(() => playSeen(w.oldId, won("A"), { readHoles: NONE, seen: bad }));
    expect(viaCode.error, "the round code: the out-of-date sentence (1-m)").toMatch(OUT_OF_DATE);
    play = null;
    asStaff();
    const desk = await answered(() => deskSeen(w.oldId, won("A"), [NONE], undefined, bad));
    expect(desk.error, "Score entry: the out-of-date sentence (1-m)").toMatch(OUT_OF_DATE);
    const m = await w.now();
    expect(m.tapped, "a 'bad' pair was read as none, and the save was taken").toEqual(NONE);
    expect(m.scoreStatus).not.toBe("confirmed");
    expect((await recentLines(w)).filter((l) => PHONE_SENT.test(l)), "a 'bad' pair writes no line (46)").toEqual([]);
  });

  /**
   * Draw again is never offered for the same two in the other order (`drawnMatch`), so a match comes to hold them the other
   * way round only by way of another pair: Ann v Bea, Cat v Ann, Bea v Ann. The same back again, to Ann v Bea.
   */
  it("15. slots swapped only (Ann v Bea, by way of Cat v Ann, now Bea v Ann): a save stamped [Ann, Bea] is refused; drawn back to Ann v Bea, the stamped copy is TAKEN and one with no pair refused", async () => {
    const w = await final(true);
    const nowGives = async (cards: { bea?: string; cat?: string }, what: string) => {
      asStaff();
      expect(await setRoundClosed(w.r1, false)).toMatchObject({ ok: true });
      if (cards.bea) await w.put("bea", cards.bea);
      if (cards.cat) await w.put("cat", cards.cat);
      expect(await setRoundClosed(w.r1, true, true)).toMatchObject({ ok: true });
      expect(await w.drawAgain(), `CONTROL: ${what}`).toEqual({ ok: true });
    };
    expect(await w.drawAgain(), "CONTROL: Cat 71, Ann 72: the rule gives Cat v Ann").toEqual({ ok: true });
    await nowGives({ cat: CARDS.cat, bea: BEA_71 }, "Bea 71, Ann 72, Cat 73: the rule gives Bea v Ann");
    const swapped = await w.now();
    expect([swapped.playerAId, swapped.playerBId], "CONTROL: the first pair, the other way round").toEqual([w.ids.bea, w.ids.ann]);
    asPlayer("ann");
    const res = await answered(() => tapsSeen(w.oldId, won("A"), NONE, [w.ids.ann, w.ids.bea]));
    refusedInWords(res, "Ann's tap stamped Ann v Bea, on Bea v Ann");
    expect((await w.now()).tapped, "Ann's 'A' is on Bea v Ann as BEA's hole").toEqual(NONE);
    await nowGives({ bea: CARDS.bea, cat: CAT_71 }, "Cat 71, Ann 72, Bea 73: the rule gives Cat v Ann");
    await nowGives({ cat: CARDS.cat }, "Ann 72, Bea and Cat 73, Bea by the last nine: drawn back to Ann v Bea");
    const back = await w.now();
    expect([back.playerAId, back.playerBId]).toEqual([w.ids.ann, w.ids.bea]);
    asPlayer("ann");
    const none = await answered(() => keepMyMatchHoles(back.id, won("A"), NONE));
    expect(none.ok, "a save with no pair on a match drawn again (four times) was taken: drawnFrom is not empty").toBe(false);
    expect((await w.now()).tapped).toEqual(NONE);
    expect(await answered(() => tapsSeen(back.id, won("A"), NONE, [w.ids.ann, w.ids.bea])), "a copy WITH the pair the match holds now is taken").toMatchObject({ ok: true });
    expect((await w.now()).tapped).toEqual(won("A"));
  });

  const PAIRLESS_RACES: { row: string; arm: Fires; tapFirst: boolean }[] = [
    { row: "16 (R1, no pair): Draw again lands between Ann's read and her write", arm: (model, op, args) => model === "Match" && (op === "update" || op === "updateMany") && writes(dataOf(args), "holes"), tapFirst: true },
    { row: "16 (R2, no pair): Ann's tap arrives while the redraw holds the match", arm: (model, op, args) => model === "Match" && (op === "update" || op === "updateMany") && writes(dataOf(args), "playerAId"), tapFirst: false },
  ];
  it.each(PAIRLESS_RACES)("$row, on a final never drawn again before: one truth", async ({ arm, tapFirst }) => {
    const w = await final(true);
    const pairless = () => answered(() => keepMyMatchHoles(w.oldId, won("A"), NONE));
    const other: { r?: Racer<Answer> } = {};
    raced.arms.push({
      when: arm,
      run: async () => {
        if (tapFirst) asStaff();
        else asPlayer("ann");
        other.r = start(tapFirst ? w.drawAgain : pairless);
        await letItRun(other.r, tapFirst ? "Draw again" : "Ann's tap");
        if (tapFirst) asPlayer("ann");
        else asStaff();
      },
    });
    if (tapFirst) asPlayer("ann");
    else asStaff();
    const mine = await (tapFirst ? pairless() : w.drawAgain());
    expect(raced.ran, "the race never reached its write: this step did not run").toBe(1);
    const theirs = await other.r!.done;
    const [tap, press] = tapFirst ? [mine, theirs] : [theirs, mine];
    await oneTruth(w, tap, press, SAID.noPair);
  });

  it("17. a BACKFILLED match (drawn again before this shipped): Ann (in it now) sending no pair is told 1-k; the line names no old side", async () => {
    const w = await redrawn();
    await backfill((await w.now()).id);
    asPlayer("ann");
    const res = await answered(() => keepMyMatchHoles(w.oldId, won("A"), NONE));
    toldDrawnAgain(res, "Ann, sides unknown", SAID.noPair);
    expect(res.error).not.toMatch(NAMES_NO_RESULT);
    await newDrawStandsBlank(w, "Ann's pair-less hole 1");
    const lines = (await recentLines(w)).filter((l) => ANNS_PHONE_SENT.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(sentNoPair("ann"));
    expect(lines[0], "a name nobody sent (side A, the pair drawn before, Bea)").not.toMatch(new RegExp(`side [AB]\\b|pair drawn before|${called("bea")}`, "i"));
  });

  it("17. the same backfilled match, Bea (not in it now) sending no pair: 1-l, no 'club has been told', NO line, never the 'own match' sentence", async () => {
    const w = await redrawn();
    await backfill((await w.now()).id);
    asPlayer("bea");
    const res = await answered(() => keepMyMatchHoles(w.oldId, won("A"), NONE));
    refusedInWords(res, "Bea, sides unknown");
    expect(res.error, "1-l: Bea may have been in it, so not 'You can only enter scores for your own match'").toMatch(SAID23.notInIt);
    expect(res.error, "no line is written, so the club has NOT been told (1-l)").not.toMatch(/club has been told/i);
    // Golf, 23 Dec, item 6: the build stops the retry, KEEPS the copy and shows "Not saved". The mark is the Principal
    // Engineer's (Retry stop, section 1): `stopped: "kept"`, RETURNED, read by ONE `sendFate`. The phone's side is the
    // component file's 1-l row; this row holds the door to the mark, so a door that never sets it fails here too.
    expect((res as Record<string, unknown>).forGood, "1-l's copy stays on the phone (item 6): an answer that makes the phone forget it is wrong").not.toBe(true);
    expect(sendFate(res), "1-l answered without the mark (`stoppedKept`): the phone sends it again every 15 s for ever").toBe("kept");
    expect((await recentLines(w)).filter((l) => PHONE_SENT.test(l))).toEqual([]);
  });

  it("17 (Golf, 23 Dec, item 4). Bea, in a KNOWN previous side, sending no pair: 'and you are no longer in it', the hole number only, the club told", async () => {
    const w = await redrawn();
    asPlayer("bea");
    const res = await answered(() => keepMyMatchHoles(w.oldId, won("A"), NONE));
    toldDrawnAgain(res, "Bea's pair-less tap", drawnAgain("This final was drawn again and you are no longer in it", "Hole 1 was not saved, and the club has been told\\."));
    expect(res.error, "no pair came: no winner named").not.toMatch(NAMES_NO_RESULT);
    expect((await recentLines(w)).filter((l) => sentNoPair("bea").test(l)), "the club's line for Bea's pair-less send (1-k)").toHaveLength(1);
  });

  it("17. CONTROL: a match never drawn again, a player not in it (Cat on Ann v Bea): today's 'own match' sentence", async () => {
    const w = await final(false);
    asPlayer("cat");
    const res = await answered(() => keepMyMatchHoles(w.oldId, won("A"), NONE));
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(OWN_MATCH);
  });

  it("18. the same refused press five times: ONE line. A different press: a second line", async () => {
    const w = await redrawn();
    asPlayer("ann");
    for (let i = 0; i < 5; i += 1) await answered(() => tapsSeen(w.oldId, won("A"), NONE, [w.ids.ann, w.ids.bea]));
    expect((await recentLines(w)).filter((l) => ANNS_PHONE_SENT.test(l)), "a phone retrying one refused press writes one line, not five").toHaveLength(1);
    await answered(() => tapsSeen(w.oldId, won(null, "H"), NONE, [w.ids.ann, w.ids.bea]));
    expect((await recentLines(w)).filter((l) => ANNS_PHONE_SENT.test(l)), "a DIFFERENT refused press is its own line").toHaveLength(2);
  });

  it("19. the club's line cannot be written: the action THROWS (the phone retries), nothing says 'the club has been told', no forGood", async () => {
    const w = await redrawn();
    raced.arms.push({
      when: (model, op, args) => model === "AuditLog" && ["create", "createMany"].includes(op) && PHONE_SENT.test(JSON.stringify(dataOf(args) ?? "")),
      run: async () => {
        throw new Error(`${TAG}: the line could not be written`);
      },
    });
    asPlayer("ann");
    let answer: unknown = null;
    let thrown = false;
    try {
      answer = await tapsSeen(w.oldId, won("A"), NONE, [w.ids.ann, w.ids.bea]);
    } catch {
      thrown = true;
    }
    expect(raced.ran, "no line was ever attempted for the refused press").toBe(1);
    expect(thrown, `the action answered (${JSON.stringify(answer)}) though its line was never written: "the club has been told" would be false`).toBe(true);
    await newDrawStandsBlank(w, "Ann's hole 1");
  });

  it("20/49. dismissOldPairNotice (Got it): staff only; the notice goes from the final's place, its lines STAY in Recent changes; a later refused press shows again", async () => {
    const w = await redrawn();
    asPlayer("ann");
    await answered(() => tapsSeen(w.oldId, won("A"), NONE, [w.ids.ann, w.ids.bea]));
    const byAnn = await dismissOldPairNotice(w.finalId);
    expect(byAnn.ok, "a player dismissed the club's notice").toBe(false);
    asStaff();
    expect((await finalsPlaceSays23(w)).some((t) => NOTICE.test(t)), "CONTROL: the notice is on the final's place").toBe(true);
    expect(await dismissOldPairNotice(w.finalId)).toMatchObject({ ok: true });
    expect((await finalsPlaceSays23(w)).some((t) => ANNS_PHONE_SENT.test(t)), "Got it was pressed, and the notice is still on the final's place").toBe(false);
    expect((await recentLines(w)).filter((l) => NOTICE.test(l)), "Got it took the line out of Recent changes (3-d: the lines stay)").toHaveLength(1);
    asPlayer("ann");
    await answered(() => tapsSeen(w.oldId, won(null, "H"), NONE, [w.ids.ann, w.ids.bea]));
    asStaff();
    const place = await finalsPlaceSays23(w);
    expect(place.some((t) => ANNS_PHONE_SENT.test(t) && /hole 2 halved/i.test(t)), "a refused press after Got it is not shown").toBe(true);
    expect(place.some((t) => NOTICE.test(t)), "the dismissed line came back").toBe(false);
  });

  it("38. 1-k, the CURRENT pair on an old page (7-e): Cat sends hole 1 with no pair: refused, the hole number only, ONE line asking which match that phone was scoring", async () => {
    const w = await redrawn();
    asPlayer("cat");
    const res = await answered(() => keepMyMatchHoles(w.oldId, won("A"), NONE));
    toldDrawnAgain(res, "Cat's old page", SAID.noPair);
    expect(res.error, "Cat is in the final now: nobody may tell him his hole was for another pair").not.toMatch(NAMES_NO_RESULT);
    await newDrawStandsBlank(w, "Cat's pair-less hole 1");
    const lines = (await recentLines(w)).filter((l) => PHONE_SENT.test(l));
    expect(lines, "ONE line for Cat's refused send").toHaveLength(1);
    expect(lines[0]).toMatch(sentNoPair("cat"));
  });

  it("39. 1-k with a pair KNOWN to the club (drawnFrom holds Ann v Bea): a pair-less save's line still does not say it was for Ann v Bea", async () => {
    const w = await redrawn();
    expect(await drawnFromOf((await w.now()).id), "CONTROL: the redraw recorded the sides it was drawn with before").toContain(w.ids.bea);
    asPlayer("ann");
    const res = await answered(() => keepMyMatchHoles(w.oldId, won("A"), NONE));
    const lines = (await recentLines(w)).filter((l) => ANNS_PHONE_SENT.test(l));
    expect(lines).toHaveLength(1);
    expect([res.error ?? "", ...lines].join(" "), "the pair was read from drawnFrom: the phone never said it").not.toMatch(new RegExp(called("bea"), "i"));
  });

  it("41. 1-b: two refused sends: two lines; the tail ONCE on the draw's place, under the last; no Recent changes line holds it", async () => {
    const w = await redrawn();
    asPlayer("ann");
    await answered(() => tapsSeen(w.oldId, won("A"), NONE, [w.ids.ann, w.ids.bea]));
    await answered(() => tapsSeen(w.oldId, won(null, "H"), NONE, [w.ids.ann, w.ids.bea]));
    asStaff();
    const lines = await recentLines(w);
    expect(lines.filter((l) => ANNS_PHONE_SENT.test(l))).toHaveLength(2);
    expect(lines.filter((l) => ANY_DECIDE.test(l))).toEqual([]);
    const place = await finalsPlaceSays23(w);
    const said = place.map((t, i) => ({ t, i }));
    const sent = said.filter(({ t }) => ANNS_PHONE_SENT.test(t));
    const tails = said.filter(({ t }) => DECIDE.test(t));
    expect(sent.length, "the place does not hold both lines").toBeGreaterThanOrEqual(2);
    expect(tails, "the tail is said ONCE, not once per line").toHaveLength(1);
    expect(tails[0].i, "the tail is said under the LAST line").toBeGreaterThan(Math.max(...sent.map((s) => s.i)));
  });

  it("38/57. sweep: every refusal and line a pair-less send can leave in this file's cases: never 'side A', never 'pair drawn before'", async () => {
    const w = await redrawn();
    const said: string[] = [];
    for (const who of ["ann", "bea", "cat"] as const) {
      asPlayer(who);
      said.push((await answered(() => keepMyMatchHoles(w.oldId, won("A", "H", "B"), NONE))).error ?? "");
    }
    asStaff();
    said.push(...(await recentLines(w)), ...(await finalsPlaceSays23(w)));
    expect(said.filter((s) => /side [AB]\b|pair drawn before/i.test(s)), "a sentence claims whose holes they were").toEqual([]);
  });

  /** Golf, 23 Dec, "Five assumptions", items 1 and 3: 1-k for a result sent with no pair. The margin is kept; nobody is named. */
  const resultPairless = keepMyMatchResult as unknown as (matchId: string, w: "A" | "B" | "H", margin: string, nines: null, from: Won[][]) => Promise<Answer>;
  const annsPairlessLine = (what: string, it: "it was" | "they were") =>
    new RegExp(
      `^${called("ann")}['’]s phone sent ${what}, from a page opened before the final was drawn again as ${called("cat")} v ${called("ann")}\\. The phone did not say which pair ${it} for\\. ${it} not saved\\. Ask ${called("ann")} which match that phone was scoring\\.$`,
      "i",
    );
  it.each([
    { row: "won 3&2", w: "A" as const, margin: "3&2", what: "a result, the first-named player on its card won 3&2" },
    { row: "halved", w: "H" as const, margin: "", what: "a result, match halved" },
  ])("1-k (Golf, item 3), a RESULT with no pair, $row: 'Your result was not saved', nobody named, the club's line keeps the margin", async ({ w: winner, margin, what }) => {
    const w = await redrawn();
    asPlayer("ann");
    const res = await answered(() => resultPairless(w.oldId, winner, margin, null, [NONE]));
    toldDrawnAgain(res, "Ann's pair-less result", drawnAgain("This final was drawn again", "Your result was not saved, and the club has been told\\."));
    await newDrawStandsBlank(w, "Ann's pair-less result");
    const lines = (await recentLines(w)).filter((l) => ANNS_PHONE_SENT.test(l));
    expect(lines, "ONE line for the refused result").toHaveLength(1);
    expect(lines[0], "not 1-k's club line for a result").toMatch(annsPairlessLine(what, "it was"));
  });

  it("1-k (Golf, item 3), Ann's OWN stroke card with no pair from /me/match: refused by hole number; the club's line names her own card, each stroke", async () => {
    const w = await redrawn("cards");
    asPlayer("ann");
    const res = await answered(() => keepMyMatchCard(w.oldId, strokes(5, 4), undefined));
    // One answer for every pair-less refusal (Principal Engineer, 23 Dec, the ruling on PR 2's questions, section 3).
    toldDrawnAgain(res, "Ann's pair-less card", drawnAgain("This final was drawn again", "Holes 1 and 2 were not saved, and the club has been told\\."));
    expect(res.error, "no pair came, yet the phone's sentence says whose scores they were").not.toMatch(/Your scores/i);
    expect((await cardsOf((await w.now()).id)).filter((c) => !blankCard(c.strokes)), "Ann's strokes are on Cat v Ann").toEqual([]);
    const lines = (await recentLines(w)).filter((l) => ANNS_PHONE_SENT.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0], "the session says whose card it is even when no pair came").toMatch(annsPairlessLine(`${called("ann")}['’]s scores, hole 1: 5, hole 2: 4`, "they were"));
  });

  /**
   * THE ROUND CODE'S STROKE CARD WITH NO PAIR (Principal Engineer, 23 Dec, the ruling on PR 2's questions, sections 2 and 3).
   * The door is never told a slot, and today's slots are not the card's, so the only name a club line takes is the
   * session's own player: Ann's own ball is hers; another ball is "another player's card", whoever the request names.
   */
  const pairlessCard = savePlayMatchCard as unknown as (matchId: string, strokes: Cell[], opts: { playerId?: string }) => Promise<Answer>;
  const OWN_BALL: { row: string; cells: Cell[]; opts: (w: Final) => { playerId?: string }; told: string; what: string; it: "it was" | "they were" }[] = [
    { row: "no player named, two holes", cells: [5, 4], opts: () => ({}), told: "Holes 1 and 2 were not saved", what: "hole 1: 5, hole 2: 4", it: "they were" },
    { row: "Ann named, one hole", cells: [5], opts: (w) => ({ playerId: w.ids.ann }), told: "Hole 1 was not saved", what: "hole 1: 5", it: "it was" },
  ];
  it.each(OWN_BALL)("1-k, the round code, Ann's OWN card with no pair ($row): refused by hole number; the club's line names her own card, each stroke", async ({ cells, opts, told, what, it: ends }) => {
    const w = await redrawn("cards");
    annAtTheCode(w);
    const res = await answered(() => pairlessCard(w.oldId, strokes(...cells), opts(w)));
    toldDrawnAgain(res, "the round code's pair-less card", drawnAgain("This final was drawn again", `${told}, and the club has been told\\.`));
    expect(res.error, "no pair came, yet the phone's sentence says whose scores they were").not.toMatch(/['’]s score|Your score/i);
    expect((await cardsOf((await w.now()).id)).filter((c) => !blankCard(c.strokes)), "Ann's strokes are on Cat v Ann").toEqual([]);
    const lines = (await recentLines(w)).filter((l) => PHONE_SENT.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0], "the session says whose card it is even when no pair came").toMatch(annsPairlessLine(`${called("ann")}['’]s scores, ${what}`, ends));
  });

  it("1-k, the round code, ANOTHER ball with no pair (Ann's phone, Bea's card): the club's line says 'another player's card' and names Bea nowhere", async () => {
    const w = await redrawn("cards");
    annAtTheCode(w);
    const res = await answered(() => pairlessCard(w.oldId, strokes(5, 4), { playerId: w.ids.bea }));
    toldDrawnAgain(res, "another ball, no pair", drawnAgain("This final was drawn again", "Holes 1 and 2 were not saved, and the club has been told\\."));
    expect((await cardsOf((await w.now()).id)).filter((c) => !blankCard(c.strokes)), "the strokes are on Cat v Ann").toEqual([]);
    const lines = (await recentLines(w)).filter((l) => PHONE_SENT.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0], "the line does not name the session's player only, and the match as it is now").toMatch(annsPairlessLine("scores for another player['’]s card, hole 1: 5, hole 2: 4", "they were"));
    expect([res.error ?? "", ...lines].join(" "), "no pair came to check the name against, and Bea is named").not.toMatch(new RegExp(called("bea"), "i"));
  });

  /**
   * A TAPPED CARD WITH NO PAIR, FROM A PHONE NOBODY NAMED (Golf, 23 Dec night, 5.3a). It opened as Ann because she is the first
   * player of the match, so nobody can be sent to ask her: the club's line says so, and asks the players of the final.
   */
  const nobodysPairless = (what: string) =>
    new RegExp(
      `^A phone at the round code sent ${what}, from a page opened before the final was drawn again as ${called("cat")} v ${called("ann")}\\. The phone did not say which pair it was for\\. It was not saved\\. Nobody is named on that phone, so ask the players in this final\\.$`,
      "i",
    );
  const NO_PAIR_AT_THE_CODE: { row: string; press: (w: Final) => Promise<Answer>; told: string; what: string }[] = [
    {
      row: "a tapped hole", told: "Hole 1 was not saved, and the club has been told\\.$", what: "hole 1 won by the first-named player on its card",
      press: (w) => savePlayMatchHoles(w.oldId, won("A"), { readHoles: NONE, madeIn: `${w.eventId}|${w.finalId}` }) as Promise<Answer>,
    },
    {
      row: "a result", told: "This phone['’]s result was not saved, and the club has been told\\.$", what: "a result, the first-named player on its card won 3&2",
      press: (w) => savePlayMatchResult(w.oldId, "A", "3&2", { readHoles: NONE, madeIn: `${w.eventId}|${w.finalId}` }) as Promise<Answer>,
    },
  ];
  it.each(NO_PAIR_AT_THE_CODE)("5.3a. the round code, $row with no pair: said of the phone and never 'your'; the club's ONE line names nobody and asks the players in the final (RED before the unsent-score change)", async ({ press, told, what }) => {
    const w = await redrawn();
    annAtTheCode(w);
    const res = await answered(() => press(w));
    toldDrawnAgain(res, "a phone nobody named", drawnAgain("^This final was drawn again", told));
    expect(sendFate(res), "the club holds it, and the phone was not told so").toBe("forgotten");
    await newDrawStandsBlank(w, "the pair-less press");
    const lines = (await recentLines(w)).filter((l) => PHONE_SENT.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0], "the committee is sent to ask a player who may never have held that phone").toMatch(nobodysPairless(what));
  });

  /**
   * P5. By hand: this match has been Ann v Bea, and is Cat v Ann. Those two pairs are the only ones a page of it can have
   * shown. Any other pair is one no page showed, so it is a pair the door cannot read (1-m), and 1-m writes no line.
   */
  describe("P5. a refused save records the pair the club can place (RED on main)", () => {
    /** A player of another club's event. */
    async function playerElsewhere(): Promise<string> {
      n += 1;
      const org = await watch.organization.create({ data: { name: `${TAG} ${n} other club`, kind: "club" } });
      const event = await watch.event.create({
        data: {
          organizationId: org.id, name: `${TAG} ${n} other`, status: "live", launchedAt: new Date(), dates: "", course: `${TAG} course`, city: "",
          address: "", regDeadline: "", shareToken: `${TAG}-${process.pid}-${n}-${Date.now()}`,
        },
      });
      return (await watch.player.create({ data: { eventId: event.id, name: `${TAG} eve`, email: at("eve"), seed: 1, handicap: 10, status: "confirmed" } })).id;
    }
    /** Every player door, with this pair: refused in 1-m's words, nothing on the match, and no line. */
    async function notPlaced(w: Final, keptBy: "holes" | "cards", pair: string[]): Promise<void> {
      const presses: { door: string; via: "me" | "code"; press: () => Promise<Answer> }[] =
        keptBy === "cards"
          ? [
              { door: "/me/match card", via: "me", press: () => cardSeen(w.oldId, strokes(5), undefined, pair) },
              { door: "the round code's card", via: "code", press: () => playCardSeen(w.oldId, strokes(5), { seen: pair }) },
            ]
          : [
              { door: "/me/match tap", via: "me", press: () => tapsSeen(w.oldId, won("A"), NONE, pair) },
              { door: "/me/match result", via: "me", press: () => resultSeen(w.oldId, "A", "3&2", null, [NONE], pair) },
              { door: "the round code's tap", via: "code", press: () => playSeen(w.oldId, won("A"), { readHoles: NONE, seen: pair }) },
              { door: "the round code's result", via: "code", press: () => playResultSeen(w.oldId, "A", "3&2", { readHoles: NONE, seen: pair }) },
            ];
      for (const { door, via, press } of presses) {
        play = null;
        if (via === "me") asPlayer("ann");
        else annAtTheCode(w);
        const res = await answered(press);
        expect(res.ok, `${door}: TAKEN with a pair this match never had`).toBe(false);
        expect(res.error, `${door}: a pair the club cannot place is not answered in 1-m's words`).toMatch(OUT_OF_DATE);
        expect((await recentLines(w)).filter((l) => PHONE_SENT.test(l)), `${door}: a line was written for a pair the club cannot place`).toEqual([]);
      }
      play = null;
      const m = await w.now();
      expect([m.tapped, m.scoreStatus === "confirmed"], "the press was written on Cat v Ann").toEqual([NONE, false]);
      expect((await cardsOf(m.id)).filter((c) => !blankCard(c.strokes))).toEqual([]);
    }
    const NEVER_DRAWN: { row: string; pair: (w: Final) => string[] }[] = [
      { row: "a player of this event who was never a side of this match (Ann v Dan)", pair: (w) => [w.ids.ann, w.ids.dan] },
      { row: "two who were each a side of it, never against each other (Cat v Bea)", pair: (w) => [w.ids.cat, w.ids.bea] },
    ];
    describe.each(["holes", "cards"] as const)("a final kept by %s", (keptBy) => {
      it("a pair holding a player of another event: 1-m's sentence, no line", async () => {
        const eve = await playerElsewhere();
        const w = await redrawn(keptBy);
        await notPlaced(w, keptBy, [w.ids.ann, eve]);
      });
      it.each(NEVER_DRAWN)("$row, every earlier pair known: 1-m's sentence, no line", async ({ pair }) => {
        const w = await redrawn(keptBy);
        await notPlaced(w, keptBy, pair(w));
      });
    });

    it("drawn again before this shipped (its earlier pair not known): a player of another event is still 1-m, and Ann v Bea is still told and recorded", async () => {
      const eve = await playerElsewhere();
      const w = await redrawn();
      await backfill((await w.now()).id);
      await notPlaced(w, "holes", [w.ids.ann, eve]);
      asPlayer("ann");
      toldDrawnAgain(await answered(() => tapsSeen(w.oldId, won("A"), NONE, [w.ids.ann, w.ids.bea])), "Ann's tap, the earlier pair not known", SAID.annHole);
      expect((await recentLines(w)).filter((l) => NOTICE.test(l)), "CONTROL: a true pair's line is written").toHaveLength(1);
    });

    it("the earlier pair itself is placed: Ann v Bea is told in Q1's words, with its ONE line (so the rows above are not a door that refuses every pair)", async () => {
      const w = await redrawn();
      asPlayer("ann");
      toldDrawnAgain(await answered(() => tapsSeen(w.oldId, won("A"), NONE, [w.ids.ann, w.ids.bea])), "Ann's tap for Ann v Bea", SAID.annHole);
      expect((await recentLines(w)).filter((l) => NOTICE.test(l))).toHaveLength(1);
    });
  });

  /**
   * F2 (the code review, 23 Dec): A PLAYER OF THE EARLIER PAIR WHOSE ENTRY WAS DELETED SINCE. By hand: the final was Ann v Bea
   * and is Cat v Ann; Bea's entry is then deleted. Ann's phone still holds a hole for Ann v Bea. The match's own record says it
   * was Ann v Bea once, so the copy is a true one: it is answered in Q1's words with the mark that lets the phone forget it
   * (`forGood`), and the club has its one line. Bea has no name left to give, so she is "a player". Told "out of date"
   * instead, with no mark, the phone sends it again for ever and its card never opens.
   */
  describe("F2. the earlier pair's player has been deleted since", () => {
    const withoutBea = async (keptBy: "holes" | "cards" = "holes") => {
      const w = await redrawn(keptBy);
      await watch.player.delete({ where: { id: w.ids.bea } });
      const m = await w.now();
      expect([m.playerAId, m.playerBId], "CONTROL: the match is Cat v Ann, whoever has gone").toEqual([w.ids.cat, w.ids.ann]);
      expect(await drawnFromOf(m.id), "CONTROL: the match's own record still holds the earlier pair").toContain(w.ids.bea);
      return w;
    };
    const HELD: { door: string; keptBy: "holes" | "cards"; press: (w: Final) => Promise<Answer>; told: string; what: string; ends: "It was" | "They were"; unnamed?: true }[] = [
      {
        door: "/me/match, hole 1 won by Ann", keptBy: "holes", told: quoted(`hole 1 won by ${called("ann")}`), what: `hole 1 won by ${called("ann")}`, ends: "It was",
        press: (w) => tapsSeen(w.oldId, won("A"), NONE, [w.ids.ann, w.ids.bea]),
      },
      {
        door: "the round code, hole 1 won by Bea", keptBy: "holes", told: quotedAtTheCode("hole 1 won by a player"), what: "hole 1 won by a player", ends: "It was", unnamed: true,
        press: (w) => playSeen(w.oldId, won("B"), { readHoles: NONE, seen: [w.ids.ann, w.ids.bea] }),
      },
      {
        door: "/me/match, Ann's own stroke card", keptBy: "cards", told: "Your scores for holes 1 and 2 were not saved, and the club has been told\\.",
        what: `${called("ann")}['’]s scores, hole 1: 5, hole 2: 4,`, ends: "They were", press: (w) => cardSeen(w.oldId, strokes(5, 4), undefined, [w.ids.ann, w.ids.bea]),
      },
    ];
    it.each(HELD)("$door: told once and for good, the club's ONE line says 'a player' for her, nothing on Cat v Ann", async ({ door, keptBy, press, told, what, ends, unnamed }) => {
      const w = await withoutBea(keptBy);
      // Ann's phone, whichever door she came in by: each press reads its own session.
      asPlayer("ann");
      annAtTheCode(w);
      const res = await answered(() => press(w));
      toldDrawnAgain(res, door, drawnAgain("^This final was drawn again", `${told}$`));
      expect(sendFate(res), `${door}: answered without the mark: the phone sends the copy again every 15 s for ever, and the card stays shut`).toBe("forgotten");
      await newDrawStandsBlank(w, door);
      expect((await cardsOf((await w.now()).id)).filter((c) => !blankCard(c.strokes)), `${door}: strokes for Ann v Bea are on Cat v Ann`).toEqual([]);
      const lines = (await recentLines(w)).filter((l) => PHONE_SENT.test(l));
      expect(lines, `${door}: the phone forgets its copy, so the club has ONE line for it`).toHaveLength(1);
      const was = `${called("ann")} v a player`;
      expect(lines[0], `${door}: not the club's line, with "a player" for the one who has gone`).toMatch(
        unnamed
          ? sentAtTheCode(what, ends, was)
          : new RegExp(`^${called("ann")}['’]s phone sent ${what} for ${was}, after the final was drawn again as ${called("cat")} v ${called("ann")}\\. ${ends} not saved\\.$`, "i"),
      );
    });

    it.each([
      { row: "Ann v Dan, both still entered", pair: (w: Final) => [w.ids.ann, w.ids.dan] },
      { row: "Cat v Bea, who has gone", pair: (w: Final) => [w.ids.cat, w.ids.bea] },
    ])("CONTROL: a pair the match never had ($row) is still the plain answer: out of date, no mark, no line", async ({ pair }) => {
      const w = await withoutBea();
      asPlayer("ann");
      const res = await answered(() => tapsSeen(w.oldId, won("A"), NONE, pair(w)));
      expect(res.ok, "TAKEN with a pair this match never had").toBe(false);
      expect(res.error, "a pair the match never had is answered as if it had been drawn").toMatch(OUT_OF_DATE);
      expect(sendFate(res), "the phone was told to forget a copy the club holds nothing of").toBe("again");
      expect((await recentLines(w)).filter((l) => PHONE_SENT.test(l)), "a line was written for a pair the match never had").toEqual([]);
      await newDrawStandsBlank(w, "a press for a pair the match never had");
    });
  });

  /**
   * THE GROUP'S SCORER, WHO IS IN NEITHER PAIR (the ruling, section 6; the code review, the builder's question 2). On a round kept
   * by one scorer per group, Dan walks with the final and keeps its card on his phone, and he was never a side of it. His copy
   * for Ann v Bea is as good as Ann's: told in Q1's words (it says nothing of who is in the match), and the club has his line.
   * Where nobody keeps for a group, whose phone it is was never proved (Golf, 23 Dec night, 5.1): a copy made at THIS round's code,
   * for a pair the match really had, is told to the club, with nobody named. Anything else from Dan's phone writes no line.
   */
  describe("the scorer who keeps the group's card and is in neither pair", () => {
    const dansPhone = async (keptBy: "holes" | "cards", keeping: "group" | "each") => {
      const w = await redrawn(keptBy);
      const teeSheet = JSON.stringify({ savedAt: new Date().toISOString(), startType: "tee", groups: [{ name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: [w.ids.cat, w.ids.ann, w.ids.dan] }] });
      await watch.stage.update({ where: { id: w.finalId }, data: { scoreKeeping: keeping, teeSheet, teeSheetPublished: true } });
      play = { eventId: w.eventId, stageId: w.finalId, playerId: w.ids.dan, playerName: `${TAG} dan`, roundLabel: "Final" };
      return w;
    };
    const HIS: { kept: "holes" | "cards"; press: (w: Final) => Promise<Answer>; told: string; what: string; ends: "It was" | "They were" }[] = [
      { kept: "holes", press: (w) => playSeen(w.oldId, won("A"), { readHoles: NONE, seen: [w.ids.ann, w.ids.bea] }), told: quoted(`hole 1 won by ${called("ann")}`), what: `hole 1 won by ${called("ann")}`, ends: "It was" },
      {
        kept: "cards", press: (w) => playCardSeen(w.oldId, strokes(5, 4), { seen: [w.ids.ann, w.ids.bea], playerId: w.ids.bea }),
        told: `${called("bea")}['’]s scores for holes 1 and 2 were not saved, and the club has been told\\.`, what: `${called("bea")}['’]s scores, hole 1: 5, hole 2: 4,`, ends: "They were",
      },
    ];
    it.each(HIS)("a final kept by $kept: Dan's copy for Ann v Bea is told in Q1's words and marked, and the club's ONE line names his phone", async ({ kept, press, told, what, ends }) => {
      const w = await dansPhone(kept, "group");
      const res = await answered(() => press(w));
      toldDrawnAgain(res, "the scorer's phone", drawnAgain("^This final was drawn again", `${told}$`));
      expect(sendFate(res), "the club holds every figure of it, and the phone was not told so").toBe("forgotten");
      await newDrawStandsBlank(w, "the scorer's copy");
      expect((await cardsOf((await w.now()).id)).filter((c) => !blankCard(c.strokes)), "strokes for Ann v Bea are on Cat v Ann").toEqual([]);
      const lines = (await recentLines(w)).filter((l) => PHONE_SENT.test(l));
      expect(lines, "the scorer's refused card is on no record").toHaveLength(1);
      expect(lines[0]).toMatch(sentFor("dan", what, ends));
      const today = [w.ids.cat, w.ids.ann];
      const now = () => (kept === "cards" ? playCardSeen(w.oldId, strokes(5, 4), { seen: today, playerId: w.ids.cat }) : playSeen(w.oldId, won("A"), { readHoles: NONE, seen: today }));
      expect(await answered(now), "CONTROL: Dan does keep this group's card: the same press for Cat v Ann is taken").toMatchObject({ ok: true });
    });

    /** The same phone where each player keeps his own, sending what it holds for this pair, made at this round's code. */
    const hisCopy = (w: Final, kept: "holes" | "cards", seen?: [string, string]) => {
      const says = { ...(seen ? { seen } : {}), madeIn: `${w.eventId}|${w.finalId}` };
      return answered(() => (kept === "holes" ? savePlayMatchHoles(w.oldId, won("A"), { readHoles: NONE, ...says }) : savePlayMatchCard(w.oldId, strokes(5, 4), { ...says, playerId: w.ids.bea })) as Promise<Answer>);
    };
    const noLine = async (w: Final, why: string) => expect((await recentLines(w)).filter((l) => PHONE_SENT.test(l)), why).toEqual([]);
    const NOBODY_SAVED = drawnAgain("^This final was drawn again", "Nothing was saved\\.$");

    it.each([
      { kept: "holes" as const, told: quotedAtTheCode(`hole 1 won by ${called("ann")}`), what: `hole 1 won by ${called("ann")}`, ends: "It was" as const },
      { kept: "cards" as const, told: HIS[1].told, what: HIS[1].what, ends: HIS[1].ends },
    ])("5.1. each keeps his own, a copy by $kept for the pair the final HAD: told, marked, and ONE club line that names no phone (RED before the unsent-score change)", async ({ kept, told, what, ends }) => {
      const w = await dansPhone(kept, "each");
      for (const time of ["first", "second"]) {
        const res = await hisCopy(w, kept, [w.ids.ann, w.ids.bea]);
        toldDrawnAgain(res, `the ${time} send`, drawnAgain("^This final was drawn again", `${told}$`));
        expect(sendFate(res), "the club holds every figure of it, and the phone was not told so").toBe("forgotten");
      }
      await newDrawStandsBlank(w, "a copy from Dan's phone");
      expect((await cardsOf((await w.now()).id)).filter((c) => !blankCard(c.strokes)), "strokes for Ann v Bea are on Cat v Ann").toEqual([]);
      const lines = (await recentLines(w)).filter((l) => PHONE_SENT.test(l));
      expect(lines, "two may have played a match the draw no longer holds, and the committee was not told ONCE").toHaveLength(1);
      expect(lines[0]).toMatch(sentAtTheCode(what, ends));
      expect(lines[0], "a name nobody proved is on the club's record").not.toMatch(new RegExp(called("dan"), "i"));
    });

    it.each(["holes", "cards"] as const)("5.1 CONTROL. the same phone, a copy by %s for a pair the final NEVER had (Bea v Cat): the page is out of date, and no line", async (kept) => {
      const w = await dansPhone(kept, "each");
      const res = await hisCopy(w, kept, [w.ids.bea, w.ids.cat]);
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(OUT_OF_DATE);
      expect(sendFate(res)).toBe("again");
      await noLine(w, "anybody with the round's code can put a match that never was on the club's record");
    });

    it("5.1. the same phone, a copy with no pair: Nothing was saved, kept on the phone, and no line (RED before the unsent-score change)", async () => {
      const w = await dansPhone("holes", "each");
      const res = await hisCopy(w, "holes");
      expect(res.error, "said as Dan's, or as told to a club that was not").toMatch(NOBODY_SAVED);
      expect(sendFate(res)).toBe("kept");
      await noLine(w, "a line for a phone that was never in it and says no pair");
    });

    it("5.1. the same phone, a final drawn again before its pairs were kept: Nothing was saved, in the plain form, kept on the phone, and no line (RED before the unsent-score change)", async () => {
      const w = await dansPhone("holes", "each");
      await backfill((await w.now()).id);
      const res = await hisCopy(w, "holes", [w.ids.ann, w.ids.bea]);
      expect(res.error, "'you are not in it' says who holds a phone nobody named").toMatch(NOBODY_SAVED);
      expect(sendFate(res)).toBe("kept");
      await noLine(w, "a line for a pair nobody can place");
    });

    it("CONTROL. the same phone, a copy that does not say it was made at this round's code, or says another round's: no line, and never forgotten", async () => {
      const w = await dansPhone("holes", "each");
      for (const madeIn of [undefined, `${w.eventId}|${TAG}-another-round`, w.eventId]) {
        const res = await answered(() => savePlayMatchHoles(w.oldId, won("A"), { readHoles: NONE, seen: [w.ids.ann, w.ids.bea], ...(madeIn === undefined ? {} : { madeIn }) }) as Promise<Answer>);
        expect(res.ok, String(madeIn)).toBe(false);
        expect(sendFate(res), `${String(madeIn)}: the phone forgot the only copy`).not.toBe("forgotten");
      }
      await noLine(w, "a card this round's code never made is on the club's record");
    });

    it("CONTROL. Dan SIGNED IN, on My match: his name is proved, and it is not his match: no line, and never forgotten", async () => {
      const w = await dansPhone("holes", "each");
      play = null;
      asPlayer("dan");
      const res = await answered(() => tapsSeen(w.oldId, won("A"), NONE, [w.ids.ann, w.ids.bea]));
      expect(res.ok).toBe(false);
      expect(sendFate(res), "the phone forgot the only copy, and nobody was told").not.toBe("forgotten");
      await noLine(w, "a player who was never in the final wrote a line about it");
    });
  });

  /* ── Written by the BUILDER, after the Principal Engineer's review of 24 Dec 2026 (C1, C3 and C4) ── */

  /** What a page that draws no card reads out of the answer (`refusedIs: "kept"`). */
  const withNoCard = (res: Answer) => ({ wait: (res as Answer & { wait?: string }).wait, fate: pendingCard.sendFate(res, "kept") });

  describe("C1: refused only because another save landed first: sent again, never put away", () => {
    /** The final is Ann v Bea, as the copy says: the door goes as far as its write. */
    const DOORS: { door: string; as: (w: Final) => void; taps: (w: Final, holes: Won[]) => Promise<Answer>; card: (w: Final, cells: Cell[]) => Promise<Answer> }[] = [
      {
        door: "the round code", as: (w: Final) => annAtTheCode(w),
        taps: (w: Final, holes: Won[]) => playSeen(w.oldId, holes, { readHoles: NONE, seen: [w.ids.ann, w.ids.bea] }),
        card: (w: Final, cells: Cell[]) => playCardSeen(w.oldId, cells, { read: strokes(), seen: [w.ids.ann, w.ids.bea] }),
      },
      {
        door: "My match", as: () => asPlayer("ann"),
        taps: (w: Final, holes: Won[]) => tapsSeen(w.oldId, holes, NONE, [w.ids.ann, w.ids.bea]),
        card: (w: Final, cells: Cell[]) => cardSeen(w.oldId, cells, strokes(), [w.ids.ann, w.ids.bea]),
      },
    ];

    it.each(DOORS)("$door, a tapped hole: another phone's hole lands before every one of its tries: for now, and it goes again (RED before)", async ({ as, taps }) => {
      const w = await final(false);
      // By hand: eight tries. Holes 2 to 9 are halved one at a time, each between a try's read and its write; hole 1 is nobody else's.
      for (let i = 1; i <= 8; i += 1) {
        const since = NONE.map((_, h): Won => (h >= 1 && h <= i ? "H" : null));
        raced.arms.push({
          when: (model, op, args) => model === "Match" && op === "updateMany" && writes(dataOf(args), "holes"),
          run: async () => void (await watch.match.update({ where: { id: w.oldId }, data: { holes: JSON.stringify(since) } })),
        });
      }
      as(w);
      const res = await answered(() => taps(w, won("A")));
      expect(raced.ran, "its tries were not all beaten: this step did not run").toBe(8);
      expect(res.ok).toBe(false);
      expect((await w.now()).tapped[0], "CONTROL: hole 1 did not land").toBeNull();
      expect(withNoCard(res), "a hole the club takes in a moment is put away as one it never will").toEqual({ wait: "moment", fate: "again" });
      expect(await answered(() => taps(w, won("A"))), "CONTROL: the same send a moment later is taken").toMatchObject({ ok: true });
    });

    const CARDS = DOORS.flatMap((d) => [{ ...d, first: false, which: "a card already in" }, { ...d, first: true, which: "the side's first card" }]);
    const hers = async (w: Final) => JSON.parse((await cardsOf(w.oldId)).find((c) => c.slot === "A")?.strokes ?? "null") as Cell[] | null;
    const givenHole2 = async (w: Final) => void (await watch.matchScorecard.create({ data: { eventId: w.eventId, matchId: w.oldId, slot: "A", strokes: JSON.stringify(strokes(null, 4)) } }));
    const atItsWrite = (first: boolean): Fires => (model, op) => model === "MatchScorecard" && op === (first ? "createMany" : "updateMany");

    /**
     * Another phone's card for the same match cannot land between this one's read and its write: the match is held for each in turn.
     * What is left is a wait that ran out, as the database says it (`refusedIfBusy`), and a card whose own record of its presses moved.
     */
    const HELD_UP = [
      { which: "a card already in, the tournament busy as it is written", first: false, busy: true },
      { which: "the side's first card, the tournament busy as it is written", first: true, busy: true },
      { which: "a card already in, a press kept beside it since it was read", first: false, busy: false },
    ];
    it.each(DOORS.flatMap((d) => HELD_UP.map((h) => ({ ...d, ...h }))))("$door, strokes, $which: for now, and it goes again (RED before)", async ({ as, card: sends, first, busy }) => {
      const w = await final(false, "cards");
      if (!first) await givenHole2(w);
      const before = await hers(w);
      raced.arms.push({
        when: atItsWrite(first),
        run: async () => {
          if (busy) throw new Error("canceling statement due to lock timeout");
          await watch.matchScorecard.updateMany({ where: { matchId: w.oldId, slot: "A" }, data: { sends: JSON.stringify({ h: [], p: [] }) } });
        },
      });
      as(w);
      const res = await answered(() => sends(w, strokes(5)));
      expect(raced.ran, "the card never reached its write: this step did not run").toBe(1);
      expect(res.ok).toBe(false);
      if (busy) expect(res.error).toMatch(/being saved right now/);
      expect(await hers(w), "half a save is in").toEqual(before);
      expect(withNoCard(res), "a card the club takes in a moment is put away as one it never will").toEqual({ wait: "moment", fate: "again" });
      expect(await answered(() => sends(w, strokes(5))), "CONTROL: the same send a moment later is taken").toMatchObject({ ok: true });
    });

    it.each(CARDS)("$door, strokes, $which: the desk's hole for the same card starts between this one's read and its write: it waits, and both are in", async ({ as, card: sends, first }) => {
      const w = await final(false, "cards");
      if (!first) await givenHole2(w);
      const other: { press?: Racer<Answer> } = {};
      raced.arms.push({
        when: atItsWrite(first),
        run: async () => {
          asStaff();
          const press = start(() => answered(() => saveMatchScorecard(w.oldId, "A", strokes(null, null, 3) as (number | null)[], strokes() as (number | null)[])));
          other.press = press;
          await letItRun(press, "the desk's hole");
          as(w);
        },
      });
      as(w);
      const res = await answered(() => sends(w, strokes(5)));
      expect(raced.ran, "the card never reached its write: this step did not run").toBe(1);
      expect(res.ok, res.error).toBe(true);
      const desk = await other.press!.done;
      expect(desk.ok, desk.error).toBe(true);
      expect(timedOut, timedOut.join(" ")).toEqual([]);
      expect(await hers(w), "one of the two went over the other").toEqual(first ? strokes(5, null, 3) : strokes(5, 4, 3));
    });

    it.each(DOORS)("CONTROL. $door, two different scores on one hole: not for now. With no card to put it right on, it is kept", async ({ as, taps, card: sends }) => {
      const byHoles = await final(false);
      await watch.match.update({ where: { id: byHoles.oldId }, data: { holes: JSON.stringify(won("B")) } });
      as(byHoles);
      expect(withNoCard(await answered(() => taps(byHoles, won("A")))), "a tapped hole").toEqual({ wait: undefined, fate: "kept" });
      const byCards = await final(false, "cards");
      await watch.matchScorecard.create({ data: { eventId: byCards.eventId, matchId: byCards.oldId, slot: "A", strokes: JSON.stringify(strokes(6)) } });
      as(byCards);
      expect(withNoCard(await answered(() => sends(byCards, strokes(5)))), "strokes").toEqual({ wait: undefined, fate: "kept" });
    });
  });

  /**
   * TWO QUESTIONS OF ONE PRESS, IN THIS ORDER (24 Dec 2026): is this still the match it was made for, and then which press is the newer.
   * One page of the secretary's sends its first press for Ann v Bea on a poor line. The final is drawn again, and from the same page
   * the second press goes on Cat v Ann and is in. By hand: the first press is told the final was drawn again. Asked the other way round
   * it is an older press of that page, and is answered as saved: a press on Ann v Bea counted among Cat v Ann's.
   */
  describe("a press for the old pair is not judged among the new pair's", () => {
    const PAGE = "zzdeskpage1";
    const from = (press: number) => ({ p: PAGE, seen: 0, n: [press] });
    /** Where the door reads the match it judges the press by, its own question asked already. */
    const readsTheMatch: Fires = (model, op, args) => {
      const { select, include } = args as { select?: Record<string, unknown>; include?: unknown };
      return model === "Match" && op === "findFirst" && !include && (!select || (select.sends === true && select.stage !== undefined));
    };
    const FIRST: { door: string; press: (w: Final) => Promise<unknown>; said: RegExp }[] = [
      { door: "a Final result", press: (w) => applyMatchResult(w.oldId, "A", "3&2", null, [NONE], [w.ids.ann, w.ids.bea], undefined, undefined, from(1)), said: SAID23.deskResult },
      { door: "a tapped hole", press: (w) => saveMatchHoles(w.oldId, won("A"), [NONE], undefined, [w.ids.ann, w.ids.bea], undefined, from(1)), said: SAID.desk },
      { door: "a Clear", press: (w) => clearMatch(w.oldId, [w.ids.ann, w.ids.bea], [NONE], "", { A: [], B: [] }, undefined, from(1)), said: SAID23.deskClear },
    ];
    it.each(FIRST)("$door: told the final was drawn again, and nothing of it is kept beside Cat v Ann (RED with the questions the other way round)", async ({ press, said }) => {
      const w = await final(true);
      let after: Awaited<ReturnType<Final["now"]>> | undefined;
      raced.arms.push({
        when: readsTheMatch,
        run: async () => {
          expect(await w.drawAgain(), "fixture: drawn again between the two").toEqual({ ok: true });
          expect(await answered(() => applyMatchResult(w.oldId, "B", "2&1", null, [NONE], [w.ids.cat, w.ids.ann], undefined, undefined, from(2)) as Promise<Answer>), "fixture: the second press is in").toMatchObject({ ok: true });
          after = await w.now();
        },
      });
      const res = await answered(() => press(w) as Promise<Answer>);
      expect(raced.ran, "the door never read the match: this step did not run").toBe(1);
      expect(after?.sends, "CONTROL: the second press is kept beside Cat v Ann").not.toBe("");
      toldDrawnAgain(res, "the first press", said);
      const m = await w.now();
      expect({ sends: m.sends, holes: m.holes, resultOnly: m.resultOnly, writeNo: m.writeNo }).toEqual({ sends: after?.sends, holes: after?.holes, resultOnly: after?.resultOnly, writeNo: after?.writeNo });
    });

    /** Ann taps hole 1 and takes it off, and only the second press gets through: the match says what it says already, so only the press is kept. */
    const offAgain = (w: Final) => answered(() => keepMyMatchHoles(w.oldId, NONE, NONE, [w.ids.ann, w.ids.bea], undefined, { p: "zzannspage1", seen: 0, n: [2] }) as Promise<Answer>);
    it("a hole taken off, the final drawn again as its press is kept: it is not kept beside Cat v Ann (RED with no pair in that write)", async () => {
      const w = await final(true);
      raced.arms.push({
        when: (model, op, args) => model === "Match" && op === "updateMany" && Object.keys((dataOf(args) ?? {}) as object).join() === "sends",
        run: async () => {
          asStaff();
          expect(await w.drawAgain(), "fixture: drawn again just before").toEqual({ ok: true });
          asPlayer("ann");
        },
      });
      asPlayer("ann");
      const res = await offAgain(w);
      expect(raced.ran, "the press was never kept: this step did not run").toBe(1);
      expect(res.ok, "answered as saved, for a pair that is no longer drawn").toBe(false);
      expect((await w.now()).sends, "Ann's press on Ann v Bea is counted on Cat v Ann").toBe("");
      await newDrawStandsBlank(w, "a hole taken off");
    });

    it("the presses kept beside Ann v Bea go with the pair when the final is drawn again (RED before the join)", async () => {
      const w = await final(true);
      asPlayer("ann");
      expect(await offAgain(w)).toMatchObject({ ok: true });
      expect((await w.now()).sends, "CONTROL: her press is kept beside Ann v Bea").not.toBe("");
      asStaff();
      expect(await w.drawAgain()).toEqual({ ok: true });
      expect((await w.now()).sends).toBe("");
    });
  });

  describe("C3: a match takes a fixed number of lines from phones at the round code", () => {
    const HOW_MANY = 5;
    const wonHole = (hole: number) => NONE.map((_, i): Won => (i === hole - 1 ? "A" : null));
    const sendsHole = (w: Final, hole: number) => answered(() => playSeen(w.oldId, wonHole(hole), { readHoles: NONE, seen: [w.ids.ann, w.ids.bea] }));
    const phoneLines = async (w: Final) => (await recentLines(w)).filter((l) => PHONE_SENT.test(l));
    const NOTHING_SAVED = drawnAgain("^This final was drawn again", "Nothing was saved\\.$");
    const underWay = async (lines: number) => {
      const w = await redrawn();
      annAtTheCode(w);
      for (let hole = 1; hole <= lines; hole += 1) expect(sendFate(await sendsHole(w, hole)), "CONTROL: hole " + hole + " is on the club's record").toBe("forgotten");
      expect(await phoneLines(w), "CONTROL: a line each").toHaveLength(lines);
      return w;
    };

    it("past it nothing is written, the club is not said to have been told, and the phone keeps its card; one already on the record is still told (RED before)", async () => {
      const w = await underWay(HOW_MANY);
      const over = await sendsHole(w, 6);
      expect(over.error, "says the club was told, and it was not").toMatch(NOTHING_SAVED);
      expect(pendingCard.sendFate(over, "kept"), "the phone forgot the only copy").toBe("kept");
      expect((over as Answer & { at?: string }).at, "the kept card has no time").toMatch(/^\d{4}-\d\d-\d\dT/);
      expect(await phoneLines(w)).toHaveLength(HOW_MANY);
      expect(sendFate(await sendsHole(w, 1)), "its line is there, and the phone was told it is not").toBe("forgotten");
      expect(await phoneLines(w)).toHaveLength(HOW_MANY);
      await newDrawStandsBlank(w, "a refused hole");
    });

    it("two phones at the last place at the same moment: one line more, never two (RED before)", async () => {
      const w = await underWay(HOW_MANY - 1);
      const other: { answer?: Answer } = {};
      raced.arms.push({
        when: (model, op) => model === "AuditLog" && op === "create",
        run: async () => void (other.answer = await sendsHole(w, 6)),
      });
      const res = await sendsHole(w, 7);
      expect(raced.ran, "no line was tried for: this step did not run").toBe(1);
      expect(sendFate(other.answer), "CONTROL: the other phone had the last place").toBe("forgotten");
      expect(res.error).toMatch(NOTHING_SAVED);
      expect(pendingCard.sendFate(res, "kept")).toBe("kept");
      expect(await phoneLines(w)).toHaveLength(HOW_MANY);
    });

    it("the same copy from two tabs at the same moment: ONE line, and both are told (RED before)", async () => {
      const w = await underWay(0);
      const other: { answer?: Answer } = {};
      raced.arms.push({
        when: (model, op) => model === "AuditLog" && op === "create",
        run: async () => void (other.answer = await sendsHole(w, 1)),
      });
      const res = await sendsHole(w, 1);
      expect(raced.ran, "no line was tried for: this step did not run").toBe(1);
      expect([sendFate(other.answer), sendFate(res)]).toEqual(["forgotten", "forgotten"]);
      expect(await phoneLines(w)).toHaveLength(1);
    });

    it("CONTROL. A player signed in is still heard: her name is proved", async () => {
      const w = await underWay(HOW_MANY);
      play = null;
      asPlayer("ann");
      const res = await answered(() => tapsSeen(w.oldId, wonHole(6), NONE, [w.ids.ann, w.ids.bea]));
      expect(sendFate(res)).toBe("forgotten");
      expect((await recentLines(w)).filter((l) => ANNS_PHONE_SENT.test(l)), "her own line").toHaveLength(1);
    });
  });

  describe("C4: one copy sent under two names at the round code is ONE line", () => {
    /** Ann's own strokes, sent with the phone open as `who`. */
    const annsCardAs = (w: Final, who: "ann" | "cat", cells: Cell[]) => {
      play = { eventId: w.eventId, stageId: w.finalId, playerId: w.ids[who], playerName: TAG + " " + who, roundLabel: "Final" };
      const opts = { seen: [w.ids.ann, w.ids.bea], playerId: w.ids.ann, madeIn: w.eventId + "|" + w.finalId } as Parameters<typeof savePlayMatchCard>[2];
      return answered(() => savePlayMatchCard(w.oldId, cells, opts) as Promise<Answer>);
    };
    it.each([
      { first: "ann" as const, then: "cat" as const, line: (what: string) => sentFor("ann", what, "They were") },
      { first: "cat" as const, then: "ann" as const, line: (what: string) => sentAtTheCode(what, "They were") },
    ])("sent as $first, its answer lost, then as $then: told both times, and the first line stands alone (RED before)", async ({ first, then, line }) => {
      const w = await redrawn("cards");
      for (const who of [first, then]) expect(sendFate(await annsCardAs(w, who, strokes(5, 4, 5))), who).toBe("forgotten");
      const lines = (await recentLines(w)).filter((l) => PHONE_SENT.test(l));
      expect(lines, "the club reads one card twice, as if two phones had sent it").toHaveLength(1);
      expect(lines[0]).toMatch(line(called("ann") + "['’]s scores, hole 1: 5, hole 2: 4, hole 3: 5,"));
    });

    it("CONTROL. Other figures are a line of their own", async () => {
      const w = await redrawn("cards");
      expect(sendFate(await annsCardAs(w, "ann", strokes(5, 4, 5)))).toBe("forgotten");
      expect(sendFate(await annsCardAs(w, "cat", strokes(5, 4, 6)))).toBe("forgotten");
      expect((await recentLines(w)).filter((l) => PHONE_SENT.test(l))).toHaveLength(2);
    });
  });

  it("1-b (Golf, item 5), a MIXED notice: a send with the pair, then one with none: two lines, the tail ONCE, under the last, naming the pair the first line names", async () => {
    const w = await redrawn();
    asPlayer("ann");
    await answered(() => tapsSeen(w.oldId, won("A"), NONE, [w.ids.ann, w.ids.bea]));
    await answered(() => keepMyMatchHoles(w.oldId, won(null, "H"), NONE));
    asStaff();
    const place = await finalsPlaceSays23(w);
    const sent = place.map((t, i) => ({ t, i })).filter(({ t }) => ANNS_PHONE_SENT.test(t));
    const named = sent.filter(({ t }) => NOTICE.test(t));
    const unnamed = sent.filter(({ t }) => annsPairlessLine("hole 2 halved", "it was").test(t));
    expect([named.length, unnamed.length], `the place does not hold one line of each kind: ${JSON.stringify(place)}`).toEqual([1, 1]);
    const tails = place.map((t, i) => ({ t, i })).filter(({ t }) => DECIDE.test(t));
    expect(tails, "a mixed notice still says the tail, once: a line of it names a pair").toHaveLength(1);
    expect(tails[0].i, "the tail is said under the LAST line").toBeGreaterThan(Math.max(...sent.map((s) => s.i)));
  });

  /**
   * 6, 7 and 47: A RESULTS FILE AND DRAW AGAIN AT THE SAME MOMENT. The file's row was matched to Ann v Bea; the redraw lands
   * just before the row is written. By hand: the file says Ann won hole 1 (or won 3&2). On Cat v Ann side A is Cat, so
   * writing "A" there is Cat's hole. A row listed Bea first says "B" for the same hole and is turned round before it is
   * written: the same wrong hole. Right (3-a): nothing on either pair, and the row is named as not taken.
   */
  type FileRow = { aId: string; bId: string; holes?: Won[]; winner?: "A" | "B" | "H"; margin?: string };
  const FILES: { row: string; shape: string; pair: string; of: (w: Final) => FileRow }[] = [
    { row: "6/47. hole results, Ann v Bea", shape: "hole-results", pair: `${called("ann")} v ${called("bea")}`, of: (w) => ({ aId: w.ids.ann, bId: w.ids.bea, holes: won("A") }) },
    {
      row: "6/47. hole results, the row listed Bea v Ann", shape: "hole-results",
      pair: `(${called("ann")} v ${called("bea")}|${called("bea")} v ${called("ann")})`, of: (w) => ({ aId: w.ids.bea, bId: w.ids.ann, holes: won("B") }),
    },
    { row: "7/47. a result, Ann won 3&2", shape: "match-results", pair: `${called("ann")} v ${called("bea")}`, of: (w) => ({ aId: w.ids.ann, bId: w.ids.bea, winner: "A", margin: "3&2" }) },
  ];
  it.each(FILES)("$row: Draw again lands between the file's list and its write: the row is not taken, in 3-a's words; Cat v Ann stays blank", async ({ shape, pair, of }) => {
    const w = await final(true);
    const other: { press?: Racer<Answer> } = {};
    raced.arms.push({
      when: (model, op, args) => model === "Match" && (op === "update" || op === "updateMany") && writes(dataOf(args), "holes"),
      run: async () => {
        const press = start(w.drawAgain);
        other.press = press;
        await letItRun(press, "Draw again");
      },
    });
    const file = await tournamentDoors.importScores(w.finalId, shape, [of(w)]);
    expect(raced.ran, `the file never reached its write of the match (${JSON.stringify(file)}): this step did not run`).toBe(1);
    expect(await other.press!.done, "CONTROL: Draw again landed before the file's write").toEqual({ ok: true });
    expect(timedOut, timedOut.join(" ")).toEqual([]);
    await newDrawStandsBlank(w, "the file's row for Ann v Bea");
    expect(file.written, "a row nobody took is counted as written").toBe(0);
    const said = file.problems ?? [];
    expect(said, `the row is not named, once, in 3-a's words: ${JSON.stringify(said)}`).toHaveLength(1);
    expect(said[0]).toMatch(new RegExp(`^The file['’]s row for ${pair} was not taken: that match was drawn again as ${called("cat")} v ${called("ann")} while the file came in\\. Nothing was saved for either pair\\.$`, "i"));
    expect(said[0], "importing the same file again would look for a match the round no longer has").not.toMatch(/import the file again/i);
  });

  /**
   * 6c, 6d and 6e: A FILE OF CARDS (the ruling, 9.6). A row names one PLAYER, never a pair: the door finds the player's match in
   * its list, takes the slot from it, and writes the card there. By hand: Ann is slot A of Ann v Bea and slot B of Cat v Ann,
   * and slot A of Cat v Ann is Cat. So Ann's card (5, 4, 5, played against Bea) in slot A is Cat's card, and in slot B it is
   * a card of a match she has not played. Neither is a card of Cat v Ann.
   */
  type FileCard = { who: keyof typeof CARDS; strokes: (number | null)[] };
  const three = (...first: number[]): (number | null)[] => NONE.map((_, i) => first[i] ?? null);
  const fileOfCards = async (w: Final, cards: FileCard[]): Promise<{ written: number; problems: string[]; threw: string }> => {
    try {
      const file = await tournamentDoors.importScores(w.finalId, "strokes", cards.map((c) => ({ playerId: w.ids[c.who], strokes: c.strokes })));
      return { written: file.written, problems: [...(file.error ? [file.error] : []), ...(file.problems ?? [])], threw: "" };
    } catch (err) {
      return { written: 0, problems: [], threw: err instanceof Error ? err.message : String(err) };
    }
  };
  const ANN_AND_BEA: FileCard[] = [
    { who: "ann", strokes: three(5, 4, 5) },
    { who: "bea", strokes: three(4, 4, 4) },
  ];
  /** The cards of the final, as it is now, that hold a stroke. */
  const scoredCards = async (w: Final) => (await cardsOf((await w.now()).id)).filter((c) => !blankCard(c.strokes));

  it("6c. a file of Ann's and Bea's cards, Draw again lands between the file's list and Ann's card: no stroke on Cat v Ann, in 3-a's words (RED on main)", async () => {
    const w = await final(true, "cards");
    const other: { press?: Racer<Answer> } = {};
    let listed = false;
    raced.arms.push({
      // The next query after the file's list of the round's matches: before the door can hold the match, whatever it asks there.
      when: (model, op, args) => {
        if (listed) return true;
        const a = args as { where?: { stageId?: unknown }; select?: Record<string, unknown> } | undefined;
        listed = model === "Match" && op === "findMany" && a?.where?.stageId === w.finalId && !!a?.select?.playerAId && !!a?.select?.playerBId;
        return false;
      },
      run: async () => {
        const press = start(w.drawAgain);
        other.press = press;
        await letItRun(press, "Draw again");
      },
    });
    const file = await fileOfCards(w, ANN_AND_BEA);
    expect(raced.ran, `the file never listed the round's matches (${JSON.stringify(file)}): this step did not run`).toBe(1);
    expect(await other.press!.done, "CONTROL: Draw again landed before the file's write").toEqual({ ok: true });
    expect(timedOut, timedOut.join(" ")).toEqual([]);
    expect(await scoredCards(w), "a card the file holds for Ann v Bea is on Cat v Ann, where slot A is Cat").toEqual([]);
    await newDrawStandsBlank(w, "a result worked from the file's cards for Ann v Bea");
    expect(file.threw, "the file stopped with no words").toBe("");
    expect(file.written, "a card nobody took is counted as written").toBe(0);
    // Two cards of ONE match: said once for the match, as 6d says it, and nothing else is said.
    expect(file.problems, "the file does not say it once: its two cards are of one match").toHaveLength(1);
    for (const line of file.problems) {
      expect(line, "not 3-a's words").toMatch(new RegExp(`^The file['’]s row for ${called("ann")} v ${called("bea")} was not taken: that match was drawn again as ${called("cat")} v ${called("ann")} while the file came in\\. Nothing was saved for either pair\\.$`, "i"));
    }
  });

  it("6d. the same file loaded AFTER the redraw: neither card is taken, ONE line says why, Cat v Ann stays blank (RED on main)", async () => {
    const w = await redrawn("cards");
    const file = await fileOfCards(w, ANN_AND_BEA);
    expect(await scoredCards(w), "Ann's card against Bea, from a file made before the redraw, is on Cat v Ann").toEqual([]);
    await newDrawStandsBlank(w, "a result worked from the file's cards for Ann v Bea");
    expect(file.threw, "the file stopped with no words").toBe("");
    expect(file.written, "a card nobody took is counted as written").toBe(0);
    expect(file.problems, "the match is not named, once").toHaveLength(1);
    // The Golf Product Lead's final words (23 Dec; the ruling, section 10), in place of 9.6's.
    const [ann, bea, cat] = [called("ann"), called("bea"), called("cat")];
    expect(file.problems[0], "not the ruled line").toMatch(
      new RegExp(
        `^The file['’]s cards for ${ann} v ${bea} were not taken: that match was drawn again as ${cat} v ${ann}\\. Nothing was saved for either pair\\. If ${ann} v ${bea} had already begun, decide which match is the final\\. Enter cards for ${cat} v ${ann} at Score entry\\.$`,
      ),
    );
    const before = JSON.parse((await drawnFromOf((await w.now()).id)) || "[]") as { a: string; b: string }[];
    expect(before.map((e) => [e.a, e.b]), "CONTROL: the earlier pair, Ann v Bea, is known to the club").toEqual([[w.ids.ann, w.ids.bea]]);
  });

  it("6d. the same file with a card of Dan's, who was never in the final: Dan still has a line of his own, beside the one for the match", async () => {
    const w = await redrawn("cards");
    const file = await fileOfCards(w, [...ANN_AND_BEA, { who: "dan", strokes: three(5, 5, 5) }]);
    expect(file.written, "a card nobody took is counted as written").toBe(0);
    expect(file.problems, "one line for the match drawn again, and Dan's own").toHaveLength(2);
    expect(file.problems[0]).toContain("were not taken: that match was drawn again as");
    expect(file.problems[1], "Dan is in neither pair, so the line for the match does not speak for him").toMatch(new RegExp(`^${called("dan")} isn't drawn in a match in this round`));
  });

  it("6e. CONTROL: a file of Cat's and Ann's cards after the redraw is taken: both cards, the match worked from them, no throw (green on main, stays green)", async () => {
    // Gross. Hole 1: 4 and 4, halved. Hole 2: Cat 4, Ann 5, Cat's (side A). Hole 3: Cat 5, Ann 4, Ann's (side B). Rule 3.2a(1).
    const w = await redrawn("cards");
    const file = await fileOfCards(w, [
      { who: "cat", strokes: three(4, 4, 5) },
      { who: "ann", strokes: three(4, 5, 4) },
    ]);
    expect(file.threw, "the right file for Cat v Ann stopped half way with no words").toBe("");
    expect(file.written, `the right file for Cat v Ann was not taken whole: ${JSON.stringify(file.problems)}`).toBe(2);
    const cards = Object.fromEntries((await scoredCards(w)).map((c) => [c.slot, (JSON.parse(c.strokes) as Cell[]).slice(0, 3)]));
    expect(cards, "Cat's card is slot A's and Ann's slot B's").toEqual({ A: [4, 4, 5], B: [4, 5, 4] });
    expect((await w.now()).tapped.slice(0, 3), "the match is not worked from the two cards").toEqual(["H", "A", "B"]);
  });

  it("6f. CONTROL: Cat's first card typed at the desk after the redraw, on a page that shows her none, is taken, and Ann's after it works the match (25 Dec)", async () => {
    // Gross. Hole 1: 4 and 4, halved. Hole 2: Cat 4, Ann 5, side A's. Hole 3: Cat 5, Ann 4, side B's. Rule 3.2a(1).
    const w = await redrawn("cards");
    expect(await scoredCards(w), "CONTROL: neither side has a card yet, so each save makes its row").toEqual([]);
    const finalNow = (await w.now()).id;
    const pair = [w.ids.cat, w.ids.ann];
    asStaff();
    const cats = await answered(() => saveMatchScorecard(finalNow, "A", three(4, 4, 5), three(), pair));
    expect(cats.ok, `Cat's own card, made after the redraw, was refused: ${cats.error ?? ""}`).toBe(true);
    const anns = await answered(() => saveMatchScorecard(finalNow, "B", three(4, 5, 4), three(), pair));
    expect(anns.ok, `Ann's own card, made after the redraw, was refused: ${anns.error ?? ""}`).toBe(true);
    expect((await w.now()).tapped.slice(0, 3), "the match is not worked from the two cards").toEqual(["H", "A", "B"]);
  });

  /**
   * 8, looked at TWICE (QA's ruling on NR4, 24 Dec). The two presses land between the store's read of the match and its write. The
   * end alone cannot see a wrong write: the cards went with the redraw, so the second look works the match again from none and
   * stores blank over it. So the match is read (a) as the FIRST result write is done, before that second look, and (b) at the end:
   * a function stopped between the two would leave it as (a) has it. By hand, gross: hole 1, 5 v 4, Bea's; hole 2, 4 v 4, halved;
   * hole 3, 5 v 4, Bea's (Rule 3.2a(1)). Bea is side B, and side B of Cat v Ann is Ann.
   */
  it("8. a result being worked from Ann's and Bea's cards while the secretary presses Clear and then Draw again: Cat v Ann is blank after the first write and at the end, and nobody is told somebody else changed it", async () => {
    const w = await final(true, "cards");
    const beas = await answered(() => deskCardSeen(w.oldId, "B", strokes(4, 4, 4), undefined, [w.ids.ann, w.ids.bea]));
    expect(beas.ok, `CONTROL: Bea's card, 4, 4, 4, is in (${beas.error ?? ""})`).toBe(true);
    const other: { presses?: Racer<Answer[]> } = {};
    const first: { sent?: unknown; then?: Awaited<ReturnType<Final["now"]>> } = {};
    raced.arms.push({
      // Ann's card is stored; the result worked from both cards (Bea wins holes 1 and 3) is about to be written.
      when: (model, op, args) => {
        const hit = model === "Match" && op === "updateMany" && writes(dataOf(args), "holes");
        if (hit) first.sent = (dataOf(args) as { holes: unknown }).holes;
        return hit;
      },
      run: async () => {
        asStaff();
        // Read just now: no hole decided yet, and both cards. A Clear takes off only what its own screen shows.
        const read = { A: [strokes(5, 4, 5)], B: [strokes(4, 4, 4)] };
        const presses = start(async () => [await answered(() => clearSeen(w.oldId, [w.ids.ann, w.ids.bea], [NONE], "", read)), await w.drawAgain()]);
        other.presses = presses;
        // Ann's save holds nothing here, so both presses are done before her write goes on, and what is read after it is read after them.
        await letItRun(presses, "Clear, then Draw again", true);
        asPlayer("ann");
      },
      after: async () => void (first.then = await w.now()),
    });
    asPlayer("ann");
    const anns = await answered(() => cardSeen(w.oldId, strokes(5, 4, 5), undefined, [w.ids.ann, w.ids.bea]));
    expect(raced.ran, `no result was worked from the two cards (${JSON.stringify(anns)}): this step did not run`).toBe(1);
    expect((await other.presses!.done).map((a) => a.ok), "CONTROL: Clear and Draw again were both taken").toEqual([true, true]);
    expect(timedOut, timedOut.join(" ")).toEqual([]);
    expect(JSON.parse(String(first.sent)), "CONTROL: the write held back is the result worked from the two cards").toEqual(won("B", "H", "B"));
    expect([first.then?.playerAId, first.then?.playerBId], "CONTROL: the match was read as Cat v Ann as soon as that write was done").toEqual([w.ids.cat, w.ids.ann]);
    expect(first.then?.tapped, "a result worked from Ann's and Bea's cards was written on Cat v Ann, and only the second look took it off").toEqual(NONE);
    await newDrawStandsBlank(w, "a result worked from Ann's and Bea's cards");
    expect((await cardsOf((await w.now()).id)).filter((c) => !blankCard(c.strokes)), "a card for Ann v Bea is on Cat v Ann").toEqual([]);
    expect(anns.error ?? "", "the redraw cleared the cards the result was worked from: there is nothing to tell Ann (3-b)").not.toMatch(/somebody else/i);
  });
});

describe("section 10, n13 rows 21 and 22: A075 and its triggers (RED on main: neither exists)", () => {
  it("21. A075 on a populated database: only matches with the redraw line are marked; run twice, the same", async () => {
    const dir = join(process.cwd(), "prisma", "migrations");
    const folder = readdirSync(dir).find((f) => /^A075_/.test(f));
    expect(folder, "no prisma/migrations/A075_* folder (design section 2: A075_a_redrawn_match_remembers_its_sides)").toBeDefined();
    // Verbatim: this SQL is RUN, not searched, so its comments are part of what the database is handed.
    const sql = readVerbatim("prisma", "migrations", folder!, "migration.sql");
    const update = sql.match(/UPDATE "Match" m SET "drawnFrom"[\s\S]*?;/)?.[0];
    expect(update, "A075 has no backfill UPDATE of the form the design wrote").toBeDefined();
    const redrew = await final(true);
    expect(await redrew.drawAgain()).toEqual({ ok: true });
    const never = await final(false);
    const marked = (await redrew.now()).id;
    await columnIs("Match", "drawnFrom", "A075");
    // As the database held it the moment before A075: nothing recorded on either match.
    await watch.$executeRawUnsafe(`UPDATE "Match" SET "drawnFrom" = '' WHERE id IN ($1, $2)`, marked, never.oldId);
    // Scoped to this file's two events: the test database is shared.
    const scoped = update!.replace(/WHERE m\."drawnFrom" = ''/, `WHERE m."eventId" IN ('${redrew.eventId}', '${never.eventId}') AND m."drawnFrom" = ''`);
    expect(scoped, "the backfill's WHERE is not the design's: this row cannot scope it").not.toBe(update);
    for (let i = 0; i < 2; i += 1) {
      await watch.$executeRawUnsafe(scoped);
      expect(await drawnFromOf(marked), `run ${i + 1}: the match drawn again was not marked "sides unknown"`).toBe(BACKFILLED);
      expect(await drawnFromOf(never.oldId), `run ${i + 1}: a match never drawn again was marked`).toBe("");
    }
  });

  it("22. the triggers exist (pg_trigger): on Match and MatchScorecard (A075), on Event and BracketWinner (A074)", async () => {
    const rows = await watch.$queryRaw<{ relname: string }[]>`
      SELECT DISTINCT c.relname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      WHERE NOT t.tgisinternal AND c.relname IN ('Match', 'MatchScorecard', 'Event', 'BracketWinner')`;
    expect(rows.map((r) => r.relname).sort(), "a trigger the design relies on is missing: Prisma does not model them, so a hand fix of the drift can drop one unseen").toEqual(["BracketWinner", "Event", "Match", "MatchScorecard"]);
  });

  it("22. a plain-client hole write (no writeNo) on a match drawn again is REFUSED (TQ013); on a match never drawn again it is taken (CONTROL half)", async () => {
    const never = await final(false);
    await watch.match.update({ where: { id: never.oldId }, data: { holes: JSON.stringify(won("A")) } });
    expect((await never.now()).tapped, "CONTROL: a plain write on a match never drawn again is taken").toEqual(won("A"));
    const w = await final(true);
    expect(await w.drawAgain()).toEqual({ ok: true });
    const m = await w.now();
    let refused = "";
    try {
      await watch.match.update({ where: { id: m.id }, data: { holes: JSON.stringify(won("A")) } });
    } catch (err) {
      refused = String(err);
    }
    expect(refused, "the database took a result written with no writeNo on a match drawn again (an OLD build's write)").toMatch(/TQ013/);
    expect((await w.now()).tapped).toEqual(NONE);
  });

  it("22. a plain-client change of sides leaves the same drawnFrom entry redrawMatchSides writes", async () => {
    const w = await final(true);
    expect(await w.drawAgain()).toEqual({ ok: true });
    const byTheDoor = JSON.parse(await drawnFromOf((await w.now()).id)) as { a: string; b: string; at: string }[];
    const plain = await final(false);
    await watch.match.update({ where: { id: plain.oldId }, data: { playerAId: plain.ids.cat, playerBId: plain.ids.ann } });
    const byTrigger = JSON.parse((await drawnFromOf(plain.oldId)) || "[]") as { a: string; b: string; at: string }[];
    expect(byTrigger.map((e) => [e.a, e.b]), "the trigger did not keep the sides the match was drawn with before").toEqual([[plain.ids.ann, plain.ids.bea]]);
    expect(Object.keys(byTrigger[0] ?? {}).sort(), "the trigger's entry is not the shape the door writes").toEqual(Object.keys(byTheDoor[0] ?? {}).sort());
    expect(byTrigger[0]?.at ?? "", "the trigger's entry has no time").not.toBe("");
  });

  it("22. a plain-client card insert on a match drawn again is REFUSED (TQ013); on a match never drawn again it is taken (CONTROL half)", async () => {
    const never = await final(false, "cards");
    await watch.matchScorecard.create({ data: { eventId: never.eventId, matchId: never.oldId, slot: "A", strokes: JSON.stringify(strokes(5)) } });
    expect((await cardsOf(never.oldId)).length, "CONTROL: a plain card on a match never drawn again is taken").toBeGreaterThan(0);
    const w = await final(true, "cards");
    expect(await w.drawAgain()).toEqual({ ok: true });
    let refused = "";
    try {
      await watch.matchScorecard.create({ data: { eventId: w.eventId, matchId: (await w.now()).id, slot: "A", strokes: JSON.stringify(strokes(5)) } });
    } catch (err) {
      refused = String(err);
    }
    expect(refused, "the database took a card written with no writeNo on a match drawn again").toMatch(/TQ013/);
  });
});
