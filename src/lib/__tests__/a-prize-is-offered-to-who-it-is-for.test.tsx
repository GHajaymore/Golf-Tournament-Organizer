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
const { prizeLineOf, prizeLineRenamed, prizeLinesRecorded, prizeLinesSaid, prizeOrder, prizeWaitsWords } = await import("@/lib/domain/prize-line");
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
        expect(await T.recordTieResult({ key: m.key, players: [two[0], two[1]], winnerId, how: "played", margin: "3&2", showed: "" })).toMatchObject({ ok: true });
      }
    }
  }
  fake.db.Stage.forEach((s) => (s.closedAt ??= closed()));
  Object.assign(fake.db.Event[0], { status: "completed", completedAt: new Date("2026-12-12T19:00:00Z") });
}

beforeEach(() => {
  Object.assign(fake.hooks, { failing: "", onLock: null });
  seed();
});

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
  const audit = (action: string) => (fake.db.AuditLog ?? []).filter((a: Row) => a.action === action).map((a: Row) => a.detail);
  const flightName = (id: string) => fake.db.Group.find((g: Row) => g.id === id)!.name;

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

  it("a line that only opens with the flight's name is the club's own words: it is left alone, and the press says so", async () => {
    await draft();
    expect(await T.renameGroup("C", "Gold")).toEqual({ ok: true });
    for (const l of ["Gold medal", "Best net (Gold)"]) await T.addPrize(l, 50);
    expect(await T.renameGroup("C", "Silver")).toEqual({ ok: true, said: "The prize “Gold medal” was left as typed. Check its name on Prizes." });
    expect(names()).toEqual(["Flight A — Winner", "Flight B — Winner", "Silver — Winner", "Gold medal", "Best net (Silver)"]);
  });

  it("who renamed it, and how many prize lines went with it, are on the record", async () => {
    await draft();
    await T.renameGroup("C", "Seniors");
    expect(audit("flight.rename")).toEqual(["Flight C renamed Seniors, with 1 prize line"]);
    expect(fake.db.AuditLog.find((a: Row) => a.action === "flight.rename")).toMatchObject({ eventId: "e", actor: "zz Sec" });
  });

  it("a line already awarded takes the new name and nothing else of it changes, which is said beside the press and recorded in full", async () => {
    await draft();
    Object.assign(lines()[2], { winnerId: "c1", amount: 40 });
    const before = { ...lines()[2] };
    expect(await T.renameGroup("C", "Seniors")).toEqual({
      ok: true,
      said: "The prize “Flight C — Winner” is now “Seniors — Winner”. Its winner and amount have not changed.",
    });
    expect(lines()[2]).toEqual({ ...before, category: "Seniors — Winner" });
    expect(audit("flight.rename")).toEqual(["Flight C renamed Seniors, with 1 prize line reworded (already won: “Flight C — Winner” is now “Seniors — Winner”)"]);
  });

  it("two lines won and one not: each won line is named, old and new, and the one nobody has won is only counted", async () => {
    await draft();
    for (const l of ["Flight C — Best net", "Flight C — Best gross"]) await T.addPrize(l, 50);
    Object.assign(lines()[2], { winnerId: "c1" });
    Object.assign(lines()[3], { winnerId: "c2" });
    const both = "“Flight C — Winner” is now “Seniors — Winner”, “Flight C — Best net” is now “Seniors — Best net”";
    expect(await T.renameGroup("C", "Seniors")).toEqual({ ok: true, said: `2 prizes already won have new names: ${both}. Their winners and amounts have not changed.` });
    expect(audit("flight.rename")).toEqual([`Flight C renamed Seniors, with 3 prize lines reworded (already won: ${both})`]);
    expect(lines().map((p) => p.winnerId)).toEqual([null, null, "c1", "c2", null]);
  });

  it("completed while the rename waited its turn: refused for the prizes, and neither name has changed", async () => {
    await draft();
    fake.hooks.onLock = () => void Object.assign(fake.db.Event[0], { status: "completed", completedAt: new Date("2026-12-12T19:00:00Z") });
    expect(await T.renameGroup("C", "Seniors")).toMatchObject({ ok: false, lock: { scope: "money" } });
    expect(flightName("C")).toBe("C");
    expect(names()).toEqual(["Flight A — Winner", "Flight B — Winner", "Flight C — Winner"]);
    expect(audit("flight.rename")).toEqual([]);
  });

  it("a prize line that cannot be written takes the flight's new name back with it", async () => {
    await draft();
    fake.hooks.failing = "prize.updateMany";
    await expect(T.renameGroup("C", "Seniors")).rejects.toThrow("prize.updateMany");
    expect(flightName("C")).toBe("C");
    expect(audit("flight.rename")).toEqual([]);
  });

  /* A KNOCKOUT IN FLIGHTS: three draws of four, by handicap. Each flight has its own Final and its own champion. */
  const knockout = async () => {
    seed(FIELD.map(([id, , h]): Entry => [id, "", h, 0, 0]), { event: { format: "match", bracketMode: "flights" }, stage: { type: "Bracket Stage", format: "Match Play", closedAt: null } });
    expect(await T.divideIntoFlights("handicap", [4, 4, 4])).toEqual({ ok: true });
    for (const n of ["Championship", "First", "Second"]) await T.addPrize(`${n} flight — Winner`, 50);
  };

  it("a knockout in three flights: each flight's line opens on the player who won that flight", async () => {
    await knockout();
    await playTheDraw("b4"); // a1 wins the Championship flight, b4 the First and c1 the Second.
    expect((await list("Championship flight — Winner"))[0]).toContain("1. zz a1");
    expect((await list("First flight — Winner"))[0]).toContain("1. zz b4");
    expect((await list("Second flight — Winner"))[0]).toContain("1. zz c1");
    expect(await list("First flight — Winner"), "the rest of the field is still there").toHaveLength(12);
  });

  it("a flight of the draw given another name takes its line with it, and is on the record", async () => {
    await knockout();
    expect(await T.renameFlight(1, "Seniors")).toEqual({ ok: true });
    expect(names()).toEqual(["Championship flight — Winner", "Seniors — Winner", "Second flight — Winner"]);
    expect(audit("knockout.flights").at(-1)).toBe("First flight renamed Seniors, with 1 prize line");
    await playTheDraw("b4");
    expect((await list("Seniors — Winner"))[0]).toContain("1. zz b4");
  });

  it("a flight of the draw renamed when its prize is already won: the same is said and recorded", async () => {
    await knockout();
    Object.assign(lines()[1], { winnerId: "b4", amount: 40 });
    expect(await T.renameFlight(1, "Seniors")).toEqual({
      ok: true,
      said: "The prize “First flight — Winner” is now “Seniors — Winner”. Its winner and amount have not changed.",
    });
    expect(lines()[1]).toMatchObject({ category: "Seniors — Winner", winnerId: "b4", amount: 40 });
    expect(audit("knockout.flights").at(-1)).toBe("First flight renamed Seniors, with 1 prize line reworded (already won: “First flight — Winner” is now “Seniors — Winner”)");
  });

  it("two flights, top half and bottom half: Flight B's line opens on the winner of the bottom half", async () => {
    seed(EIGHT(false), { event: { format: "match", bracketMode: "split" }, stage: { type: "Bracket Stage", format: "Match Play", closedAt: null } });
    for (const n of ["A", "B"]) await T.addPrize(`Flight ${n} — Winner`, 50);
    await playTheDraw("b4");
    expect((await list("Flight B — Winner"))[0]).toContain("1. zz b4");
    expect((await list("Flight A — Winner"))[0]).toContain("1. zz a1");
  });

  it("the field's flights and the draw's share a name: the line is the draw's, and goes when the draw's flight is renamed", async () => {
    seed(FIELD.map(([id, f, h]): Entry => [id, f, h, 0, 0]), {
      event: { status: "draft", launchedAt: null, format: "match", bracketMode: "flights" }, stage: { type: "Bracket Stage", format: "Match Play", closedAt: null },
    });
    await T.applyPrizeStructure("flight-winners");
    expect(await T.divideIntoFlights("flights", [])).toEqual({ ok: true });
    expect(await T.renameGroup("C", "Seniors")).toEqual({ ok: true });
    expect(names()).toEqual(["Flight A — Winner", "Flight B — Winner", "Flight C — Winner"]);
    expect(await T.renameFlight(2, "Seniors")).toEqual({ ok: true });
    expect(names()).toEqual(["Flight A — Winner", "Flight B — Winner", "Seniors — Winner"]);
  });

  /**
   * THE FLIGHTS MADE AGAIN (19 Dec 2026). "Generate flights" gives every flight its plain name back, so a line that had followed a
   * flight to "Seniors" named nobody. Drawn by handicap division here: the twelve handicaps above, cut in fours, are the same three
   * flights every time, so c1 is still the one who leads Flight C.
   */
  describe("the flights made again take the prize lines with them", () => {
    const THREE = ["Flight A — Winner", "Flight B — Winner", "Flight C — Winner"];
    const IS_NOW = "The prize “Seniors — Winner” is now “Flight C — Winner”.";
    const uncarded = async (called = "Seniors") => {
      seed(FIELD.map(([id, f, h]): Entry => [id, f, h, 0, 0]), { event: { status: "draft", launchedAt: null }, stage: { closedAt: null } });
      await T.applyPrizeStructure("flight-winners");
      if (called) expect(await T.renameGroup("C", called)).toEqual({ ok: true });
    };
    const again = (flights: number) => T.regenGroups("divisions", "count", flights);
    const scoresIn = () => {
      for (const [id, , , out, back] of FIELD) card(id, "s0", out, back);
      played();
    };

    it("Flight C is Flight C again, and its line opens on the player who leads it", async () => {
      await uncarded();
      expect(await again(3)).toEqual({ ok: true, said: IS_NOW });
      expect(flightName("C")).toBe("C");
      expect(names()).toEqual(THREE);
      expect(audit("regenerate-flights")).toEqual(["Made the flights again, with 1 prize line reworded"]);
      // Pressed again, there is nothing left to say and nothing more on the record.
      expect(await again(3)).toEqual({ ok: true });
      expect(audit("regenerate-flights")).toHaveLength(1);
      scoresIn();
      expect((await list("Flight C — Winner"))[0]).toBe("1. zz c1 · Flight C");
    });

    it.each([4, 2])("made as %i flights, the third line goes back to Flight C, and is right when there are three again", async (flights) => {
      await uncarded();
      expect(await again(flights)).toEqual({ ok: true, said: IS_NOW });
      expect(fake.db.Group, "CONTROL: that many flights").toHaveLength(flights);
      expect(names()).toEqual(THREE);
      expect(await again(3)).toEqual({ ok: true });
      scoresIn();
      expect((await list("Flight C — Winner"))[0]).toBe("1. zz c1 · Flight C");
    });

    it("two flights that had changed names change back, and neither takes the other's line", async () => {
      await uncarded("");
      await T.renameGroup("A", "B");
      await T.renameGroup("B", "A");
      // The first line is now the prize of the second flight, whose name it carries, and the second line of the first.
      expect(await again(3)).toEqual({ ok: true, said: "2 prize lines now carry the new flight names. Check them on Prizes." });
      expect(names()).toEqual(["Flight B — Winner", "Flight A — Winner", "Flight C — Winner"]);
    });

    it("a line somebody has won is left exactly as it was, and that is said and recorded", async () => {
      await uncarded();
      Object.assign(lines()[2], { winnerId: "c1", amount: 40 });
      await T.addPrize("Seniors — Best net", 25);
      expect(await again(3)).toEqual({
        ok: true,
        said: "The prize “Seniors — Best net” is now “Flight C — Best net”. The prize “Seniors — Winner” already has a winner, so it keeps its name.",
      });
      expect(lines()[2]).toMatchObject({ category: "Seniors — Winner", winnerId: "c1", amount: 40 });
      expect(audit("regenerate-flights")).toEqual(["Made the flights again, with 1 prize line reworded, and 1 prize line already won left as typed"]);
    });

    /* Typed with no dash, and only prize words after the name: it is the flight's, and goes with it at every press (QA ruling 20 Dec 2026). */
    const noDash = async () => {
      await uncarded("");
      await T.addPrize("Flight C best net", 25);
      expect(await T.renameGroup("C", "Seniors")).toMatchObject({ ok: true });
      expect(names(), "CONTROL: the rename took both lines with it").toEqual([...THREE.slice(0, 2), "Seniors — Winner", "Seniors best net"]);
    };

    it("a line typed with no dash goes back to Flight C too, and its new words are said and recorded, once", async () => {
      await noDash();
      const pressed = await again(3);
      expect(names()).toEqual([...THREE, "Flight C best net"]);
      expect(pressed).toEqual({ ok: true, said: expect.stringContaining("“Flight C best net”") });
      expect(audit("regenerate-flights")).toEqual([expect.stringContaining("“Flight C best net”")]);
      expect(await again(3)).toEqual({ ok: true });
    });

    it("the same line, already won, is said to be won and is not asked about twice", async () => {
      await noDash();
      Object.assign(lines()[3], { winnerId: "c1" });
      expect(await again(3)).toEqual({ ok: true, said: `${IS_NOW} The prize “Seniors best net” already has a winner, so it keeps its name.` });
      expect(lines()[3]).toMatchObject({ category: "Seniors best net", winnerId: "c1", amount: 25 });
    });

    it("completed while it waited its turn: refused for the prizes, and the flights are as they were", async () => {
      await uncarded();
      fake.hooks.onLock = () => void Object.assign(fake.db.Event[0], { status: "completed", completedAt: new Date("2026-12-12T19:00:00Z") });
      expect(await again(3)).toMatchObject({ ok: false, lock: { scope: "money" } });
      expect(flightName("C")).toBe("Seniors");
      expect(names()[2]).toBe("Seniors — Winner");
      expect(audit("regenerate-flights")).toEqual([]);
    });

    it("a prize line that cannot be written leaves the flights as they were", async () => {
      await uncarded();
      fake.hooks.failing = "prize.updateMany";
      await expect(again(3)).rejects.toThrow("prize.updateMany");
      expect(flightName("C")).toBe("Seniors");
    });

    it("a name two flights share is nobody's own, and a line with it is left as typed", async () => {
      await uncarded("");
      for (const g of fake.db.Group.filter((r) => r.id !== "A")) g.name = "Gold";
      await T.addPrize("Gold — Winner", 50);
      expect(await again(3)).toEqual({ ok: true });
      expect(names()).toEqual([...THREE, "Gold — Winner"]);
    });

    it("a name the knockout's own flights use is the draw's, and no line of the field's takes it", async () => {
      seed(FIELD.map(([id, f, h]): Entry => [id, f, h, 0, 0]), {
        event: { status: "draft", launchedAt: null, format: "match", bracketMode: "flights" }, stage: { type: "Bracket Stage", format: "Match Play", closedAt: null },
      });
      await T.applyPrizeStructure("flight-winners");
      expect(await T.divideIntoFlights("flights", [])).toEqual({ ok: true });
      expect(await T.renameGroup("C", "Seniors")).toEqual({ ok: true });
      await T.addPrize("Seniors — Winner", 50);
      expect(await again(3)).toEqual({ ok: true });
      expect(names()).toEqual([...THREE, "Seniors — Winner"]);
    });

    it("a new field limit makes the flights again too, and says the same", async () => {
      await uncarded();
      Object.assign(fake.db.Event[0], { formationRule: "divisions", flightMode: "count", flightValue: 3 });
      expect(await T.applyManualCount(12)).toEqual({ ok: true, said: IS_NOW });
      expect(names()).toEqual(THREE);
      expect(audit("resize-field")).toEqual(["Resized field to 12, with 1 prize line reworded"]);
    });

    /* The knockout's own flights: the division undone, made another way, or given up for one bracket. */
    const seniorsOfTheDraw = async (at: number) => {
      await knockout();
      Object.assign(fake.db.Event[0], { status: "draft", launchedAt: null });
      expect(await T.renameFlight(at, "Seniors")).toEqual({ ok: true });
    };
    const OF_THE_DRAW = ["Championship flight — Winner", "First flight — Winner", "Second flight — Winner"];
    const recorded = () => [...audit("knockout.flights"), ...audit("knockout.arrangement")].at(-1);

    it.each([
      ["undone", () => T.clearFlights()],
      ["drawn at random instead", () => T.divideIntoFlights("random", [4, 4, 4])],
      ["given up for one bracket", () => T.setBracketMode("single")],
    ])("a division %s: the line goes back to the First flight, and it is on the record", async (_, press) => {
      await seniorsOfTheDraw(1);
      expect(await press()).toEqual({ ok: true, said: "The prize “Seniors — Winner” is now “First flight — Winner”." });
      expect(names()).toEqual(OF_THE_DRAW);
      expect(recorded()).toMatch(/, with 1 prize line reworded$/);
    });

    it("a division undone takes two lines typed with no dash back to the First flight, and names their new words", async () => {
      await seniorsOfTheDraw(1);
      for (const l of ["Seniors best net", "Seniors best gross"]) await T.addPrize(l, 25);
      const pressed = await T.clearFlights();
      const now = ["First flight best net", "First flight best gross"];
      expect(names()).toEqual([...OF_THE_DRAW, ...now]);
      for (const l of now) {
        expect(pressed).toEqual({ ok: true, said: expect.stringContaining(`“${l}”`) });
        expect(recorded()).toContain(`“${l}”`);
      }
    });

    it("divided again into two, the third flight's line takes its plain name back", async () => {
      await seniorsOfTheDraw(2);
      expect(await T.divideIntoFlights("handicap", [6, 6])).toEqual({ ok: true, said: "The prize “Seniors — Winner” is now “Second flight — Winner”." });
      expect(names()).toEqual(OF_THE_DRAW);
    });

    it("a prize won in a flight of the draw keeps its name when the draw is divided again", async () => {
      await seniorsOfTheDraw(1);
      Object.assign(lines()[1], { winnerId: "b4" });
      expect(await T.divideIntoFlights("random", [4, 4, 4])).toEqual({ ok: true, said: "The prize “Seniors — Winner” already has a winner, so it keeps its name." });
      expect(lines()[1]).toMatchObject({ category: "Seniors — Winner", winnerId: "b4" });
    });

    it("a draw divided by the tournament's own flights goes back to the flight its players are in", async () => {
      seed(FIELD.map(([id, f, h]): Entry => [id, f, h, 0, 0]), {
        event: { status: "draft", launchedAt: null, format: "match", bracketMode: "flights" }, stage: { type: "Bracket Stage", format: "Match Play", closedAt: null },
      });
      await T.applyPrizeStructure("flight-winners");
      expect(await T.divideIntoFlights("flights", [])).toEqual({ ok: true });
      expect(await T.renameFlight(2, "Seniors")).toEqual({ ok: true });
      expect(await T.clearFlights()).toEqual({ ok: true, said: IS_NOW });
      expect(names()).toEqual(THREE);
    });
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

/** Golf ruling, 24 Dec 2026, item 3. What is worked off a card with no stroke index is asked on real rows (`best-net-without-an-index`). */
describe("why the list a line opens on gives nobody a place", () => {
  const anyone = [{ id: "a", name: "zz A", place: 1 }];
  const byScore = { gross: anyone, net: anyone };
  const says = (category: string, waits: { nobody: string | null; net: string | null }, scores: typeof byScore | undefined = byScore) =>
    prizeWaitsWords(category, { players: anyone, flights: [], byScore: scores, waits, rounds: [{ label: "Round 1", players: anyone, byScore, waits: { nobody: "R1", net: "R1 net" } }] });

  it("a gross medal waits on net alone, and each round answers for its own lines", () => {
    const grossMedal = { nobody: null, net: "no net order" };
    expect(["Best net", "Best nett", "Best gross", "Winner"].map((c) => says(c, grossMedal))).toEqual(["no net order", "no net order", null, null]);
    expect(["Round 1 — Best net", "Round 1 — Best gross", "Round 1 — Winner"].map((c) => says(c, grossMedal))).toEqual(["R1 net", null, "R1"]);
  });

  it("a net medal waits on both, and never on gross; CONTROL: nothing waits", () => {
    expect(["Best net", "Winner", "Best gross"].map((c) => says(c, { nobody: "nobody", net: "no net order" }))).toEqual(["no net order", "nobody", null]);
    expect(["Best net", "Winner"].map((c) => says(c, { nobody: null, net: null }))).toEqual([null, null]);
  });
});

/**
 * THE SCREEN HANDS THE TOURNAMENT'S OWN NAMES TO THAT QUESTION (the whole read of K3, 28 Dec 2026). "Seniors — Best net" in a
 * tournament whose flights are A and B is a prize for some of the players: its name puts nobody first, so the line under the
 * picker that speaks of the order does not belong on it. The rule is `prizeWaitsWords`'; this holds the screen to asking it
 * with the names it was given.
 */
describe("Winners & money asks why nobody is placed with the tournament's names", () => {
  const anyone = [{ id: "a", name: "zz A", place: 1 }];
  const NAMES = { flights: ["Flight A", "Flight B"], rounds: [], others: [], whole: [], tournament: "zz Autumn Medal", isCup: false };
  const page = (category: string) =>
    renderToStaticMarkup(
      <PrizesClient
        part="settle" prizes={[{ id: "p1", category, detail: "", amount: 0, winnerId: null, counts: false }]} players={anyone}
        byScore={{ gross: anyone, net: anyone }} waits={{ nobody: "no order", net: "no net order" }} names={NAMES}
      />,
    );

  it("a prize for some of the players: nothing is said of the order waiting", () => {
    expect(page("Seniors — Best net")).not.toContain("data-nobody-placed");
  });

  it("CONTROL: best net over the field says why its order waits", () => {
    expect(page("Best net")).toMatch(/data-nobody-placed=""[^>]*>no net order</);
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

  it("what happened to the prize lines is said with the number, and nothing is said of nothing", () => {
    const line = (from: string, to: string) => ({ id: from, from, to });
    const none = { lines: [], awarded: [], left: [] };
    const both = { lines: [line("X — Winner", "Flight C — Winner"), line("X — Best net", "Flight C — Best net")], awarded: ["Y — Winner", "Y — Best net"], left: [] };
    expect([prizeLinesSaid(none), prizeLinesRecorded(none)]).toEqual(["", ""]);
    expect(prizeLinesSaid(both)).toBe("2 prize lines now carry the new flight names. Check them on Prizes. 2 prize lines named after a flight already have a winner, so they keep their names.");
    expect(prizeLinesRecorded(both)).toBe(", with 2 prize lines reworded, and 2 prize lines already won left as typed");
    expect(prizeLinesRecorded({ lines: [], awarded: ["Y — Winner"], left: [] })).toBe(", and 1 prize line already won left as typed");
  });

  it.each([
    ["Gold medal", null],
    ["Golden oldies", null],
    ["Gold — Winner", "Silver — Winner"],
    ["Gold - Winner", "Silver - Winner"],
    ["Gold flight winner", "Silver flight winner"],
    ["Best net (Gold)", "Best net (Silver)"],
  ])("the Gold flight is now Silver: '%s' becomes %s", (line, now) => {
    expect(prizeLineRenamed(line, ["Gold", "Bronze"], "Gold", "Silver", 80)).toBe(now);
  });
});
