import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { FIELD, nine, seed } from "./medal-fixture";

/**
 * A PLAY-OFF THE COMMITTEE HELD, SAID ONCE AND READ EVERYWHERE (ruling 1, 14 Dec 2026). The real action and the real
 * services over a database in memory; every figure worked by hand.
 *
 *   THE CHAMPIONSHIP, 36 holes gross. p1 72 and 68, p2 70 and 70, both 140; p3 69 and 80. Countback is the last round, so p1.
 *     The terms say a play-off, and p2 won it: p2, p1, p3. Season points are 100 and 80 to them, where a tie shared is 90.
 *   FLIGHT C, 18 holes net (`medal-fixture.ts`). c1 and c2 both 71, fourth and fifth overall; c1 on the last nine. c2 won.
 *   LEVEL ON EVERY STEP. b3 and b4 both 80 gross, 64 net, hole for hole: nothing but a play-off can part them. b4 won.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/dashboard", useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
const session = { userId: "u", name: "zz Sec", email: "sec@example.invalid", role: "admin", viewRole: "admin", eventId: "e", organizationId: "o" };
vi.mock("@/lib/auth", async (orig) => ({ ...(await orig<object>()), getSession: async () => session }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
vi.mock("@/lib/services/entitlements", async (orig) => ({ ...(await orig<object>()), organizationAllows: async () => true }));

const { loadEventState } = await import("@/lib/services/tournament");
const { liveBoard } = await import("@/lib/services/live-board");
const { eventReport, reportCardInput } = await import("@/lib/services/event-report");
const { reportNewsLine } = await import("@/lib/domain/report-card");
const { resultsCard } = await import("@/lib/domain/results-card");
const { prizeAwardWhenNow, prizeFieldFor } = await import("@/lib/services/prize-field");
const { prizesToConfirmAgain } = await import("@/lib/services/confirm-again");
const { championSuggestions, honoursBoard } = await import("@/lib/services/honours");
const { finishOrderFor } = await import("@/lib/services/series");
const { seriesStandings, DEFAULT_POINTS_TABLE } = await import("@/lib/domain/series");
const { meFor, flightStandings } = await import("@/lib/services/me");
const { resultLinesFor } = await import("@/lib/services/tournament-result");
const { firstPlaceLine } = await import("@/lib/domain/first-place");
const { LeaderboardBoard } = await import("@/components/LeaderboardBoard");
const { HonoursBoard } = await import("@/components/HonoursBoard");
const { settleFirstPlace } = await import("@/app/actions/first-place");
const { confirmChampion } = await import("@/app/actions/roster");
const { disqualifyPlayer } = await import("@/app/actions/disqualify");

type F = (typeof FIELD)[number];
const DAY = new Date("2026-12-14T18:00:00Z");
const card = (id: string, out: number, back: number, stageId: string) =>
  fake.add("Scorecard", { eventId: "e", stageId, playerId: id, strokes: JSON.stringify([...nine(out), ...nine(back)]), status: "approved" });
const championship = () => {
  const field: F[] = [["p1", "-", 1, 0, 36, 36], ["p2", "-", 1, 0, 35, 35], ["p3", "-", 1, 0, 34, 35]];
  seed(fake, { field, flights: [], stage: { scoringBasis: "gross" }, event: { name: "Club Championship" } });
  fake.add("Stage", { id: "s1", eventId: "e", position: 1, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", handicapAllowance: 100, closedAt: DAY });
  card("p1", 34, 34, "s1");
  card("p2", 35, 35, "s1");
  card("p3", 40, 40, "s1");
};
const levelThroughout = () => seed(fake, { field: FIELD.map((f): F => (f[0] === "b3" || f[0] === "b4" ? [f[0], "B", 1, 16, 40, 40] : f)) });
const finish = () => Object.assign(fake.db.Event[0], { status: "completed", completedAt: DAY });
const reopen = () => Object.assign(fake.db.Event[0], { status: "live", completedAt: null });
const won = (winnerId: string, groupId = "", endedAt = "") => settleFirstPlace([{ groupId, winnerId, endedAt }]);
const state = async () => (await loadEventState("e"))!;
const places = async () => (await state()).overallTable()!.firstPlaces;
const audit = () => (fake.db.AuditLog ?? []).map((l) => `${l.action}: ${l.detail}`);

const boardOrder = async (n = 3) => (await liveBoard("e"))!.rows.slice(0, n).map((r) => `${r.rank} ${r.id}`);
const prizeOrder = async (n = 3) => prizeFieldFor(await state(), await prizeAwardWhenNow("e")).players.slice(0, n).map((p) => `${p.place} ${p.id}`);
const flightOrder = async (label: string, n = 2) => flightStandings(await state()).find((f) => f.label === label)!.rows.slice(0, n).map((r) => `${r.rank} ${r.id}`);
const lead = async (label?: string) => {
  const r = (await eventReport("e"))!;
  return (label ? r.lead.find((g) => g.label === label)! : r.lead[0]).lines.map((l) => `${l.place}: ${l.names.join(" and ")}, ${l.figure}${l.how ? `, ${l.how}` : ""}`);
};
const season = async () =>
  Object.fromEntries(seriesStandings([(await finishOrderFor("e"))!], { pointsTable: DEFAULT_POINTS_TABLE, bestOf: 0, minEvents: 0 }).map((s) => [s.memberId.slice(2), s.total]));
const honoursScreen = async () => renderToStaticMarkup(<HonoursBoard board={await honoursBoard("o")} pending={await championSuggestions("o")} canEdit />).replace(/<!-- -->/g, "");
const phone = async (id: string) => (await meFor(await state(), `${id}@example.invalid`)).standing!;

beforeEach(championship);

describe("the championship: level on 140, p1 on the last round, and p2 won the play-off", () => {
  it("CONTROL: nothing said, every reader has p1", async () => {
    expect((await places()).map(firstPlaceLine)).toEqual(["First place: zz p1, on countback."]);
    expect(await boardOrder()).toEqual(["1 p1", "2 p2", "3 p3"]);
    expect(await prizeOrder()).toEqual(["1 p1", "2 p2", "3 p3"]);
    finish();
    expect((await lead())[0]).toMatch(/^Winner: zz p1, 140 gross .*countback/);
    expect(await season()).toEqual({ p1: 100, p2: 80, p3: 65 });
    expect(await honoursScreen()).toContain("Standings say <b>zz p1</b>");
  });

  it("the organizer's board and the public one: p2 first, p1 second, never T1, and one line that says why", async () => {
    expect(await won("p2", "", "2nd extra hole")).toEqual({ ok: true });
    expect(await boardOrder()).toEqual(["1 p2", "2 p1", "3 p3"]);
    const board = (await liveBoard("e"))!;
    expect(board.totalNote).toBe("zz p2 won the play-off for first.");
    // The board's own "how was this worked out" says the play-off on both rows, and no countback.
    const html = renderToStaticMarkup(<LeaderboardBoard rows={board.rows} isStroke />);
    expect(html).not.toContain("T1");
    expect(board.rows[1].tiedWith).toMatchObject([{ name: "zz p2", playoff: "lost" }]);
  });

  it("the prize list to award", async () => {
    await won("p2");
    expect(await prizeOrder()).toEqual(["1 p2", "2 p1", "3 p3"]);
  });

  it("the player's phone", async () => {
    await won("p2");
    expect([(await phone("p2")).position, (await phone("p1")).position, (await phone("p3")).position]).toEqual(["1", "2", "3"]);
  });

  it("the report's prize list, its story, and the news line and share picture read off it", async () => {
    await won("p2", "", "2nd extra hole");
    finish();
    expect((await lead()).slice(0, 2)).toEqual([
      "Winner: zz p2, 140 gross / 140 net, won the play-off at the 2nd extra hole",
      "Second: zz p1, 140 gross / 140 net, lost the play-off",
    ]);
    const r = (await eventReport("e"))!;
    expect(r.story.join(" ")).toContain("in a play-off");
    expect(JSON.stringify(r.lead) + r.story.join(" ")).not.toMatch(/countback/);
    expect(reportNewsLine(reportCardInput({ kind: "event", report: r } as never), "public")).toBe("zz p2 wins the Club Championship in a play-off at zz course.");
    const shared = resultsCard((await liveBoard("e"))! as never, "public", "zz club") as { rows: Array<{ place: string; name: string }> };
    expect(shared.rows.slice(0, 2).map((x) => `${x.place} ${x.name}`)).toEqual(["1 zz p2", "2 zz p1"]);
  });

  it("the season: 100 to p2 and 80 to p1, not 80 and 100, and not 90 each", async () => {
    await won("p2");
    finish();
    expect(await season()).toEqual({ p2: 100, p1: 80, p3: 65 });
  });

  it("the honours board writes what Results says, with where it ended as the note", async () => {
    await won("p2", "", "2nd extra hole");
    finish();
    const html = await honoursScreen();
    expect(html).toContain("Won by <b>zz p2</b>, who won the play-off.");
    expect(html).toContain("Put on the board");
    // A name sent with the press changes nothing: the board is not a second door to who won.
    expect(await confirmChampion("e", "p1")).toEqual({ ok: true, championName: "zz p2" });
    expect((await honoursBoard("o"))[0].entries).toMatchObject([{ championName: "zz p2", note: "Won the play-off at the 2nd extra hole" }]);
    expect((await lead())[0], "the note is not said twice").toBe("Winner: zz p2, 140 gross / 140 net, won the play-off at the 2nd extra hole");
  });

  it("the record says who led on countback", async () => {
    await won("p2");
    expect(audit()).toEqual(["first-place.play-off: First place: zz p2 won the play-off (zz p1 led on countback)."]);
  });

  it("p1's card corrected to 141: p2 wins by a stroke, and nothing says play-off", async () => {
    await won("p2", "", "2nd extra hole");
    const last = fake.db.Scorecard.find((c) => c.playerId === "p1" && c.stageId === "s1")!;
    last.strokes = JSON.stringify([...nine(34), ...nine(35)]);
    expect(await places()).toEqual([]);
    expect((await liveBoard("e"))!.totalNote).toBe("");
    finish();
    expect((await lead())[0]).toMatch(/^Winner: zz p2, 140 gross/);
    const r = (await eventReport("e"))!;
    expect(JSON.stringify([r.lead, r.story, r.margin])).not.toMatch(/play-off/);
  });

  it("p3 corrected to 140 too: the question is asked again, and until then the countback stands", async () => {
    await won("p2");
    // 69 and 71: the last round, 68 then 70 then 71, puts them p1, p2, p3.
    fake.db.Scorecard.find((c) => c.playerId === "p3" && c.stageId === "s1")!.strokes = JSON.stringify([...nine(35), ...nine(36)]);
    expect(await places()).toMatchObject([{ stale: true, playoff: null, leaders: [{ id: "p1" }] }]);
    expect(await boardOrder()).toEqual(["1 p1", "2 p2", "3 p3"]);
  });

  it("the winner disqualified: the fact goes with him", async () => {
    await won("p2");
    expect(await disqualifyPlayer("p2", "zz signed for a lower score")).toMatchObject({ ok: true });
    expect(await places()).toEqual([]);
    expect((await boardOrder(1))[0]).toBe("1 p1");
  });

  it("a prize given on the countback is confirmed again, and no other prize moves", async () => {
    const prize = (id: string, category: string, winnerId: string, position: number) => fake.add("Prize", { id, eventId: "e", category, winnerId, position, amount: 50 });
    prize("w", "Winner", "p1", 1);
    prize("pin", "Nearest the pin", "p1", 2);
    prize("third", "Third", "p3", 3);
    await won("p2");
    const now = () => fake.db.Prize.map((p) => `${p.id} ${p.winnerId ?? "-"}`);
    expect(now()).toEqual(["w -", "pin p1", "third p3"]);
    const notes = await prizesToConfirmAgain("e", fake.db.Prize as never);
    expect(notes.get("w")).toBe("Was zz p1 until the play-off result was recorded. Confirm the winner again.");
    // Where it ended, added afterwards, moves nobody and takes nothing.
    fake.db.Prize[0].winnerId = "p2";
    expect(await won("p2", "", "3rd extra hole")).toEqual({ ok: true });
    expect(now()).toEqual(["w p2", "pin p1", "third p3"]);
    // Back on countback does.
    expect(await won("")).toEqual({ ok: true });
    expect(now()).toEqual(["w -", "pin p1", "third p3"]);
    expect(await boardOrder(1)).toEqual(["1 p1"]);
  });
});

describe("flight C: c1 and c2 level on 71, c1 on the last nine, and c2 won the play-off", () => {
  beforeEach(() => seed(fake));
  const before = ["1 b1", "2 b2", "3 a1", "4 c1", "5 c2"];

  it("the flight reads c2, c1 everywhere, and the overall and the season stay", async () => {
    expect((await places()).map(firstPlaceLine), "and nobody is asked about the other two").toEqual(["Flight C: zz c1, on countback."]);
    expect([await boardOrder(5), await flightOrder("Flight C")], "CONTROL").toEqual([before, ["1 c1", "2 c2"]]);

    expect(await won("c2", "C", "19th")).toEqual({ ok: true });
    expect(await boardOrder(5)).toEqual(before);
    expect(await flightOrder("Flight C")).toEqual(["1 c2", "2 c1"]);
    const prizes = prizeFieldFor(await state(), await prizeAwardWhenNow("e"));
    expect(prizes.flights.find((f) => f.label === "Flight C")!.players.slice(0, 2).map((p) => `${p.place} ${p.id}`)).toEqual(["1 c2", "2 c1"]);
    expect([(await phone("c2")).position, (await phone("c2")).flightPlace, (await phone("c1")).flightPlace]).toEqual(["5", "1st in Flight C", "2nd in Flight C"]);
    expect((await liveBoard("e"))!.totalNote).toBe("Flight C: zz c2 won the play-off for first.");
    finish();
    expect((await lead("Flight C")).slice(0, 2)).toEqual([
      expect.stringMatching(/^Winner: zz c2, .*won the play-off at the 19th$/),
      expect.stringMatching(/^Second: zz c1, .*lost the play-off/),
    ]);
    expect(await season()).toMatchObject({ c1: 55, c2: 50 });
    expect(await honoursScreen()).toContain("Standings say <b>zz b1</b>");
  });

  it("the report's Prizes section and its Flight C line name the same winner", async () => {
    await won("c2", "C");
    fake.add("Prize", { id: "p", eventId: "e", category: "Flight C — Winner", winnerId: "c2", position: 1, amount: 50 });
    finish();
    const r = (await eventReport("e"))!;
    expect(r.prizes).toMatchObject([{ winners: ["zz c2"] }]);
    expect(r.lead.find((g) => g.label === "Flight C")!.lines[0].names).toEqual(["zz c2"]);
  });
});

describe("b3 and b4 level on every step, and b4 won the play-off", () => {
  beforeEach(levelThroughout);

  it("overall and Flight B both read b4, b3, and nobody is a joint winner", async () => {
    expect((await places()).map(firstPlaceLine), "one question for b3 and b4, which is Flight B's too; Flight C has its own").toEqual(["zz b3 and zz b4 share first place.", "Flight C: zz c1, on countback."]);
    await won("b4");
    expect(await boardOrder(2)).toEqual(["1 b4", "2 b3"]);
    expect(await flightOrder("Flight B")).toEqual(["1 b4", "2 b3"]);
    finish();
    const r = (await eventReport("e"))!;
    expect(r.lead.slice(0).map((g) => g.lines[0].names[0])).toContain("zz b4");
    expect(r.lead.find((g) => g.label === "Flight B")!.lines[0]).toMatchObject({ place: "Winner", names: ["zz b4"] });
    expect(JSON.stringify(r)).not.toContain("Joint winners");
    expect(await season()).toMatchObject({ b4: 100, b3: 80 });
  });

  it("the round's own line names the winner the board names", async () => {
    const line = async () => (await resultLinesFor(await state()))[0].result;
    expect(await line(), "CONTROL").toBe("Tied: zz b3 and zz b4 · 64 net");
    await won("b4");
    expect(await line()).toBe("zz b4 · 64 net");
  });

  it("a second medal rained off, then a Stableford that stands alone: the medal's own table hears of the play-off too", async () => {
    // One medal and one Stableford were played, so the earliest way decides: the event is the first medal's, 64 net to b3 and b4.
    const round = (id: string, position: number, more: object) =>
      fake.add("Stage", { id, eventId: "e", position, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100, closedAt: DAY, ...more });
    round("s1", 1, {});
    round("s2", 2, { format: "Stableford", scoringBasis: "stableford" });
    for (const [id] of FIELD) card(id, 45, 45, "s2");
    const own = async () => (await state()).tableOfRound("s0")!.strokeStandings.slice(0, 2).map((s) => `${s.rank} ${s.player.id}`);
    expect(await own(), "CONTROL").toEqual(["1 b3", "1 b4"]);
    expect(await won("b4")).toEqual({ ok: true });
    expect((await state()).overallTable()!.table.strokeStandings[0].player.id).toBe("b4");
    expect(await own()).toEqual(["1 b4", "2 b3"]);
  });

  it("nothing said: they share it, 90 each, and the honours board puts both up in one press", async () => {
    finish();
    expect(await season()).toMatchObject({ b4: 90, b3: 90 });
    const html = await honoursScreen();
    expect(html).toContain("<b>zz b3 and zz b4</b> share first place.");
    expect(html).toContain("Put both on the board");
    expect(html).toContain("A play-off is recorded on Results.");
    expect(html).not.toMatch(/zz b[34] won/);
    // A screen from before today offered "zz b4 won". That press decides nothing now.
    expect(await confirmChampion("e", "b4")).toEqual({ ok: false, error: "They share first place. A play-off is recorded on Results." });
    expect(fake.db.HonoursEntry ?? []).toEqual([]);

    expect(await confirmChampion("e")).toEqual({ ok: true, championName: "zz b3 and zz b4" });
    expect((await honoursBoard("o"))[0].entries.map((e) => `${e.championName}, ${e.note}`).sort()).toEqual(["zz b3, Shared title with zz b4", "zz b4, Shared title with zz b3"]);
    expect(await championSuggestions("o"), "the board is made up").toEqual([]);
    const r = (await eventReport("e"))!;
    expect(r.first!.names.slice().sort()).toEqual(["zz b3", "zz b4"]);
    expect(r.story.join(" ")).toContain("shared the title");
  });
});

describe("who may say it, and when", () => {
  it("only somebody level on the score, and nothing is written for anybody else", async () => {
    for (const bad of ["p3", "nobody"]) expect(await won(bad)).toEqual({ ok: false, error: "Choose who won the play-off: zz p1 and zz p2." });
    expect(await won("p2", "C")).toMatchObject({ ok: false });
    for (const payload of [null, [], "p2", [{ groupId: "" }], [null]]) expect(await settleFirstPlace(payload as never)).toEqual({ ok: false, error: "Choose who won the play-off." });
    expect(fake.db.Event[0].firstPlacePlayoffs).toBe("");
    expect(audit()).toEqual([]);
  });

  it("an assistant reads it and does not say it", async () => {
    session.role = "assistant";
    try {
      expect(await won("p2")).toEqual({ ok: false, error: "Only an organizer can say who won the play-off." });
    } finally {
      session.role = "admin";
    }
    expect(fake.db.Event[0].firstPlacePlayoffs).toBe("");
  });

  it("not while a round is open, and not once the results are final: Reopen first", async () => {
    fake.db.Stage[1].closedAt = null;
    expect(await won("p2")).toEqual({ ok: false, error: "Say who won the play-off once play is over: close every round first." });
    fake.db.Stage[1].closedAt = DAY;
    finish();
    expect(await won("p2")).toMatchObject({ ok: false, error: expect.stringContaining("Reopen") });
    expect(fake.db.Event[0].firstPlacePlayoffs).toBe("");
    reopen();
    expect(await won("p2")).toEqual({ ok: true });
  });

  it("the results made final while it waited its turn: refused under the lock, with nothing written", async () => {
    fake.hooks.onLock = () => void finish();
    try {
      expect(await won("p2")).toMatchObject({ ok: false });
    } finally {
      fake.hooks.onLock = null;
    }
    expect(fake.db.Event[0].firstPlacePlayoffs).toBe("");
  });

  it("a round opened to be corrected while it waited its turn: refused under the lock, with nothing written", async () => {
    fake.hooks.onLock = () => void (fake.db.Stage[1].closedAt = null);
    try {
      expect(await won("p2")).toEqual({ ok: false, error: "Say who won the play-off once play is over: close every round first." });
    } finally {
      fake.hooks.onLock = null;
    }
    expect(fake.db.Event[0].firstPlacePlayoffs).toBe("");
    fake.db.Stage[1].closedAt = DAY;
    expect(await won("p2"), "CONTROL: closed again, the same press is saved").toEqual({ ok: true });
  });

  it("the prizes and the fact are one write: where it fails, the prize still names p1", async () => {
    fake.add("Prize", { id: "w", eventId: "e", category: "Winner", winnerId: "p1", position: 1, amount: 50 });
    fake.hooks.failing = "prize.updateMany";
    try {
      await expect(won("p2")).rejects.toThrow();
    } finally {
      fake.hooks.failing = "";
    }
    expect([fake.db.Prize[0].winnerId, fake.db.Event[0].firstPlacePlayoffs]).toEqual(["p1", ""]);
  });
});
