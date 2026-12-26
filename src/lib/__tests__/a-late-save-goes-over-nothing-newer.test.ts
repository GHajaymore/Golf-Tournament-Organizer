import { beforeEach, describe, expect, it, vi } from "vitest";
import { cardRevision } from "@/lib/domain/pending-card";
import { readSends, sendsAfter, sendsColumn } from "@/lib/domain/save-order";
import type { HoleResult } from "@/lib/domain/types";
import { DEFAULT_SETTINGS } from "@/lib/tournament-settings";
import { parkedRows } from "./parked-rows";

/**
 * A LATE SAVE GOES OVER NOTHING NEWER, IN EVERY ORDER OF ARRIVAL (20 Dec 2026). Written before the fix.
 *
 * One person changes one hole two or three times and the phone hears nothing back. Each save may reach the club in any order,
 * or never. Nobody else touches the hole, so the right answer is the newest save that arrived: the last thing the person
 * typed, of what the club was ever told. The one other right end is that this save was refused in so many words, so the phone
 * can ask or send again.
 *
 * The club's own writers are run here, on a stand-in database of one row. `no-score-is-lost-between-two-sends.test.tsx` walks
 * the same fault through the screens.
 *
 * `nth` is the order the person typed in. Since 24 Dec 2026 a save says it (`domain/save-order.ts`): each door below is told which
 * page sends it and which press on hole 1 is its last (`inTurn`). The rule and the orders are as they were.
 */
const fake = vi.hoisted(() => {
  const table = () => {
    const t = { row: null as Record<string, unknown> | null };
    const matches = (where: Record<string, unknown>) =>
      !!t.row &&
      Object.entries(where).every(([k, v]) => (v !== null && typeof v === "object" && "not" in v ? t.row![k] !== (v as { not: unknown }).not : t.row![k] === v));
    return {
      t,
      findFirst: async (a: { where: Record<string, unknown> }) => (matches(a.where) ? { ...t.row } : null),
      updateMany: async (a: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        if (!matches(a.where)) return { count: 0 };
        // The write number is moved on, as the database does it.
        const moved = a.data.writeNo === undefined ? {} : { writeNo: Number(t.row!.writeNo) + 1 };
        t.row = { ...t.row!, ...a.data, ...moved };
        return { count: 1 };
      },
    };
  };
  // A tapped match is judged beside its stroke cards (`pressesOnTheCards`): this one has none.
  const none = { findMany: async () => [] };
  return { match: table(), scorecard: table(), matchScorecard: none, teamScorecard: none, stage: { findUnique: async () => ({ holes: 9, nine: "front", format: "Stroke Play", scoringBasis: "net" }) } };
});
vi.mock("@/lib/db", () => ({ prisma: fake }));
vi.mock("@/lib/services/tournament-status", () => ({ refuseScoreWriteIfCompleted: async () => null }));
vi.mock("@/lib/services/round-handicap", () => ({ freezeRoundHandicaps: async () => {}, handicapsFollowAgain: async () => false }));
vi.mock("@/lib/services/match-start", () => ({ matchStartsFor: async () => () => ({ startHole: 1 }) }));
vi.mock("@/lib/services/course-not-chosen", async (orig) => ({ ...(await orig<object>()), courseNotChosenRefusal: async () => null }));
vi.mock("@/lib/services/score-day", () => ({ scoreDayMarked: () => true, markScoreDay: async () => {} }));
const { writeScorecard } = await import("@/lib/services/scorecard-write");
const { tapsInOrder, writeTappedHoles } = await import("@/lib/services/tapped-holes-write");
const { pageOf } = await import("@/lib/services/save-order");

type Value = number | "A" | "B" | "H";
/** One save as the screen makes it: the hole's new value, and what the phone last heard the club hold. `before` is what it typed and sent since. */
type Save = { nth: number; sent: Value; read: Value; before: Value[] };
type Door = { name: string; first: Value; others: [Value, Value]; put: (v: Value) => void; holds: () => Value; /** Whether it was taken. */ save: (s: Save) => Promise<boolean> };

