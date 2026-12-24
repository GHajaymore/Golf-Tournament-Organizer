import "dotenv/config";
import { createElement, type ReactElement } from "react";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { landsFreely, takesTheEventLock } from "./lands-in-between";
import { act, pressable, type Pressable } from "./pressable";

/**
 * THE DESK RECORDS A TIE WHILE A PLAYER'S REPORT OF IT WAITS: STORED, AND TOLD (Golf Product Lead, 24 Dec 2026, sixteenth sheet, rows
 * Q1 to Q8). Written by the Test Engineer on real rows before the cure; the rows marked "addendum" are the sheet's own addendum's, added
 * or put right with the cure.
 *
 * A result recorded at the desk answers the tie's report and takes it off. The result is the Committee's and stands; but the report went
 * without a word, so a desk that had never read it did not know that the other player claims to have won. Now the yes says what the report
 * said, read off its row under the event's lock, and a report that named the OTHER winner leaves a line on Recent changes as well.
 *
 * THE DRAW, BY HAND. A medal, then a bracket, top four: Ann 70, Bob 72, Cal 74, Dee 77. First against fourth: ANN v DEE, Bob v Cal.
 * The desk always records ANN. The report was sent at five past ten at a club in New York, four hours behind in June: 14:05 UTC.
 *
 * WHICH FIELD THE WORDS TRAVEL IN IS THE BUILDER'S. So they are looked for anywhere in the club's answer, and then on the screen that
 * pressed: the real screen, handed that very answer.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-report-the-desk-answers-is-told.audit.test.ts
 */

type Fires = (model: string, operation: string, args: unknown) => boolean;
/** One-shot: the first query that `when` matches runs `run` to its end, then goes on; a `run` that throws is that query failing. */
const raced = vi.hoisted(() => ({ arms: [] as { when: Fires; run: () => Promise<void> }[], ran: 0 }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  return {
    prisma: new Client().$extends({
      query: {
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

const TAG = "zz-told-what-waited";
let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  useSearchParams: () => null,
}));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} }));

/** The doors are the club's own. Only while a screen is up (`answer`) is its press handed the answer the club has given already. */
const onScreen = vi.hoisted(() => ({ answer: null as unknown, sent: [] as unknown[][] }));
vi.mock("@/app/actions/tournament", async (original) => {
  const real = await original<typeof import("@/app/actions/tournament")>();
  const heard =
    <Asked extends unknown[], Said>(name: string, door: (...asked: Asked) => Promise<Said>) =>
    async (...asked: Asked): Promise<Said> => {
      if (onScreen.answer === null) return door(...asked);
      onScreen.sent.push([name, ...asked]);
      return onScreen.answer as Said;
    };
  return {
    ...real,
    approveBracketReport: heard("approveBracketReport", real.approveBracketReport),
    recordTieResult: heard("recordTieResult", real.recordTieResult),
    setBracketWinner: heard("setBracketWinner", real.setBracketWinner),
  };
});

const { approveBracketReport, recordTieResult, reportBracketResult, setBracketWinner, setRoundClosed } = await import("@/app/actions/tournament");
const { loadEventStateUncached } = await import("@/lib/services/tournament");
const { bracketDraws } = await import("@/lib/domain/my-tie");
const { scoreEntryTies } = await import("@/lib/domain/knockout-ties");
const { toPlay } = await import("@/lib/domain/knockout-play-by");
const { BracketClient } = await import("@/components/BracketClient");
const { KnockoutTies } = await import("@/components/KnockoutTies");
const { KnockoutToPlay } = await import("@/components/KnockoutToPlay");

/** Fixtures and reads: a plain client, so nothing here ever fires an arm. */
const watch = new PrismaClient();

type Answer = { ok: boolean; error?: string };
const ROUND = { Ann: 70, Bob: 72, Cal: 74, Dee: 77 };
type Who = keyof typeof ROUND;
type Finalist = "Ann" | "Dee";
/** A whole card adding up to `total` on a par of 72: fours, with the odd strokes on the last holes. */
const card = (total: number) => Array.from({ length: 18 }, (_, i) => 4 + (17 - i < Math.abs(total - 72) ? Math.sign(total - 72) : 0));
const FIRST = "winners-0-0";
const ANN = `${TAG} Ann`;
const DEE = `${TAG} Dee`;
const PAIR = `${ANN} v ${DEE}`;

/* ---- the ruling's sentences, written out and not imported ---- */

/** The report named the other winner. `how`: what it said. */
const SET_ASIDE = (how: string) => `${how} at 10:05. That report was set aside: ${ANN} is recorded as the winner. Ask both players if you had not seen it.`;
const ANSWERED = (how: string) => `${how} at 10:05: the same winner, so that report is answered.`;
const NOT_RECORDED = (margin: string) => ` Its margin, ${margin}, was not recorded.`;
/** Its line on Recent changes. */
const LINE = (how: string) => `Report set aside: ${how} at 10:05; the club recorded ${ANN} as the winner.`;
const GOES_THROUGH = `Semi-finals: ${ANN} goes through.`;
/** Any of those, about any report. */
const OF_A_REPORT = / reported |set aside|is answered|Its margin/;

