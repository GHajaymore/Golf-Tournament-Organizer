import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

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

const TAG = "zz-final-again";
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();
const session = { eventId: "", email: at("secretary"), viewRole: "admin", name: `${TAG} secretary`, role: "admin", userId: `${TAG}-user`, accountId: "" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => play, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { createSingleMatch, setRoundClosed, keepMyMatchHoles, keepMyMatchResult, saveMatchHoles } = await import("@/app/actions/tournament");
const { savePlayMatchHoles } = await import("@/app/actions/play");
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
/** What each phone is told (ruling Q1): the match as it is now, what was not saved, and that the club has it. */
const SAID = {
  annHole: drawnAgain("This final was drawn again", quoted(`hole 1 won by ${called("ann")}`)),
  annHalved: drawnAgain("This final was drawn again", quoted("hole 1 halved")),
  annHoles: drawnAgain("This final was drawn again", "Holes 1 to 3 were not saved, and the club has been told\\."),
  annResult: drawnAgain("This final was drawn again", `Your result, ${called("ann")} won 3&2, was not saved, and the club has been told\\.`),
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
 * 1-k's club line, ONE hole, no pair sent. ASSUMPTION — Golf to confirm (design 1A, assumptions 1 and 2): one hole reads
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
 * 1-k's club line, three holes, no pair sent (ruled form). Side B's hole: ASSUMPTION — Golf to confirm (1A, assumption 2,
 * "won by the second-named player on its card"); the last sentence: ASSUMPTION — Golf to confirm (1A, assumption 1).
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
async function final(corrected: boolean) {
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
      data: { eventId, position: 1, type: "Single Match Stage", format: "Match Play", holes: 18, scoringBasis: "gross", singleMatchRule: JSON.stringify({ kind: "seeds", a: 1, b: 2 }) },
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
  return { eventId, r1, finalId, ids, oldId: made.id, now, drawAgain };
}
type Final = Awaited<ReturnType<typeof final>>;

/** The new draw stands: Cat v Ann, and not one hole on it. */
async function newDrawStandsBlank(w: Final, what: string) {
  const m = await w.now();
  expect([m.playerAId, m.playerBId], "the new draw was undone").toEqual([w.ids.cat, w.ids.ann]);
  expect(m.tapped.every((h) => h === null), `${what} was written on Cat v Ann, where side A is Cat: ${m.holes}`).toBe(true);
}

/** Whichever press won the race, one truth: never Ann's tap on Cat v Ann. */
async function oneTruth(w: Final, tap: Answer, press: Answer) {
  expect(timedOut, timedOut.join(" ")).toEqual([]);
  const m = await w.now();
  if (m.playerAId === w.ids.cat) {
    expect(m.playerBId).toBe(w.ids.ann);
    expect(m.tapped.every((h) => h === null), `Ann's hole 1, tapped as hers against Bea, is on Cat v Ann as CAT's hole (side A): ${m.holes}`).toBe(true);
    toldDrawnAgain(tap, "Ann's tap, sent for Ann v Bea", SAID.annHole);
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

  it("3s. the round code's STAMPED save, hole 1 halved, sent with Ann v Bea: refused, told that \"hole 1 halved\" was not saved (Q1), nothing written", async () => {
    const w = await redrawn();
    play = { eventId: w.eventId, stageId: w.finalId, playerId: w.ids.ann, playerName: `${TAG} ann`, roundLabel: "Final" };
    const tap = await answered(() => playSeen(w.oldId, won("H"), { readHoles: NONE, seen: [w.ids.ann, w.ids.bea] }));
    toldDrawnAgain(tap, "the round code, stamped", SAID.annHalved);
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
    await newDrawStandsBlank(w, "Ann's 3&2");
    expect((await w.now()).scoreStatus).not.toBe("confirmed");
  });

  it("6. Bea's phone, no longer in the final: refused (as on main) and TOLD the final was drawn again (red on main for the words only)", async () => {
    const w = await redrawn();
    asPlayer("bea");
    // Bea's phone records "Ann won hole 1" (side A), the hole of the ruling's own sentence for her.
    const tap = await answered(() => tapsSeen(w.oldId, won("A"), NONE, [w.ids.ann, w.ids.bea]));
    toldDrawnAgain(tap, "Bea's phone", SAID.bea);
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
   * send with NO pair is 1-k's line (the phone did not say which pair; no "for Ann v Bea") and, by ASSUMPTION — Golf to
   * confirm (1A, assumption 5: the tail names a pair, so a notice of 1-k lines only has none), the place holds no tail.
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
    expect(place.filter((t) => DECIDE.test(t)).length, tail ? "the notice does not ask, ONCE, to decide which match is the final (1-b)" : "a notice of 1-k lines only names no pair, so it has no tail (ASSUMPTION — Golf to confirm, 1A 5)").toBe(tail ? 1 : 0);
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
    expect(place.filter((t) => DECIDE.test(t)).length, tail ? "the notice does not ask, ONCE, to decide which match is the final (1-b)" : "a notice of 1-k lines only names no pair, so it has no tail (ASSUMPTION — Golf to confirm, 1A 5)").toBe(tail ? 1 : 0);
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
