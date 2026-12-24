import { beforeEach, describe, expect, it, vi } from "vitest";
import { cardAsRoundClosedLine, closedWithoutAsking, drawFollowsTheScores } from "@/lib/domain/bracket";
import { readSource } from "./source";

/**
 * A DRAW OWED A QUESTION (23 Dec 2026): a score changed after its round was closed, and the tournament was too busy to ask
 * whether who qualified is still who is drawn. The real services over a database in memory, where "busy" is the event's lock
 * failing as the database fails it. What two presses at once do to each other is the rows'
 * (`a-corrected-card-meets-a-close-or-a-busy-tournament.audit.test.ts`).
 *
 * ON PAPER: eight return 71 to 78 and four go through, 1 v 4 and 2 v 3. The fifth, 75, is then a 70: she is first, the fourth
 * is out, and best plays worst again.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<object>()),
  getSession: async () => ({ userId: "u", name: "zz Sec", email: "sec@example.invalid", role: "admin", eventId: "e", organizationId: "o" }),
}));

const { approveTieReportUnderLock, askTheDrawAgain, checkTheOwedDraw, drawAgainAfterACut, drawAgainIfClosed, fileTieReportUnderLock, recordTieUnderLock } = await import("@/lib/services/knockout-result");

type Row = Record<string, unknown>;
const PARS = new Array<number>(18).fill(4);
const gross = (g: number) => JSON.stringify(PARS.map((par, i) => par + (i < g - 72 ? 1 : 0) - (i < 72 - g ? 1 : 0)));
const P = (n: number) => `p0${n}`;
const MEDAL = { id: "s0", position: 0, type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross" };
const KNOCKOUT = { id: "s1", position: 1, type: "Bracket Stage", format: "Match Play" };
const OLD = [1, 2, 3, 4].map(P);
const NEW = [5, 1, 2, 3].map(P);

const event = () => fake.db.Event[0] as Row;
const medal = () => fake.db.Stage[0] as Row;
const drawn = () => JSON.parse(event().bracketDraw as string);
const lines = () => ((fake.db.AuditLog ?? []) as Row[]).map((l) => `${l.actor}: ${l.detail}`);
const busy = () => {
  fake.hooks.onLock = () => {
    throw new Error("canceling statement due to lock timeout");
  };
};

function published(ev: Row = {}, stages: Row[] = [MEDAL, KNOCKOUT]) {
  fake.add("Organization", { id: "o", name: "zz club", kind: "club" });
  fake.add("Event", {
    id: "e", organizationId: "o", name: "zz knockout", dates: "6 June 2026", format: "stroke", course: "zz course", city: "", address: "",
    regDeadline: "", shareToken: "zz", status: "live", bracketMode: "single", qualifyMode: "overall", qualifyOverall: 4, customPars: JSON.stringify(PARS),
    customStrokeIndex: JSON.stringify(PARS.map((_, i) => i + 1)), bracketDraw: JSON.stringify(OLD), ...ev,
  });
  for (const s of stages) fake.add("Stage", { eventId: "e", ...s });
  for (let i = 1; i <= 8; i++) {
    fake.add("Player", { id: P(i), eventId: "e", name: `zz ${P(i)}`, handicap: i, seed: i, email: `${P(i)}@example.invalid` });
    fake.add("Scorecard", { eventId: "e", stageId: "s0", playerId: P(i), strokes: gross(70 + i), status: "approved" });
  }
  medal().closedAt = new Date("2026-06-06T18:00:00Z");
}
const fifthIsFirst = () => void ((fake.db.Scorecard as Row[]).find((c) => c.playerId === P(5))!.strokes = gross(70));

beforeEach(() => {
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
  fake.hooks.onLock = null;
});

const BUSY_LINE =
  "The knockout draw could not be checked after a card in Round 1 was corrected. It is checked before the next knockout result is recorded.";

describe("a draw owed a question", () => {
  it("CONTROL: asked and answered: made again, on the record, and nothing owed", async () => {
    published();
    fifthIsFirst();
    expect(await drawAgainIfClosed("e", "s0")).toBe("The draw has changed. Look at the Bracket and tell the players.");
    expect(drawn()).toEqual(NEW);
    expect(medal().drawOwedAt).toBeNull();
    expect(lines()).toEqual(["zz Sec: The draw has changed. Look at the Bracket and tell the players."]);
  });

  it("busy: the staff are told, the record says so, the round is marked, and the next ask answers for it", async () => {
    published();
    fifthIsFirst();
    busy();
    expect(await drawAgainIfClosed("e", "s0")).toBe("The knockout draw could not be checked just now. Save this card again to check it.");
    expect(drawn()).toEqual(OLD);
    expect(medal().drawOwedAt).toBeInstanceOf(Date);
    expect(lines()).toEqual([`zz Sec: ${BUSY_LINE}`]);
    fake.hooks.onLock = null;
    expect(await askTheDrawAgain("e")).toBe("drawn");
    expect(drawn()).toEqual(NEW);
    expect(medal().drawOwedAt).toBeNull();
  });

  it("busy, and no draw the scores decide: nobody is told of a draw", async () => {
    for (const [ev, stages] of [
      [{ bracketDraw: "" }, [MEDAL]],
      [{ bracketMode: "flights" }, [MEDAL, KNOCKOUT]],
    ] as [Row, Row[]][]) {
      for (const k of Object.keys(fake.db)) fake.db[k] = [];
      published(ev, stages);
      busy();
      expect(await drawAgainIfClosed("e", "s0")).toBe("");
      expect(lines()).toEqual([]);
      fake.hooks.onLock = null;
    }
  });

  it("a cut changed while it is busy: owed the same check, told in its own words, and the press they name answers for it", async () => {
    published();
    fifthIsFirst();
    busy();
    expect(await drawAgainAfterACut("e", "s0")).toBe(
      "The draw could not be checked just now, because something else on this tournament was being saved, so the Bracket may be out of date. Press Check the draw there.",
    );
    expect([drawn(), medal().drawOwedAt]).toEqual([OLD, expect.any(Date)]);
    expect(lines()).toEqual(["zz Sec: The knockout draw could not be checked after the cut into Round 1 was changed. It is checked before the next knockout result is recorded."]);
    fake.hooks.onLock = null;
    expect(await checkTheOwedDraw("e")).toEqual({ ok: true, said: "The draw has changed. Look at the Bracket and tell the players." });
    expect([drawn(), medal().drawOwedAt]).toEqual([NEW, null]);
  });

  it("a cut into flights, or into a round still open, while it is busy: no words, for there is no press to name", async () => {
    published({ bracketMode: "flights" });
    busy();
    expect(await drawAgainAfterACut("e", "s0")).toBe("");
    expect(lines()).toEqual([]);
    medal().closedAt = null;
    medal().drawOwedAt = null;
    expect(await drawAgainAfterACut("e", "s0")).toBe("");
    expect(medal().drawOwedAt, "an open round is owed nothing: its close asks").toBeNull();
  });

  it("an open round asks nothing, marks nothing, and takes no lock on the event", async () => {
    published();
    medal().closedAt = null;
    let locks = 0;
    fake.hooks.onLock = () => void (locks += 1);
    fifthIsFirst();
    expect(await drawAgainIfClosed("e", "s0")).toBe("");
    expect([locks, medal().drawOwedAt, drawn(), lines()]).toEqual([0, null, OLD, []]);
  });

  it("from the round code the player is told nothing, and the record has one line whatever was answered, under no player's name", async () => {
    const CAME_IN = "A phone at the round code: A card for Round 1 came in from the round code as the round was being closed.";
    published();
    expect(await drawAgainIfClosed("e", "s0", "round code"), "nothing has changed").toBe("");
    expect(lines()).toEqual([`${CAME_IN} It is counted. The draw stands.`]);
    fake.db.AuditLog = [];
    fifthIsFirst();
    busy();
    expect(await drawAgainIfClosed("e", "s0", "round code")).toBe("");
    expect(lines()).toEqual([
      "A phone at the round code: The knockout draw could not be checked after a card for Round 1 came in as the round was being closed. It is checked before the next knockout result is recorded.",
    ]);
    fake.db.AuditLog = [];
    fake.hooks.onLock = null;
    expect(await drawAgainIfClosed("e", "s0", "round code")).toBe("");
    expect(lines()).toEqual([`${CAME_IN} It is counted, and the knockout draw has changed. Look at the Bracket and tell the players.`]);
    expect(drawn()).toEqual(NEW);
  });

  it("any other answer is the draw's own words after \"It is counted.\"", () => {
    expect(cardAsRoundClosedLine("Round 1", "held", "Who qualified has changed, but the draw is kept because a tie has a result.")).toBe(
      "A card for Round 1 came in from the round code as the round was being closed. It is counted. Who qualified has changed, but the draw is kept because a tie has a result.",
    );
    expect(cardAsRoundClosedLine("Round 1", "level", "")).toBe("A card for Round 1 came in from the round code as the round was being closed. It is counted.");
  });

  it("the scores decide a published draw made from a qualifying round, and no other", () => {
    const closed = { type: "Stroke Play Round", closedAt: new Date(0) };
    const open = { type: "Stroke Play Round", closedAt: null };
    const knockout = { type: "Bracket Stage", closedAt: null };
    const live = { status: "live", bracketMode: "single", bracketDraw: '["a","b"]' };
    expect(drawFollowsTheScores(live, [closed, knockout])).toBe(true);
    expect(drawFollowsTheScores({ ...live, bracketDraw: "" }, [closed, knockout]), "waiting for a level place to be settled").toBe(true);
    expect(drawFollowsTheScores(live, [open, knockout]), "not published while the round is open").toBe(false);
    expect(drawFollowsTheScores({ ...live, status: "draft" }, [closed, knockout])).toBe(false);
    expect(drawFollowsTheScores({ ...live, bracketMode: "flights" }, [closed, knockout])).toBe(false);
    expect(drawFollowsTheScores(live, [closed]), "no knockout").toBe(false);
    expect(drawFollowsTheScores(live, [knockout]), "a straight knockout, written down").toBe(false);
    expect(drawFollowsTheScores({ ...live, bracketDraw: "" }, [knockout]), "a straight knockout not written down yet").toBe(true);
  });
});

/**
 * NO RESULT ON A DRAW OWED A QUESTION. As drawn, best plays worst: the first v the fourth, and the second v the third. The fifth is
 * then first, so the fourth is out and the first is drawn against the second.
 */
