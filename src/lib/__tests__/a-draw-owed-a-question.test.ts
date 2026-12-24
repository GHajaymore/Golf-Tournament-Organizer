import { readdirSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cardAsRoundClosedLine, closedWithoutAsking, drawFollowsTheScores, drawMayBeChecked, flightsOwedACheck, reportWaitsWords, resultsWaitWords, resultWaitsWords } from "@/lib/domain/bracket";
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
/** One wait of the ask's own, outside its transaction, that ends in an error: the round read, the round marked, or its line written. */
const ends = vi.hoisted(() => ({ at: "" as "" | "read" | "mark" | "line", error: new Error() }));
vi.mock("@/lib/db", () => {
  const failing = async () => {
    throw ends.error;
  };
  const without = (real: object, op: string) => new Proxy(real, { get: (t, p) => (p === op ? failing : Reflect.get(t, p)) });
  return {
    prisma: new Proxy(fake.prisma, {
      get: (db, p) => {
        const real = Reflect.get(db, p);
        if (ends.at === "read" && p === "$queryRaw") return failing;
        if (ends.at === "mark" && p === "stage") return without(real, "updateMany");
        if (ends.at === "line" && p === "auditLog") return without(real, "create");
        return real;
      },
    }),
  };
});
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
/** What the record says of the draw: a player's report writes a line of its own beside it (`reportLines`). */
const lines = () => ((fake.db.AuditLog ?? []) as Row[]).filter((l) => l.action !== "knockout.report").map((l) => `${l.actor}: ${l.detail}`);
const reportLines = () => ((fake.db.AuditLog ?? []) as Row[]).filter((l) => l.action === "knockout.report");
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
const cardOf = (n: number, g: number) => void ((fake.db.Scorecard as Row[]).find((c) => c.playerId === P(n))!.strokes = gross(g));
const fifthIsFirst = () => cardOf(5, 70);

