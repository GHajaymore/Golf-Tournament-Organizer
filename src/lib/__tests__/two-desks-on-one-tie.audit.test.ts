import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { landsFreely, takesTheEventLock } from "./lands-in-between";

/**
 * N11: TWO STAFF PRESS ON THE SAME KNOCKOUT TIE AT THE SAME MOMENT, on real rows (Test Engineer, 24 Dec 2026). Tests only, written
 * from the doors' own words and the Rules of Golf.
 *
 * Main already holds a result or a report meeting a NEW DRAW (`a-first-result-and-a-new-draw-meet`, `a-draw-moves-only-under-the-
 * event-lock`). In every one of those the tie itself changes hands. Here it does not: Ann v Dee stays Ann v Dee, and two desks answer
 * it differently, so a check of the two players alone cannot tell the presses apart.
 *
 * WHAT IS RIGHT. A tie has one winner (Rule 3.2a(3) and (5): a match is won once, and its result is final). So whichever way two presses
 * fall:
 *   - a result already in is not replaced or taken off by a desk that never saw it. The one write of a first result says so ("no
 *     result landed while this waited", "That tie already has a result. Change it on the draw."), and Undo promises to take back "the
 *     result of the tie the secretary was looking at, or nothing";
 *   - the desk that is refused is told in words, and Recent changes holds no line for something that did not happen;
 *   - a result that stands has its draw written down, so a card corrected later cannot move the tie from under it.
 *
 * THE DRAW, BY HAND (as in the two files above). A medal, then a bracket, top four: Ann 70, Bob 72, Cal 74, Dee 77, Eve 78. First
 * against fourth: ANN v DEE, Bob v Cal. Eve's card was added up wrong and is a 71: Ann 70, Eve 71, Bob 72, Cal 74, so ANN v CAL.
 *
 * THE LANDING IS REAL. The app's client is wrapped so the second desk's press runs, whole, at one exact point of the first's: as it
 * goes to take the tournament's lock, or as it goes to look for a result already in. Nothing is held at either point, so nothing waits.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/two-desks-on-one-tie.audit.test.ts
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

const TAG = "zz-two-desks-one-tie";
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();
let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { recordTieResult, saveScorecard, setBracketWinner, setRoundClosed } = await import("@/app/actions/tournament");
const { undoTieResult } = await import("@/app/actions/knockout-results");
const { loadEventStateUncached } = await import("@/lib/services/tournament");

/** Fixtures and reads: a plain client, so nothing here ever fires an arm. */
const watch = new PrismaClient();

type Answer = { ok: boolean; error?: string; said?: string };
const ROUND = { Ann: 70, Bob: 72, Cal: 74, Dee: 77, Eve: 78 };
type Who = keyof typeof ROUND;
type Finalist = "Ann" | "Dee";
/** A whole card adding up to `total` on a par of 72: fours, with the odd strokes on the last holes. */
const card = (total: number) => Array.from({ length: 18 }, (_, i) => 4 + (17 - i < Math.abs(total - 72) ? Math.sign(total - 72) : 0));
const FIRST = "winners-0-0";
const OLD = ["Ann v Dee", "Bob v Cal"];
const NEW = ["Ann v Cal", "Eve v Bob"];
const ALREADY = /already has a result/i;

let organizationId = "";
let n = 0;