let organizationId = "";
let n = 0;

/** The medal closed, so the draw is published; Ann v Dee and Bob v Cal, nothing played, nothing reported. */
async function medal() {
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
    id[w] = (await watch.player.create({ data: { eventId, groupId, name: `${TAG} ${w}`, email: `${TAG}.${eventId}.${w}@example.invalid`.toLowerCase(), handicap: 0, seed: i + 1, status: "confirmed" } })).id;
    await watch.scorecard.create({ data: { eventId, stageId, playerId: id[w], strokes: JSON.stringify(card(ROUND[w])) } });
  }
  session = { eventId, email: `${TAG}.staff@example.invalid`, viewRole: "admin", name: `${TAG} staff`, role: "admin", userId: `${TAG}-user`, accountId: "" };
  expect((await setRoundClosed(stageId, true, true)).ok, "FIXTURE: the medal closes").toBe(true);
  const state = (await loadEventStateUncached(eventId))!;
  expect(state.brackets.winners.rounds[0].matches.map((m) => `${m.a.name} v ${m.b.name}`), "FIXTURE").toEqual([PAIR, `${TAG} Bob v ${TAG} Cal`]);
  return { eventId, id };
}
type World = Awaited<ReturnType<typeof medal>>;
const pair = (w: World) => [w.id.Ann, w.id.Dee];

