import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * A PRIZE'S WINNER LIST OPENS ON THE PLAYERS THE PRIZE IS FOR (H12-1 and H12-2, 18 Dec 2026).
 *
 * The real actions, the real load and the real component on a stand-in database. Every expected name is worked by hand from the
 * cards below, or is the player who was given every tie: none is asked of the code that orders the list.
 *
 * Par 72, every hole par 4. Net is gross less the handicap (whole handicaps, the full allowance).
 *
 *   flight A   a1 33+37 = 70 -  2 = 68    a2 39+38 = 77 -  4 = 73    a3 40+40 = 80 -  6 = 74     a4 42+41 = 83 -  8 = 75
 *   flight B   b1 39+39 = 78 - 12 = 66    b2 43+40 = 83 - 14 = 69    b3 44+44 = 88 - 16 = 72     b4 44+45 = 89 - 16 = 73
 *   flight C   c1 47+44 = 91 - 20 = 71    c2 45+45 = 90 - 17 = 73    c3 50+50 = 100 - 24 = 76    c4 52+52 = 104 - 26 = 78
 *
 * Lowest gross of the field a1, lowest net b1. In flight C the lowest gross is c2 and the lowest net c1.
 */
type Row = Record<string, unknown>;
type Entry = [id: string, flight: string, handicap: number, out: number, back: number];

