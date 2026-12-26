import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { landsFreely, takesTheEventLock } from "./lands-in-between";
import { pressedBehind } from "./pressed-while-held";

/**
 * N11: TWO STAFF PRESS ON THE SAME KNOCKOUT TIE, on real rows (Test Engineer, 24 Dec 2026), written from the doors' own words and the
 * Rules of Golf before the cure; then with no meeting at all, the page minutes old (Golf Product Lead, 24 Dec 2026, thirteenth sheet,
 * item 4, whose table and sentences these are).
 *
 * Main already holds a result or a report meeting a NEW DRAW (`a-first-result-and-a-new-draw-meet`, `a-draw-moves-only-under-the-
 * event-lock`). In every one of those the tie itself changes hands. Here it does not: Ann v Dee stays Ann v Dee, and two desks answer
 * it differently, so a check of the two players alone cannot tell the presses apart.
 *
 * WHAT IS RIGHT. A tie has one winner (Rule 3.2a(3) and (5): a match is won once, and its result is final). So whichever way two presses
 * fall:
 *   - a result already in is not replaced or taken off by a desk that never saw it. So every press says which winner its page showed, a
 *     player or nobody, and is taken only while that is the result that is in (`asThePageShowed`);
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
/** How often the app has sent whoever pressed the screen as it is now. */
const page = vi.hoisted(() => ({ sentAgain: 0 }));
vi.mock("next/cache", () => ({ revalidatePath: () => void (page.sentAgain += 1), revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { recordTieResult, saveScorecard, setBracketWinner, setRoundClosed } = await import("@/app/actions/tournament");
const { undoTieResult } = await import("@/app/actions/knockout-results");
const { loadEventStateUncached } = await import("@/lib/services/tournament");

/** Fixtures and reads: a plain client, so nothing here ever fires an arm. */
const watch = new PrismaClient();

type Answer = { ok: boolean; error?: string; said?: string; changed?: { result: string } };
const ROUND = { Ann: 70, Bob: 72, Cal: 74, Dee: 77, Eve: 78 };
type Who = keyof typeof ROUND;
type Finalist = "Ann" | "Dee";
/** A whole card adding up to `total` on a par of 72: fours, with the odd strokes on the last holes. */
const card = (total: number) => Array.from({ length: 18 }, (_, i) => 4 + (17 - i < Math.abs(total - 72) ? Math.sign(total - 72) : 0));
const FIRST = "winners-0-0";
const OLD = ["Ann v Dee", "Bob v Cal"];
const NEW = ["Ann v Cal", "Eve v Bob"];
const ALREADY = /already has a result/i;
/** The ruling's sentences, written out and not imported. */
const beat = (winner: Finalist) => (winner === "Ann" ? `${TAG} Ann beat ${TAG} Dee` : `${TAG} Dee beat ${TAG} Ann`);
const A = (stands: Finalist) => `That tie already has a result: ${beat(stands)}, so nothing was recorded. Reload to see the draw as it is.`;
const B = (stands: Finalist) => `That result has changed since this page was loaded: ${beat(stands)}, so nothing was taken back. Reload to see the draw as it is.`;
const C = "That result was taken back since this page was loaded, so nothing was recorded. Reload to see the draw as it is.";
const NONE = "That tie has no result to take back.";
const OUT_OF_DATE = "This page is out of date, so nothing was recorded. Reload it to see the draw as it is.";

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
const lines = (eventId: string) => watch.auditLog.findMany({ where: { eventId, action: { startsWith: "knockout." } }, orderBy: { createdAt: "asc" }, select: { action: true, detail: true } });
/** What Recent changes says of knockout results, oldest first, by kind. */
const recorded = async (eventId: string) => (await lines(eventId)).map((l) => l.action);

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

/* ---- the presses, each as its screen sends it: the tie, the two players it drew, and the winner it showed ---- */

const pair = (w: World) => [w.id.Ann, w.id.Dee];
/** Who the page showed as the winner: a player, or nobody. */
type Showed = Finalist | "nobody";
const shown = (w: World, who: Showed) => (who === "nobody" ? "" : w.id[who]);
type Press = (w: World, winner: Finalist, showed: Showed) => Promise<Answer>;
const DOORS: Record<"the draw" | "the To play list", Press> = {
  "the draw": (w, winner, showed) => setBracketWinner(FIRST, w.id[winner], pair(w), shown(w, showed)),
  "the To play list": (w, winner, showed) => recordTieResult({ key: FIRST, players: pair(w), winnerId: w.id[winner], how: "played", margin: "2&1", showed: shown(w, showed) }),
};
type Door = keyof typeof DOORS;
/** Taking Ann's result back: Undo on Score entry, and the draw's own press on the winner it shows. */
const TAKE_BACK: Record<"Undo on Score entry" | "the draw, Ann pressed again", (w: World) => Promise<Answer>> = {
  "Undo on Score entry": (w) => undoTieResult({ key: FIRST, players: pair(w), showed: w.id.Ann }),
  "the draw, Ann pressed again": (w) => setBracketWinner(FIRST, w.id.Ann, pair(w), w.id.Ann),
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
    const met = await meet(atTheLock, () => DOORS[waits](w, "Dee", "nobody"), () => DOORS[lands](w, "Ann", "nobody"));
    expect(met.landed.ok, `STAGING: ${JSON.stringify(met.landed)}`).toBe(true);
    refusedInWords(met.first, "Dee was recorded over Ann, whose result was already in");
    expect(met.first.error).toMatch(ALREADY);
    expect(await results(w.eventId)).toEqual([{ key: FIRST, winnerId: w.id.Ann }]);
    expect(await recorded(w.eventId), "one result, one line").toEqual(["knockout.result"]);
    expect(await ties(w.eventId)).toEqual(OLD);
  });

  it("T2. the draw: Ann lands after Dee's press has read the draw with no result on it: Ann stands, and the second desk is told", async () => {
    const w = await medal(true);
    const met = await meet(asItLooksForAResult, () => DOORS["the draw"](w, "Dee", "nobody"), () => DOORS["the draw"](w, "Ann", "nobody"));
    expect(met.landed.ok, `STAGING: ${JSON.stringify(met.landed)}`).toBe(true);
    expect(await results(w.eventId), "a result neither desk's page had shown was changed to the other player, and both were told yes").toEqual([{ key: FIRST, winnerId: w.id.Ann }]);
    refusedInWords(met.first, "Dee was recorded over Ann, whose result was already in");
    expect(await recorded(w.eventId), "one result, one line").toEqual(["knockout.result"]);
  });

  it("T3. the draw, and both desks press ANN: she has won, whichever is second; two desks agreeing never take the result off", async () => {
    const w = await medal(true);
    const met = await meet(asItLooksForAResult, () => DOORS["the draw"](w, "Ann", "nobody"), () => DOORS["the draw"](w, "Ann", "nobody"));
    expect(met.landed.ok, `STAGING: ${JSON.stringify(met.landed)}`).toBe(true);
    expect(await results(w.eventId), "the second 'Ann won' was read as taking Ann's result back").toEqual([{ key: FIRST, winnerId: w.id.Ann }]);
    expect(await recorded(w.eventId), "nobody took a result back").toEqual(["knockout.result"]);
    // Either answer is honest: it is recorded, or somebody has recorded it already.
    if (!met.first.ok) refusedInWords(met.first, "the second desk");
  });

  it("CONTROL T3. nobody else at the desk: Ann pressed, seen, and pressed again is taken back", async () => {
    const w = await medal(true);
    expect(await answered(() => DOORS["the draw"](w, "Ann", "nobody"))).toMatchObject({ ok: true });
    expect(await results(w.eventId)).toEqual([{ key: FIRST, winnerId: w.id.Ann }]);
    expect(await answered(() => DOORS["the draw"](w, "Ann", "Ann"))).toMatchObject({ ok: true });
    expect(await results(w.eventId)).toEqual([]);
    expect(await recorded(w.eventId)).toEqual(["knockout.result", "knockout.undo"]);
  });
});

const { reportBracketResult: reportFromAPhone, rejectBracketReport: turnsDown } = await import("@/app/actions/tournament");
const { otherResultsReported } = await import("@/lib/services/knockout-result");

/**
 * THE FIRST REPORT DOES NOT VANISH (Golf Product Lead, 24 Dec 2026, fourteenth sheet, section 1, "Follows"). A tie holds one report and
 * a second is written over it. Where the OTHER player put a different winner over it, one line on Recent changes says what both reported.
 * A player who corrects her own, or a second report that names the same winner, writes nothing extra. And beside the report that waits the
 * desk is told where the two disagree by the LAST thing each of them said (fifteenth sheet, item 9: D1 to D9). What the desk's two screens
 * draw of it is `knockout-ties-on-score-entry.test.tsx`'s, and the whole way through is the browser's (`organizer-knockout-report.spec.ts`).
 */