beforeEach(() => {
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
  fake.hooks.onLock = null;
  ends.at = "";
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
    expect(await drawAgainIfClosed("e", "s0")).toBe("The knockout draw could not be checked just now, so the Bracket may be out of date. Press Check the draw on the Bracket.");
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

  it("a cut changed while it is busy: owed the same check, told in the same sentence, and the press it names answers for it", async () => {
    published();
    fifthIsFirst();
    busy();
    expect(await drawAgainAfterACut("e", "s0")).toBe(
      "The knockout draw could not be checked just now, so the Bracket may be out of date. Press Check the draw on the Bracket.",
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

  /**
   * A SCORE THAT IS SAVED IS NEVER ANSWERED WITH AN ERROR because something held the round or the event too long after it. Two ways a
   * wait ends: it ran out, or the database ended the statement. The first two leave the draw to be asked all the same.
   */
  describe("a wait of its own that runs out", () => {
    const CHANGED = "The draw has changed. Look at the Bracket and tell the players.";
    const RAN_OUT = {
      "the wait ran out": Object.assign(new Error("Raw query failed. Code: `55P03`. Message: `canceling statement due to lock timeout`"), { code: "P2010", meta: { code: "55P03" } }),
      "the database ended the statement": Object.assign(new Error("Raw query failed. Code: `57014`."), { code: "P2010", meta: { code: "57014" } }),
      "the database ended the statement, and says so only in words": new Error("ERROR: canceling statement due to statement timeout"),
    };
    const logged = vi.spyOn(console, "error");
    beforeEach(() => void logged.mockReset().mockImplementation(() => {}));
    afterEach(() => void logged.mockReset());

    it.each((["read", "mark", "line"] as const).flatMap((at) => (Object.keys(RAN_OUT) as (keyof typeof RAN_OUT)[]).map((how) => ({ at, how }))))(
      "the $at, $how: the save goes on, and the draw is asked",
      async ({ at, how }) => {
        published();
        fifthIsFirst();
        Object.assign(ends, { at, error: RAN_OUT[how] });
        expect(await drawAgainIfClosed("e", "s0")).toBe(CHANGED);
        expect(drawn()).toEqual(NEW);
        expect(lines()).toEqual(at === "line" ? [] : [`zz Sec: ${CHANGED}`]);
        expect(logged, "written down, so it can be found").toHaveBeenCalledTimes(1);
      },
    );

    it.each(["read", "mark", "line"] as const)("CONTROL the %s fails for another reason: it is not hidden", async (at) => {
      published();
      Object.assign(ends, { at, error: new Error("zz the connection was reset") });
      fifthIsFirst();
      await expect(drawAgainIfClosed("e", "s0")).rejects.toThrow("zz the connection was reset");
    });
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

  /**
   * A DIVISION INTO FLIGHTS IS CHECKED FOR ONE THING, WHO HAS LEFT, and owed that only by Complete (24 Dec 2026). Its mark is on the
   * knockout's own round; a mark on the round before it says a score came in, which moves nobody in a division.
   */
  it("a division is owed a check by the mark on the knockout's round and by no other, and is checked once it is published", () => {
    const at = new Date(1);
    const medalRound = { type: "Stroke Play Round", closedAt: new Date(0), drawOwedAt: null as Date | null };
    const knockout = { type: "Bracket Stage", closedAt: null, drawOwedAt: null as Date | null };
    const flights = { status: "live", bracketMode: "flights", bracketDraw: '{"v":2}' };
    const asked = (event: typeof flights, stages: Array<{ type: string; closedAt: Date | null; drawOwedAt: Date | null }>) => [flightsOwedACheck(event, stages), drawMayBeChecked(event, stages)];
    const marked = [medalRound, { ...knockout, drawOwedAt: at }];
    expect(asked(flights, marked)).toEqual([true, true]);
    expect(asked(flights, [medalRound, knockout]), "nobody marked it").toEqual([false, false]);
    expect(asked(flights, [{ ...medalRound, drawOwedAt: at }, knockout]), "a card came in while the tournament was busy").toEqual([false, false]);
    expect(asked(flights, [{ ...medalRound, closedAt: null }, marked[1]]), "the medal is open again: its close is the check").toEqual([true, false]);
    expect(asked({ ...flights, bracketDraw: "" }, marked), "not divided").toEqual([false, false]);
    expect(asked({ ...flights, bracketMode: "single" }, marked), "a flat draw is the scores' to decide").toEqual([false, true]);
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
    record: () => recordTieUnderLock({ eventId: "e", key: KEY, winnerId: P(1), result: "3&2", seen: PAIR, pressed: { press: "first", showed: "" }, actor: "zz Sec", own: null }),
    report: () =>
      fileTieReportUnderLock({ eventId: "e", key: KEY, winnerId: P(1), result: "3&2", seen: PAIR, reporterIds: new Set([P(1)]), actor: "zz Sec", at: new Date("2026-06-07T09:00:00Z") }),
  };

  it("CONTROL: with nothing owed the draw is not asked, whatever the scores say, and the result is recorded", async () => {
    published();
    fifthIsFirst();
    expect(await DOORS.record()).toMatchObject({ ok: true, players: PAIR.join("|"), draw: "" });
    expect([results(), drawn(), lines()]).toEqual([1, OLD, []]);
  });

  /**
   * THE TIE PRESSED IS IN THE NEW DRAW TOO, AND ANOTHER IS NOT. The fourth is corrected from 74 to 80, so he is last of the eight and the
   * fifth, 75, has his place: 1 v 5 where 1 v 4 was, and 2 v 3 as before. The result of 2 v 3 is recorded, it holds the draw from now
   * on, and the Committee has a player to tell.
   */
  describe("the tie stands in a draw made again", () => {
    const SECOND = "winners-0-1";
    const THEY = [P(2), P(3)] as const;
    const NOW = [1, 2, 3, 5].map(P);

    it("the result is recorded, and the answer says that the draw has changed", async () => {
      published();
      cardOf(4, 80);
      mark();
      const press = () => recordTieUnderLock({ eventId: "e", key: SECOND, winnerId: P(2), result: "3&2", seen: THEY, pressed: { press: "first", showed: "" }, actor: "zz Sec", own: null });
      expect(await press()).toMatchObject({ ok: true, players: THEY.join("|"), draw: CHANGED });
      expect([results(), drawn(), medal().drawOwedAt, lines()]).toEqual([1, NOW, null, [`zz Sec: ${CHANGED}`]]);
    });

    it("a player's report of it is filed, and the player is told nothing of the draw: the record has it", async () => {
      published();
      cardOf(4, 80);
      mark();
      const answer = await fileTieReportUnderLock({ eventId: "e", key: SECOND, winnerId: P(2), result: "3&2", seen: THEY, reporterIds: new Set([P(2)]), actor: "zz Sec", at: new Date("2026-06-07T09:00:00Z") });
      expect(answer).toMatchObject({ ok: true });
      expect(JSON.stringify(answer)).not.toContain("draw has changed");
      expect([reports(), drawn(), lines()]).toEqual([1, NOW, [`zz Sec: ${CHANGED}`]]);
      expect(reportLines(), "the report's own line, about the row it is kept on, who reported and who won").toMatchObject([{ matchId: [(fake.db.BracketReport as Row[])[0].id, P(2), P(2)].join(":"), detail: expect.stringMatching(/: zz p02 beat zz p03 3&2, reported by zz p02 for approval$/) }]);
    });
  });

  // The fifth has gone in as first and the fourth is out, so an ask would make the draw again. He plays in no tie of the draw as it is.
  it("a report on a tie the reporter is not in asks nothing and changes nothing", async () => {
    published();
    fifthIsFirst();
    mark();
    const answer = await fileTieReportUnderLock({ eventId: "e", key: KEY, winnerId: P(1), result: "3&2", seen: PAIR, reporterIds: new Set([P(5)]), actor: "zz Sec", at: new Date("2026-06-07T09:00:00Z") });
    expect(answer).toEqual({ ok: false, error: "You can only report a tie you are playing in." });
    expect([reports(), drawn(), medal().drawOwedAt, lines()]).toEqual([0, OLD, expect.any(Date), []]);
  });

  it("the draw was asked and stands: there is nothing to tell anybody", async () => {
    published();
    mark();
    expect(await DOORS.record()).toMatchObject({ ok: true, draw: "" });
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
    // On another report than the page showed it is refused, and the draw is asked nothing: a refused press writes nothing at all.
    const showed = { by: P(1), winnerId: P(1), margin: "3&2" };
    const another = await approveTieReportUnderLock({ eventId: "e", key: KEY, showed: { ...showed, margin: "2&1" }, actor: "zz Sec" });
    expect(another).toMatchObject({ ok: false, changed: true, error: expect.stringMatching(/^That report has changed since this page was loaded: zz p01 reported beating zz p04 3&2, so nothing was recorded\./) });
    expect([results(), reports(), drawn(), lines()]).toEqual([0, 1, OLD, []]);
    expect(medal().drawOwedAt, "the question still waits for a press that is taken").not.toBeNull();
    expect(await approveTieReportUnderLock({ eventId: "e", key: KEY, showed, actor: "zz Sec" })).toMatchObject({ ok: true, draw: "" });
    expect([results(), reports(), drawn(), medal().drawOwedAt]).toEqual([1, 0, OLD, null]);
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain("The draw was kept: a result has been reported for zz p01 v zz p04.");
  });

  /**
   * EVERY FUNCTION THAT WRITES A RESULT OR A REPORT ON A TIE, in every action and every service, found by what it writes and never by a
   * list of doors: the fourth was joined from another branch and asked nothing until this found it (24 Dec 2026).
   */
  it("each door asks straight after it takes the event, and no other door writes a first result", () => {
    const WRITES_ONE = /\b(?:tieWriteUnderLock|writeBracketWinner)\(|\bbracket(?:Winner|Report)\.(?:upsert|create)\w*\(/;
    /** The two writes themselves, which take no lock of their own; and why the one function that changes a result needs no ask. */
    const THE_WRITES = ["tieWriteUnderLock", "writeBracketWinner"];
    const HOLDS_THE_DRAW: Record<string, string> = { setBracketWinner: "what it writes itself changes a result that is there (`tieAsSeenUnderLock`), which holds the draw; the first is `recordTieUnderLock`'s" };
    const doorsIn = (sources: string[]) =>
      sources
        .flatMap((src) => src.split(/\n(?=(?:export )?(?:async )?function )/).slice(1))
        .map((b) => ({ name: /function (\w+)/.exec(b)![1], body: b.split(/\n\}\r?\n/)[0] }))
        .filter((b) => !THE_WRITES.includes(b.name) && WRITES_ONE.test(b.body));
    // Approve first asks whether it is the report the page showed, which reads one row and writes nothing (24 Dec 2026).
    const ASKS =
      /await lockEventFirst\(tx, (?:input\.)?eventId\);\s*(?:const asSeen = await reportAsSeenUnderLock\(tx, input, "approve"\);\s*if \(!asSeen\.ok\) return asSeen;\s*)?(?:if \(!input\.seen\.some\(\(id\) => input\.reporterIds\.has\(id\)\)\) return \{ ok: false as const, error: NOT_IN_THE_TIE \};\s*)?(?:const over = await refuseScoreWriteIfCompleted\([^;]*\);\s*if \(over\) return \{ ok: false, error: over \};\s*)?(?:const draw = )?await askTheOwedDraw\(tx, (?:input\.)?eventId, (?:input\.)?actor\);/;
    const everywhere = ["src/app/actions", "src/lib/services"].flatMap((dir) => readdirSync(dir).filter((f) => f.endsWith(".ts")).map((f) => readSource(`${dir}/${f}`)));
    const doors = doorsIn(everywhere);
    expect(doors.map((d) => d.name).sort()).toEqual(["approveTieReportUnderLock", "fileTieReportUnderLock", "recordLoneWinnerUnderLock", "recordTieUnderLock", "setBracketWinner"]);
    for (const d of doors.filter((one) => !HOLDS_THE_DRAW[one.name])) expect(d.body, d.name).toMatch(ASKS);
    const changes = doors.find((d) => d.name === "setBracketWinner")!.body;
    // A page that showed nobody sends a first result, and answers there; past it, the result the page showed is in (`asThePageShowed`), or nothing is written.
    expect(changes, "a first result goes through the one write of one").toMatch(/if \(shown === ""\) \{\s*(?:\/\/[^\n]*\n\s*)*const written = await recordTieUnderLock\([\s\S]*?return written\.draw \? /);
    expect(changes.split("await writeBracketWinner(").length - 1, "one write of its own").toBe(1);
    expect(changes, "its own write is behind a result that is there").toMatch(/return written\.draw \? [\s\S]*?const asSeen = await tieAsSeenUnderLock\(tx, [\s\S]*?if \(!asSeen\.ok\) return [\s\S]*?await writeBracketWinner\(tx, /);
    // CONTROL: a door that writes a result and asks nothing is found, and is not one that asks.
    const [planted] = doorsIn(["\nasync function zzRecord(tx: Tx, eventId: string) {\n  await lockEventFirst(tx, eventId);\n  await writeBracketWinner(tx, row);\n}\n"]);
    expect([planted.name, ASKS.test(planted.body)]).toEqual(["zzRecord", false]);
  });
});

/**
 * THE FIRST RESULT WAITS UNTIL EVERY ROUND BEFORE THE KNOCKOUT IS CLOSED (Golf Product Lead, 24 Dec 2026, KO-1 to KO-10). What it does is
 * the rows' (`a-result-waits-for-an-open-round.audit.test.ts`); this is that it is one question, asked in the two places a result or a
 * report is written, and behind the event's lock: asked before it, a round opened in between would be missed.
 */
describe("a first result waits for an open round", () => {
  const service = readSource("src/lib/services/knockout-result.ts");
  const bodyOf = (name: string, src = service) => src.split(`function ${name}(`)[1]?.split(/\n\}\r?\n/)[0] ?? "";
  const LOCK = "await lockEventFirst(tx,";
  const ASKED = "openRoundThisWaitsFor(tx,";
  const inOrder = (body: string, steps: string[]) => {
    const at = steps.map((s) => body.indexOf(s));
    return at.every((i) => i >= 0) && [...at].sort((a, b) => a - b).join() === at.join();
  };

  it("one question, asked behind the lock and before anything is written", () => {
    expect(service.split(`await ${ASKED}`).length - 1, "asked by the one write of a first result, and by a report's door").toBe(2);
    expect(inOrder(bodyOf("tieWriteUnderLock"), ["asThePageShowed(tieStands(m), input.pressed)", "if (!asked.ok) return asked", ASKED, "await writeTheDrawDown(tx"])).toBe(true);
    for (const door of ["recordTieUnderLock", "approveTieReportUnderLock"]) {
      expect(inOrder(bodyOf(door), [LOCK, "await askTheOwedDraw(tx", "await tieWriteUnderLock(tx"]), door).toBe(true);
    }
    expect(inOrder(bodyOf("fileTieReportUnderLock"), [LOCK, "await askTheOwedDraw(tx", "tieReportRefusal(", ASKED, "await writeTheDrawDown(tx"])).toBe(true);
    // CONTROL: asked before the lock is taken, it is seen not to be behind it.
    expect(inOrder(`x = await ${ASKED} e);\n${LOCK} e);`, [LOCK, ASKED])).toBe(false);
  });

  it("its words, for staff, for a player and for the press that opens the round", () => {
    expect(resultWaitsWords("Round 1", true)).toBe("Round 1 is open again, so this draw may still change. Close Round 1 first, then record the result.");
    expect(resultWaitsWords("Round 2", false)).toBe("Round 2 is not closed yet, so this draw may still change. Close Round 2 first, then record the result.");
    expect(reportWaitsWords("Round 1")).toBe("This draw is not settled yet, because the committee has Round 1 open. Tell the committee, and report your result when it is closed.");
    expect(resultsWaitWords("Round 1")).toBe("While Round 1 is open, no knockout result can be recorded. Close it again when the card is right.");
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
    expect(page).toMatch(/const owed = state\.event\.status !== "completed" && drawMayBeChecked\(state\.event, state\.stages\) \?/);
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

  // Asked and marked before a round is closed: the closed round publishes the draw, and from then who left keeps the place.
  it("a division nobody has fixed is marked on the knockout's round, before the rounds are closed", () => {
    const complete = readSource("src/app/actions/tournament.ts").split("export async function setEventStatus(")[1].split("\nexport async function ")[0];
    const steps = ["await flightsNotFixedYet(prisma, eventId)", "all.filter((st) => isKnockoutRound(st.type))", "data: { drawOwedAt: now }", "data: { closedAt: now, drawOwedAt: now }", "data: { closedAt: now }"].map((s) => complete.indexOf(s));
    expect(steps.every((i) => i >= 0)).toBe(true);
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
  });
});