const NINE = 9;
const strokes = (v: Value) => [v as number, ...new Array<null>(NINE - 1).fill(null)];
const taps = (v: Value): HoleResult[] => [v as HoleResult, ...new Array<null>(NINE - 1).fill(null)];
const putCard = (v: Value) =>
  (fake.scorecard.t.row = { id: "zz-card", eventId: "e", stageId: "s", playerId: "p", status: "entered", pickUpMarks: null, certifiedBy: "", strokes: JSON.stringify(strokes(v)), writeNo: 0, sends: "" });
const putMatch = (v: Value) =>
  (fake.match.t.row = {
    id: "m", eventId: "e", stageId: "s", holes: JSON.stringify(taps(v)), resultOnly: "", forfeitedBy: "", scoreStatus: "pending", playerAId: "a", playerBId: "b", teamAId: "", teamBId: "", drawnFrom: "", under: "", writeNo: 0, sends: "",
  });
const holdsCard = () => JSON.parse(String(fake.scorecard.t.row!.strokes))[0] as Value;
const holdsMatch = () => JSON.parse(String(fake.match.t.row!.holes))[0] as Value;
const card = { eventId: "e", stageId: "s", playerId: "p", settings: DEFAULT_SETTINGS, role: "admin" as const, by: "zz-ann" };

/** What the save says of its order: one page, which has heard nothing back, and this press the last on hole 1. */
const inTurn = (nth: number) => ({ from: { p: "zzannspage1", seen: 0, n: [nth + 1, ...new Array<null>(NINE - 1).fill(null)] }, writer: "zz-ann" });

const TAPPED: Door = {
  name: "a match tapped on a phone (writeTappedHoles)",
  first: "A",
  others: ["B", "H"],
  put: putMatch,
  holds: holdsMatch,
  save: async ({ nth, sent, read }) =>
    (await writeTappedHoles({ eventId: "e", matchId: "m", holes: NINE, firstHole: 1, read: taps(read), sent: taps(sent), mayBePartial: true, seen: null, enteredBy: { name: "Ann Zz", playerId: "a" }, terms: { cup: false, clock: false }, by: "player", order: inTurn(nth) })).ok,
};
const READ: Door = {
  name: "a stroke card that says what it read (writeScorecard, readCard: round code and Score entry)",
  first: 4,
  others: [5, 6],
  put: putCard,
  holds: holdsCard,
  save: async ({ nth, sent, read }) => (await writeScorecard({ ...card, strokes: strokes(sent), readCard: strokes(read), order: inTurn(nth) })).ok,
};
const REVISION: Door = {
  name: "a stroke card that names its revision (writeScorecard, expectedRevision: My card and a partner's card)",
  first: 4,
  others: [5, 6],
  put: putCard,
  holds: holdsCard,
  save: async ({ nth, sent, read }) => (await writeScorecard({ ...card, strokes: strokes(sent), expectedRevision: cardRevision(strokes(read)), order: inTurn(nth) })).ok,
};
/** The rule `saveMatchHoles` asks, on the cards Score entry names: the last one answered, every one sent since, and the one before this tap. */
const DESK_MATCH: Door = {
  name: "Score entry's tapped match, by the cards it may have started from (overwritesUnseenFromAll)",
  first: "A",
  others: ["B", "H"],
  put: putMatch,
  holds: holdsMatch,
  save: async ({ nth, sent, read, before }) => {
    const row = fake.match.t.row!;
    const stored = taps(holdsMatch());
    const writeNo = Number(row.writeNo);
    const sends = readSends(row.sends, NINE);
    const { from, writer } = inTurn(nth);
    const page = pageOf({ from, writer }, NINE, "m")!;
    const named = [read, ...before].some((v) => v === stored[0]);
    const judged = tapsInOrder({ page, writeNo, sends, read: named ? stored : null, sent: taps(sent), stored, result: false, firstHole: 1, cards: [] });
    if (!judged.ok) return false;
    const no = writeNo + (judged.wrote.length > 0 ? 1 : 0);
    fake.match.t.row = { ...row, holes: JSON.stringify(judged.card), writeNo: no, sends: sendsColumn(sendsAfter({ sends, no, before: stored, after: judged.card, page, took: judged.took, whole: false })) };
    return true;
  },
};

