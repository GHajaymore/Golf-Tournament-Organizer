import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * A PRIZE LINE FOLLOWS ITS FLIGHT EVERY TIME, OR SOMEBODY IS TOLD (hard cases written before the build, 20 Dec 2026).
 *
 * The secretary renames a flight or a cup team, makes the flights again, or makes fewer of them. After each press the prize
 * list, the winner list on Winners & money and the record are read as the secretary reads them. Written from the review and the
 * QA gate of 19 Dec, not from the code. A test named CONTROL is right already and has to stay right.
 *
 * What holds at every press: a line takes the new name, or keeps its words and the press says so BY NAME; and no rename ever
 * moves an amount, a winner, an order or whether a line counts.
 *
 * Par 72, every hole par 4. Net is gross less the handicap (whole handicaps, the full allowance).
 *
 *   flight A   a1 33+37 = 70 -  2 = 68    a2 39+38 = 77 -  4 = 73    a3 40+40 = 80 -  6 = 74     a4 42+41 = 83 -  8 = 75
 *   flight B   b1 39+39 = 78 - 12 = 66    b2 43+40 = 83 - 14 = 69    b3 44+44 = 88 - 16 = 72     b4 44+45 = 89 - 16 = 73
 *   flight C   c1 47+44 = 91 - 20 = 71    c2 45+45 = 90 - 17 = 73    c3 50+50 = 100 - 24 = 76    c4 52+52 = 104 - 26 = 78
 *
 * Best of the whole field is b1 on 66. Best of flight A a1, of B b1, of C c1; the lowest gross in C is c2.
 */
type Row = Record<string, unknown>;
type Entry = [id: string, flight: string, handicap: number, out: number, back: number];
/** What a press answers: `said` is the line shown beside it. */
type Pressed = { ok: boolean; error?: string; said?: string };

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
const { PRIZE_CATEGORY_MAX } = await import("@/lib/domain/prize-amount");
const { PrizesClient } = await import("@/components/PrizesClient");
const { correctionColumns } = await import("./correction-fixture");
const { setUpCup, FIVE_AND_FOUR } = await import("./a-cup-in-memory");
const T = await import("@/app/actions/tournament");
const Cup = await import("@/app/actions/cup");

const FIELD: Entry[] = [
  ["a1", "A", 2, 33, 37], ["a2", "A", 4, 39, 38], ["a3", "A", 6, 40, 40], ["a4", "A", 8, 42, 41],
  ["b1", "B", 12, 39, 39], ["b2", "B", 14, 43, 40], ["b3", "B", 16, 44, 44], ["b4", "B", 16, 44, 45],
  ["c1", "C", 20, 47, 44], ["c2", "C", 17, 45, 45], ["c3", "C", 24, 50, 50], ["c4", "C", 26, 52, 52],
];
const closed = () => new Date("2026-12-12T18:00:00Z");
/** Nine fours with the strokes over or under 36 put on one hole at a time. */
const nine = (total: number) => {
  const holes = Array<number>(9).fill(4);
  for (let i = 0; i < Math.abs(total - 36); i++) holes[i % 9] += Math.sign(total - 36);
  return holes;
};

/** A medal still being set up, its cards already typed, so `played` is all it takes to see who each list opens on. */
function seed(field: Entry[] = FIELD, o: { event?: Row; stage?: Row } = {}) {
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
  fake.add("Organization", { id: "o", name: "zz club", kind: "club" });
  fake.add("Event", {
    id: "e", organizationId: "o", name: "zz medal", dates: "12 December 2026", format: "stroke", course: "zz course", city: "", address: "", regDeadline: "",
    shareToken: "zz", status: "draft", createdAt: new Date("2026-12-10T10:00:00Z"),
    customPars: JSON.stringify(Array(18).fill(4)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)), ...o.event,
  });
  [...new Set(field.map((f) => f[1]).filter(Boolean))].forEach((f, i) => fake.add("Group", { id: f, eventId: "e", name: f, position: i }));
  fake.add("Stage", { id: "s0", eventId: "e", position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100, closedAt: null, ...o.stage });
  field.forEach(([id, flight, handicap, out, back], i) => {
    fake.add("Player", { id, eventId: "e", name: `zz ${id}`, handicap, seed: i + 1, email: `${id}@example.invalid`, memberId: `m-${id}`, status: "confirmed", groupId: flight || null });
    if (out) fake.add("Scorecard", { eventId: "e", stageId: "s0", playerId: id, strokes: JSON.stringify([...nine(out), ...nine(back)]), status: "approved" });
  });
}
const event = () => fake.db.Event[0];
const flightName = (id: string) => fake.db.Group.find((g: Row) => g.id === id)!.name;
const launched = () => ({ status: "live", launchedAt: new Date("2026-12-11T08:00:00Z") });
const COMPLETED = { status: "completed", completedAt: new Date("2026-12-12T19:00:00Z") };
/** The round is over: prizes may be awarded, and each list opens on a place. */
const played = () => {
  Object.assign(event(), launched());
  fake.db.Stage[0].closedAt = closed();
};
/** The organizer's correction of a live tournament, open on one part of it. */
const correcting = (scope: "flights" | "cup") => Object.assign(event(), correctionColumns(String(event().name), scope));

