import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A CLUB CORRECTS A COURSE'S CARD UNDER A STABLEFORD OR A MEDAL (row N6, 27 Dec 2026; the design of ruling b on #1831), pressed
 * as its secretary over a database in memory. Only a round with matches in it was put on the list, and only strokes were
 * compared, so the board moved, the prize stayed with whoever had won on the old card, and nothing was said.
 *
 * ON PAPER (Rule 21.1b: a net par is 2 points, one under 3, one over 1, two or more over 0). Every hole is a par 4.
 *   Card A, as played:  stroke index 1 on the 1st and 2 on the 2nd.   Card B, corrected: index 1 on the 3rd and 2 on the 4th.
 *   Ann plays off 2: 7 at the 1st and the 2nd, 4 everywhere else.
 *     Card A: the 1st and 2nd are net 6, two over: 0 + 0. The 3rd and 4th are pars: 2 + 2. The other fourteen: 28.   32
 *     Card B: the 1st and 2nd are 7, three over: 0 + 0. The 3rd and 4th are net 3, one under: 3 + 3. The rest: 28.   34
 *   Bea plays off 0: fifteen pars and three bogeys, 30 + 3.                                                          33 on either
 * On A Bea wins by one; on B Ann does. Not a stroke of either card changed.
 *
 * Written before the cure: every row but the controls is red until `resultsUnderAwards` holds the card and `roundsToWork`
 * lists a round with no match in it.
 */