/** Everything a person can type into the hole, two or three times running, each a change. */
const typedBy = (d: Door): Value[][] => {
  const values = [d.first, ...d.others];
  const next = (from: Value[]) => values.filter((v) => v !== (from.at(-1) ?? d.first)).map((v) => [...from, v]);
  const two = next([]).flatMap(next);
  return [...two, ...two.flatMap(next)];
};
/** Every order in which some or all of `count` saves can arrive. */
const arrivals = (count: number): number[][] => {
  const grow = (so: number[]): number[][] => [...(so.length ? [so] : []), ...Array.from({ length: count }, (_, i) => i).filter((i) => !so.includes(i)).flatMap((i) => grow([...so, i]))];
  return grow([]);
};
const asTyped = (order: number[]) => order.every((v, i) => i === 0 || v > order[i - 1]);

/** The club is told, in this order. Null where it ends right; otherwise what happened, in words. */
const wrongEnd = async (d: Door, typed: Value[], order: number[]): Promise<string | null> => {
  d.put(d.first);
  let newest = { nth: -1, taken: false };
  for (const nth of order) {
    const taken = await d.save({ nth, sent: typed[nth], read: d.first, before: typed.slice(0, nth) });
    if (nth > newest.nth) newest = { nth, taken };
  }
  if (!newest.taken || d.holds() === typed[newest.nth]) return null;
  return `${d.first}, then ${typed.join(", then ")}; arrived: ${order.map((i) => `${typed[i]} (no. ${i + 1})`).join(", ")}; the club has ${d.holds()}`;
};
const wrongEnds = async (d: Door, lists: Value[][], orders: (count: number) => number[][]) => {
  const wrong: string[] = [];
  let walked = 0;
  for (const typed of lists) {
    for (const order of orders(typed.length)) {
      walked += 1;
      const end = await wrongEnd(d, typed, order);
      if (end) wrong.push(end);
    }
  }
  expect(walked, "CONTROL: there were orders to walk").toBeGreaterThan(3);
  return wrong;
};
const overtaken = (count: number) => arrivals(count).filter((o) => !asTyped(o));
const inOrder = (count: number) => arrivals(count).filter(asTyped);

parkedRows("a-late-save-goes-over-nothing-newer.test.ts");
beforeEach(() => {
  fake.match.t.row = null;
  fake.scorecard.t.row = null;
});

describe.each([TAPPED, READ, REVISION, DESK_MATCH])("a newer save overtakes an older one: $name", (d) => {
  it("EXPECTED RED TODAY: the newest score to arrive stands, in every order (today 4, then 5, then 4 ends on 5 where the 5 arrives last)", async () => {
    expect(await wrongEnds(d, typedBy(d), overtaken)).toEqual([]);
  });

  it("right today, must stay: two different new scores, the older arriving last: the newer stands", async () => {
    const [x, y] = d.others;
    expect(await wrongEnds(d, [[x, y], [y, x]], arrivals)).toEqual([]);
  });

  it("right today, must stay: alone, a save is taken", async () => {
    d.put(d.first);
    expect([await d.save({ nth: 0, sent: d.others[0], read: d.first, before: [] }), d.holds()]).toEqual([true, d.others[0]]);
  });
});