const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/prizes", useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
const session = { userId: "u", name: "zz Sec", email: "sec@example.invalid", role: "admin", viewRole: "admin", eventId: "e", organizationId: "o" };
vi.mock("@/lib/auth", async (orig) => ({ ...(await orig<object>()), getSession: async () => session }));
vi.mock("@/lib/services/shown-event", async (orig) => ({ ...(await orig<object>()), sessionOnScreen: async () => session }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
vi.mock("@/lib/services/entitlements", async (orig) => ({ ...(await orig<object>()), organizationAllows: async () => true }));
const { loadEventState } = await import("@/lib/services/tournament");
const { prizeFieldFor, prizeAwardWhenNow } = await import("@/lib/services/prize-field");
const { bracketDraws } = await import("@/lib/domain/my-tie");
const { prizeLineOf, prizeLineRenamed, prizeOrder } = await import("@/lib/domain/prize-line");
const { PrizesClient } = await import("@/components/PrizesClient");
const T = await import("@/app/actions/tournament");

const FIELD: Entry[] = [
  ["a1", "A", 2, 33, 37], ["a2", "A", 4, 39, 38], ["a3", "A", 6, 40, 40], ["a4", "A", 8, 42, 41],
  ["b1", "B", 12, 39, 39], ["b2", "B", 14, 43, 40], ["b3", "B", 16, 44, 44], ["b4", "B", 16, 44, 45],
  ["c1", "C", 20, 47, 44], ["c2", "C", 17, 45, 45], ["c3", "C", 24, 50, 50], ["c4", "C", 26, 52, 52],
];
/** The first eight, in no flight, with or without a card. */
const EIGHT = (carded: boolean) => FIELD.slice(0, 8).map(([id, , h, out, back]): Entry => [id, "", h, carded ? out : 0, carded ? back : 0]);
const closed = () => new Date("2026-12-12T18:00:00Z");
/** Nine fours with the strokes over or under 36 put on one hole at a time. */
const nine = (total: number) => {
  const holes = Array<number>(9).fill(4);
  for (let i = 0; i < Math.abs(total - 36); i++) holes[i % 9] += Math.sign(total - 36);
  return holes;
};
const card = (playerId: string, stageId: string, out: number, back: number) =>
  fake.add("Scorecard", { eventId: "e", stageId, playerId, strokes: JSON.stringify([...nine(out), ...nine(back)]), status: "approved" });

function seed(field: Entry[] = FIELD, o: { event?: Row; stage?: Row } = {}) {
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
  fake.add("Organization", { id: "o", name: "zz club", kind: "club" });
  fake.add("Event", {
    id: "e", organizationId: "o", name: "zz medal", dates: "12 December 2026", format: "stroke", course: "zz course", city: "", address: "", regDeadline: "",
    shareToken: "zz", status: "live", launchedAt: new Date("2026-12-11T08:00:00Z"), createdAt: new Date("2026-12-10T10:00:00Z"),
    customPars: JSON.stringify(Array(18).fill(4)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)), ...o.event,
  });
  [...new Set(field.map((f) => f[1]).filter(Boolean))].forEach((f, i) => fake.add("Group", { id: f, eventId: "e", name: f, position: i }));
  fake.add("Stage", { id: "s0", eventId: "e", position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100, closedAt: closed(), ...o.stage });
  field.forEach(([id, flight, handicap, out, back], i) => {
    fake.add("Player", { id, eventId: "e", name: `zz ${id}`, handicap, seed: i + 1, email: `${id}@example.invalid`, memberId: `m-${id}`, status: "confirmed", groupId: flight || null });
    if (out) card(id, "s0", out, back);
  });
}

const lines = () => [...(fake.db.Prize ?? [])].sort((a, b) => Number(a.position) - Number(b.position));
const field = async () => prizeFieldFor((await loadEventState("e"))!, await prizeAwardWhenNow("e"));

/** The winner list of one prize line on Winners & money, as the secretary reads it. */
async function list(category: string): Promise<string[]> {
  const f = await field();
  const rows = lines().map((p) => ({ id: p.id as string, category: p.category as string, detail: "", amount: 0, winnerId: null, counts: Boolean(p.countsForOnePrize) }));
  const html = renderToStaticMarkup(<PrizesClient part="settle" prizes={rows} players={f.players} flights={f.flights} byScore={f.byScore} rounds={f.rounds} awardRefusal={f.awardRefusal} />);
  for (const m of html.matchAll(/<select[^>]*aria-label="Winner of ([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
    if (m[1] === category) return [...m[2].matchAll(/<option[^>]*>([\s\S]*?)<\/option>/g)].map((o) => o[1].replace(/<!-- -->/g, "")).slice(1);
  }
  throw new Error(`no prize line "${category}" on the screen`);
}
/** Who the list for a new line opens on. */
const opensOn = async (category: string) => {
  expect(await T.addPrize(category, 50)).toEqual({ ok: true });
  return (await list(category))[0];
};

/** Every tie of every draw, won by `champion` where he is in it and by the first of the two by name where he is not. */
async function playTheDraw(champion: string) {
  const view = async (d: number) => bracketDraws((await loadEventState("e"))!.brackets)[d]?.view;
  for (let d = 0; await view(d); d++) {
    for (let r = 0; (await view(d)).rounds[r]; r++) {
      for (const m of (await view(d)).rounds[r].matches) {
        if (!m.a.playerId || !m.b.playerId || m.winnerId) continue;
        const two = [m.a.playerId, m.b.playerId];
        const winnerId = two.includes(champion) ? champion : [...two].sort()[0];
        expect(await T.recordTieResult({ key: m.key, players: [two[0], two[1]], winnerId, how: "played", margin: "3&2" })).toMatchObject({ ok: true });
      }
    }
  }
  fake.db.Stage.forEach((s) => (s.closedAt ??= closed()));
  Object.assign(fake.db.Event[0], { status: "completed", completedAt: new Date("2026-12-12T19:00:00Z") });
}

beforeEach(() => seed());

describe("H12-1: after a knockout the winner list starts with its winner", () => {
  it("a medal sends four through: b3, the last of them, wins the final over a1, and b1 who led the medal is not first", async () => {
    // Net 66 b1, 68 a1, 69 b2, 72 b3. First plays fourth: b3 beats b1. a1 beats b2. b3 beats a1 in the final.
    seed(EIGHT(true), { event: { qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single" } });
    fake.add("Stage", { id: "s1", eventId: "e", position: 1, type: "Bracket Stage", format: "Match Play" });
    await T.applyPrizeStructure("overall-top-3");
    await T.addPrize("Best net", 50);
    await playTheDraw("b3");
    expect((await list("Winner")).slice(0, 2)).toEqual(["1. zz b3", "2. zz a1"]);
    // The best net score is the medal's still: no final was played for it.
    expect((await list("Best net"))[0]).toBe("1. zz b1");
  });

  it("a round robin in two flights, then a knockout: a4, second in his flight, wins it", async () => {
    // Flight A a1 a3 b1 b3, flight B a2 a4 b2 b4; the first named wins every match, so a1 and a3, a2 and a4 go through.
    const two = EIGHT(false).map(([id, , h], i): Entry => [id, i % 2 ? "B" : "A", h, 0, 0]);
    seed(two, { event: { format: "match", qualifyMode: "perFlight", qualifyPerGroup: 2, bracketMode: "single" }, stage: { type: "Round Robin", format: "Match Play" } });
    fake.add("Stage", { id: "s1", eventId: "e", position: 1, type: "Bracket Stage", format: "Match Play" });
    const tenUp = JSON.stringify(Array.from({ length: 18 }, (_, h) => (h < 10 ? "A" : null)));
    for (const g of ["A", "B"]) {
      const ids = two.filter((p) => p[1] === g).map((p) => p[0]);
      ids.forEach((a, i) => ids.slice(i + 1).forEach((b, j) =>
        fake.add("Match", { id: `${a}${b}`, eventId: "e", stageId: "s0", groupId: g, round: j + 1, playerAId: a, playerBId: b, holes: tenUp, scoreStatus: "confirmed", scoredAt: new Date() })));
    }
    await T.applyPrizeStructure("overall-top-3");
    await playTheDraw("a4");
    expect((await list("Winner"))[0]).toContain("1. zz a4");
  });

  it("a straight knockout of eight: b4 wins it, and nobody is tied for first", async () => {
    seed(EIGHT(false), { event: { format: "match", bracketMode: "single" }, stage: { type: "Bracket Stage", format: "Match Play", closedAt: null } });
    await T.applyPrizeStructure("overall-top-3");
    await playTheDraw("b4");
    const offered = await list("Winner");
    expect(offered[0]).toBe("1. zz b4");
    expect(offered.filter((o) => /T1\b/.test(o))).toEqual([]);
    expect(offered).toHaveLength(8);
  });
});

describe("H12-2: a flight's prize is offered to the flight", () => {
  it.each([
    ["Flight C — Winner", "1. zz c1 · Flight C"], // CONTROL: spelt as the app's own structure spells it
    ["Flight C - Winner", "1. zz c1 · Flight C"],
    ["Flight C Winner", "1. zz c1 · Flight C"],
    ["flight c: winner", "1. zz c1 · Flight C"],
    ["Flight C — Best gross", "1. zz c2 · Flight C"],
    ["Best gross (Flight C)", "1. zz c2 · Flight C"],
    ["Flight C — Best net", "1. zz c1 · Flight C"],
    ["Best nett Flight B", "1. zz b1 · Flight B"],
  ])("%s opens on %s", async (line, first) => {
    expect(await opensOn(line)).toBe(first);
    expect(await list(line), "the rest of the field is still there").toHaveLength(12);
  });

  it("'Best nett' in a gross medal is b1 on 66, not a1 who leads on gross", async () => {
    seed(FIELD, { stage: { scoringBasis: "gross" } });
    expect(await opensOn("Best nett")).toBe("1. zz b1 · Flight B");
    expect(await opensOn("Winner"), "CONTROL").toBe("1. zz a1 · Flight A");
  });

  const draft = async () => {
    seed(FIELD, { event: { status: "draft", launchedAt: null }, stage: { closedAt: null } });
    await T.applyPrizeStructure("flight-winners");
  };
  const played = () => {
    Object.assign(fake.db.Event[0], { status: "live", launchedAt: new Date() });
    fake.db.Stage[0].closedAt = closed();
  };
  const names = () => lines().map((p) => p.category);

  it("a flight renamed after its line was added takes the line with it", async () => {
    await draft();
    expect(await T.renameGroup("C", "Seniors")).toEqual({ ok: true });
    expect(names()).toEqual(["Flight A — Winner", "Flight B — Winner", "Seniors — Winner"]);
    played();
    expect((await list("Seniors — Winner"))[0]).toBe("1. zz c1 · Seniors");
  });

  it("two flights that change names, one press at a time, leave each line with the flight that now has the name", async () => {
    await draft();
    expect(await T.renameGroup("A", "B")).toEqual({ ok: true });
    expect(await T.renameGroup("B", "A")).toEqual({ ok: true });
    expect(names()).toEqual(["Flight A — Winner", "Flight B — Winner", "Flight C — Winner"]);
    played();
    expect((await list("Flight A — Winner"))[0]).toBe("1. zz b1 · Flight A");
  });
});

describe("H12-2: a round's own prize is offered on that round", () => {
  // Gross over two rounds: p1 72 + 68 = 140, p2 70 + 70 = 140, p3 69 + 80 = 149. Best of round 1 is p3, of round 2 p1.
  const twoRounds = (secondClosed: boolean) => {
    seed([["p1", "", 0, 36, 36], ["p2", "", 0, 35, 35], ["p3", "", 0, 34, 35]], { stage: { scoringBasis: "gross" } });
    fake.add("Stage", { id: "s1", eventId: "e", position: 1, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", handicapAllowance: 100, closedAt: secondClosed ? closed() : null });
    card("p1", "s1", 34, 34);
    card("p2", "s1", 35, 35);
    card("p3", "s1", 40, 40);
  };

  it("round 1 is p3's and round 2 is p1's, and p3 is last in the event", async () => {
    twoRounds(true);
    expect(await opensOn("Round 1 — Best gross")).toBe("1. zz p3");
    expect(await opensOn("Best gross, round 2")).toBe("1. zz p1");
    await T.addPrize("Best gross", 50);
    expect((await list("Best gross"))[2], "CONTROL: the event's own order").toBe("3. zz p3");
  });

  it("nobody is placed in any round while a round is still open", async () => {
    twoRounds(false);
    const f = await field();
    expect(f.awardRefusal).not.toBeNull();
    expect(f.rounds.map((r) => r.label)).toEqual(["Round 1", "Round 2"]);
    expect(f.rounds.flatMap((r) => [...r.players, ...r.byScore.gross!, ...r.byScore.net!]).filter((p) => p.place !== null)).toEqual([]);
  });
});

describe("what a line's name says", () => {
  const FLIGHTS = ["Flight 1", "Flight 10", "Championship", "Senior", "Senior Ladies"];
  const ROUNDS = ["Round 1", "Round 10"];
  it.each([
    ["Flight 10 — Winner", { flight: "Flight 10", round: null, basis: null }],
    ["Flight 1 best gross round 10", { flight: "Flight 1", round: "Round 10", basis: "gross" }],
    ["Senior Ladies: best nett", { flight: "Senior Ladies", round: null, basis: "net" }],
    ["Best net — Senior", { flight: "Senior", round: null, basis: "net" }],
    ["Club Championship", { flight: null, round: null, basis: null }],
    ["Seniors' prize", { flight: null, round: null, basis: null }],
    ["Nearest the pin", { flight: null, round: null, basis: null }],
  ])("%s", (category, said) => expect(prizeLineOf(category, FLIGHTS, ROUNDS)).toEqual(said));

  it("a flight's best net is numbered among the flight, and two who share a place still share it", () => {
    const p = (id: string, place: number | null) => ({ id, name: id, place });
    const net = [p("x", 1), p("s1", 2), p("s2", 2), p("y", 4), p("s3", 5), p("s4", null)];
    const order = prizeOrder("Senior — Best net", { players: net, flights: [{ label: "Senior", players: [p("s3", 1), p("s1", 2), p("s2", 3), p("s4", null)] }], byScore: { gross: null, net } });
    expect(order.map((o) => `${o.id} ${o.place}`)).toEqual(["s1 1", "s2 1", "s3 3", "s4 null", "x null", "y null"]);
  });

  it("a new flight name that will not fit leaves the line as it was", () => {
    expect(prizeLineRenamed("Flight C — Winner", ["Flight C"], "Flight C", "Seniors", 80)).toBe("Seniors — Winner");
    expect(prizeLineRenamed("Flight C — Winner", ["Flight C"], "Flight C", "Seniors", 10)).toBeNull();
    expect(prizeLineRenamed("Nearest the pin", ["Flight C"], "Flight C", "Seniors", 80)).toBeNull();
  });
});