const fake = await vi.hoisted(async () => (await import("./a-cup-in-memory")).cupDb());
const session = { userId: "u", name: "zz Sec", email: "sec@example.invalid", role: "admin", viewRole: "admin", eventId: "e", organizationId: "o" };
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth", async (o) => ({ ...(await o<object>()), getSession: async () => session }));
vi.mock("@/lib/services/shown-event", async (o) => ({ ...(await o<object>()), sessionOnScreen: async () => session, sessionOrRefusal: async () => ({ session }) }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
vi.mock("@/lib/services/org-access", async (o) => ({
  ...(await o<object>()),
  organizationAccessFor: async () => ({ canEdit: true, organizationId: "o" }),
  organizationAccess: async () => ({ canEdit: true, organizationId: "o" }),
}));
/** The rounds whose draw was asked again. The draw itself is made on real rows (`a-corrected-card-and-a-closed-stableford.audit.test.ts`). */
const draws = vi.hoisted(() => ({ asked: [] as string[] }));
vi.mock("@/lib/services/knockout-result", async (o) => ({ ...(await o<object>()), drawAgainIfClosed: async (_: string, stageId: string) => void draws.asked.push(stageId) }));

const { addCourse, addPlayer, addRound, setUpMedal } = await import("./a-course-in-memory");
const { saveClubCourse } = await import("@/app/actions/courses");
const { loadEventStateUncached } = await import("@/lib/services/tournament");
const { prizesToConfirmAgain } = await import("@/lib/services/confirm-again");
const { roundsToWork } = await import("@/lib/services/card-correction");

type Row = Record<string, unknown>;
const FOURS = new Array<number>(18).fill(4);
/** Index 1 and 2 on the 1st and 2nd, 17 and 18 on the 3rd and 4th, and 3 to 16 on the rest. */
const CARD_A = [1, 2, 17, 18, ...Array.from({ length: 14 }, (_, i) => i + 3)];
/** The same card with the two pairs changed about: index 1 and 2 on the 3rd and 4th. */
const CARD_B = [17, 18, 1, 2, ...CARD_A.slice(4)];
const strokes = (other: Record<number, number>) => JSON.stringify(FOURS.map((p, i) => other[i + 1] ?? p));
const ANN = { 1: 7, 2: 7 };
const BEA = { 16: 5, 17: 5, 18: 5 };

const correct = (pars: number[], strokeIndex: number[], played?: "keep-history" | "rescore", yards: number[] = []) =>
  saveClubCourse({ id: "home", name: "zz home", pars, yards, strokeIndex, ...(played ? { played } : {}) });
const prizes = (event = "e") => (fake.db.Prize as Row[]).filter((p) => p.eventId === event).map((p) => p.winnerId);
const board = async (event = "e") => (await loadEventStateUncached(event))!.strokeStandings.map((s) => `${s.player.name} ${s.points}`);
const takenBack = (event = "e") => ((fake.db.AuditLog ?? []) as Row[]).filter((l) => l.action === "prize.confirm-again" && l.eventId === event).map((l) => l.detail);
const owed = () => ((fake.db.AuditLog ?? []) as Row[]).filter((l) => l.action === "card-correction-owed");

/** Ann and Bea in this tournament with a card each in `stageId`, and both prizes given to Bea: first, and nearest the pin. */
function cards(eventId: string, stageId: string, bea: Record<number, number> = BEA, given = true) {
  for (const [who, handicap, card] of [["Ann", 2, ANN], ["Bea", 0, bea]] as const) {
    addPlayer(fake, `${who}-${eventId}`, { eventId, handicap });
    fake.add("Scorecard", { eventId, stageId, playerId: `${who}-${eventId}`, strokes: strokes(card) });
  }
  if (!given) return;
  fake.add("Prize", { eventId, position: 1, category: "Winner", winnerId: `Bea-${eventId}` });
  fake.add("Prize", { eventId, position: 2, category: "Nearest the pin", winnerId: `Bea-${eventId}` });
}
/** Another of the club's tournaments with the same two cards in its Stableford. */
function second(over: Row = {}) {
  fake.add("Event", { ...(fake.db.Event as Row[])[0], id: "e2", name: "zz autumn", shareToken: "zz2", ...over });
  addRound(fake, "t", { eventId: "e2", position: 0, format: "Stableford" });
  cards("e2", "t");
}
const ON_A = (e: string) => [`zz Bea-${e} 33`, `zz Ann-${e} 32`];
const ON_B = (e: string) => [`zz Ann-${e} 34`, `zz Bea-${e} 33`];

beforeEach(() => {
  fake.hooks.failing = "";
  draws.asked = [];
  setUpMedal(fake, { courseId: "home" }, { format: "Stableford" });
  addCourse(fake, "home", { pars: JSON.stringify(FOURS), yards: "", strokeIndex: JSON.stringify(CARD_A) });
});

describe("the stroke index corrected under a Stableford whose prize is given, and not a stroke changed", () => {
  beforeEach(() => cards("e", "s"));

  it("CONTROL: on card A Bea leads by one, and nothing moves until the secretary answers", async () => {
    expect(await board()).toEqual(ON_A("e"));
    expect(await correct(FOURS, CARD_B)).toMatchObject({ ok: false, needsConfirm: true, rescores: ["zz medal"] });
    expect([await board(), prizes(), takenBack()]).toEqual([ON_A("e"), ["Bea-e", "Bea-e"], []]);
  });

  it("N6-1: re-scored, Ann leads; first is taken back and says why, with one line, and nearest the pin stands", async () => {
    expect(await correct(FOURS, CARD_B, "rescore")).toEqual({ ok: true, courseId: "home" });
    expect(await board()).toEqual(ON_B("e"));
    expect(prizes()).toEqual([null, "Bea-e"]);
    expect(takenBack()).toEqual(["Winner: Bea-e, until the course card was corrected. Confirm the winner again."]);
    const said = await prizesToConfirmAgain("e", fake.db.Prize as { id: string; category: string; winnerId: string | null }[]);
    expect([...said.values()]).toEqual(["Was zz Bea-e until the course card was corrected. Confirm the winner again."]);
    expect(owed()).toEqual([]);
  });

  it("the corrected card saved again as it is, once first has been given to Ann: her prize stands and there is no second line", async () => {
    expect(await correct(FOURS, CARD_B, "rescore")).toEqual({ ok: true, courseId: "home" });
    (fake.db.Prize as { winnerId: string | null }[])[0].winnerId = "Ann-e";
    expect(await correct(FOURS, CARD_B)).toMatchObject({ ok: true });
    expect([prizes(), takenBack().length]).toEqual([["Ann-e", "Bea-e"], 1]);
  });

  it("N6-2: the round's draw is asked again, as a corrected match's is", async () => {
    expect(await correct(FOURS, CARD_B, "rescore")).toMatchObject({ ok: true });
    expect(draws.asked).toEqual(["s"]);
  });

  it("N6-4: a par corrected that leaves Bea first takes the prize back all the same", async () => {
    // The 5th becomes a par 5: both made 4 there, so each has one point more and Bea still leads by one.
    const pars = FOURS.map((p, i) => (i === 4 ? 5 : p));
    expect(await correct(pars, CARD_A, "rescore")).toEqual({ ok: true, courseId: "home" });
    expect(await board()).toEqual(["zz Bea-e 34", "zz Ann-e 33"]);
    expect(prizes()).toEqual([null, "Bea-e"]);
    expect(takenBack()).toHaveLength(1);
  });

  it("N6-5: a name and the lengths corrected only: nothing is asked, taken back or drawn", async () => {
    expect(await saveClubCourse({ id: "home", name: "zz home links", pars: FOURS, yards: Array(18).fill(380), strokeIndex: CARD_A })).toEqual({ ok: true, courseId: "home" });
    expect([prizes(), takenBack(), draws.asked, owed()]).toEqual([["Bea-e", "Bea-e"], [], [], []]);
  });

  it("N6-6: the old card kept: the board, the prize and the draw stand", async () => {
    expect(await correct(FOURS, CARD_B, "keep-history")).toMatchObject({ ok: true });
    expect([await board(), prizes(), takenBack(), draws.asked]).toEqual([ON_A("e"), ["Bea-e", "Bea-e"], [], []]);
  });

  it("N6-12: the prize cannot be taken back just then: the round is named, and the same save again finishes it", async () => {
    fake.hooks.failing = "prize.updateMany";
    expect(await correct(FOURS, CARD_B, "rescore")).toEqual({ ok: true, courseId: "home", notFinished: [expect.stringContaining("its prizes and draw")] });
    expect([prizes(), owed().length]).toEqual([["Bea-e", "Bea-e"], 1]);
    fake.hooks.failing = "";
    expect(await correct(FOURS, CARD_B)).toMatchObject({ ok: true });
    expect([prizes(), takenBack().length, owed()]).toEqual([[null, "Bea-e"], 1, []]);
  });
});

describe("what the same press must leave alone", () => {
  it("N6-3: no prize given: nothing is taken back or said of prizes, and the draw is still asked", async () => {
    cards("e", "s", BEA, false);
    expect(await correct(FOURS, CARD_B, "rescore")).toEqual({ ok: true, courseId: "home" });
    expect([await board(), takenBack(), draws.asked, owed()]).toEqual([ON_B("e"), [], ["s"], []]);
  });

  it("N6-8: level on the new card: the prize is taken back", async () => {
    // Sixteen pars and two bogeys: 34 on either card. On A she leads Ann's 32; on B they are level on 34.
    cards("e", "s", { 17: 5, 18: 5 });
    expect(await correct(FOURS, CARD_B, "rescore")).toMatchObject({ ok: true });
    expect((await board()).map((line) => line.slice(-2))).toEqual(["34", "34"]);
    expect(prizes()).toEqual([null, "Bea-e"]);
  });

  it("N6-9: Bea withdrew and her prize went back then: re-scoring writes no second line", async () => {
    cards("e", "s");
    Object.assign((fake.db.Prize as Row[])[0], { winnerId: null });
    fake.add("AuditLog", { eventId: "e", actor: "zz Sec", action: "prize.confirm-again", detail: "Winner: Bea-e, until a player withdrew. Confirm the winner again." });
    expect(await correct(FOURS, CARD_B, "rescore")).toMatchObject({ ok: true });
    expect([prizes(), takenBack()]).toEqual([[null, "Bea-e"], ["Winner: Bea-e, until a player withdrew. Confirm the winner again."]]);
  });

  it("N6-7: a completed tournament on the same course keeps its card, its board and its prize, and is named; the live one moves", async () => {
    cards("e", "s");
    second({ status: "completed" });
    expect(await correct(FOURS, CARD_B, "rescore")).toEqual({ ok: true, courseId: "home", leftAsTheyWere: [{ name: "zz autumn", why: "completed", moves: false }] });
    expect([await board("e"), prizes("e")]).toEqual([ON_B("e"), [null, "Bea-e"]]);
    expect([await board("e2"), prizes("e2"), takenBack("e2")]).toEqual([ON_A("e2"), ["Bea-e2", "Bea-e2"], []]);
    expect(draws.asked).toEqual(["s"]);
  });

  it("N6-7: one in a lapsed club's archive is named, and its prize stands", async () => {
    cards("e", "s");
    second({ archivedAt: new Date("2026-12-01T10:00:00Z") });
    expect(await correct(FOURS, CARD_B, "rescore")).toEqual({ ok: true, courseId: "home", leftAsTheyWere: [{ name: "zz autumn", why: "archived", moves: false }] });
    expect([prizes("e"), prizes("e2"), takenBack("e2")]).toEqual([[null, "Bea-e"], ["Bea-e2", "Bea-e2"], []]);
  });
});

describe("only the rounds the new card reaches", () => {
  it("a round of the tournament played on another course keeps its record clean and is not asked", async () => {
    cards("e", "s");
    addCourse(fake, "away", { pars: JSON.stringify(FOURS), yards: "", strokeIndex: JSON.stringify(CARD_A) });
    addRound(fake, "s2", { position: 1, format: "Stableford", courseId: "away" });
    fake.add("Scorecard", { eventId: "e", stageId: "s2", playerId: "Ann-e", strokes: strokes({}) });
    expect(await correct(FOURS, CARD_B, "rescore")).toEqual({ ok: true, courseId: "home" });
    expect([draws.asked, owed()]).toEqual([["s"], []]);
  });

  it("nine holes on the front, and the index corrected on the back nine only: the prize and the draw stand", async () => {
    Object.assign((fake.db.Stage as Row[])[0], { holes: 9, nine: "front" });
    cards("e", "s");
    // The 10th and the 11th change places in the index, and nothing on the front does.
    const back = CARD_A.map((v, i) => (i === 9 ? CARD_A[10] : i === 10 ? CARD_A[9] : v));
    expect(await correct(FOURS, back, "rescore")).toEqual({ ok: true, courseId: "home" });
    expect([prizes(), takenBack(), draws.asked, owed()]).toEqual([["Bea-e", "Bea-e"], [], [], []]);
  });
});

/**
 * A CLUB'S HOME COURSE IS NOT WORKED THROUGH EVERY SEASON PLAYED ON IT (the whole read of K3, M1, 28 Dec 2026). A round with no
 * match in it is listed for its prizes and its draw alone, so a tournament that is over, or a casual round, has nothing to list:
 * the first keeps its results and the second its card. What the save answers for them is N6-7's, above.
 */
describe("which rounds a corrected card lists before it is written", () => {
  const listed = async () => (await roundsToWork("home", "o", true)).map((r) => `${r.eventId} ${r.stageId}`).sort();

  it("CONTROL: two live tournaments at the course: a round of each", async () => {
    cards("e", "s");
    second();
    expect(await listed()).toEqual(["e s", "e2 t"]);
  });

  it("one of them completed: only the live one's round", async () => {
    cards("e", "s");
    second({ status: "completed" });
    expect(await listed()).toEqual(["e s"]);
  });

  it("one of them a casual round: only the tournament's round", async () => {
    cards("e", "s");
    second({ shape: "match" });
    expect(await listed()).toEqual(["e s"]);
  });
});