describe.each([TAPPED, READ])("no answer is heard, and the saves arrive in the order typed: $name", (d) => {
  it("EXPECTED RED TODAY: the newest score to arrive stands (today changing it back to what it was is read as no change, and 5 is kept)", async () => {
    expect(await wrongEnds(d, typedBy(d), inOrder)).toEqual([]);
  });
});
describe.each([REVISION, DESK_MATCH])("no answer is heard, and the saves arrive in the order typed: $name", (d) => {
  it("right today, must stay: the newest score to arrive stands, or is refused in words", async () => {
    expect(await wrongEnds(d, typedBy(d), inOrder)).toEqual([]);
  });
});

/** Two rows of the QA Director's list that are the club's own writers' to keep (20 Dec 2026). */
describe.each([TAPPED, READ, REVISION, DESK_MATCH])("the same save sent again: $name", (d) => {
  it("case 36 (Part 1) STAY: refused over somebody else's score, which they then take back: the same save again is written, never answered as already in", async () => {
    const [mine, theirs] = d.others;
    const save: Save = { nth: 0, sent: mine, read: d.first, before: [] };
    d.put(theirs);
    expect([await d.save(save), d.holds()], "CONTROL: refused, and nothing written").toEqual([false, theirs]);
    d.put(d.first);
    expect([await d.save(save), d.holds()]).toEqual([true, mine]);
  });
});
describe("a whole stroke card that names nothing it was built on, and a press taken while it is written", () => {
  it("the card is in, and the press is still known, so the older one writes nothing", async () => {
    putCard(4);
    const between = vi.fn(async () => expect(await READ.save({ nth: 1, sent: 4, read: 4, before: [5] }), "CONTROL: the second press is taken").toBe(true));
    const write = fake.scorecard.updateMany;
    const first = vi.spyOn(fake.scorecard, "updateMany").mockImplementationOnce(async (a) => {
      await between();
      return write(a);
    });
    const whole = [4, 3, ...new Array<null>(NINE - 2).fill(null)];
    const answer = await writeScorecard({ ...card, strokes: whole });
    first.mockRestore();
    expect(between, "CONTROL: it landed between the read and the write").toHaveBeenCalledTimes(1);
    expect([answer.ok, fake.scorecard.t.row!.strokes]).toEqual([true, JSON.stringify(whole)]);
    expect(await READ.save({ nth: 0, sent: 5, read: 4, before: [] })).toBe(true);
    expect(holdsCard(), "the second press was forgotten, and the first went over it").toBe(4);
  });
});
describe("the row is busy, and the save fails every time it is tried", () => {
  const busy = [
    { name: "a match tapped on a phone", door: TAPPED, rows: fake.match, write: () => writeTappedHoles({ eventId: "e", matchId: "m", holes: NINE, firstHole: 1, read: taps("A"), sent: taps("B"), mayBePartial: true, seen: null, enteredBy: { name: "Ann Zz", playerId: "a" }, terms: { cup: false, clock: false }, by: "player" }) },
    { name: "a stroke card", door: READ, rows: fake.scorecard, write: () => writeScorecard({ ...card, strokes: strokes(5), readCard: strokes(4) }) },
  ];
  it.each(busy)("case 18 (Part 2) NEW: $name: the answer is \"Not saved\", and never that somebody changed it elsewhere", async ({ door, rows, write }) => {
    door.put(door.first);
    const tried = vi.spyOn(rows, "updateMany").mockResolvedValue({ count: 0 });
    let said: string;
    let ok = false;
    try {
      const answer = await write();
      ok = answer.ok;
      said = JSON.stringify(answer);
    } catch (e) {
      said = e instanceof Error ? e.message : String(e);
    }
    const tries = tried.mock.calls.length;
    tried.mockRestore();
    expect(tries, "CONTROL: the write was tried").toBeGreaterThan(0);
    expect(door.holds(), "CONTROL: nothing was written").toBe(door.first);
    expect({ ok, notSaved: /not saved/i.test(said), changedElsewhere: /changed elsewhere|somebody else|"conflict"/i.test(said) }, said).toEqual({ ok: false, notSaved: true, changedElsewhere: false });
  });
});