const lines = () => [...(fake.db.Prize ?? [])].sort((a, b) => Number(a.position) - Number(b.position));
const names = () => lines().map((p) => p.category);
const words = (id: string) => String(lines().find((p) => p.id === id)!.category);
/** Everything about every line but its words: what no rename may touch. */
const money = () => lines().map((p) => ({ id: p.id, position: p.position, amount: p.amount, winnerId: p.winnerId, detail: p.detail, counts: p.countsForOnePrize }));
/** What the record holds of a kind of press. */
const recorded = (action: string) => (fake.db.AuditLog ?? []).filter((a: Row) => a.action === action).map((a: Row) => String(a.detail));
const lastRecorded = (action: string) => recorded(action).at(-1) ?? "";

/** A line typed by the club, with its amount, and its winner where there is one. Its id. */
async function line(category: string, amount = 50, winnerId: string | null = null): Promise<string> {
  expect(await T.addPrize(category, amount)).toEqual({ ok: true });
  const made = lines().at(-1)!;
  Object.assign(made, { winnerId });
  return String(made.id);
}

/** One prize line of Winners & money as the secretary sees it: the list without its "Not awarded", and the name chosen in it. */
async function onTheMoneyPage(category: string) {
  const f = prizeFieldFor((await loadEventState("e"))!, await prizeAwardWhenNow("e"));
  const rows = lines().map((p) => ({ id: String(p.id), category: String(p.category), detail: "", amount: Number(p.amount), winnerId: p.winnerId as string | null, counts: Boolean(p.countsForOnePrize) }));
  const html = renderToStaticMarkup(<PrizesClient part="settle" {...f} prizes={rows} />);
  const text = html.replace(/<!-- -->/g, "");
  for (const m of text.matchAll(/<select[^>]*aria-label="Winner of ([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
    if (m[1] !== category) continue;
    const options = [...m[2].matchAll(/<option([^>]*)>([\s\S]*?)<\/option>/g)].map((o) => ({ chosen: /\sselected/.test(o[1]), says: o[2] }));
    return { offered: options.slice(1).map((o) => o.says), chosen: options.find((o) => o.chosen)?.says ?? "", text };
  }
  throw new Error(`no prize line "${category}" on the screen`);
}
const offered = async (category: string) => (await onTheMoneyPage(category)).offered;
/** The names a list calls first, alone or tied. */
const placedFirst = (list: readonly string[]) => list.filter((o) => /^T?1\. /.test(o));

/** What became of a line at one press: it went with its flight, or it kept its words and the press named it. Anything else is the fault. */
const became = (id: string, before: string, follows: string, pressed: Pressed) => {
  const now = words(id);
  if (now === follows) return "followed";
  if (now !== before) return `now reads “${now}”`;
  return (pressed.said ?? "").includes(`“${before}”`) ? "left, and said" : "left, and nothing said";
};
const NEVER_SILENT = ["followed", "left, and said"];
const leftAsTyped = (category: string) => `The prize “${category}” was left as typed. Check its name on Prizes.`;

/** What somebody at another desk did while this press waited for the tournament's turn. */
const meanwhile = (what: () => void) => {
  fake.hooks.onLock = () => {
    fake.hooks.onLock = null;
    what();
  };
};

const knockout = async (sizes: number[] = [4, 4, 4]) => {
  seed(FIELD.map(([id, , h]): Entry => [id, "", h, 0, 0]), { event: { format: "match", bracketMode: "flights" }, stage: { type: "Bracket Stage", format: "Match Play" } });
  expect(await T.divideIntoFlights("handicap", sizes)).toEqual({ ok: true });
};
/** Every tie of every draw, won by the first of the two by name, so a1 wins the top flight. */
async function playTheDraw() {
  Object.assign(event(), launched());
  const view = async (d: number) => bracketDraws((await loadEventState("e"))!.brackets)[d]?.view;
  for (let d = 0; await view(d); d++) {
    for (let r = 0; (await view(d)).rounds[r]; r++) {
      for (const m of (await view(d)).rounds[r].matches) {
        if (!m.a.playerId || !m.b.playerId || m.winnerId) continue;
        const two = [m.a.playerId, m.b.playerId];
        expect(await T.recordTieResult({ key: m.key, players: [two[0], two[1]], winnerId: [...two].sort()[0], how: "played", margin: "3&2" })).toMatchObject({ ok: true });
      }
    }
  }
  fake.db.Stage.forEach((s) => (s.closedAt ??= closed()));
  Object.assign(event(), COMPLETED);
}

beforeEach(() => {
  Object.assign(fake.hooks, { failing: "", onLock: null });
  seed();
});

describe("(a) a flight renamed twice: its line goes with it both times, or the press says which line did not", () => {
  const TYPED = "Flight C best net";
  const ONCE = "Seniors best net";

  it.each([
    ["Masters", "Masters best net", null],
    ["Masters", "Masters best net", "c1"],
    ["C", TYPED, null],
    ["C", TYPED, "c1"],
  ] as const)("Flight C is Seniors, then %s: the line typed with no dash is never left without a word (%s, winner %s)", async (next, follows, winner) => {
    const id = await line(TYPED, 40, winner);
    expect(await T.renameGroup("C", "Seniors")).toMatchObject({ ok: true });
    expect(words(id), "CONTROL: the first rename takes it").toBe(ONCE);
    const before = money();
    const second: Pressed = await T.renameGroup("C", next);
    expect(second.ok).toBe(true);
    expect(NEVER_SILENT).toContain(became(id, ONCE, follows, second));
    expect(lastRecorded("flight.rename"), "the record says what became of the prize").toMatch(/prize/);
    expect(money()).toEqual(before);
    played();
    if (words(id) === follows) expect((await offered(follows))[0]).toMatch(/^1\. zz c1/);
  });

  it.each([
    ["Masters", "Masters best net"],
    ["First flight", "First flight best net"],
  ])("a flight of the knockout's draw is Seniors, then %s: the same", async (next, follows) => {
    await knockout();
    const id = await line("First flight best net", 40);
    expect(await T.renameFlight(1, "Seniors")).toMatchObject({ ok: true });
    expect(words(id), "CONTROL: the first rename takes it").toBe(ONCE);
    const before = money();
    const second: Pressed = await T.renameFlight(1, next);
    expect(second.ok).toBe(true);
    expect(NEVER_SILENT).toContain(became(id, ONCE, follows, second));
    expect(lastRecorded("knockout.flights"), "the record says what became of the prize").toMatch(/prize/);
    expect(money()).toEqual(before);
  });

  it("CONTROL: a line typed with a dash goes both times and back, and its list opens on the flight's best", async () => {
    const id = await line("Flight C — Winner", 40);
    for (const [name, reads] of [["Seniors", "Seniors — Winner"], ["Masters", "Masters — Winner"], ["C", "Flight C — Winner"], ["Masters", "Masters — Winner"]]) {
      expect(await T.renameGroup("C", name)).toEqual({ ok: true });
      expect(words(id)).toBe(reads);
    }
    played();
    expect((await offered("Masters — Winner"))[0]).toBe("1. zz c1 · Masters");
  });
});

describe("(b) a line is never given words that no longer say whose prize it is", () => {
  it.each([
    ["Best net Flight C", "1. zz c1 · Flight C"],
    ["Best gross Flight C", "1. zz c2 · Flight C"],
  ])("“%s”, and Flight C is called Seniors: it keeps its words, which is said and recorded, and is right when the name comes back", async (typed, opens) => {
    const id = await line(typed, 40);
    const before = money();
    const first: Pressed = await T.renameGroup("C", "Seniors");
    expect(first.ok).toBe(true);
    expect(words(id)).toBe(typed);
    expect(first.said).toContain(leftAsTyped(typed));
    expect(lastRecorded("flight.rename")).toMatch(/prize/);
    expect(await T.renameGroup("C", "C")).toMatchObject({ ok: true });
    expect(money()).toEqual(before);
    played();
    expect((await offered(typed))[0]).toBe(opens);
  });

  it("the same line, already won: words, winner and amount stay, and the press names it beside the one that went", async () => {
    const went = await line("Flight C — Winner", 40, "c1");
    const left = await line("Best gross Flight C", 25, "c2");
    const before = money();
    const pressed: Pressed = await T.renameGroup("C", "Seniors");
    expect([words(went), words(left)]).toEqual(["Seniors — Winner", "Best gross Flight C"]);
    expect(pressed.said).toContain("“Flight C — Winner” is now “Seniors — Winner”");
    expect(pressed.said).toContain("“Best gross Flight C”");
    expect(money()).toEqual(before);
  });

  it("a flight of the knockout's draw called Flight 2, then Seniors: the same", async () => {
    await knockout();
    expect(await T.renameFlight(1, "Flight 2")).toMatchObject({ ok: true });
    const id = await line("Best net Flight 2", 40);
    const pressed: Pressed = await T.renameFlight(1, "Seniors");
    expect(pressed.ok).toBe(true);
    expect(words(id)).toBe("Best net Flight 2");
    expect(pressed.said).toContain(leftAsTyped("Best net Flight 2"));
  });

  it("Flight C's prize for its ladies is not turned into the Ladies flight's", async () => {
    expect(await T.renameGroup("B", "Ladies")).toMatchObject({ ok: true });
    const id = await line("Flight C — Ladies only", 40);
    const pressed: Pressed = await T.renameGroup("C", "Gold");
    expect(pressed.ok).toBe(true);
    // "Gold — Ladies only" would be read as the Ladies flight's, and its list would open on b1.
    expect(words(id)).toBe("Flight C — Ladies only");
    expect(pressed.said).toContain(leftAsTyped("Flight C — Ladies only"));
  });

  it("a name too long for the line: it keeps its words, and that is said", async () => {
    const typed = "Flight C — The Harcourt Rose Bowl and a voucher for the professional's shop";
    const long = "Seniors of the Saturday Morning Roll Up";
    expect([typed.length <= PRIZE_CATEGORY_MAX, long.length <= 40, typed.length - "Flight C".length + long.length > PRIZE_CATEGORY_MAX], "CONTROL: each fits by itself").toEqual([true, true, true]);
    const id = await line(typed, 40);
    const pressed: Pressed = await T.renameGroup("C", long);
    expect(flightName("C")).toBe(long);
    expect(words(id)).toBe(typed);
    expect(pressed.said).toContain(leftAsTyped(typed));
  });

  it("CONTROL: “Best net Flight C” and Flight C becomes Flight D: the new words still say whose it is, so it goes", async () => {
    const id = await line("Best net Flight C", 40);
    expect(await T.renameGroup("C", "D")).toEqual({ ok: true });
    expect(words(id)).toBe("Best net Flight D");
    played();
    expect((await offered("Best net Flight D"))[0]).toBe("1. zz c1 · Flight D");
  });
});

describe("(c) a prize already won is never left behind without a word", () => {
  const three = async (won: "a1" | "b1" | null) => ({
    a: await line("Flight A — Winner", 40, won === "a1" ? won : null),
    b: await line("Flight B — Winner", 60, won === "b1" ? won : null),
    c: await line("Flight C — Winner", 20),
  });
  const THREE = ["Flight A — Winner", "Flight B — Winner", "Flight C — Winner"];

  it("A and B change names straight across and A's prize is won: it keeps its words, and the press says so", async () => {
    await three("a1");
    const before = money();
    const first: Pressed = await T.renameGroup("A", "B");
    expect(first.ok).toBe(true);
    expect(first.said).toContain("“Flight A — Winner”");
    expect(lastRecorded("flight.rename")).toMatch(/prize/);
    expect(await T.renameGroup("B", "A")).toMatchObject({ ok: true });
    expect(names()).toEqual(THREE);
    expect(money()).toEqual(before);
  });

  it("the same with B's prize won: said at the second press, when Flight B loses its name", async () => {
    await three("b1");
    const before = money();
    expect(await T.renameGroup("A", "B")).toMatchObject({ ok: true });
    const second: Pressed = await T.renameGroup("B", "A");
    expect(second.ok).toBe(true);
    expect(second.said).toContain("“Flight B — Winner”");
    expect(lastRecorded("flight.rename")).toMatch(/prize/);
    expect(names()).toEqual(THREE);
    expect(money()).toEqual(before);
  });

  it("CONTROL: nothing won, names changed straight across: the lines stay and there is nothing to say", async () => {
    await three(null);
    expect(await T.renameGroup("A", "B")).toEqual({ ok: true });
    expect(await T.renameGroup("B", "A")).toEqual({ ok: true });
    expect(names()).toEqual(THREE);
  });

  it("CONTROL: changed by way of a third name, the won prize stays with the players who played for it", async () => {
    const { a, b } = await three("a1");
    const before = money();
    expect((await T.renameGroup("A", "Waiting")).said).toContain("“Waiting — Winner”");
    expect(await T.renameGroup("B", "A")).toEqual({ ok: true });
    expect((await T.renameGroup("A", "B")).said).toContain("“Flight B — Winner”");
    expect([words(a), words(b)]).toEqual(["Flight B — Winner", "Flight A — Winner"]);
    expect(money()).toEqual(before);
    played();
    // Her flight is called B now. She led it, and she still holds the prize.
    expect(await onTheMoneyPage("Flight B — Winner")).toMatchObject({ chosen: "1. zz a1 · Flight B" });
    expect((await offered("Flight A — Winner"))[0]).toBe("1. zz b1 · Flight A");
  });

  it("CONTROL: the prize is awarded at another desk while the rename waits: it goes with the flight, and is said", async () => {
    const id = await line("Flight C — Winner", 40);
    meanwhile(() => void Object.assign(lines()[0], { winnerId: "c1" }));
    expect((await T.renameGroup("C", "Seniors")).said).toContain("“Seniors — Winner”");
    expect(lines().find((p) => p.id === id)).toMatchObject({ category: "Seniors — Winner", winnerId: "c1", amount: 40 });
  });
});

/** Two invented teams of six, Aces (A1 to A6) and Blues (B1 to B6). A team is one of the cup's two flights. */
describe("(d) a cup team's prize goes with the team's new name", () => {
  const cup = async () => {
    setUpCup(fake);
    expect(await T.applyPrizeStructure("flight-winners")).toEqual({ ok: true });
    Object.assign(lines()[0], { amount: 60 });
    Object.assign(lines()[1], { amount: 30 });
  };
  const rename = async (name: string): Promise<Pressed> => Cup.renameCupTeam("A", name);
  /** The team whose six players stand at the head of the list. */
  const openOn = async (category: string) => [...new Set((await offered(category)).slice(0, 6).map((o) => o.split(" · ")[1]))];

  it("CONTROL: the cup's two lines, and each opens on its own team", async () => {
    await cup();
    expect(names()).toEqual(["Aces — Winner", "Blues — Winner"]);
    expect([await openOn("Aces — Winner"), await openOn("Blues — Winner")]).toEqual([["Aces"], ["Blues"]]);
  });

  it("Aces become Albion while the cup is set up: the line goes, its list opens on their six, and the record says so", async () => {
    await cup();
    const before = money();
    expect(await rename("Albion")).toMatchObject({ ok: true });
    expect(names()).toEqual(["Albion — Winner", "Blues — Winner"]);
    expect(money()).toEqual(before);
    expect(await openOn("Albion — Winner")).toEqual(["Albion"]);
    expect(lastRecorded("cup.teams")).toMatch(/Albion.*prize/);
  });

  it("the same with a match already won, by the organizer's correction", async () => {
    await cup();
    fake.add("Match", { id: "m1", eventId: "e", stageId: "s3", groupId: "A", round: 0, playerAId: "A1", playerBId: "B1", holes: JSON.stringify(FIVE_AND_FOUR) });
    Object.assign(event(), launched());
    correcting("cup");
    expect(await rename("Albion")).toMatchObject({ ok: true });
    expect(names()).toEqual(["Albion — Winner", "Blues — Winner"]);
    expect(await openOn("Albion — Winner")).toEqual(["Albion"]);
  });

  it("renamed, renamed again and given its first name back: the line goes every time", async () => {
    await cup();
    // Two letters are not a name by themselves on the boards, which print "Flight US".
    for (const [name, reads] of [["Albion", "Albion — Winner"], ["US", "Flight US — Winner"], ["Americas", "Americas — Winner"], ["Aces", "Aces — Winner"]]) {
      expect(await rename(name)).toMatchObject({ ok: true });
      expect(names()).toEqual([reads, "Blues — Winner"]);
    }
  });

  it.each([
    ["ACES", "ACES — Winner"],
    ["  Albion  ", "Albion — Winner"],
  ])("typed as “%s”: the line reads %s", async (typed, reads) => {
    await cup();
    expect(await rename(typed)).toMatchObject({ ok: true });
    expect(names()).toEqual([reads, "Blues — Winner"]);
  });

  it("the prize is already won: the winner and the amount stay, and the press says the prize has a new name", async () => {
    await cup();
    Object.assign(lines()[0], { winnerId: "A1" });
    const before = money();
    const pressed = await rename("Albion");
    expect(names()).toEqual(["Albion — Winner", "Blues — Winner"]);
    expect(money()).toEqual(before);
    expect(pressed.said).toContain("“Aces — Winner” is now “Albion — Winner”");
  });

  it("a line typed with no dash goes, or the press names it", async () => {
    await cup();
    const id = await line("Aces best pair", 20);
    expect(NEVER_SILENT).toContain(became(id, "Aces best pair", "Albion best pair", await rename("Albion")));
  });

  it("a line typed at another desk while the rename waits its turn goes too", async () => {
    await cup();
    meanwhile(() => void fake.add("Prize", { id: "late", eventId: "e", position: 9, category: "Aces — Best pair", amount: 20 }));
    expect(await rename("Albion")).toMatchObject({ ok: true });
    expect(names()).toEqual(["Albion — Winner", "Blues — Winner", "Albion — Best pair"]);
  });

  it("the cup is completed at another desk while the rename waits its turn: refused, and neither name has changed", async () => {
    await cup();
    meanwhile(() => void Object.assign(event(), COMPLETED));
    expect(await rename("Albion")).toMatchObject({ ok: false });
    expect(flightName("A")).toBe("Aces");
    expect(names()).toEqual(["Aces — Winner", "Blues — Winner"]);
  });

  it("the line cannot be written: the team keeps its old name with it", async () => {
    await cup();
    fake.hooks.failing = "prize.updateMany";
    await expect(rename("Albion")).rejects.toThrow("prize.updateMany");
    expect(flightName("A")).toBe("Aces");
  });

  it.each([
    ["the other team's name", "blues", {}],
    ["no name", "   ", {}],
    ["any name once the cup is completed", "Albion", COMPLETED],
  ] as const)("CONTROL: %s is refused, and no line has changed", async (_, name, state) => {
    await cup();
    Object.assign(event(), state);
    const before = lines().map((p) => ({ ...p }));
    expect(await rename(name)).toMatchObject({ ok: false });
    expect(flightName("A")).toBe("Aces");
    expect(lines()).toEqual(before);
  });
});

describe("(e) the flights made again, and a prize was won under a name that has gone", () => {
  const again = (): Promise<Pressed> => T.regenGroups("divisions", "count", 3);

  it("CONTROL: while it is won it keeps its name, its winner and its amount, and the press says so", async () => {
    await T.renameGroup("C", "Seniors");
    const id = await line("Seniors — Winner", 40, "c1");
    const before = money();
    expect((await again()).said).toContain("“Seniors — Winner”");
    expect(flightName("C")).toBe("C");
    expect(words(id)).toBe("Seniors — Winner");
    expect(money()).toEqual(before);
    played();
    expect((await onTheMoneyPage("Seniors — Winner")).chosen).toContain("zz c1");
  });

  it("its winner is then taken back: the prize is not offered to the best of the whole field", async () => {
    await T.renameGroup("C", "Seniors");
    const id = await line("Seniors — Winner", 40, "c1");
    expect(await again()).toMatchObject({ ok: true });
    played();
    expect(await T.setPrizeWinner(id, "")).toEqual({ ok: true });
    // b1 has the best net of the field and never played in that flight. Right is c1 first, or nobody first.
    expect((await offered(words(id)))[0]).not.toMatch(/^T?1\. zz b1/);
  });

  it("the same where the flight was called D: there is no Flight D, so the list says so and puts nobody first", async () => {
    await T.renameGroup("C", "D");
    const id = await line("Flight D — Winner", 40, "c1");
    expect(await again()).toMatchObject({ ok: true });
    played();
    expect(await T.setPrizeWinner(id, "")).toEqual({ ok: true });
    if (words(id) === "Flight C — Winner") return expect((await offered("Flight C — Winner"))[0]).toBe("1. zz c1 · Flight C");
    const shown = await onTheMoneyPage("Flight D — Winner");
    expect(shown.text).toMatch(/there is no Flight D in this tournament/i);
    expect(placedFirst(shown.offered)).toEqual([]);
  });
});

describe("(iv) a prize for a flight that is no longer made", () => {
  /** Flight C goes into Flight B, so the tournament has two. */
  const two = () => seed(FIELD.map(([id, f, ...rest]): Entry => [id, f === "A" ? "A" : "B", ...rest]));
  const missing = async (category: string, flight: string) => {
    const shown = await onTheMoneyPage(category);
    expect(shown.text).toMatch(new RegExp(`there is no ${flight} in this tournament`, "i"));
    expect(placedFirst(shown.offered), "nobody is offered first").toEqual([]);
    expect(shown.offered, "the whole field can still be chosen").toHaveLength(12);
  };

  it("three flights made two, by the press: “Flight C — Winner” says there is no Flight C", async () => {
    const id = await line("Flight C — Winner", 40);
    expect(await T.regenGroups("divisions", "count", 2)).toMatchObject({ ok: true });
    expect(fake.db.Group, "CONTROL: two flights").toHaveLength(2);
    expect(words(id)).toBe("Flight C — Winner");
    played();
    await missing("Flight C — Winner", "Flight C");
  });

  it.each(["Flight C — Best net", "Flight C — Best gross", "Best net (Flight C)"])("“%s” says the same, and not the field's best net or gross", async (typed) => {
    two();
    await line(typed, 40);
    played();
    await missing(typed, "Flight C");
  });

  it("only one flight is left: Flight C is missing still", async () => {
    seed(FIELD.map(([id, , ...rest]): Entry => [id, "A", ...rest]));
    await line("Flight C — Winner", 40);
    played();
    await missing("Flight C — Winner", "Flight C");
  });

  it("Flight C is called Seniors, and a line that kept its words says there is no Flight C", async () => {
    await line("Best net Flight C", 40);
    expect(await T.renameGroup("C", "Seniors")).toMatchObject({ ok: true });
    expect(names()).toEqual(["Best net Flight C"]);
    played();
    await missing("Best net Flight C", "Flight C");
  });

  it("a knockout in three flights made two: “Second flight — Winner” says there is no Second flight", async () => {
    await knockout();
    await line("Second flight — Winner", 40);
    expect(await T.divideIntoFlights("handicap", [8, 4])).toMatchObject({ ok: true });
    await playTheDraw();
    await missing("Second flight — Winner", "Second flight");
  });

  it("CONTROL: a prize won in the flight that has gone still shows its winner and keeps its amount", async () => {
    two();
    const id = await line("Flight C — Winner", 40, "c1");
    played();
    expect((await onTheMoneyPage("Flight C — Winner")).chosen).toContain("zz c1");
    expect(lines().find((p) => p.id === id)).toMatchObject({ category: "Flight C — Winner", winnerId: "c1", amount: 40 });
  });

  it("CONTROL: one flight is the whole field, and its own line opens on the leader", async () => {
    seed(FIELD.map(([id, , ...rest]): Entry => [id, "A", ...rest]));
    await line("Flight A — Winner", 40);
    played();
    const shown = await onTheMoneyPage("Flight A — Winner");
    expect(shown.offered[0]).toBe("1. zz b1");
    expect(shown.text).not.toMatch(/there is no/i);
  });

  it.each(["Winner", "Best net", "Club Championship", "Flight of the day", "Flight winners dinner", "In flight meal voucher"])(
    "CONTROL: “%s” is nobody's flight, so nothing is missing and it opens on the field's best",
    async (typed) => {
      two();
      await line(typed, 40);
      played();
      const shown = await onTheMoneyPage(typed);
      expect(shown.offered[0]).toBe("1. zz b1 · Flight B");
      expect(shown.text).not.toMatch(/there is no/i);
    },
  );
});

describe("CONTROL: what a rename never does", () => {
  it("two flights with the same prize: only the renamed flight's line goes, and no amount or winner moves", async () => {
    for (const [f, amount, winner] of [["A", 40, "a1"], ["B", 30, null], ["C", 20, "c1"]] as const) await line(`Flight ${f} — Best net`, amount, winner);
    const before = money();
    expect(await T.renameGroup("C", "Seniors")).toMatchObject({ ok: true });
    expect(names()).toEqual(["Flight A — Best net", "Flight B — Best net", "Seniors — Best net"]);
    expect(money()).toEqual(before);
  });

  it("the new name is one the club's own line already has: both lines stay, each with its own amount and winner", async () => {
    await line("Seniors — Winner", 60, "a4");
    await line("Flight C — Winner", 40, "c1");
    const before = money();
    expect(await T.renameGroup("C", "Seniors")).toMatchObject({ ok: true });
    expect(names()).toEqual(["Seniors — Winner", "Seniors — Winner"]);
    expect(money()).toEqual(before);
  });

  it("Senior is renamed and Senior Ladies is not: the Ladies' line is left alone", async () => {
    await T.renameGroup("B", "Senior");
    await T.renameGroup("C", "Senior Ladies");
    await line("Senior — Winner", 40);
    await line("Senior Ladies — Winner", 30);
    expect(await T.renameGroup("B", "Masters")).toEqual({ ok: true });
    expect(names()).toEqual(["Masters — Winner", "Senior Ladies — Winner"]);
  });

  it.each([
    ["SENIORS", "SENIORS — Winner"],
    ["  Masters  ", "Masters — Winner"],
    ["Seniors", "Seniors — Winner"],
  ])("only the letters' case or the spaces at the ends: “%s” gives %s", async (typed, reads) => {
    await T.renameGroup("C", "Seniors");
    const id = await line("Seniors — Winner", 40);
    expect(await T.renameGroup("C", typed)).toEqual({ ok: true });
    expect(words(id)).toBe(reads);
    played();
    expect((await offered(reads))[0]).toMatch(/^1\. zz c1/);
  });

  it("the line was typed in small letters: it goes, and the rest of its words are the club's own", async () => {
    const id = await line("flight c — winner", 40);
    expect(await T.renameGroup("C", "Seniors")).toEqual({ ok: true });
    expect(words(id)).toBe("Seniors — winner");
  });

  it("with the cards in, the flight is renamed by a correction: the line goes, and it opens on the same player", async () => {
    const id = await line("Flight C — Winner", 40, "c1");
    played();
    expect(await T.renameGroup("C", "Seniors"), "CONTROL: locked once it is live").toMatchObject({ ok: false });
    correcting("flights");
    const before = money();
    expect((await T.renameGroup("C", "Seniors")).said).toContain("“Seniors — Winner”");
    expect(words(id)).toBe("Seniors — Winner");
    expect(money()).toEqual(before);
    expect(await onTheMoneyPage("Seniors — Winner")).toMatchObject({ chosen: "1. zz c1 · Seniors" });
  });

  it("the tournament is completed: the rename is refused, and nothing has changed", async () => {
    await line("Flight C — Winner", 40, "c1");
    played();
    Object.assign(event(), COMPLETED);
    const before = lines().map((p) => ({ ...p }));
    expect(await T.renameGroup("C", "Seniors")).toMatchObject({ ok: false });
    expect(flightName("C")).toBe("C");
    expect(lines()).toEqual(before);
  });
});