/** The medal and its bracket, every card in, nothing played. Closed: the draw is published and written down. Open: it is read off the cards. */
async function medal(closed: boolean) {
  n += 1;
  const { id: eventId } = await watch.event.create({
    data: {
      organizationId, name: `${TAG} ${n}`, status: "live", shape: "series", dates: "", course: "", city: "", address: "", regDeadline: "",
      format: "stroke", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", shareToken: `${TAG}-${process.pid}-${n}-${Date.now()}`,
    },
    select: { id: true },
  });
  const groupId = (await watch.group.create({ data: { eventId, name: "A", position: 0 } })).id;
  const stageId = (await watch.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" } })).id;
  await watch.stage.create({ data: { eventId, position: 1, type: "Bracket Stage", format: "Match Play", holes: 18 } });
  const id = {} as Record<Who, string>;
  for (const [i, w] of (Object.keys(ROUND) as Who[]).entries()) {
    id[w] = (await watch.player.create({ data: { eventId, groupId, name: `${TAG} ${w}`, email: at(`${eventId}.${w}`), handicap: 0, seed: i + 1, status: "confirmed" } })).id;
    await watch.scorecard.create({ data: { eventId, stageId, playerId: id[w], strokes: JSON.stringify(card(ROUND[w])) } });
  }
  session = { eventId, email: at("staff"), viewRole: "admin", name: `${TAG} staff`, role: "admin", userId: `${TAG}-user`, accountId: "" };
  if (closed) expect((await setRoundClosed(stageId, true, true)).ok, "FIXTURE: the medal closes").toBe(true);
  expect(await ties(eventId), "FIXTURE: Ann v Dee, Bob v Cal").toEqual(OLD);
  return { eventId, stageId, id };
}
type World = Awaited<ReturnType<typeof medal>>;

async function ties(eventId: string): Promise<string[]> {
  const state = (await loadEventStateUncached(eventId))!;
  return state.brackets.winners.rounds[0].matches.map((m) => [m.a.name, m.b.name].map((x) => x.replace(`${TAG} `, "")).join(" v "));
}
const results = (eventId: string) => watch.bracketWinner.findMany({ where: { eventId }, select: { key: true, winnerId: true } });
/** What Recent changes says of knockout results, oldest first, by kind. */
const recorded = async (eventId: string) =>
  (await watch.auditLog.findMany({ where: { eventId, action: { startsWith: "knockout." } }, orderBy: { createdAt: "asc" }, select: { action: true } })).map((l) => l.action);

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

/* ---- the presses, each as its screen sends it: the tie, and the two players it drew ---- */

const pair = (w: World) => [w.id.Ann, w.id.Dee];
type Press = (w: World, winner: Finalist) => Promise<Answer>;
const DOORS: Record<"the draw" | "the To play list", Press> = {
  "the draw": (w, winner) => setBracketWinner(FIRST, w.id[winner], pair(w)),
  "the To play list": (w, winner) => recordTieResult({ key: FIRST, players: pair(w), winnerId: w.id[winner], how: "played", margin: "2&1" }),
};
type Door = keyof typeof DOORS;
/** Taking Ann's result back: Undo on Score entry, and the draw's own press on the winner it shows. */
const TAKE_BACK: Record<"Undo on Score entry" | "the draw, Ann pressed again", (w: World) => Promise<Answer>> = {
  "Undo on Score entry": (w) => undoTieResult({ key: FIRST, players: pair(w) }),
  "the draw, Ann pressed again": (w) => setBracketWinner(FIRST, w.id.Ann, pair(w)),
};
type Back = keyof typeof TAKE_BACK;

/** The first desk goes to take the tournament's lock: everything it asks before it has been asked, and it holds nothing. */
const atTheLock: Fires = (_model, operation, args) => takesTheEventLock(operation, args);
/** The draw's press has read the draw, with no result on the tie, and goes to look for one (or, asking only there, to the lock). */
const asItLooksForAResult: Fires = (model, operation, args) => (model === "BracketWinner" && operation === "findFirst") || atTheLock(model, operation, args);

/** One desk presses; the other's press runs whole at `when`. Both answers. */
async function meet(when: Fires, first: () => Promise<Answer>, lands: () => Promise<Answer>): Promise<{ first: Answer; landed: Answer }> {
  const other: { landed?: Answer } = {};
  raced.arms.push({
    when,
    run: () =>
      landsFreely(async () => {
        other.landed = await answered(lands);
      }),
  });
  const answer = await answered(first);
  expect(raced.ran, "STAGING: the first desk never reached the point the other lands at, so nothing met").toBe(1);
  if (!other.landed) throw new Error(`STAGING: the other desk's press did not finish (${JSON.stringify(answer)})`);
  return { first: answer, landed: other.landed };
}

async function cleanup() {
  const clubs = await watch.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  await watch.event.deleteMany({ where: { organizationId: { in: clubs.map((c) => c.id) } } });
  await watch.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
beforeAll(async () => {
  await cleanup();
  organizationId = (await watch.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
}, 60_000);
beforeEach(() => {
  raced.arms = [];
  raced.ran = 0;
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await watch.$disconnect();
  }
});

describe("one desk says Ann won, the other says Dee won, and the tie had no result", () => {
  const MEETINGS: { lands: Door; waits: Door }[] = [
    { lands: "the To play list", waits: "the To play list" },
    { lands: "the draw", waits: "the draw" },
    { lands: "the draw", waits: "the To play list" },
    { lands: "the To play list", waits: "the draw" },
  ];

  it.each(MEETINGS)("CONTROL T1. Ann from $lands is in as Dee from $waits takes the lock: Ann stands, and the second desk is told", async ({ lands, waits }) => {
    const w = await medal(true);
    const met = await meet(atTheLock, () => DOORS[waits](w, "Dee"), () => DOORS[lands](w, "Ann"));
    expect(met.landed.ok, `STAGING: ${JSON.stringify(met.landed)}`).toBe(true);
    refusedInWords(met.first, "Dee was recorded over Ann, whose result was already in");
    expect(met.first.error).toMatch(ALREADY);
    expect(await results(w.eventId)).toEqual([{ key: FIRST, winnerId: w.id.Ann }]);
    expect(await recorded(w.eventId), "one result, one line").toEqual(["knockout.result"]);
    expect(await ties(w.eventId)).toEqual(OLD);
  });

  it("T2. the draw: Ann lands after Dee's press has read the draw with no result on it: Ann stands, and the second desk is told", async () => {
    const w = await medal(true);
    const met = await meet(asItLooksForAResult, () => DOORS["the draw"](w, "Dee"), () => DOORS["the draw"](w, "Ann"));
    expect(met.landed.ok, `STAGING: ${JSON.stringify(met.landed)}`).toBe(true);
    expect(await results(w.eventId), "a result neither desk's page had shown was changed to the other player, and both were told yes").toEqual([{ key: FIRST, winnerId: w.id.Ann }]);
    refusedInWords(met.first, "Dee was recorded over Ann, whose result was already in");
    expect(await recorded(w.eventId), "one result, one line").toEqual(["knockout.result"]);
  });

  it("T3. the draw, and both desks press ANN: she has won, whichever is second; two desks agreeing never take the result off", async () => {
    const w = await medal(true);
    const met = await meet(asItLooksForAResult, () => DOORS["the draw"](w, "Ann"), () => DOORS["the draw"](w, "Ann"));
    expect(met.landed.ok, `STAGING: ${JSON.stringify(met.landed)}`).toBe(true);
    expect(await results(w.eventId), "the second 'Ann won' was read as taking Ann's result back").toEqual([{ key: FIRST, winnerId: w.id.Ann }]);
    expect(await recorded(w.eventId), "nobody took a result back").toEqual(["knockout.result"]);
    // Either answer is honest: it is recorded, or somebody has recorded it already.
    if (!met.first.ok) refusedInWords(met.first, "the second desk");
  });

  it("CONTROL T3. nobody else at the desk: Ann pressed, seen, and pressed again is taken back", async () => {
    const w = await medal(true);
    expect(await answered(() => DOORS["the draw"](w, "Ann"))).toMatchObject({ ok: true });
    expect(await results(w.eventId)).toEqual([{ key: FIRST, winnerId: w.id.Ann }]);
    expect(await answered(() => DOORS["the draw"](w, "Ann"))).toMatchObject({ ok: true });
    expect(await results(w.eventId)).toEqual([]);
    expect(await recorded(w.eventId)).toEqual(["knockout.result", "knockout.undo"]);
  });
});

describe("Ann's result is in; one desk takes it back while the other records Dee", () => {
  const annIsIn = async (closed: boolean) => {
    const w = await medal(closed);
    expect(await answered(() => DOORS["the draw"](w, "Ann")), "FIXTURE: Ann beat Dee is recorded").toMatchObject({ ok: true });
    return w;
  };
  const BACKS = Object.keys(TAKE_BACK) as Back[];

  it.each(BACKS)("T4. %s, and the other desk's change to Dee lands first: Dee stands, for nobody asked to take Dee's result back", async (back) => {
    const w = await annIsIn(true);
    const met = await meet(atTheLock, () => TAKE_BACK[back](w), () => DOORS["the draw"](w, "Dee"));
    expect(met.landed.ok, `STAGING: ${JSON.stringify(met.landed)}`).toBe(true);
    expect(await results(w.eventId), "taking Ann's result back took Dee's off, which this desk had never seen").toEqual([{ key: FIRST, winnerId: w.id.Dee }]);
    refusedInWords(met.first, "a result this desk never saw was taken back");
    expect(await recorded(w.eventId), "Recent changes says Ann's result was taken back, and it had already gone").toEqual(["knockout.result", "knockout.result"]);
  });

  it.each(BACKS)("CONTROL T4. %s, with nobody else at the desk: taken back, on the record", async (back) => {
    const w = await annIsIn(true);
    expect(await answered(() => TAKE_BACK[back](w))).toMatchObject({ ok: true });
    expect(await results(w.eventId)).toEqual([]);
    expect(await recorded(w.eventId)).toEqual(["knockout.result", "knockout.undo"]);
  });

  it("CONTROL T5. Dee from the To play list, and the other desk's Undo lands first: the tie is free, so Dee is recorded", async () => {
    const w = await annIsIn(true);
    const met = await meet(atTheLock, () => DOORS["the To play list"](w, "Dee"), () => TAKE_BACK["Undo on Score entry"](w));
    expect([met.landed.ok, met.first.ok], JSON.stringify(met)).toEqual([true, true]);
    expect(await results(w.eventId)).toEqual([{ key: FIRST, winnerId: w.id.Dee }]);
    expect(await recorded(w.eventId), "as it happened").toEqual(["knockout.result", "knockout.undo", "knockout.result"]);
  });

  it("CONTROL T6. Undo, and Dee from the To play list lands first: Dee is refused, for Ann's result is still in, and then it is taken back", async () => {
    const w = await annIsIn(true);
    const met = await meet(atTheLock, () => TAKE_BACK["Undo on Score entry"](w), () => DOORS["the To play list"](w, "Dee"));
    refusedInWords(met.landed, "Dee was recorded over Ann from the list");
    expect(met.landed.error).toMatch(ALREADY);
    expect(met.first.ok, JSON.stringify(met.first)).toBe(true);
    expect(await results(w.eventId)).toEqual([]);
    expect(await recorded(w.eventId)).toEqual(["knockout.result", "knockout.undo"]);
  });

  /**
   * The draw changed from Ann to Dee, and the other desk's Undo lands first. Recording Dee is then a FIRST result, on a tie that is
   * free again. Taking the only result back had re-opened a draw not yet published (`clearTieResult`), so a first result has to write
   * it down again, or the next card moves the tie from under it.
   */
  it.each([
    { row: "T7. the medal still open, so the draw is not published", closed: false },
    { row: "CONTROL T7. the medal closed, so the draw is published and stays written down", closed: true },
  ])("$row: the change to Dee stands on Ann v Dee through Eve's 71, or it is refused and nothing stands", async ({ closed }) => {
    const w = await annIsIn(closed);
    const met = await meet(atTheLock, () => DOORS["the draw"](w, "Dee"), () => TAKE_BACK["Undo on Score entry"](w));
    expect(met.landed.ok, `STAGING: ${JSON.stringify(met.landed)}`).toBe(true);
    const after = await results(w.eventId);
    expect((await saveScorecard(w.stageId, w.id.Eve, card(71))).ok, "FIXTURE: Eve's 71 is kept").toBe(true);
    if (after.length === 0) {
      refusedInWords(met.first, "the change to Dee");
      expect(await ties(w.eventId), "nothing is played, so Eve's 71 draws again").toEqual(NEW);
      return;
    }
    expect(after).toEqual([{ key: FIRST, winnerId: w.id.Dee }]);
    expect(met.first.ok, JSON.stringify(met.first)).toBe(true);
    expect(await ties(w.eventId), "Dee beat Ann is recorded, and Eve's 71 put Cal in Dee's place: the result was stored with no draw written down").toEqual(OLD);
    expect(await results(w.eventId)).toEqual(after);
  });
});