describe("a result, a report and an approval ask an owed draw first", () => {
  const CHANGED = "The draw has changed. Look at the Bracket and tell the players.";
  /** The tie of the draw as it was: its place, and its two players. */
  const KEY = "winners-0-0";
  const PAIR = [P(1), P(4)] as const;
  const results = () => ((fake.db.BracketWinner ?? []) as Row[]).length;
  const reports = () => ((fake.db.BracketReport ?? []) as Row[]).length;
  const mark = () => void (medal().drawOwedAt = new Date("2026-06-06T19:00:00Z"));
  const DOORS = {
    record: () => recordTieUnderLock({ eventId: "e", key: KEY, winnerId: P(1), result: "3&2", seen: PAIR, actor: "zz Sec" }),
    report: () =>
      fileTieReportUnderLock({ eventId: "e", key: KEY, winnerId: P(1), result: "3&2", seen: PAIR, reporterIds: new Set([P(1)]), actor: "zz Sec", at: new Date("2026-06-07T09:00:00Z") }),
  };

  it("CONTROL: with nothing owed the draw is not asked, whatever the scores say, and the result is recorded", async () => {
    published();
    fifthIsFirst();
    expect(await DOORS.record()).toMatchObject({ ok: true, players: PAIR.join("|") });
    expect([results(), drawn(), lines()]).toEqual([1, OLD, []]);
  });

  it.each(Object.keys(DOORS) as (keyof typeof DOORS)[])("%s: a tie the scores no longer make is refused, and the new draw is kept and on the record", async (door) => {
    published();
    fifthIsFirst();
    mark();
    expect(await DOORS[door]()).toMatchObject({ ok: false, error: expect.stringMatching(/^The draw has changed/) });
    expect([results(), reports(), drawn(), medal().drawOwedAt]).toEqual([0, 0, NEW, null]);
    expect(lines()[0], "in the name of whoever pressed").toBe(`zz Sec: ${CHANGED}`);
  });

  it.each(Object.keys(DOORS) as (keyof typeof DOORS)[])("%s: the scores still make the tie, so it is taken, nothing is owed, and a draw that stands is no news", async (door) => {
    published();
    mark();
    expect(await DOORS[door]()).toMatchObject({ ok: true });
    expect([results() + reports(), drawn(), medal().drawOwedAt, lines()]).toEqual([1, OLD, null, []]);
  });

  it("a report approved: it is played, so it keeps the draw, and the question is answered before the result is written", async () => {
    published();
    fake.add("BracketReport", { eventId: "e", key: KEY, winnerId: P(1), result: "3&2", reportedById: P(1), reportedBy: `zz ${P(1)}`, players: PAIR.join("|") });
    fifthIsFirst();
    mark();
    expect(await approveTieReportUnderLock({ eventId: "e", key: KEY, actor: "zz Sec" })).toMatchObject({ ok: true });
    expect([results(), reports(), drawn(), medal().drawOwedAt]).toEqual([1, 0, OLD, null]);
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain("The draw was kept: a result has been reported for zz p01 v zz p04.");
  });

  it("each door asks straight after it takes the event, and no other door writes a first result", () => {
    const service = readSource("src/lib/services/knockout-result.ts");
    const bodies = service.split(/\n(?=(?:export )?async function )/).slice(1).map((b) => ({ name: /function (\w+)/.exec(b)![1], body: b.split(/\n\}\r?\n/)[0] }));
    // A first result is `tieWriteUnderLock`'s, and a report is a row put in.
    const doors = bodies.filter((b) => b.name !== "tieWriteUnderLock" && /\btieWriteUnderLock\(|\btx\.bracketReport\.(?:upsert|create)\(/.test(b.body));
    expect(doors.map((d) => d.name).sort()).toEqual(["approveTieReportUnderLock", "fileTieReportUnderLock", "recordTieUnderLock"]);
    for (const d of doors) expect(d.body, d.name).toMatch(/await lockEventFirst\(tx, input\.eventId\);\s*await askTheOwedDraw\(tx, input\.eventId, input\.actor\);/);
    for (const file of ["tournament.ts", "knockout-results.ts", "play.ts"]) expect(readSource(`src/app/actions/${file}`), file).not.toMatch(/\btieWriteUnderLock\(/);
  });
});

describe("the Committee checks the draw on the Bracket", () => {
  it("changed, stands, busy: each in its words, and only a change is on the record", async () => {
    published();
    fifthIsFirst();
    medal().drawOwedAt = new Date("2026-06-06T19:00:00Z");
    busy();
    expect(await checkTheOwedDraw("e")).toEqual({ ok: false, error: "Not saved: this tournament was busy. Nothing was changed. Try again." });
    expect([drawn(), medal().drawOwedAt, lines()]).toEqual([OLD, new Date("2026-06-06T19:00:00Z"), []]);
    fake.hooks.onLock = null;
    const CHANGED = "The draw has changed. Look at the Bracket and tell the players.";
    expect(await checkTheOwedDraw("e")).toEqual({ ok: true, said: CHANGED });
    expect([drawn(), medal().drawOwedAt, lines()]).toEqual([NEW, null, [`zz Sec: ${CHANGED}`]]);
    expect(await checkTheOwedDraw("e")).toEqual({ ok: true, said: "The draw stands." });
    expect(lines(), "a draw that stands is no news").toHaveLength(1);
  });

  it("two level for the last place, the draw already waiting for it: that is the answer, never that it stands", async () => {
    published({ bracketDraw: "" });
    // The fourth and the fifth hand in the same card, so no countback parts them.
    (fake.db.Scorecard as Row[]).find((c) => c.playerId === P(5))!.strokes = gross(74);
    expect(await checkTheOwedDraw("e")).toEqual({ ok: true, said: "Players are level for the last qualifying place, so the draw waits until that is settled." });
  });

  it("the press is the Committee's, and a completed tournament refuses it before the draw is asked", () => {
    const press = readSource("src/app/actions/knockout-results.ts").split("export async function checkTheDraw(")[1];
    const order = ["await requireStaffEvent()", 'await refuseScoreWriteIfCompleted(eventId, "check the draw")', "await checkTheOwedDraw(eventId)", 'revalidatePath("/", "layout")'].map((s) => press.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const page = readSource("src/app/(app)/bracket/page.tsx");
    expect(page).toMatch(/\{isStaff && <DrawNotChecked owed=\{owed\} \/>\}/);
    expect(page).toMatch(/const owed = state\.event\.status !== "completed" && drawFollowsTheScores\(state\.event, state\.stages\) \?/);
  });
});

describe("Complete leaves a published draw owed a question", () => {
  const medalRound = { id: "m", type: "Stroke Play Round", closedAt: null as Date | null };
  const knockout = { id: "k", type: "Bracket Stage", closedAt: null as Date | null };
  const out = { bracketMode: "single", bracketDraw: '["a","b"]' };

  it("the open rounds before the knockout, and nothing where no draw is out or the scores do not decide it", () => {
    const shut = { ...medalRound, id: "m1", closedAt: new Date(0) };
    expect(closedWithoutAsking(out, [shut, medalRound, knockout])).toEqual(["m"]);
    expect(closedWithoutAsking(out, [shut, knockout]), "nothing was open but the knockout itself").toEqual([]);
    expect(closedWithoutAsking({ ...out, bracketDraw: "" }, [medalRound, knockout]), "no draw is out").toEqual([]);
    expect(closedWithoutAsking({ ...out, bracketMode: "flights" }, [medalRound, knockout])).toEqual([]);
    expect(closedWithoutAsking(out, [medalRound]), "no knockout").toEqual([]);
    expect(closedWithoutAsking(out, [knockout, medalRound]), "a round after the knockout made no draw").toEqual([]);
  });

  it("Complete closes and marks them in one statement", () => {
    const complete = readSource("src/app/actions/tournament.ts").split("export async function setEventStatus(")[1].split("\nexport async function ")[0];
    expect(complete).toMatch(/const owed = closedWithoutAsking\(current, all\);/);
    expect(complete).toMatch(/where: \{ id: \{ in: owed \} \}, data: \{ closedAt: now, drawOwedAt: now \}/);
  });
});