describe("the other player reports another winner over a report that waits", () => {
  // A summer's day at a club in New York: worked by hand, four hours behind, so five past two there is five past six.
  const IN_NEW_YORK = { "14:05": "18:05", "14:10": "18:10", "14:20": "18:20", "14:30": "18:30", "14:40": "18:40" } as const;
  type Clock = keyof typeof IN_NEW_YORK;
  const zone = (timeZone: string) => watch.organization.update({ where: { id: organizationId }, data: { timeZone } });
  beforeAll(async () => void (await zone("America/New_York")));
  afterAll(async () => void (await zone("")));

  type Sent = [by: Finalist, winner: Finalist, margin: string];
  /** Sent from the player's own phone, through the app's own press; whoever was signed in before is again. */
  async function sends(w: World, [by, winner, margin]: Sent): Promise<Answer> {
    const before = session;
    session = { eventId: w.eventId, email: at(`${w.eventId}.${by}`), viewRole: "player", name: `${TAG} ${by}`, role: "player", userId: `${TAG}-${by}`, accountId: "" };
    try {
      return await answered(() => reportFromAPhone(FIRST, w.id[winner], margin, pair(w)));
    } finally {
      session = before;
    }
  }
  /** Sent at that minute: the report and its line on Recent changes carry one instant, and it is set back to it here. */
  async function sendsAt(w: World, clock: Clock, report: Sent): Promise<void> {
    expect(await sends(w, report), `FIXTURE: ${report.join(" ")}`).toEqual({ ok: true });
    const row = await watch.bracketReport.findFirstOrThrow({ where: { eventId: w.eventId } });
    const then = { createdAt: new Date(`2026-06-12T${IN_NEW_YORK[clock]}:00Z`) };
    await watch.bracketReport.update({ where: { id: row.id }, data: then });
    const lines = await watch.auditLog.updateMany({ where: { eventId: w.eventId, action: "knockout.report", createdAt: row.createdAt }, data: then });
    expect(lines.count, "FIXTURE: the report's own line, at the report's own instant").toBe(1);
  }
  /** These reports, one after the other, the first of them at five past two. */
  async function sent(...reports: Sent[]): Promise<World> {
    const w = await medal(true);
    const [first, ...rest] = reports;
    await sendsAt(w, "14:05", first);
    for (const r of rest) expect(await sends(w, r), `FIXTURE: ${r.join(" ")}`).toEqual({ ok: true });
    return w;
  }
  const allLines = async (w: World) => (await watch.auditLog.findMany({ where: { eventId: w.eventId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { action: true, detail: true } }));
  const replaced = async (w: World) => (await allLines(w)).map((l) => l.detail).filter((d) => d.startsWith("Report replaced:"));
  const reportLines = async (w: World) => (await allLines(w)).filter((l) => l.action === "knockout.report");
  const waits = (w: World) => watch.bracketReport.findMany({ where: { eventId: w.eventId }, select: { reportedById: true, winnerId: true, result: true } });

  const OVER: { row: string; reports: [Sent, Sent]; line: string }[] = [
    { row: "Ann says she won 3&2, then Dee that she won 1 up", reports: [["Ann", "Ann", "3&2"], ["Dee", "Dee", "1 up"]], line: `Report replaced: ${TAG} Ann reported beating ${TAG} Dee 3&2 at 14:05; ${TAG} Dee then reported beating ${TAG} Ann 1 up.` },
    { row: "each says that the other won, and Dee gives no margin", reports: [["Ann", "Dee", "3&2"], ["Dee", "Ann", ""]], line: `Report replaced: ${TAG} Ann reported losing to ${TAG} Dee 3&2 at 14:05; ${TAG} Dee then reported losing to ${TAG} Ann.` },
  ];
  it.each(OVER)("one line says what both reported: $row", async ({ reports, line }) => {
    const w = await sent(...reports);
    const [by, winner, margin] = reports[1];
    expect(await waits(w), "CONTROL: one report a tie, the last one").toEqual([{ reportedById: w.id[by], winnerId: w.id[winner], result: margin }]);
    expect(await reportLines(w), "CONTROL: each report has its own line, as before").toHaveLength(2);
    expect(await replaced(w), "the first report went without a trace").toEqual([line]);
    expect(await sends(w, reports[1]), "sent twice").toEqual({ ok: true });
    expect(await replaced(w), "the same report sent again is her own, and replaces nobody's").toEqual([line]);
  });

  const NOTHING_EXTRA: { row: string; reports: Sent[] }[] = [
    { row: "one report", reports: [["Ann", "Ann", "3&2"]] },
    { row: "Ann corrects her own margin", reports: [["Ann", "Ann", "3&2"], ["Ann", "Ann", "2&1"]] },
    { row: "Ann corrects her own winner", reports: [["Ann", "Ann", "3&2"], ["Ann", "Dee", "3&2"]] },
    { row: "Dee reports the same winner by another margin", reports: [["Ann", "Ann", "3&2"], ["Dee", "Ann", "2&1"]] },
  ];
  it.each(NOTHING_EXTRA)("CONTROL. nothing extra is written: $row", async ({ reports }) => {
    const w = await sent(...reports);
    expect(await replaced(w)).toEqual([]);
    expect((await allLines(w)).filter((l) => l.action.startsWith("knockout."))).toEqual(await reportLines(w));
    expect(await reportLines(w)).toHaveLength(reports.length);
  });

  /** What the desk's two screens are given to say beside the report that waits: who reported the other result, and the club's time. */
  const beside = async (w: World, notInTheField?: Finalist) => {
    const rows = await watch.bracketReport.findMany({ where: { eventId: w.eventId } });
    const field = await watch.player.findMany({ where: { eventId: w.eventId }, select: { id: true, name: true } });
    const players = field.filter((p) => !notInTheField || p.id !== w.id[notInTheField]);
    return Object.fromEntries(await otherResultsReported(w.eventId, "America/New_York", players, rows));
  };
  /** The club corrects a player's name on its list. */
  const isNamed = (w: World, who: Finalist, name: string) => watch.player.update({ where: { id: w.id[who] }, data: { name } });
  /** One of the ruling's rows: what was sent and when, the report that waits, who is said beside it ("" for nobody), and the lines written. */
  type SentAt = [at: Clock, by: Finalist, winner: Finalist, margin: string];
  type Row = { row: string; reports: SentAt[]; waiting: Sent; says: readonly [Finalist, Clock] | ""; lines: number };
  const D1: SentAt[] = [["14:05", "Ann", "Ann", "3&2"], ["14:20", "Dee", "Dee", "1 up"]];
  const D4: SentAt[] = [...D1, ["14:30", "Dee", "Ann", "3&2"]];
  const DISAGREE: Row[] = [
    { row: "D1. Dee's over Ann's, another winner", reports: D1, waiting: ["Dee", "Dee", "1 up"], says: ["Ann", "14:05"], lines: 1 },
    { row: "D2. and Dee corrects her own margin: they disagree still", reports: [...D1, ["14:30", "Dee", "Dee", "2&1"]], waiting: ["Dee", "Dee", "2&1"], says: ["Ann", "14:05"], lines: 1 },
    { row: "D3. and Ann reports that Dee won: they agree", reports: [...D1, ["14:30", "Ann", "Dee", "1 up"]], waiting: ["Ann", "Dee", "1 up"], says: "", lines: 1 },
    { row: "D4. and Dee corrects hers to Ann: they agree", reports: D4, waiting: ["Dee", "Ann", "3&2"], says: "", lines: 1 },
    { row: "D5. D4, and Dee changes back: they disagree again", reports: [...D4, ["14:40", "Dee", "Dee", "1 up"]], waiting: ["Dee", "Dee", "1 up"], says: ["Ann", "14:05"], lines: 1 },
    { row: "D6. and Ann sends hers again: it is Dee who said the other result", reports: [...D1, ["14:30", "Ann", "Ann", "3&2"]], waiting: ["Ann", "Ann", "3&2"], says: ["Dee", "14:20"], lines: 2 },
    { row: "D7. Ann corrects her own margin first: the time is of her last", reports: [["14:05", "Ann", "Ann", "3&2"], ["14:10", "Ann", "Ann", "2&1"], ["14:20", "Dee", "Dee", "1 up"]], waiting: ["Dee", "Dee", "1 up"], says: ["Ann", "14:10"], lines: 1 },
    { row: "D9. Dee names Ann too, by another margin", reports: [["14:05", "Ann", "Ann", "3&2"], ["14:20", "Dee", "Ann", "2&1"]], waiting: ["Dee", "Ann", "2&1"], says: "", lines: 0 },
    // Not in the ruling's table, and it follows from its rule.
    { row: "each says that the other one won", reports: [["14:05", "Ann", "Dee", "3&2"], ["14:20", "Dee", "Ann", "1 up"]], waiting: ["Dee", "Ann", "1 up"], says: ["Ann", "14:05"], lines: 1 },
    { row: "one report", reports: [["14:05", "Ann", "Ann", "3&2"]], waiting: ["Ann", "Ann", "3&2"], says: "", lines: 0 },
    { row: "Ann corrects her own winner, and Dee has said nothing", reports: [["14:05", "Ann", "Ann", "3&2"], ["14:10", "Ann", "Dee", "3&2"]], waiting: ["Ann", "Dee", "3&2"], says: "", lines: 0 },
  ];
  it.each(DISAGREE)("beside the report that waits: $row", async ({ reports, waiting, says, lines }) => {
    const w = await medal(true);
    for (const [clock, ...report] of reports) await sendsAt(w, clock, report);
    const [by, winner, margin] = waiting;
    expect(await waits(w), "CONTROL: the report that waits").toEqual([{ reportedById: w.id[by], winnerId: w.id[winner], result: margin }]);
    expect(await beside(w)).toEqual(says ? { [FIRST]: { by: `${TAG} ${says[0]}`, at: says[1] } } : {});
    expect(await replaced(w), "Report replaced, on Recent changes").toHaveLength(lines);
  });
  it("beside the report that waits: D8. Dee's was turned down and she reports the same again, so Ann's of before is not said of it", async () => {
    const w = await medal(true);
    for (const [clock, ...report] of D1) await sendsAt(w, clock, report);
    expect(Object.keys(await beside(w)), "CONTROL: they disagree until it is turned down").toEqual([FIRST]);
    expect(await turnsDown(FIRST, { by: w.id.Dee, winnerId: w.id.Dee, margin: "1 up" }), "FIXTURE").toMatchObject({ ok: true });
    await sendsAt(w, "14:40", ["Dee", "Dee", "1 up"]);
    expect(await beside(w)).toEqual({});
    expect(await replaced(w), "the line about the first two is there, and no other").toHaveLength(1);
  });
  it("a report left waiting from before the draw changed is of another tie: nothing is said of it beside Dee's, or on the record", async () => {
    const w = await medal(true);
    await sendsAt(w, "14:05", ["Ann", "Ann", "3&2"]);
    // The tie Ann reported held Eve and not Dee, as its row says.
    await watch.bracketReport.updateMany({ where: { eventId: w.eventId }, data: { players: `${w.id.Ann}|${w.id.Eve}` } });
    await sendsAt(w, "14:20", ["Dee", "Dee", "1 up"]);
    expect(await waits(w), "CONTROL: Dee's waits").toEqual([{ reportedById: w.id.Dee, winnerId: w.id.Dee, result: "1 up" }]);
    expect(await beside(w), "Ann's report of another tie is said of this one").toEqual({});
    expect(await replaced(w), "Ann never reported beating Dee").toEqual([]);
  });

  /** Who said what is who the player IS, and never what he was called when he said it: a club corrects a name, and two players may share one. */
  it("Ann reports, the club corrects her name, and she sends again with another margin: nobody has reported another result", async () => {
    const w = await medal(true);
    await sendsAt(w, "14:05", ["Ann", "Ann", "3&2"]);
    await isNamed(w, "Ann", `${TAG} Annabel`);
    await sendsAt(w, "14:20", ["Ann", "Ann", "2&1"]);
    expect(await waits(w), "CONTROL: her second waits").toEqual([{ reportedById: w.id.Ann, winnerId: w.id.Ann, result: "2&1" }]);
    expect(await beside(w), "the desk is told that Ann disagrees with herself").toEqual({});
    // And once Dee does say otherwise, it is Ann's last that is told, by the name she has now.
    await sendsAt(w, "14:30", ["Dee", "Dee", "1 up"]);
    expect(await beside(w)).toEqual({ [FIRST]: { by: `${TAG} Annabel`, at: "14:20" } });
  });
  it("Ann is renamed between two reports, one naming each of them: she has corrected herself, and nobody else has spoken", async () => {
    const w = await medal(true);
    await sendsAt(w, "14:05", ["Ann", "Ann", "3&2"]);
    await isNamed(w, "Ann", `${TAG} Annabel`);
    await sendsAt(w, "14:20", ["Ann", "Dee", "3&2"]);
    expect(await beside(w)).toEqual({});
  });
  it("Ann and Dee have one name, and each says that she won: the desk is told all the same", async () => {
    const w = await medal(true);
    for (const who of ["Ann", "Dee"] as const) await isNamed(w, who, `${TAG} Jo`);
    for (const [clock, ...report] of D1) await sendsAt(w, clock, report);
    expect(await beside(w), "two players of one name were taken for one who corrected herself").toEqual({ [FIRST]: { by: `${TAG} Jo`, at: "14:05" } });
  });
  it("the other one is not in the field as the page has it: nothing is said, and nobody is named who cannot be asked", async () => {
    const w = await medal(true);
    for (const [clock, ...report] of D1) await sendsAt(w, clock, report);
    expect(await beside(w, "Dee"), "CONTROL: it is Ann who said the other result, and she is there").toEqual({ [FIRST]: { by: `${TAG} Ann`, at: "14:05" } });
    expect(await beside(w, "Ann")).toEqual({});
  });
  /** A line from before the ids were kept says who reported in words alone. It is not read for them: nothing is said, never a guess. */
  it.each([
    { row: "about nothing, as every one was", about: () => null },
    { row: "about the report's row alone", about: (id: string) => id },
    { row: "about the row and one thing more", about: (id: string) => `${id}:zz` },
  ])("CONTROL. Ann's line is an older one, $row: nothing is said of it", async ({ about }) => {
    const w = await medal(true);
    await sendsAt(w, "14:05", ["Ann", "Ann", "3&2"]);
    const { id } = await watch.bracketReport.findFirstOrThrow({ where: { eventId: w.eventId }, select: { id: true } });
    const older = await watch.auditLog.updateMany({ where: { eventId: w.eventId, action: "knockout.report" }, data: { matchId: about(id) } });
    expect(older.count, "FIXTURE").toBe(1);
    await sendsAt(w, "14:20", ["Dee", "Dee", "1 up"]);
    expect(await beside(w)).toEqual({});
  });

  it("CONTROL. a report that is refused, or that finds none waiting, replaces nothing", async () => {
    const answeredFor = await sent(["Ann", "Ann", "3&2"]);
    await watch.bracketReport.deleteMany({ where: { eventId: answeredFor.eventId } }); // the club has turned Ann's down
    expect(await sends(answeredFor, ["Dee", "Dee", "1 up"])).toEqual({ ok: true });
    expect(await replaced(answeredFor)).toEqual([]);
    const over = await sent(["Ann", "Ann", "3&2"]);
    expect(await answered(() => DOORS["the draw"](over, "Ann", "nobody")), "FIXTURE: the club records Ann").toMatchObject({ ok: true });
    refusedInWords(await sends(over, ["Dee", "Dee", "1 up"]), "a report on a tie that has a result");
    expect(await replaced(over)).toEqual([]);
  });

  it("Ann's report lands while Dee's waits for the lock: it is Ann's that is replaced, and the line says so", async () => {
    const w = await medal(true);
    const met = await meet(atTheLock, () => sends(w, ["Dee", "Dee", "1 up"]), () => sends(w, ["Ann", "Ann", "3&2"]));
    expect([met.landed, met.first], "STAGING").toEqual([{ ok: true }, { ok: true }]);
    const said = await replaced(w);
    expect(said, "a report that landed a moment before was written over without a trace").toHaveLength(1);
    expect(said[0].startsWith(`Report replaced: ${TAG} Ann reported beating ${TAG} Dee 3&2 at `), said[0]).toBe(true);
    expect(said[0].endsWith(`; ${TAG} Dee then reported beating ${TAG} Ann 1 up.`), said[0]).toBe(true);
  });
});

/**
 * Ann's result is in. A first result waits until every round before the knockout is closed (KO-1), so where a row wants the medal open
 * its round is marked closed only while Ann is recorded, on its row and by no press: the draw is then written down by the result and by
 * nothing else, and has never been published, as the row says.
 */
const annIsIn = async (closed: boolean) => {
  const w = await medal(closed);
  const medalIs = (closedAt: Date | null) => watch.stage.update({ where: { id: w.stageId }, data: { closedAt } });
  if (!closed) await medalIs(new Date());
  expect(await answered(() => DOORS["the draw"](w, "Ann", "nobody")), "FIXTURE: Ann beat Dee is recorded").toMatchObject({ ok: true });
  if (!closed) await medalIs(null);
  return w;
};

describe("Ann's result is in; one desk takes it back while the other records Dee", () => {
  const BACKS = Object.keys(TAKE_BACK) as Back[];

  it.each(BACKS)("T4. %s, and the other desk's change to Dee lands first: Dee stands, for nobody asked to take Dee's result back", async (back) => {
    const w = await annIsIn(true);
    const met = await meet(atTheLock, () => TAKE_BACK[back](w), () => DOORS["the draw"](w, "Dee", "Ann"));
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
    const met = await meet(atTheLock, () => DOORS["the To play list"](w, "Dee", "nobody"), () => TAKE_BACK["Undo on Score entry"](w));
    expect([met.landed.ok, met.first.ok], JSON.stringify(met)).toEqual([true, true]);
    expect(await results(w.eventId)).toEqual([{ key: FIRST, winnerId: w.id.Dee }]);
    expect(await recorded(w.eventId), "as it happened").toEqual(["knockout.result", "knockout.undo", "knockout.result"]);
  });

  it("CONTROL T6. Undo, and Dee from the To play list lands first: Dee is refused, for Ann's result is still in, and then it is taken back", async () => {
    const w = await annIsIn(true);
    const met = await meet(atTheLock, () => TAKE_BACK["Undo on Score entry"](w), () => DOORS["the To play list"](w, "Dee", "nobody"));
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
    const met = await meet(atTheLock, () => DOORS["the draw"](w, "Dee", "Ann"), () => TAKE_BACK["Undo on Score entry"](w));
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

const { setBracketResult } = await import("@/app/actions/tournament");

/** A margin as the draw sends it: what was typed, the winner it stands beside, and what its page saw, as `useTypedBoxes` writes it down. */
const margin = (key: string, typed: string, winnerId: string, seen: { saw: { result: string } | { result: string }[] }): Promise<Answer> => setBracketResult(key, typed, winnerId, seen);
/** One margin seen ("" for none), or after a lost answer several, the newest first. */
const sees = (seen: string | string[]) => ({ saw: typeof seen === "string" ? { result: seen } : seen.map((result) => ({ result })) });

/**
 * A MARGIN IS FOR THE MARGIN ITS BOX SHOWED, as well as for the winner beside it (Golf Product Lead, 24 Dec 2026, fourteenth sheet,
 * section 2, rows M1 to M12, and the seventeenth sheet, whose sentences these are). Desk 1 types 3&2 and it is kept; desk 2, whose box is
 * still empty, types 2&1 over it and neither is told. What a box says it saw once its own margin has been kept, or its answer lost, is the
 * draw's own: `a-knockout-result-put-back-is-sent.test.tsx`.
 */
describe("a margin typed on a page that shows another margin", () => {
  const types = (w: World, typed: string, seen: string | string[], beside: Finalist = "Ann") => answered(() => margin(FIRST, typed, w.id[beside], sees(seen)));
  /** Ann has won with no margin, and then these margins, each typed at a desk whose box showed what was in. */
  async function kept(...margins: string[]): Promise<World> {
    const w = await annIsIn(true);
    let was = "";
    for (const margin of margins) {
      expect(await types(w, margin, was), `FIXTURE: the margin was "${was}" and is now "${margin}"`).toEqual({ ok: true });
      was = margin;
    }
    return w;
  }
  const isIn = (w: World) => watch.bracketWinner.findMany({ where: { eventId: w.eventId }, select: { key: true, winnerId: true, result: true } });
  const written = async (w: World) => ({ in: await isIn(w), lines: await lines(w.eventId) });
  const marginLines = async (w: World) => (await lines(w.eventId)).filter((l) => l.action === "knockout.margin").map((l) => l.detail);
  const wasNow = (was: string, now: string) => `Semi-finals: the result's margin was ${was}, now ${now}, changed on the draw`;

  /** The ruling's sentences, written out and not imported. */
  const TYPED = (now: string, typed: string) => `Changed to ${now} on another screen. You typed ${typed}: type it again to replace it.`;
  const CLEARED = (now: string) => `Changed to ${now} on another screen. You cleared it: clear it again to replace it.`;
  const ANOTHER_WINNER = "That tie's winner was changed or taken back after this page was drawn, so this margin was not kept. Reload the draw and type it again.";
  const COMPLETED = "Locked because the tournament is completed. Reopen it on the dashboard to change a tie's result.";
  /** The door as a request reaches it: whatever arrives, or nothing at all of what its page saw. */
  const sends = setBracketResult as unknown as (...sent: unknown[]) => Promise<Answer>;
  const saysNothing = (w: World, typed: string) => answered(() => sends(FIRST, typed, w.id.Ann));

  it("CONTROL M1. the box showed none and none is in: 3&2 is kept, with one line", async () => {
    const w = await kept();
    expect(await types(w, "3&2", "")).toEqual({ ok: true });
    expect(await isIn(w)).toEqual([{ key: FIRST, winnerId: w.id.Ann, result: "3&2" }]);
    expect(await marginLines(w)).toEqual([wasNow("none", "3&2")]);
  });

  it("CONTROL M6. one desk, two margins: the second says it showed the first, and is kept", async () => {
    const w = await kept("3&2");
    expect(await types(w, "3&1", "3&2")).toEqual({ ok: true });
    expect(await isIn(w)).toEqual([{ key: FIRST, winnerId: w.id.Ann, result: "3&1" }]);
    expect(await marginLines(w)).toEqual([wasNow("none", "3&2"), wasNow("3&2", "3&1")]);
  });

  /** `holds`: the margin that is in, which goes back with the refusal for the box to show; "" where it was emptied. */
  const REFUSED: { row: string; in: string[]; showed: string; typed: string; holds: string; says: string }[] = [
    { row: "M2. it showed none and 3&2 is in; 2&1 typed", in: ["3&2"], showed: "", typed: "2&1", holds: "3&2", says: TYPED("3&2", "2&1") },
    { row: "M4. it showed 3&2 and a colleague emptied it; 2&1 typed", in: ["3&2", ""], showed: "3&2", typed: "2&1", holds: "", says: TYPED("no margin", "2&1") },
    { row: "M5. it showed 3&2 and 2&1 is in; the box emptied", in: ["3&2", "2&1"], showed: "3&2", typed: "", holds: "2&1", says: CLEARED("2&1") },
    { row: "M7. its own 3&2 was kept and a colleague made it 2&1 since; 3&1 typed", in: ["3&2", "2&1"], showed: "3&2", typed: "3&1", holds: "2&1", says: TYPED("2&1", "3&1") },
  ];
  it.each(REFUSED)("REFUSED: $row", async ({ in: margins, showed, typed, holds, says }) => {
    const w = await kept(...margins);
    const before = await written(w);
    expect(await types(w, typed, showed), "a margin this page never showed was replaced").toEqual({ ok: false, error: says, changed: { result: holds } });
    expect(await written(w), "something was written for a margin that was refused").toEqual(before);
  });

  it("M11. its own 3&2 landed over none and the answer was lost; 3&1 typed: kept, for she typed the 3&2 herself", async () => {
    const w = await kept("3&2");
    expect(await types(w, "3&1", ["3&2", ""])).toEqual({ ok: true });
    expect(await isIn(w)).toEqual([{ key: FIRST, winnerId: w.id.Ann, result: "3&1" }]);
    expect(await marginLines(w)).toEqual([wasNow("none", "3&2"), wasNow("3&2", "3&1")]);
  });

  const SO_ALREADY: { row: string; in: string[]; showed: string; typed: string }[] = [
    { row: "M3. it showed none and 3&2 is in; 3&2 typed", in: ["3&2"], showed: "", typed: "3&2" },
    { row: "it showed 3&2 and a colleague emptied it; the box emptied", in: ["3&2", ""], showed: "3&2", typed: "" },
  ];
  it.each(SO_ALREADY)("CONTROL, yes and nothing written: $row", async ({ in: margins, showed, typed }) => {
    const w = await kept(...margins);
    const before = await written(w);
    expect(await types(w, typed, showed)).toEqual({ ok: true });
    expect(await written(w), "two desks agreeing wrote a second line").toEqual(before);
  });

  it("M8. Ann was taken back and recorded again from the To play list, 1 up; 2&1 typed where the box showed none: refused, for it is another record", async () => {
    const w = await kept();
    expect(await answered(() => TAKE_BACK["Undo on Score entry"](w)), "FIXTURE").toMatchObject({ ok: true });
    expect(await answered(() => recordTieResult({ key: FIRST, players: pair(w), winnerId: w.id.Ann, how: "played", margin: "1 up", showed: "" })), "FIXTURE").toMatchObject({ ok: true });
    const before = await written(w);
    expect(await types(w, "2&1", "")).toEqual({ ok: false, error: TYPED("1 up", "2&1"), changed: { result: "1 up" } });
    expect(await written(w)).toEqual(before);
  });

  it.each([
    { row: "Dee has no margin yet", dees: "" },
    { row: "Dee's margin is the very one the box showed and the one typed", dees: "3&2" },
  ])("CONTROL M9. the winner is asked first. Changed to Dee, and $row: 3&2 typed for Ann is refused in the winner's own sentence", async ({ dees }) => {
    const w = await kept(...(dees ? [dees] : []));
    expect(await answered(() => DOORS["the draw"](w, "Dee", "Ann")), "FIXTURE: changed to Dee").toMatchObject({ ok: true });
    // Changing the winner on the draw takes the margin off, for it was the win of the other player.
    expect((await isIn(w)).map((r) => r.result), "FIXTURE: Ann's margin went with her").toEqual([""]);
    if (dees) expect(await types(w, dees, "", "Dee"), "FIXTURE: Dee's own margin").toEqual({ ok: true });
    const before = await written(w);
    expect(await types(w, "3&2", dees)).toEqual({ ok: false, error: ANOTHER_WINNER });
    expect(await written(w)).toEqual(before);
  });

  it("M10. a colleague's 3&2 lands while 2&1 waits for the lock: 3&2 stands, and the second desk is told what is in", async () => {
    const w = await kept();
    const met = await meet(atTheLock, () => types(w, "2&1", ""), () => types(w, "3&2", ""));
    expect(met.landed, "STAGING").toEqual({ ok: true });
    expect(await isIn(w), "a margin that landed while this one waited was replaced unread").toEqual([{ key: FIRST, winnerId: w.id.Ann, result: "3&2" }]);
    expect(met.first).toEqual({ ok: false, error: TYPED("3&2", "2&1"), changed: { result: "3&2" } });
    expect(await marginLines(w)).toEqual([wasNow("none", "3&2")]);
  });
  it("CONTROL M10. the same 3&2 lands while 3&2 waits for the lock: both are told yes, with one line", async () => {
    const w = await kept();
    const met = await meet(atTheLock, () => types(w, "3&2", ""), () => types(w, "3&2", ""));
    expect([met.landed, met.first]).toEqual([{ ok: true }, { ok: true }]);
    expect(await marginLines(w)).toEqual([wasNow("none", "3&2")]);
  });

  /** Not in the sheet, and it follows from the rule for a completed tournament: what is final is not changed by a press that was on its way. */
  it("Complete is pressed while a margin waits for the lock: refused in the completed tournament's words, and nothing is written", async () => {
    const w = await kept("1 up");
    const before = await written(w);
    const completes = async (): Promise<Answer> => {
      await watch.event.update({ where: { id: w.eventId }, data: { status: "completed", completedAt: new Date() } });
      return { ok: true };
    };
    const met = await meet(atTheLock, () => types(w, "3&2", "1 up"), completes);
    expect(await written(w), "a final result was changed").toEqual(before);
    expect(met.first).toEqual({ ok: false, error: COMPLETED });
  });

  /* The seventeenth sheet's own examples, by its numbers. The sentences and what is in are worked from the sheet. */

  it.each([
    { row: "1. none is in; 2&1 typed", in: [] as string[], typed: "2&1" },
    { row: "1. 3&2 is in; the very same 3&2 typed", in: ["3&2"], typed: "3&2" },
  ])("$row, and the press says nothing of what its page showed: out of date, and nothing is written. CONTROL: having seen none, it is a yes", async ({ in: margins, typed }) => {
    const w = await kept(...margins);
    const before = await written(w);
    expect(await saysNothing(w, typed), "a press that cannot show that anybody looked").toEqual({ ok: false, error: OUT_OF_DATE });
    expect(await written(w)).toEqual(before);
    expect(await types(w, typed, ""), "CONTROL: the same press, saying that its box showed none").toEqual({ ok: true });
    expect(await isIn(w)).toEqual([{ key: FIRST, winnerId: w.id.Ann, result: typed }]);
    expect(await marginLines(w), "one margin, one line").toEqual([wasNow("none", typed)]);
  });

  it.each([
    { row: "3a. refused over a 3&2 it never showed", in: ["3&2"], showed: "", holds: "3&2", says: "3&2", was: "3&2" },
    { row: "3b. refused where a colleague emptied its 3&2", in: ["3&2", ""], showed: "3&2", holds: "", says: "no margin", was: "none" },
  ])("$row, and 2&1 typed again over what the box now shows: kept, with one line", async ({ in: margins, showed, holds, says, was }) => {
    const w = await kept(...margins);
    const lines = await marginLines(w);
    expect(await types(w, "2&1", showed)).toEqual({ ok: false, error: TYPED(says, "2&1"), changed: { result: holds } });
    expect(await types(w, "2&1", holds), "typed again over what it was told of").toEqual({ ok: true });
    expect(await isIn(w)).toEqual([{ key: FIRST, winnerId: w.id.Ann, result: "2&1" }]);
    expect(await marginLines(w)).toEqual([...lines, wasNow(was, "2&1")]);
  });
  it("CONTROL 3a. refused over a 3&2, and a third desk makes it 1 up before 2&1 is typed again: refused again, naming the 1 up", async () => {
    const w = await kept("3&2");
    expect(await types(w, "2&1", ""), "FIXTURE").toMatchObject({ ok: false, changed: { result: "3&2" } });
    expect(await types(w, "1 up", "3&2"), "FIXTURE: the third desk").toEqual({ ok: true });
    const before = await written(w);
    expect(await types(w, "2&1", "3&2"), "a second press is no force").toEqual({ ok: false, error: TYPED("1 up", "2&1"), changed: { result: "1 up" } });
    expect(await written(w)).toEqual(before);
  });

  it("CONTROL 3d. its own 3&2 landed, its answer was lost, and a colleague made it 2&1 since; 3&1 typed: refused, naming the 2&1", async () => {
    const w = await kept("3&2", "2&1");
    const before = await written(w);
    expect(await types(w, "3&1", ["3&2", ""])).toEqual({ ok: false, error: TYPED("2&1", "3&1"), changed: { result: "2&1" } });
    expect(await written(w)).toEqual(before);
  });
  it("3d. it showed 1 up, and its own 3&2 was lost and never landed; 3&1 typed: kept, for the 1 up that is in is one it saw", async () => {
    const w = await kept("1 up");
    const before = await written(w);
    expect(await types(w, "3&1", "3&2"), "CONTROL: a page that saw the 3&2 alone").toEqual({ ok: false, error: TYPED("1 up", "3&1"), changed: { result: "1 up" } });
    expect(await written(w)).toEqual(before);
    expect(await types(w, "3&1", ["3&2", "1 up"])).toEqual({ ok: true });
    expect(await isIn(w)).toEqual([{ key: FIRST, winnerId: w.id.Ann, result: "3&1" }]);
    expect(await marginLines(w)).toEqual([wasNow("none", "1 up"), wasNow("1 up", "3&1")]);
  });

  it("3e. Ann was taken back and nobody has won since; 3&2 typed for Ann: refused in the winner's own sentence, and nothing is in", async () => {
    const w = await kept();
    expect(await answered(() => TAKE_BACK["Undo on Score entry"](w)), "FIXTURE").toMatchObject({ ok: true });
    const before = await written(w);
    expect(before.in, "FIXTURE: nobody has won").toEqual([]);
    expect(await types(w, "3&2", "")).toEqual({ ok: false, error: ANOTHER_WINNER });
    expect(await written(w)).toEqual(before);
  });
  it("CONTROL 3e. changed to Dee and back to Ann, with no margin; 3&2 typed for Ann where the box showed none: kept, for the page is compared and not the clock", async () => {
    const w = await kept();
    expect(await answered(() => DOORS["the draw"](w, "Dee", "Ann")), "FIXTURE: changed to Dee").toMatchObject({ ok: true });
    expect(await answered(() => DOORS["the draw"](w, "Ann", "Dee")), "FIXTURE: and back").toMatchObject({ ok: true });
    expect(await types(w, "3&2", "")).toEqual({ ok: true });
    expect(await isIn(w)).toEqual([{ key: FIRST, winnerId: w.id.Ann, result: "3&2" }]);
    expect(await marginLines(w)).toEqual([wasNow("none", "3&2")]);
  });

  it("4. completed: the lock's sentence alone, for another margin, the very one that is in, a press that says nothing and one with no winner. Reopened, the 3&2 is kept", async () => {
    const w = await kept("1 up");
    const before = await written(w);
    await watch.event.update({ where: { id: w.eventId }, data: { status: "completed", completedAt: new Date() } });
    const PRESSES: [string, () => Promise<Answer>][] = [
      ["3&2", () => types(w, "3&2", "1 up")],
      ["the same 1 up", () => types(w, "1 up", "1 up")],
      ["3&2, over a margin it never showed", () => types(w, "3&2", "")],
      ["3&2, saying nothing of what it saw", () => saysNothing(w, "3&2")],
      ["3&2, beside no winner that can be read", () => answered(() => sends(FIRST, "3&2", null, sees("1 up")))],
    ];
    for (const [what, press] of PRESSES) expect(await press(), what).toEqual({ ok: false, error: COMPLETED });
    expect(await written(w), "a final result was changed").toEqual(before);
    await watch.event.update({ where: { id: w.eventId }, data: { status: "live", completedAt: null } });
    expect(await types(w, "3&2", "1 up"), "CONTROL: reopened, and the box left again").toEqual({ ok: true });
    expect(await marginLines(w)).toEqual([wasNow("none", "1 up"), wasNow("1 up", "3&2")]);
  });

  /** A walkover is written in the box as the To play list writes it, and is corrected there like any margin. */
  const byWalkover = async () => {
    const w = await medal(true);
    expect(await answered(() => recordTieResult({ key: FIRST, players: pair(w), winnerId: w.id.Ann, how: "walkover", showed: "" })), "FIXTURE").toMatchObject({ ok: true });
    expect(await isIn(w), "FIXTURE").toEqual([{ key: FIRST, winnerId: w.id.Ann, result: "W/O" }]);
    return w;
  };
  it("5b. Ann won by a walkover, from the To play list, and the box shows W/O; 3&2 typed: kept, with one line", async () => {
    const w = await byWalkover();
    expect(await types(w, "3&2", "W/O")).toEqual({ ok: true });
    expect(await isIn(w)).toEqual([{ key: FIRST, winnerId: w.id.Ann, result: "3&2" }]);
    expect(await marginLines(w)).toEqual([wasNow("W/O", "3&2")]);
  });
  it("CONTROL 5b. the same, and the page was drawn before the walkover's margin was on it: refused, naming the W/O", async () => {
    const w = await byWalkover();
    const before = await written(w);
    expect(await types(w, "3&2", "")).toEqual({ ok: false, error: TYPED("W/O", "3&2"), changed: { result: "W/O" } });
    expect(await written(w)).toEqual(before);
  });
  it("5b. Ann was pressed on the draw, and W/O is typed in her empty box: kept, with one line", async () => {
    const w = await kept();
    expect(await types(w, "W/O", "")).toEqual({ ok: true });
    expect(await isIn(w)).toEqual([{ key: FIRST, winnerId: w.id.Ann, result: "W/O" }]);
    expect(await marginLines(w)).toEqual([wasNow("none", "W/O")]);
  });

  /**
   * M12. A page loaded before this went live says nothing of what it saw, and a request may send anything as it. "" is said: the box showed
   * none. Nor does a press say anything whose winner cannot be read, whatever it says of the margin.
   */
  it("M12. a margin that does not say what its box showed, or beside whom, is out of date, whatever is in and whoever has won", async () => {
    const none = await kept();
    const some = await kept("3&2");
    const dees = await kept();
    expect(await answered(() => DOORS["the draw"](dees, "Dee", "Ann")), "FIXTURE: changed to Dee").toMatchObject({ ok: true });
    const UNSAID: unknown[][] = [
      [], [null], [0], ["3&2"], [{}], [{ saw: null }], [{ saw: "3&2" }], [{ saw: [] }], [{ saw: {} }], [{ saw: { result: 5 } }], [{ saw: [{}, { result: "3&2" }] }],
    ];
    for (const w of [none, some, dees]) {
      session = { ...session, eventId: w.eventId };
      const before = await written(w);
      for (const seen of UNSAID) {
        for (const typed of ["2&1", ""]) expect(await answered(() => sends(FIRST, typed, w.id.Ann, ...seen)), `typed "${typed}", sent ${JSON.stringify(seen)}`).toEqual({ ok: false, error: OUT_OF_DATE });
      }
      for (const winner of [undefined, null, 5, { not: "" }]) {
        expect(await answered(() => sends(FIRST, "2&1", winner, sees(""))), `beside ${JSON.stringify(winner)}`).toEqual({ ok: false, error: OUT_OF_DATE });
      }
      expect(await written(w)).toEqual(before);
    }
  });
});

/**
 * NOBODY MEETS ANYBODY: the page is minutes old, which is the same case, because the press is compared with the page and not with the
 * clock. The table of the ruling, a row for each line of it that is not a meeting's above.
 */
describe("the page is minutes old: a colleague pressed on the tie after it was loaded", () => {
  /** What is on the tie by the time the old page presses, and by whose press. */
  type In = "Ann" | "Dee, changed from Ann" | "nobody, Ann taken back";
  const itHolds = async (now: In) => {
    const w = await annIsIn(true);
    if (now === "Dee, changed from Ann") expect(await answered(() => DOORS["the draw"](w, "Dee", "Ann")), "FIXTURE: changed to Dee").toMatchObject({ ok: true });
    if (now === "nobody, Ann taken back") expect(await answered(() => TAKE_BACK["Undo on Score entry"](w)), "FIXTURE: taken back").toMatchObject({ ok: true });
    return w;
  };
  const standing = async (w: World) => ({ results: await results(w.eventId), lines: await lines(w.eventId), ties: await ties(w.eventId) });
  const undo = TAKE_BACK["Undo on Score entry"];

  const REFUSED: { showed: Showed; now: In; what: string; press: (w: World) => Promise<Answer>; says: string }[] = [
    { showed: "nobody", now: "Ann", what: "Dee on the draw", press: (w) => DOORS["the draw"](w, "Dee", "nobody"), says: A("Ann") },
    { showed: "nobody", now: "Ann", what: "Dee from the To play list", press: (w) => DOORS["the To play list"](w, "Dee", "nobody"), says: A("Ann") },
    { showed: "nobody", now: "Ann", what: "Ann from the To play list, whose margin was not recorded", press: (w) => DOORS["the To play list"](w, "Ann", "nobody"), says: A("Ann") },
    { showed: "Ann", now: "Dee, changed from Ann", what: "Ann pressed again on the draw", press: (w) => DOORS["the draw"](w, "Ann", "Ann"), says: B("Dee") },
    { showed: "Ann", now: "Dee, changed from Ann", what: "Undo on Score entry", press: undo, says: B("Dee") },
    { showed: "Ann", now: "nobody, Ann taken back", what: "Dee on the draw", press: (w) => DOORS["the draw"](w, "Dee", "Ann"), says: C },
    { showed: "Ann", now: "nobody, Ann taken back", what: "Ann pressed again on the draw", press: (w) => DOORS["the draw"](w, "Ann", "Ann"), says: NONE },
    { showed: "Ann", now: "nobody, Ann taken back", what: "Undo on Score entry", press: undo, says: NONE },
  ];
  it.each(REFUSED)("REFUSED: it showed $showed, it holds $now; $what", async ({ now, press, says }) => {
    const w = await itHolds(now);
    const before = await standing(w);
    expect(await answered(() => press(w))).toEqual({ ok: false, error: says });
    expect(await standing(w), "something was written for a press that was refused").toEqual(before);
  });

  const SO_ALREADY: { showed: Showed; now: In; winner: Finalist }[] = [
    { showed: "nobody", now: "Ann", winner: "Ann" },
    { showed: "Ann", now: "Dee, changed from Ann", winner: "Dee" },
  ];
  it.each(SO_ALREADY)("YES, and nothing written: it showed $showed, it holds $now; $winner on the draw", async ({ showed, now, winner }) => {
    const w = await itHolds(now);
    // A prize won on the result that stands is not taken back for a press that changes nothing.
    const prize = await watch.prize.create({ data: { eventId: w.eventId, position: 0, category: "Winner", winnerId: w.id[winner] }, select: { id: true } });
    const before = await standing(w);
    expect(before.lines.filter((l) => l.detail.includes(`: ${beat(winner)}, `)), "CONTROL: one line on Recent changes for the result that is in").toHaveLength(1);
    expect(await answered(() => DOORS["the draw"](w, winner, showed))).toEqual({ ok: true });
    expect(await standing(w), "two desks agreeing wrote a second line, or moved the result").toEqual(before);
    expect((await watch.prize.findUniqueOrThrow({ where: { id: prize.id }, select: { winnerId: true } })).winnerId).toBe(w.id[winner]);
  });

  /** The one on the draw: a margin typed since is part of the result that is in, so a press that changes nothing leaves it there too. */
  it("YES, and nothing written: Ann is in at 3&2, and Ann is pressed on a page that shows nobody: she won 3&2 still", async () => {
    const w = await itHolds("Ann");
    expect(await answered(() => margin(FIRST, "3&2", w.id.Ann, sees(""))), "FIXTURE").toEqual({ ok: true });
    const stood = () => watch.bracketWinner.findMany({ where: { eventId: w.eventId } });
    const before = { rows: await stood(), all: await standing(w) };
    expect(await answered(() => DOORS["the draw"](w, "Ann", "nobody"))).toEqual({ ok: true });
    expect({ rows: await stood(), all: await standing(w) }, "the margin went with a press that changes nothing").toEqual(before);
  });

  /**
   * AND THE FINAL HAS BEEN PLAYED SINCE. Dee was put in Ann's place, and Dee beat Bob. Dee's semi-final cannot be taken back while the Final
   * rests on it, and that is what a page that shows Dee is told. One that shows Ann is told what it has not seen: Dee won.
   */
  const andTheFinalPlayed = async () => {
    const w = await itHolds("Dee, changed from Ann");
    expect(await answered(() => setBracketWinner("winners-0-1", w.id.Bob, [w.id.Bob, w.id.Cal], "")), "FIXTURE: Bob beat Cal").toMatchObject({ ok: true });
    expect(await answered(() => setBracketWinner("winners-1-0", w.id.Dee, [w.id.Dee, w.id.Bob], "")), "FIXTURE: Dee beat Bob in the Final").toMatchObject({ ok: true });
    return w;
  };
  const TAKES_BACK: { door: string; press: (w: World, showed: Finalist) => Promise<Answer> }[] = [
    { door: "pressed again on the draw", press: (w, showed) => DOORS["the draw"](w, showed, showed) },
    { door: "Undo on Score entry", press: (w, showed) => undoTieResult({ key: FIRST, players: pair(w), showed: w.id[showed] }) },
  ];
  it.each(TAKES_BACK)("a result that has changed and that the Final rests on: $door, the page that shows Ann is told that Dee won", async ({ press }) => {
    const w = await andTheFinalPlayed();
    const before = await standing(w);
    const held = await answered(() => press(w, "Dee"));
    refusedInWords(held, "CONTROL: Dee's semi-final was taken from under the Final");
    expect(held.error, "CONTROL: held is another sentence").not.toBe(B("Dee"));
    const old = await answered(() => press(w, "Ann"));
    expect([old.ok, old.error], "told of a Final that rests on a result the page never showed").toEqual([false, B("Dee")]);
    expect(await standing(w)).toEqual(before);
  });
  it("YES: Dee pressed by the page that shows Ann, with the Final played since: two desks agree, and nothing is held against it", async () => {
    const w = await andTheFinalPlayed();
    const before = await standing(w);
    expect(await answered(() => DOORS["the draw"](w, "Dee", "Ann"))).toEqual({ ok: true });
    expect(await standing(w)).toEqual(before);
  });

  /** A page loaded before the change went live, and a request that sends no player's id: neither says what it showed. */
  const NOT_SAID: { door: string; press: (w: World, showed: string | undefined) => Promise<Answer> }[] = [
    { door: "Ann on the draw", press: (w, showed) => setBracketWinner(FIRST, w.id.Ann, pair(w), showed) },
    { door: "Dee on the draw", press: (w, showed) => setBracketWinner(FIRST, w.id.Dee, pair(w), showed) },
    { door: "Dee from the To play list", press: (w, showed) => recordTieResult({ key: FIRST, players: pair(w), winnerId: w.id.Dee, how: "played", margin: "2&1", showed }) },
    { door: "Undo on Score entry", press: (w, showed) => undoTieResult({ key: FIRST, players: pair(w), showed }) },
  ];
  it.each(NOT_SAID)("a press that does not say what its page showed is out of date, whatever is in: $door", async ({ press }) => {
    const free = await medal(true);
    const won = await annIsIn(true);
    for (const w of [free, won]) {
      session = { ...session, eventId: w.eventId };
      const before = await standing(w);
      for (const showed of [undefined, null as unknown as string, { not: "" } as unknown as string]) {
        expect(await answered(() => press(w, showed)), `sent ${JSON.stringify(showed)}`).toEqual({ ok: false, error: OUT_OF_DATE });
      }
      expect(await standing(w)).toEqual(before);
    }
  });

  it("CONTROL: the page that shows what is in changes it to Dee, and the page loaded again takes that back", async () => {
    const w = await annIsIn(true);
    expect(await answered(() => DOORS["the draw"](w, "Dee", "Ann"))).toEqual({ ok: true });
    expect(await results(w.eventId)).toEqual([{ key: FIRST, winnerId: w.id.Dee }]);
    expect(await answered(() => DOORS["the draw"](w, "Dee", "Dee"))).toEqual({ ok: true });
    expect(await results(w.eventId)).toEqual([]);
    expect((await lines(w.eventId)).map((l) => l.detail)).toEqual([
      `Semi-finals: ${beat("Ann")}, recorded on the draw (it had no result)`,
      `Semi-finals: ${beat("Dee")}, changed on the draw (was: Semi-finals: ${beat("Ann")})`,
      `Semi-finals: ${beat("Dee")}: taken back on the draw`,
    ]);
  });
});

const { clearMatch, createThirdPlaceMatch } = await import("@/app/actions/tournament");

/**
 * CLEAR THE RESULT ON THE PLAY-OFF FOR THIRD, whose result is a card of holes and not a line on the draw. Ann beat Dee and Bob beat Cal,
 * so Dee (side A) plays Cal (side B).
 *
 * WHERE A MATCH IS READ FROM, BY HAND (Rule 3.2a(3): over once the lead is more than the holes left TO PLAY). Dee wins the first five
 * holes played and the next nine are halved: 5 up with 4 to play, 5&4, and the last four are never played.
 *   off the 1st:   1 to 5 Dee, 6 to 14 halved, 15 to 18 blank;
 *   off the 10th:  10 to 14 Dee, 15 to 18 halved, 1 to 5 halved, 6 to 9 blank.
 * Read from the 1st, the second card stops at the 6th with nothing won: under way for ever, and nobody's. (Never the other player's: a
 * match won with holes to spare is won in any order they are added up, so the wrong start can only lose the winner.)
 */
describe("Clear the result on the play-off for third, from the 1st tee and from the 10th", () => {
  type Side = "A" | "B";
  const CARDS: Record<"1st" | "10th", (won: Side) => (Side | "H" | null)[]> = {
    "1st": (won) => [...Array<Side>(5).fill(won), ...Array<"H">(9).fill("H"), ...Array<null>(4).fill(null)],
    "10th": (won) => [...Array<"H">(5).fill("H"), ...Array<null>(4).fill(null), ...Array<Side>(5).fill(won), ...Array<"H">(4).fill("H")],
  };
  type Tee = keyof typeof CARDS;
  /** The match as the club holds it, which every answer carries for the screen to show (`heldAs`). */
  const holding = (holes: (Side | "H" | null)[]) => expect.objectContaining({ holes: JSON.stringify(holes), forfeitedBy: "" });
  const TEES = Object.keys(CARDS) as Tee[];

  async function thirdPlace(tee: Tee) {
    const w = await medal(true);
    const { id: roundId } = await watch.stage.findFirstOrThrow({ where: { eventId: w.eventId, type: "Bracket Stage" }, select: { id: true } });
    const teeSheet = tee === "1st" ? "" : JSON.stringify({ savedAt: "", startType: "two-tee", groups: [{ name: "1", startHole: 10, time: "09:00", playerIds: [w.id.Dee, w.id.Cal] }] });
    await watch.stage.update({ where: { id: roundId }, data: { thirdPlace: true, teeSheet } });
    expect(await answered(() => DOORS["the draw"](w, "Ann", "nobody")), "FIXTURE: Ann beat Dee").toMatchObject({ ok: true });
    expect(await answered(() => setBracketWinner("winners-0-1", w.id.Bob, [w.id.Bob, w.id.Cal], "")), "FIXTURE: Bob beat Cal").toMatchObject({ ok: true });
    expect(await answered(() => createThirdPlaceMatch(roundId)), "FIXTURE: the play-off is made").toEqual({ ok: true });
    const { id: matchId, playerAId, playerBId } = await watch.match.findFirstOrThrow({ where: { eventId: w.eventId, round: 0 }, select: { id: true, playerAId: true, playerBId: true } });
    expect([playerAId, playerBId], "FIXTURE: the two beaten semi-finalists, Dee first").toEqual([w.id.Dee, w.id.Cal]);
    const isWonBy = (side: Side) => watch.match.update({ where: { id: matchId }, data: { holes: JSON.stringify(CARDS[tee](side)), scoredAt: new Date() } });
    /** The press as the list of ties makes it: the card it draws, no concession and no strokes, and who has won on it. */
    const clear = (showed: string, drawn: Side = "A") => answered(() => clearMatch(matchId, [playerAId, playerBId], [CARDS[tee](drawn)], undefined, { A: [], B: [] }, showed));
    const corrected = (to: (Side | "H" | null)[]) => watch.match.update({ where: { id: matchId }, data: { holes: JSON.stringify(to), scoredAt: new Date() } });
    const holes = async () => JSON.parse((await watch.match.findUniqueOrThrow({ where: { id: matchId }, select: { holes: true } })).holes) as unknown[];
    const cleared = () => watch.auditLog.count({ where: { eventId: w.eventId, action: "match.clear" } });
    /** Cal's win being saved: one write of the match's row, by a colleague who does not hold the tournament. */
    const calWinsBehind = (press: () => Promise<Answer>) => pressedBehind(watch, (tx) => tx.match.update({ where: { id: matchId }, data: { holes: JSON.stringify(CARDS[tee]("B")), scoredAt: new Date() } }), press);
    return { calWinsBehind, w, isWonBy, corrected, clear, holes, cleared };
  }

  it.each(TEES)("off the %s: Dee won it 5&4 and the card shows it, so it is cleared, once", async (tee) => {
    const { w, isWonBy, clear, holes, cleared } = await thirdPlace(tee);
    await isWonBy("A");
    expect(await clear(w.id.Dee), "the card on the screen says that Dee won, and the club would not take it back").toMatchObject({ ok: true });
    expect(await holes()).toEqual(Array(18).fill(null));
    expect(await cleared()).toBe(1);
    expect(await clear(w.id.Dee)).toEqual({ ok: false, error: NONE, writeNo: expect.any(Number), match: holding(Array(18).fill(null)) });
  });

  it.each(TEES)("off the %s: the card shows Dee, and a colleague has recorded Cal since: refused, naming Cal's win, which stands", async (tee) => {
    const { w, isWonBy, clear, holes, cleared } = await thirdPlace(tee);
    await isWonBy("B");
    expect(await clear(w.id.Dee)).toEqual({
      ok: false,
      error: `That result has changed since this page was loaded: ${TAG} Cal beat ${TAG} Dee, so nothing was taken back. Reload to see the draw as it is.`,
      writeNo: expect.any(Number), match: holding(CARDS[tee]("B")),
    });
    expect(await holes(), "the colleague's result was cleared").toEqual(CARDS[tee]("B"));
    expect(await cleared()).toBe(0);
  });

  /**
   * WHO WON IS NOT ALL THE CARD SHOWS. Dee won it 5&4 and the desk's card says so; a colleague has since corrected it to Dee, 3&2 (three
   * up after sixteen). The winner is the one the page showed, so the draw's question is answered yes, and the match's own still says no:
   * this result was never on that screen.
   */
  it("the card shows Dee's 5&4, and a colleague has corrected it to Dee 3&2: refused, naming the 3&2, which stands", async () => {
    const { w, isWonBy, corrected, clear, holes, cleared } = await thirdPlace("1st");
    await isWonBy("A");
    const threeAndTwo = [...Array<Side>(3).fill("A"), ...Array<"H">(13).fill("H"), null, null];
    await corrected(threeAndTwo);
    expect(await clear(w.id.Dee)).toEqual({
      ok: false,
      error: `This match has a result you have not seen: ${TAG} Dee won 3&2. Nothing was cleared. Reload to see it, then clear it if that is right.`,
      writeNo: expect.any(Number), match: holding(threeAndTwo),
    });
    expect(await holes(), "a result nobody at this desk had seen was cleared").toEqual(threeAndTwo);
    expect(await cleared()).toBe(0);
  });

  /** A hole is saved on the match by one write that does not ask for the tournament, so the tournament's lock does not keep it out. */
  it("the card shows Dee, and a colleague's save of Cal's win is not finished: Clear waits for it, is told of Cal's win, and that stands", async () => {
    const { w, isWonBy, calWinsBehind, clear, holes, cleared } = await thirdPlace("1st");
    await isWonBy("A");
    const { answer, waited } = await calWinsBehind(() => clear(w.id.Dee));
    expect(waited, "STAGING: Clear was never seen waiting for the colleague's save").toBe(true);
    expect(await holes(), "a result nobody at this desk had seen was cleared").toEqual(CARDS["1st"]("B"));
    expect(answer).toEqual({
      ok: false,
      error: `That result has changed since this page was loaded: ${TAG} Cal beat ${TAG} Dee, so nothing was taken back. Reload to see the draw as it is.`,
      writeNo: expect.any(Number), match: holding(CARDS["1st"]("B")),
    });
    expect(await cleared()).toBe(0);
  });
});

const { approveBracketReport, rejectBracketReport, reportBracketResult } = await import("@/app/actions/tournament");

/**
 * APPROVE AND TURN DOWN ARE FOR THE REPORT THE PAGE SHOWED (Golf Product Lead, 24 Dec 2026, fourteenth sheet, section 1, rows R1 to R10).
 *
 * A tie holds one report, and a second is written over the first. Ann reports beating Dee 3&2 and the desk opens the page; Dee reports
 * beating Ann 1 up; the desk presses Approve on what it read. So the press says which report its page showed: who reported, who won, and
 * the margin as the row holds it. It is taken only while the report waiting under the event's lock is that one.
 *
 * Every row but R10 has no meeting at all: the page is minutes old. R11, the two screens over real rows, is the browser's
 * (`organizer-knockout-report.spec.ts`), and what each screen sends is `each-press-on-a-tie-says-who-its-page-showed.test.tsx`'s.
 */
describe("Approve and Turn down, on a report that may have been replaced since the page was loaded", () => {
  type Report = { by: Finalist; winner: Finalist; margin: string };
  /** What the page says it showed, as the report's own row holds it. */
  type ReportShown = { by: string; winnerId: string; margin: string };
  type Verb = "Approve" | "Turn down";
  const VERBS: Verb[] = ["Approve", "Turn down"];
  /** The two doors, sent what the page showed. A door that takes the tie alone reads past it. */
  const VERDICTS: Record<Verb, (key: string, showed?: ReportShown) => Promise<Answer>> = { Approve: approveBracketReport, "Turn down": rejectBracketReport };

  const ANNS: Report = { by: "Ann", winner: "Ann", margin: "3&2" };
  const DEES: Report = { by: "Dee", winner: "Dee", margin: "1 up" };
  const onThePage = (w: World, r: Report): ReportShown => ({ by: w.id[r.by], winnerId: w.id[r.winner], margin: r.margin });
  const verdict = (verb: Verb, w: World, showed: Report) => answered(() => VERDICTS[verb](FIRST, onThePage(w, showed)));

  /** One of the two players reports, on her own phone, through the app's own press; then whoever was at the desk is there again. */
  async function files(w: World, r: Report): Promise<Answer> {
    const desk = session;
    session = { eventId: w.eventId, email: at(`${w.eventId}.${r.by}`), viewRole: "player", name: `${TAG} ${r.by}`, role: "player", userId: `${TAG}-${r.by}`, accountId: "" };
    try {
      return await answered(() => reportBracketResult(FIRST, w.id[r.winner], r.margin, pair(w)));
    } finally {
      session = desk;
    }
  }
  const waiting = (w: World) => watch.bracketReport.findMany({ where: { eventId: w.eventId }, select: { key: true, reportedById: true, winnerId: true, result: true } });
  const asARow = (w: World, r: Report) => ({ key: FIRST, reportedById: w.id[r.by], winnerId: w.id[r.winner], result: r.margin });
  const scores = (w: World) => watch.bracketWinner.findMany({ where: { eventId: w.eventId }, select: { key: true, winnerId: true, result: true } });
  /** The tie after these reports, one after the other. Only the last one waits. */
  async function reported(...reports: Report[]): Promise<World> {
    const w = await medal(true);
    for (const r of reports) expect(await files(w, r), `FIXTURE: ${r.by} reports that ${r.winner} won ${r.margin}`).toEqual({ ok: true });
    if (reports.length > 0) expect(await waiting(w), "FIXTURE: one report a tie, the last one").toEqual([asARow(w, reports[reports.length - 1])]);
    return w;
  }
  /** All a refused press may not touch: the result, the report waiting, every line on Recent changes, and the draw with its marks. */
  const everything = async (w: World) => ({
    scores: await scores(w),
    waiting: await waiting(w),
    lines: await watch.auditLog.findMany({ where: { eventId: w.eventId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { action: true, detail: true } }),
    ties: await ties(w.eventId),
    draw: await watch.event.findUniqueOrThrow({ where: { id: w.eventId }, select: { bracketDraw: true, stages: { orderBy: { position: "asc" }, select: { closedAt: true, drawOwedAt: true } } } }),
  });
  const linesOf = async (w: World, action: string) => (await lines(w.eventId)).filter((l) => l.action === action).map((l) => l.detail);

  /** The ruling's sentences, written out and not imported. */
  const NOT_DONE: Record<Verb, string> = { Approve: "nothing was recorded", "Turn down": "nothing was turned down" };
  const REPLACED = (verb: Verb, now: string) => `That report has changed since this page was loaded: ${now}, so ${NOT_DONE[verb]}. Reload to see the report as it is.`;
  const DEES_SAID = `${TAG} Dee reported beating ${TAG} Ann 1 up`;
  const DEALT_WITH = "That report has already been dealt with.";
  const SET_ASIDE = "That tie already has a result, so the report was set aside.";

  it("CONTROL R1. it shows Ann's 3&2 and that is what waits: Approve records it, with one line", async () => {
    const w = await reported(ANNS);
    expect(await verdict("Approve", w, ANNS)).toMatchObject({ ok: true });
    expect(await scores(w)).toEqual([{ key: FIRST, winnerId: w.id.Ann, result: "3&2" }]);
    expect(await waiting(w)).toEqual([]);
    expect(await linesOf(w, "knockout.approve")).toEqual([`Semi-finals: ${beat("Ann")} 3&2 — approved, as reported by ${TAG} Ann`]);
  });

  it("R1. the yes names the winner that was recorded, for the card to say who goes through: Ann, though it was Dee who reported it", async () => {
    const byDee: Report = { by: "Dee", winner: "Ann", margin: "3&2" };
    const w = await reported(byDee);
    const yes = await verdict("Approve", w, byDee);
    expect(await scores(w), "CONTROL: Ann is recorded").toEqual([{ key: FIRST, winnerId: w.id.Ann, result: "3&2" }]);
    expect(yes, "the club's yes does not say whom it recorded, so the card can only say its own copy").toMatchObject({ ok: true, winnerId: w.id.Ann });
  });

  /** It showed ANNS. One fact of the three differs, or all of them, and each is another report. */
  const NOW: { row: string; now: Report; said: string }[] = [
    { row: "R2/R5. Dee says that she won, 1 up", now: DEES, said: DEES_SAID },
    { row: "R3. Dee says that Ann won, 2&1", now: { by: "Dee", winner: "Ann", margin: "2&1" }, said: `${TAG} Dee reported losing to ${TAG} Ann 2&1` },
    { row: "R4. Ann has corrected her margin to 2&1", now: { by: "Ann", winner: "Ann", margin: "2&1" }, said: `${TAG} Ann reported beating ${TAG} Dee 2&1` },
    { row: "Ann has taken the margin off", now: { by: "Ann", winner: "Ann", margin: "" }, said: `${TAG} Ann reported beating ${TAG} Dee` },
    { row: "Ann has corrected the winner alone", now: { by: "Ann", winner: "Dee", margin: "3&2" }, said: `${TAG} Ann reported losing to ${TAG} Dee 3&2` },
    { row: "Dee has reported the very same, so only the reporter differs", now: { by: "Dee", winner: "Ann", margin: "3&2" }, said: `${TAG} Dee reported losing to ${TAG} Ann 3&2` },
  ];
  it.each(VERBS.flatMap((verb) => NOW.map((r) => ({ verb, ...r }))))("REFUSED: $verb. $row", async ({ verb, now, said }) => {
    const w = await reported(ANNS, now);
    const before = await everything(w);
    expect(await verdict(verb, w, ANNS), "a report this page never showed was answered for").toEqual({ ok: false, error: REPLACED(verb, said) });
    expect(await everything(w), "something was written for a press that was refused").toEqual(before);
  });

  /** The page keeps the report it showed until somebody loads it again: sent the new one, a second press would approve it unread. */
  it("a refused Approve: the page is not sent the report it never showed, and it is sent the draw once there is no report left to press on", async () => {
    const w = await reported(ANNS, DEES);
    page.sentAgain = 0;
    expect((await verdict("Approve", w, ANNS)).error).toBe(REPLACED("Approve", DEES_SAID));
    expect(page.sentAgain, "Dee's report was put under the desk's next press").toBe(0);
    expect(await verdict("Turn down", w, DEES), "FIXTURE: dealt with").toMatchObject({ ok: true });
    page.sentAgain = 0;
    expect(await verdict("Approve", w, DEES)).toEqual({ ok: false, error: DEALT_WITH });
    expect(page.sentAgain, "CONTROL: dealt with, the page is sent what stands").toBeGreaterThan(0);
  });

  /**
   * R5, "the draw not asked": Eve's 71 is in, and the draw is Ann v Dee only because a report waits on it. A report that is really turned
   * down lets the draw be made again (ANN v CAL, by hand above); a refused press lets nothing move.
   */
  const heldByTheReport = async () => {
    const w = await reported(ANNS, DEES);
    expect((await saveScorecard(w.stageId, w.id.Eve, card(71))).ok, "FIXTURE: Eve's 71 is kept").toBe(true);
    expect(await ties(w.eventId), "FIXTURE: a report that waits holds the draw").toEqual(OLD);
    return w;
  };
  it("R5. Turn down, from the page that shows Ann's: refused, Dee's report still waits, and the draw it holds stays", async () => {
    const w = await heldByTheReport();
    const before = await everything(w);
    expect(await verdict("Turn down", w, ANNS)).toEqual({ ok: false, error: REPLACED("Turn down", DEES_SAID) });
    expect(await ties(w.eventId), "Dee's report was set aside unread and the draw was made again without it").toEqual(OLD);
    expect(await everything(w)).toEqual(before);
  });
  it("CONTROL R5. Turn down, from the page that shows Dee's: it is set aside with one line, and the draw is made again", async () => {
    const w = await heldByTheReport();
    expect(await verdict("Turn down", w, DEES)).toMatchObject({ ok: true });
    expect([await waiting(w), await scores(w)]).toEqual([[], []]);
    expect(await ties(w.eventId)).toEqual(NEW);
    expect(await linesOf(w, "knockout.reject")).toHaveLength(1);
  });

  /**
   * NOTHING AT ALL (24 Dec 2026): a draw that is owed a question is asked it by the next press on it, which writes a line. A press that is
   * refused for the report it showed is refused before that, so the question waits, with its mark, for one that is taken.
   */
  const owedAQuestion = async () => {
    const w = await heldByTheReport();
    await watch.stage.update({ where: { id: w.stageId }, data: { drawOwedAt: new Date("2026-12-23T19:05:00Z") } });
    return w;
  };
  it.each(VERBS)("%s, from the page that shows Ann's, on a draw that is owed a question: refused, and the draw is asked nothing", async (verb) => {
    const w = await owedAQuestion();
    const before = await everything(w);
    expect(await verdict(verb, w, ANNS)).toEqual({ ok: false, error: REPLACED(verb, DEES_SAID) });
    expect(await everything(w), "a refused press asked the draw its question, and wrote what came of it").toEqual(before);
  });
  it("CONTROL. Approve, from the page that shows Dee's, on a draw that is owed a question: it is asked, and Dee is recorded", async () => {
    const w = await owedAQuestion();
    expect(await verdict("Approve", w, DEES)).toMatchObject({ ok: true, winnerId: w.id.Dee });
    expect(await scores(w)).toEqual([{ key: FIRST, winnerId: w.id.Dee, result: "1 up" }]);
    expect((await watch.stage.findUniqueOrThrow({ where: { id: w.stageId }, select: { drawOwedAt: true } })).drawOwedAt).toBeNull();
  });

  it.each(VERBS)("CONTROL R6. Dee's was put over Ann's, and then Ann's again exactly as it was: it is the one the page showed, so %s is taken", async (verb) => {
    const w = await reported(ANNS, DEES, ANNS);
    expect(await verdict(verb, w, ANNS)).toMatchObject({ ok: true });
    expect(await waiting(w)).toEqual([]);
    expect(await scores(w)).toEqual(verb === "Approve" ? [{ key: FIRST, winnerId: w.id.Ann, result: "3&2" }] : []);
  });

  const COLLEAGUE: { did: string; first: Verb }[] = [
    { did: "turned it down", first: "Turn down" },
    { did: "approved it", first: "Approve" },
  ];
  it.each(VERBS.flatMap((verb) => COLLEAGUE.map((c) => ({ verb, ...c }))))("CONTROL R7. a colleague $did: $verb is told it has been dealt with", async ({ verb, first }) => {
    const w = await reported(ANNS);
    expect(await verdict(first, w, ANNS), "FIXTURE: the colleague's press").toMatchObject({ ok: true });
    const before = await everything(w);
    expect(await verdict(verb, w, ANNS)).toEqual({ ok: false, error: DEALT_WITH });
    expect(await everything(w)).toEqual(before);
  });

  /** A result recorded at any desk answers the tie's report and takes it off, so nothing waits: the sentence is R7's. */
  it.each(VERBS)("CONTROL R8. Dee was recorded on the draw, which answered the report: %s says so, and Dee stands", async (verb) => {
    const w = await reported(ANNS);
    expect(await answered(() => DOORS["the draw"](w, "Dee", "nobody")), "FIXTURE: Dee is recorded").toMatchObject({ ok: true });
    const before = await everything(w);
    expect(before.waiting, "FIXTURE: the result answered the report").toEqual([]);
    expect(await verdict(verb, w, ANNS)).toEqual({ ok: false, error: DEALT_WITH });
    expect(await everything(w)).toEqual(before);
    expect(await results(w.eventId)).toEqual([{ key: FIRST, winnerId: w.id.Dee }]);
  });
  it("CONTROL R8. the same with the report left beside the result, as no door leaves it now: Approve sets it aside in today's words, and Dee stands", async () => {
    const w = await medal(true);
    expect(await answered(() => DOORS["the draw"](w, "Dee", "nobody")), "FIXTURE: Dee is recorded").toMatchObject({ ok: true });
    await watch.bracketReport.create({ data: { eventId: w.eventId, ...asARow(w, ANNS), reportedBy: `${TAG} Ann`, players: pair(w).join("|") } });
    expect(await verdict("Approve", w, ANNS)).toEqual({ ok: false, error: SET_ASIDE });
    expect(await results(w.eventId)).toEqual([{ key: FIRST, winnerId: w.id.Dee }]);
    expect(await linesOf(w, "knockout.approve")).toEqual([]);
  });

  /** R9. A page loaded before this went live, and a request that leaves one of the three facts out or sends something else as it. */
  it.each(VERBS)("R9. %s that does not say which report its page showed is out of date, whatever is waiting", async (verb) => {
    const worlds = [await reported(ANNS), await medal(true), await annIsIn(true)];
    for (const w of worlds) {
      session = { ...session, eventId: w.eventId };
      const { by, winnerId, margin } = onThePage(w, ANNS);
      const before = await everything(w);
      const NOT_SAID: unknown[] = [undefined, null, "", winnerId, [by, winnerId, margin], {}, { by, winnerId }, { by, margin }, { winnerId, margin }, { by, winnerId, margin: null }, { by: { not: "" }, winnerId, margin }, { by, winnerId: { not: "" }, margin }];
      for (const showed of NOT_SAID) {
        expect(await answered(() => VERDICTS[verb](FIRST, showed as ReportShown)), `sent ${JSON.stringify(showed)}`).toEqual({ ok: false, error: OUT_OF_DATE });
      }
      expect(await everything(w)).toEqual(before);
    }
  });

  it.each(VERBS)("R10. Dee's report lands while %s waits for the lock: it is judged on the report as it is then, and refused", async (verb) => {
    const w = await reported(ANNS);
    const met = await meet(atTheLock, () => verdict(verb, w, ANNS), () => files(w, DEES));
    expect(met.landed, "STAGING").toEqual({ ok: true });
    expect(await scores(w), "Dee's 1 up was recorded by a press on Ann's 3&2").toEqual([]);
    expect(await waiting(w), "Dee's report still waits for somebody to read it").toEqual([asARow(w, DEES)]);
    expect(met.first).toEqual({ ok: false, error: REPLACED(verb, DEES_SAID) });
    expect([...(await linesOf(w, "knockout.approve")), ...(await linesOf(w, "knockout.reject"))]).toEqual([]);
  });
  it.each(VERBS)("CONTROL R10. a colleague approves the same report while %s waits for the lock: Ann stands, once, and the second is told", async (verb) => {
    const w = await reported(ANNS);
    const met = await meet(atTheLock, () => verdict(verb, w, ANNS), () => verdict("Approve", w, ANNS));
    expect(met.landed, "STAGING").toMatchObject({ ok: true });
    expect(met.first).toEqual({ ok: false, error: DEALT_WITH });
    expect(await scores(w)).toEqual([{ key: FIRST, winnerId: w.id.Ann, result: "3&2" }]);
    expect(await linesOf(w, "knockout.approve")).toHaveLength(1);
  });
});