async function answered(press: () => Promise<Answer>): Promise<Answer> {
  try {
    return await press();
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

type Report = { by: Finalist; winner: Finalist; margin: string };
/** Sent from the player's own phone through the app's own press, and set back to five past ten with its line, as one instant. */
async function reports(w: World, r: Report): Promise<void> {
  const desk = session;
  session = { eventId: w.eventId, email: `${TAG}.${w.eventId}.${r.by}@example.invalid`.toLowerCase(), viewRole: "player", name: `${TAG} ${r.by}`, role: "player", userId: `${TAG}-${r.by}`, accountId: "" };
  try {
    expect(await answered(() => reportBracketResult(FIRST, w.id[r.winner], r.margin, pair(w))), `FIXTURE: ${r.by} reports that ${r.winner} won`).toEqual({ ok: true });
  } finally {
    session = desk;
  }
  const row = await watch.bracketReport.findFirstOrThrow({ where: { eventId: w.eventId } });
  const then = { createdAt: new Date("2026-06-12T14:05:00Z") };
  await watch.bracketReport.update({ where: { id: row.id }, data: then });
  const lines = await watch.auditLog.updateMany({ where: { eventId: w.eventId, action: "knockout.report", createdAt: row.createdAt }, data: then });
  expect(lines.count, "FIXTURE: the report's own line, at the report's own instant").toBe(1);
}
async function reported(r: Report): Promise<World> {
  const w = await medal();
  await reports(w, r);
  return w;
}

/* ---- the three doors, each as its screen sends it: Ann, from a page that showed no result ---- */

type Door = "the draw" | "the To play list" | "Score entry";
const EVERY_DOOR: { door: Door }[] = [{ door: "the draw" }, { door: "the To play list" }, { door: "Score entry" }];
/** Where a margin can be given with the winner. The draw's names carry none. */
const LISTS: Door[] = ["the To play list", "Score entry"];
const EVERYWHERE: Door[] = ["the draw", ...LISTS];

const asTheDrawSends = (w: World): [string, string, string[], string] => [FIRST, w.id.Ann, pair(w), ""];
const asAListSends = (w: World, margin: string) => ({ key: FIRST, players: pair(w), winnerId: w.id.Ann, how: "played", margin, showed: "" });
const asks = (w: World, door: Door, margin: string): Promise<Answer> => (door === "the draw" ? setBracketWinner(...asTheDrawSends(w)) : recordTieResult(asAListSends(w, margin)));
const recordsAnn = (w: World, door: Door, margin = "") => answered(() => asks(w, door, margin));

/** Everything the club's answer says, in whichever field. */
const words = (a: Answer) => JSON.stringify(a);
const results = (w: World) => watch.bracketWinner.findMany({ where: { eventId: w.eventId }, select: { key: true, winnerId: true, result: true } });
const annIsIn = (w: World, margin = "") => [{ key: FIRST, winnerId: w.id.Ann, result: margin }];
const waiting = (w: World) => watch.bracketReport.findMany({ where: { eventId: w.eventId }, select: { reportedById: true, winnerId: true, result: true } });
/** What Recent changes says of the knockout, in no order, the players' own reports left out. */
const recentChanges = async (w: World) =>
  (await watch.auditLog.findMany({ where: { eventId: w.eventId, action: { startsWith: "knockout." } }, select: { action: true, detail: true } }))
    .filter((l) => l.action !== "knockout.report")
    .map((l) => l.detail)
    .sort();
const resultsLine = (door: Door, margin = "") => (door === "the draw" ? `Semi-finals: ${ANN} beat ${DEE}, recorded on the draw (it had no result)` : `Semi-finals: ${ANN} beat ${DEE}${margin ? ` ${margin}` : ""}, recorded (it had no result)`);

async function cleanup() {
  const clubs = await watch.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  await watch.event.deleteMany({ where: { organizationId: { in: clubs.map((c) => c.id) } } });
  await watch.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
beforeAll(async () => {
  await cleanup();
  organizationId = (await watch.organization.create({ data: { name: `${TAG} club`, kind: "club", timeZone: "America/New_York" } })).id;
}, 60_000);
beforeEach(() => {
  raced.arms = [];
  raced.ran = 0;
  onScreen.answer = null;
  onScreen.sent = [];
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await watch.$disconnect();
  }
});

const DEE_WON: Report = { by: "Dee", winner: "Dee", margin: "1 up" };
const DEE_SAID = `${DEE} reported beating ${ANN} 1 up`;
const DEE_LOST: Report = { by: "Dee", winner: "Ann", margin: "2&1" };
const DEE_CONCEDES = `${DEE} reported losing to ${ANN} 2&1`;
const ANN_WON: Report = { by: "Ann", winner: "Ann", margin: "3&2" };
const ANN_SAID = `${ANN} reported beating ${DEE} 3&2`;

/** What a row says that was left from before a report kept its two players, on a draw nobody can say the earlier shape of. */
type LeftRow = { reportedById: string; reportedBy: string; winnerId: string; result: string; players: string };
const BOB = `${TAG} Bob`;
/** Bob lost to Ann, who is still in the tie: who won and who reported are both known, and Bob is not in the tie. */
const bobsLoss = (w: World): LeftRow => ({ reportedById: w.id.Bob, reportedBy: BOB, winnerId: w.id.Ann, result: "2&1", players: "" });
/** Bob won, and nothing says against whom. */
const bobsWin = (w: World): LeftRow => ({ reportedById: w.id.Bob, reportedBy: BOB, winnerId: w.id.Bob, result: "2&1", players: "" });
/** The one row that waits is made into `its`, still sent at 10:05. */
async function isLeft(its: (w: World) => LeftRow): Promise<World> {
  const w = await reported(ANN_WON);
  await watch.event.update({ where: { id: w.eventId }, data: { bracketDrawWas: "" } });
  const { count } = await watch.bracketReport.updateMany({ where: { eventId: w.eventId }, data: its(w) });
  expect(count, "FIXTURE: one report waits").toBe(1);
  return w;
}
/** The second addendum's sentence, G2: the line where the other player cannot be named, whoever writes it. */
const THEIR_TIE = (who: string) => `Report set aside: ${who}'s report of their tie, after the draw changed; that place now holds ${PAIR}.`;

/** The result's own line says a margin as golf writes it; the tie keeps it as it was typed. */
const AS_WRITTEN: Record<string, string> = { "3 & 2": "3&2", "1up": "1 up" };
/** One row of the ruling's table: the report that waits, the margin the desk gives, what it is told, and the line, if any. */
type Row = { row: string; report: Report; margin: string; doors: Door[]; told: string; line: string };
const ROWS: Row[] = [
  { row: "Q2. Dee says that she won, 1 up", report: DEE_WON, margin: "", doors: EVERYWHERE, told: SET_ASIDE(DEE_SAID), line: LINE(DEE_SAID) },
  { row: "Q2, reported by the loser's side: Ann says that she lost, 1 up", report: { by: "Ann", winner: "Dee", margin: "1 up" }, margin: "", doors: EVERYWHERE, told: SET_ASIDE(`${ANN} reported losing to ${DEE} 1 up`), line: LINE(`${ANN} reported losing to ${DEE} 1 up`) },
  { row: "Q3. Dee says that she lost, 2&1, and no margin is recorded", report: DEE_LOST, margin: "", doors: EVERYWHERE, told: ANSWERED(DEE_CONCEDES) + NOT_RECORDED("2&1"), line: "" },
  { row: "Q4. Ann says that she won 3&2, and 3&2 is recorded with her", report: ANN_WON, margin: "3&2", doors: LISTS, told: ANSWERED(ANN_SAID), line: "" },
  // The draw's press carries no margin, so there the same report is answered without its own.
  { row: "Q4, on the draw, where no margin goes with a name", report: ANN_WON, margin: "", doors: ["the draw"], told: ANSWERED(ANN_SAID) + NOT_RECORDED("3&2"), line: "" },
  // Not in the ruling's table; from its words: the margin is said where the one recorded is not the report's, and only there.
  { row: "the winner agreed and the margin not: 3&2 recorded over Dee's 2&1", report: DEE_LOST, margin: "3&2", doors: LISTS, told: ANSWERED(DEE_CONCEDES) + NOT_RECORDED("2&1"), line: "" },
  { row: "the winner agreed, and the report gave no margin", report: { ...DEE_LOST, margin: "" }, margin: "", doors: EVERYWHERE, told: ANSWERED(`${DEE} reported losing to ${ANN}`), line: "" },
  { row: "addendum 2. the winner agreed, the report gave no margin and the desk gave 3&2: no more is said", report: { ...DEE_LOST, margin: "" }, margin: "3&2", doors: LISTS, told: ANSWERED(`${DEE} reported losing to ${ANN}`), line: "" },
  // Addendum 1: one margin in two spellings is one margin, for this comparison. The report is said as it was typed, and the desk's is stored so.
  { row: "addendum 1. the report said 3 and 2 and the desk 3&2: one margin", report: { ...ANN_WON, margin: "3 and 2" }, margin: "3&2", doors: LISTS, told: ANSWERED(`${ANN} reported beating ${DEE} 3 and 2`), line: "" },
  { row: "addendum 1. the report said 3&2 and the desk 3 & 2: one margin", report: ANN_WON, margin: "3 & 2", doors: LISTS, told: ANSWERED(ANN_SAID), line: "" },
  { row: "addendum 1. the report said 1 UP and the desk 1up: one margin", report: { ...ANN_WON, margin: "1 UP" }, margin: "1up", doors: LISTS, told: ANSWERED(`${ANN} reported beating ${DEE} 1 UP`), line: "" },
  { row: "CONTROL addendum 1. the report said 3 and 2 and the desk 2&1: another margin", report: { ...ANN_WON, margin: "3 and 2" }, margin: "2&1", doors: LISTS, told: ANSWERED(`${ANN} reported beating ${DEE} 3 and 2`) + NOT_RECORDED("3 and 2"), line: "" },
];

describe("Ann is recorded while a report of the tie waits: the result stands, and the answer says what the report said", () => {
  it.each(EVERY_DOOR)("CONTROL Q1. $door, and nothing waits: Ann is recorded, and nothing is said of a report", async ({ door }) => {
    const w = await medal();
    const yes = await recordsAnn(w, door);
    expect(yes).toMatchObject({ ok: true });
    expect(await results(w)).toEqual(annIsIn(w));
    expect(words(yes)).not.toMatch(OF_A_REPORT);
    expect(await recentChanges(w)).toEqual([resultsLine(door)]);
  });

  it.each(ROWS.flatMap((r) => r.doors.map((door) => ({ door, ...r }))))("$row; from $door", async ({ door, report, margin, told, line }) => {
    const w = await reported(report);
    const yes = await recordsAnn(w, door, margin);
    // CONTROLS: stored as today. Never refused, the report answered, and the report's margin never copied in.
    expect(yes, "the Committee's result was refused for a player's claim").toMatchObject({ ok: true });
    expect(await results(w), "the winner the desk pressed, with the margin the desk gave and no other").toEqual(annIsIn(w, margin));
    expect(await waiting(w)).toEqual([]);
    expect(words(yes), "the report went without a word to the desk that answered it").toContain(told);
    if (!told.includes("Its margin")) expect(words(yes), "a margin is said not to be recorded, and it was, or there was none").not.toContain("Its margin");
    expect(await recentChanges(w), line ? "one more line, for the claim that was set aside" : "no line more than the result's").toEqual([resultsLine(door, AS_WRITTEN[margin] ?? margin), ...(line ? [line] : [])].sort());
  });

  /**
   * ADDENDUM 3. A report left from before the draw changed is of ANOTHER tie, as its row says, and `two-desks-on-one-tie` holds that
   * nothing is said of it beside a later report. The desk that answers it is told what it was, and it goes on the record in the line
   * Approve writes for one; it is never told as a report of this tie, for Ann never reported beating Dee. Where nothing says against whom,
   * the words name nobody and the line is still there (second addendum, G2: a report never goes without a trace).
   */
  const NOBODY_NAMED = "A report from before the draw changed was set aside.";
  const LEFT: { row: string; its: (w: World) => LeftRow; how: string }[] = [
    { row: "Ann's, of beating Bob", its: (w) => ({ reportedById: w.id.Ann, reportedBy: ANN, winnerId: w.id.Ann, result: "3&2", players: `${w.id.Ann}|${w.id.Bob}` }), how: `${ANN} reported beating ${TAG} Bob 3&2` },
    { row: "Bob's, of losing to Cal, so neither is in this tie", its: (w) => ({ reportedById: w.id.Bob, reportedBy: `${TAG} Bob`, winnerId: w.id.Cal, result: "2&1", players: `${w.id.Bob}|${w.id.Cal}` }), how: `${TAG} Bob reported losing to ${TAG} Cal 2&1` },
    // Two from before a report kept its two players. The first says who won, so whom Bob lost to is known; the second does not.
    { row: "Bob's, of losing to Ann, its two players never kept", its: bobsLoss, how: `${BOB} reported losing to ${ANN} 2&1` },
    { row: "G2. Bob's, that he won, and nothing says against whom", its: bobsWin, how: "" },
  ];
  it.each(LEFT.flatMap((r) => EVERY_DOOR.map(({ door }) => ({ door, ...r }))))("addendum 3. $door, and a report left from another tie waits: $row", async ({ door, its, how }) => {
    const w = await isLeft(its);
    const yes = await recordsAnn(w, door);
    expect(yes).toMatchObject({ ok: true });
    expect(await results(w)).toEqual(annIsIn(w));
    expect(await waiting(w)).toEqual([]);
    expect(words(yes)).toContain(how ? `A report from before the draw changed was set aside: ${how} at 10:05.` : NOBODY_NAMED);
    expect(words(yes), "told as a report of this tie").not.toMatch(/That report was set aside|is recorded as the winner|is answered|Its margin/);
    const line = how ? `Report set aside: ${how} at 10:05; the draw changed and that place now holds ${PAIR}.` : THEIR_TIE(BOB);
    expect(await recentChanges(w), "the report went, and nothing on the record says so").toEqual([resultsLine(door), line].sort());
  });

  /** Who is who is asked by id, and each is called what he is called now: a club corrects a name, and two players may have one. */
  it.each(EVERY_DOOR)("$door: Dee's name was corrected after she reported, and she is told of by the name she has now", async ({ door }) => {
    const w = await reported(DEE_WON);
    await watch.player.update({ where: { id: w.id.Dee }, data: { name: `${TAG} Deirdre` } });
    const how = `${TAG} Deirdre reported beating ${ANN} 1 up`;
    const yes = await recordsAnn(w, door);
    expect(yes).toMatchObject({ ok: true });
    expect(words(yes)).toContain(SET_ASIDE(how));
    expect((await recentChanges(w)).filter((l) => l.startsWith("Report set aside"))).toEqual([LINE(how)]);
  });
  it.each(EVERY_DOOR)("$door: Ann and Dee have one name, and Dee's report still names the other winner", async ({ door }) => {
    const w = await reported(DEE_WON);
    const JO = `${TAG} Jo`;
    await watch.player.updateMany({ where: { id: { in: pair(w) } }, data: { name: JO } });
    const yes = await recordsAnn(w, door);
    expect(yes).toMatchObject({ ok: true });
    expect(await results(w)).toEqual(annIsIn(w));
    expect(words(yes), "two players of one name were taken for one").toContain(`${JO} reported beating ${JO} 1 up at 10:05. That report was set aside: ${JO} is recorded as the winner.`);
    expect((await recentChanges(w)).filter((l) => l.startsWith("Report set aside"))).toHaveLength(1);
  });
  it.each(EVERY_DOOR)("$door: Ann and Dee have one name, and Dee reported that she lost: she is not said to have won", async ({ door }) => {
    const w = await reported(DEE_LOST);
    const JO = `${TAG} Jo`;
    await watch.player.updateMany({ where: { id: { in: pair(w) } }, data: { name: JO } });
    const yes = await recordsAnn(w, door);
    expect(yes).toMatchObject({ ok: true });
    expect(words(yes), "who won was told by the name").toContain(ANSWERED(`${JO} reported losing to ${JO} 2&1`));
  });
});

/** The desk goes to take the tournament's lock: everything it asks before it has been asked, and it holds nothing. */
const atTheLock: Fires = (_model, operation, args) => takesTheEventLock(operation, args);

describe("the report is the one read under the lock", () => {
  /** The desk presses; the report lands, whole, as that press goes to take the lock. */
  async function landsWhileAnnWaits(w: World, door: Door, r: Report): Promise<Answer> {
    raced.arms.push({ when: atTheLock, run: () => landsFreely(() => reports(w, r)) });
    const yes = await recordsAnn(w, door);
    expect(raced.ran, "STAGING: the desk never came to the lock, so nothing met").toBe(1);
    return yes;
  }

  it.each(EVERY_DOOR)("Q5. $door: Dee's report lands while the press waits, and is told all the same", async ({ door }) => {
    const w = await medal();
    const yes = await landsWhileAnnWaits(w, door, DEE_WON);
    expect(yes).toMatchObject({ ok: true });
    expect(await results(w)).toEqual(annIsIn(w));
    expect(await waiting(w)).toEqual([]);
    expect(words(yes), "a report that landed a moment before was answered unread").toContain(SET_ASIDE(DEE_SAID));
    expect(await recentChanges(w)).toEqual([resultsLine(door), LINE(DEE_SAID)].sort());
  });

  it.each(EVERY_DOOR)("Q5. $door: Dee corrects her 1 up to 2&1 while the press waits, and it is the 2&1 that is told and kept", async ({ door }) => {
    const w = await reported(DEE_WON);
    const yes = await landsWhileAnnWaits(w, door, { ...DEE_WON, margin: "2&1" });
    const now = `${DEE} reported beating ${ANN} 2&1`;
    expect(yes).toMatchObject({ ok: true });
    expect(words(yes)).toContain(SET_ASIDE(now));
    expect(words(yes), "the report as it was before the lock").not.toContain("1 up");
    expect(await recentChanges(w)).toEqual([resultsLine(door), LINE(now)].sort());
  });

  it.each(EVERY_DOOR)("Q7. $door: a colleague has recorded Ann since the page was loaded: nothing is written, this desk is told of no report, and there is one line", async ({ door }) => {
    const w = await reported(DEE_WON);
    const colleague = await recordsAnn(w, "the draw");
    expect(colleague, "FIXTURE: the colleague's press").toMatchObject({ ok: true });
    const before = { results: await results(w), lines: await recentChanges(w) };
    const second = await recordsAnn(w, door);
    // The draw's second "Ann won" is a yes; a list's is refused, because its margin was not recorded (thirteenth sheet, item 4).
    expect(second).toEqual(
      door === "the draw" ? { ok: true } : { ok: false, error: `That tie already has a result: ${ANN} beat ${DEE}, so nothing was recorded. Reload to see the draw as it is.` },
    );
    expect({ results: await results(w), lines: await recentChanges(w) }, "something was written by the second desk").toEqual(before);
    expect(words(colleague), "it was the colleague's press that answered the report").toContain(SET_ASIDE(DEE_SAID));
    expect(before.lines).toEqual([resultsLine("the draw"), LINE(DEE_SAID)].sort());
  });

  /** Item 3: "in the same transaction as the result". Its line failing takes the result with it, and the report goes on waiting. */
  it.each(EVERY_DOOR)("item 3. $door: the line about the report cannot be written, so nothing is recorded and Dee's report still waits", async ({ door }) => {
    const w = await reported(DEE_WON);
    raced.arms.push({
      when: (model, operation, args) => model === "AuditLog" && operation.startsWith("create") && JSON.stringify(args).includes("Report set aside: "),
      run: async () => {
        throw new Error("zz this line could not be written");
      },
    });
    const no = await recordsAnn(w, door);
    expect(raced.ran, "the claim that was set aside is on no line at all").toBe(1);
    expect(no.ok).toBe(false);
    expect(await results(w), "the claim was removed, the result stands, and nothing says so").toEqual([]);
    expect(await waiting(w)).toEqual([{ reportedById: w.id.Dee, winnerId: w.id.Dee, result: "1 up" }]);
    expect(await recentChanges(w)).toEqual([]);
  });
});

const showedAnns = (w: World) => ({ by: w.id.Ann, winnerId: w.id.Ann, margin: "3&2" });

describe("Approve answers its own report", () => {
  it("CONTROL Q8. Ann's 3&2 approved: Ann 3&2, the approved line only, and never told that its own report was set aside or answered", async () => {
    const w = await reported(ANN_WON);
    const yes = await answered(() => approveBracketReport(FIRST, showedAnns(w)));
    expect(yes).toMatchObject({ ok: true, winnerId: w.id.Ann });
    expect(await results(w)).toEqual(annIsIn(w, "3&2"));
    expect(await waiting(w)).toEqual([]);
    expect(words(yes)).not.toMatch(OF_A_REPORT);
    expect(await recentChanges(w)).toEqual([`Semi-finals: ${ANN} beat ${DEE} 3&2 — approved, as reported by ${ANN}`]);
  });

  /**
   * K1 (second review, 24 Dec 2026). Bob's report that he lost to Ann, from before a report kept its two players: Ann is in the tie, so
   * Approve takes it. It is the report approved, so it is not set aside as well, by the same press and on the next line. That a first
   * result at the desk DOES set this same row aside is the control: "Bob's, of losing to Ann", above, at each door.
   */
  it("K1. a report whose two players were never kept is approved: the approved line only, and not that it was set aside", async () => {
    const w = await isLeft(bobsLoss);
    const yes = await answered(() => approveBracketReport(FIRST, { by: w.id.Bob, winnerId: w.id.Ann, margin: "2&1" }));
    expect(yes).toMatchObject({ ok: true, winnerId: w.id.Ann });
    expect(await results(w)).toEqual(annIsIn(w, "2&1"));
    expect(await waiting(w)).toEqual([]);
    expect(words(yes)).not.toMatch(OF_A_REPORT);
    expect(await recentChanges(w), "one press, and the record says both that it was approved and that it was set aside").toEqual([`Semi-finals: ${ANN} beat ${DEE} 2&1 — approved, as reported by ${BOB}`]);
  });

  it("CONTROL G2. Approve on one that nothing says against whom: refused in its own words, with the very line a first result writes", async () => {
    const w = await isLeft(bobsWin);
    const no = await answered(() => approveBracketReport(FIRST, { by: w.id.Bob, winnerId: w.id.Bob, margin: "2&1" }));
    expect(no).toEqual({ ok: false, error: `The draw has changed since ${BOB} reported this result: that place now holds ${PAIR}, so the report was set aside and nothing was recorded.` });
    expect(await results(w)).toEqual([]);
    expect(await waiting(w)).toEqual([]);
    expect(await recentChanges(w)).toEqual([THEIR_TIE(BOB)]);
  });

  /** As a first result at the desk says it, above: a report set aside is told of by the name its reporter has now, whichever door sets it aside. */
  const ROB = `${TAG} Rob`;
  it.each([
    { row: "that he lost to Cal", winner: "Cal" as const, players: (w: World) => `${w.id.Bob}|${w.id.Cal}`, says: `${ROB} reported losing to ${TAG} Cal 2&1`, line: `Report set aside: ${ROB} reported losing to ${TAG} Cal 2&1 at 10:05; the draw changed and that place now holds ${PAIR}.` },
    { row: "that he won, and nothing says against whom", winner: "Bob" as const, players: () => "", says: `${ROB} reported this result`, line: THEIR_TIE(ROB) },
  ])("Bob's name was corrected after he reported $row: Approve refuses it, and the words and the line call him what he is called now", async ({ winner, players, says, line }) => {
    const w = await isLeft((at) => ({ reportedById: at.id.Bob, reportedBy: BOB, winnerId: at.id[winner], result: "2&1", players: players(at) }));
    await watch.player.update({ where: { id: w.id.Bob }, data: { name: ROB } });
    const no = await answered(() => approveBracketReport(FIRST, { by: w.id.Bob, winnerId: w.id[winner], margin: "2&1" }));
    expect(no).toEqual({ ok: false, error: `The draw has changed since ${says}: that place now holds ${PAIR}, so the report was set aside and nothing was recorded.` });
    expect(await results(w)).toEqual([]);
    expect(await recentChanges(w)).toEqual([line]);
  });
});

/**
 * ITEM 4: THE WORDS ARE WHERE THE PRESS WAS, AND ARE STILL THERE ONCE THE SAVE HAS DRAWN THE PAGE AGAIN. The real door answers first;
 * then the real screen is drawn as the desk had it, pressed as the desk pressed it, given that answer, and drawn again from the rows as
 * they are now. What it sent is what the door was asked, to the letter: no page says which report it showed.
 */
describe("the screen that pressed says it, and goes on saying it", () => {
  /** The page as it would be loaded this moment. The Bracket opens on the To play list; the drawing is its other view. */
  async function page(w: World, door: Door): Promise<ReactElement> {
    const state = (await loadEventStateUncached(w.eventId))!;
    const draws = bracketDraws(state.brackets);
    const margins = Object.fromEntries((await results(w)).map((r) => [r.key, r.result]));
    if (door === "Score entry") return createElement(KnockoutTies, scoreEntryTies(draws, await watch.bracketReport.findMany({ where: { eventId: w.eventId } }), margins));
    const { rounds, waiting: later } = toPlay(draws, {}, "2026-06-12", "en-GB");
    const groups = rounds.map((g) => ({ draw: "", round: g.round, playBy: g.playBy, ties: g.ties.map((m) => ({ key: m.key, a: { id: m.a.playerId!, name: m.a.name }, b: { id: m.b.playerId!, name: m.b.name } })) }));
    return createElement(BracketClient, {
      winners: state.brackets.winners,
      consolation: state.brackets.consolation,
      seeded: [true, false],
      results: margins,
      toPlay: door === "the To play list" ? createElement(KnockoutToPlay, { groups, waiting: later }) : undefined,
    });
  }

  type Screen = Awaited<ReturnType<typeof pressable>>;
  const settled = () => act(() => new Promise<void>((r) => void setTimeout(r, 0)));
  const onTheTie = (at: Pressable): boolean => at.getAttribute("data-tie") === FIRST || (at.parentNode !== null && onTheTie(at.parentNode));
  const typesMargin = (screen: Screen, box: string, margin: string) => {
    if (margin) screen.fire(screen.find(box, (at) => at.nodeName === "INPUT" && at.getAttribute("aria-label") === box), "onChange", { target: { value: margin } });
  };
  const PRESSES: Record<Door, (screen: Screen, w: World, margin: string) => void> = {
    "the draw": (screen) => screen.press(screen.find("Ann's place", (at) => at.nodeName === "BUTTON" && at.getAttribute("class") === "bracket-seat" && at.textContent.startsWith(ANN) && onTheTie(at))),
    "the To play list": (screen, w, margin) => {
      screen.fire(screen.find("Ann won", (at) => at.nodeName === "INPUT" && at.props.type === "radio" && at.props.value === w.id.Ann), "onChange");
      typesMargin(screen, `Margin, ${PAIR}`, margin);
      screen.fire(screen.find("the tie's form", (at) => at.nodeName === "FORM" && at.getAttribute("aria-label") === `Result, ${PAIR}`), "onSubmit", { preventDefault: () => {} });
    },
    "Score entry": (screen, _w, margin) => {
      typesMargin(screen, `Margin, ${PAIR} (optional)`, margin);
      screen.press(screen.button(`${ANN} won`));
    },
  };
  /** The yes each screen gives today, which the words about the report follow. The draw gives none: it shows the winner. */
  const USUAL: Record<Door, (margin: string) => string> = {
    "the draw": () => "",
    "the To play list": (margin) => `Recorded — Semi-finals: ${ANN} beat ${DEE}${margin ? ` ${margin}` : ""}.`,
    "Score entry": () => GOES_THROUGH,
  };

  /** Drawn, pressed, answered, and drawn again: what the page says at each of the last two, and what it sent. */
  async function plays(before: ReactElement, press: (screen: Screen) => void, answer: Answer, after: ReactElement) {
    onScreen.answer = answer;
    const screen = await pressable(before);
    try {
      press(screen);
      await settled();
      const atOnce = screen.text();
      screen.show(after);
      await settled();
      return { atOnce, drawnAgain: screen.text(), sent: onScreen.sent };
    } finally {
      screen.close();
      onScreen.answer = null;
    }
  }
  /** `shown`: the report on the page as the desk had it, or null for a page loaded before any; `report`: the one that waits by the press. */
  async function desk(door: Door, { shown, report, margin = "" }: { shown: Report | null; report: Report | null; margin?: string }) {
    const w = await medal();
    if (shown) await reports(w, shown);
    const before = await page(w, door);
    if (report && report !== shown) await reports(w, report);
    const yes = await recordsAnn(w, door, margin);
    expect(yes, "CONTROL: recorded").toMatchObject({ ok: true });
    const played = await plays(before, (screen) => PRESSES[door](screen, w, margin), yes, await page(w, door));
    expect(played.sent, "CONTROL: the page asks what the door was asked, and names no report").toEqual([door === "the draw" ? ["setBracketWinner", ...asTheDrawSends(w)] : ["recordTieResult", asAListSends(w, margin)]]);
    return played;
  }
  const times = (text: string, sentence: string) => text.split(sentence).length - 1;

  function saysIt(text: string, when: string, usual: string, told: string): void {
    expect(text, `CONTROL, ${when}: its usual yes`).toContain(usual);
    expect(times(text, told), `${when}: the words about the report, once`).toBe(1);
    expect(text, `${when}: they were run into a sentence of the screen's own`).not.toContain(`${told}.`);
    expect(text.indexOf(told), `${when}: they follow the usual yes`).toBeGreaterThanOrEqual(text.indexOf(usual) + usual.length);
  }

  it.each(EVERY_DOOR)("CONTROL Q1. $door, and nothing waited: its usual yes and no more", async ({ door }) => {
    const { atOnce, drawnAgain } = await desk(door, { shown: null, report: null });
    for (const text of [atOnce, drawnAgain]) {
      expect(text).toContain(USUAL[door](""));
      expect(text).not.toMatch(OF_A_REPORT);
    }
  });

  type Seen = { row: string; shown: Report | null; report: Report; margin: string; doors: Door[]; told: string };
  const SEEN: Seen[] = [
    { row: "Q2. the page showed no report", shown: null, report: DEE_WON, margin: "", doors: EVERYWHERE, told: SET_ASIDE(DEE_SAID) },
    { row: "Q3. the page showed no report", shown: null, report: DEE_LOST, margin: "", doors: EVERYWHERE, told: ANSWERED(DEE_CONCEDES) + NOT_RECORDED("2&1") },
    { row: "Q4. the page showed no report", shown: null, report: ANN_WON, margin: "3&2", doors: LISTS, told: ANSWERED(ANN_SAID) },
    { row: "Q6. the page SHOWED Dee's 1 up: the very same sentence", shown: DEE_WON, report: DEE_WON, margin: "", doors: EVERYWHERE, told: SET_ASIDE(DEE_SAID) },
    { row: "Q6. the page showed Dee's 1 up and her row says 2&1 now: the row's", shown: DEE_WON, report: { ...DEE_WON, margin: "2&1" }, margin: "", doors: EVERYWHERE, told: SET_ASIDE(`${DEE} reported beating ${ANN} 2&1`) },
  ];
  it.each(SEEN.flatMap((r) => r.doors.map((door) => ({ door, ...r }))))("$row; $door", async ({ door, shown, report, margin, told }) => {
    const { atOnce, drawnAgain } = await desk(door, { shown, report, margin });
    saysIt(atOnce, "as the answer comes", USUAL[door](margin), told);
    saysIt(drawnAgain, "after the page is drawn again", USUAL[door](margin), told);
  });

  it("CONTROL Q8. Approve on Score entry says who goes through and no more", async () => {
    const w = await reported(ANN_WON);
    const before = await page(w, "Score entry");
    const yes = await answered(() => approveBracketReport(FIRST, showedAnns(w)));
    const { atOnce, drawnAgain, sent } = await plays(before, (screen) => screen.press(screen.button(`Approve: ${ANN} won ${PAIR}`)), yes, await page(w, "Score entry"));
    expect(sent).toEqual([["approveBracketReport", FIRST, showedAnns(w)]]);
    expect(atOnce).toContain(GOES_THROUGH);
    expect(drawnAgain).toContain(GOES_THROUGH);
    expect(drawnAgain).not.toMatch(OF_A_REPORT);
  });
});
