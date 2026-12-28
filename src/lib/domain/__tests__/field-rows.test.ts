import { describe, expect, it } from "vitest";
import {
  FIELD_MARK_WORDS,
  SEARCH_FROM,
  fieldCount,
  fieldMarks,
  fieldRows,
  fieldShown,
  nobodyMatches,
  type FieldPlayer,
  type FieldRowsInput,
} from "@/lib/domain/field-rows";

/**
 * WHAT EACH ROW OF THE ONE LIST OF PLAYERS SAYS (S3 of K7, piece E2; the UI/UX Lead's design of 27 Dec 2026, sections 2, 3 and 6).
 * The hard cases, written before the list was: what a row says, its marks and their order, the order of the rows, and what a search
 * finds. Every "never" has its control beside it. Pressed, it is `field-list.test.tsx`.
 */

const player = (id: string, name: string, over: Partial<FieldPlayer> = {}): FieldPlayer => ({
  id,
  name,
  status: "confirmed",
  handicap: 12.4,
  handicapType: "18",
  handicapSource: "manual",
  seed: 0,
  email: "",
  teeId: null,
  inheritedTee: "",
  flight: "",
  standing: "member",
  ...over,
});

const TEES = [
  { id: "t-white", name: "White" },
  { id: "t-red", name: "Red" },
];
const input = (players: readonly FieldPlayer[], over: Partial<FieldRowsInput> = {}): FieldRowsInput => ({
  players,
  tees: TEES,
  defaultTeeName: "White",
  seeded: false,
  showTees: true,
  showFlight: true,
  ...over,
});
const one = (over: Partial<FieldPlayer> = {}, ctx: Partial<FieldRowsInput> = {}) => fieldRows(input([player("p1", "Zz Tess Marlow", over)], ctx))[0];
const names = (rows: readonly { name: string }[]) => rows.map((r) => r.name);

/** Two hundred invented players, in no order, each name its own. */
const twoHundred = (): FieldPlayer[] =>
  Array.from({ length: 200 }, (_, i) => player(`p${i}`, `Zz Player ${String((i * 37) % 200).padStart(3, "0")}`, { handicap: (i % 36) + 0.5 }));

describe("what a row says", () => {
  it("a player with an index, a set of their own and a flight: the three figures, each in its own cell, and one line for a phone", () => {
    const row = one({ teeId: "t-red", flight: "Flight A" });
    expect([row.hcp, row.tees, row.flight]).toEqual(["12.4", "Red", "Flight A"]);
    expect(row.line).toBe("12.4 · Red · Flight A");
    expect(row.marks).toEqual([]);
    expect([row.lit, row.ringed]).toEqual([false, false]);
  });

  it("with no set of their own the row names the tees they play anyway, and whose decision that is", () => {
    expect(one({ inheritedTee: "Red (ladies')" }).tees).toBe("Red (ladies')");
    expect(one().tees).toBe("White");
    expect(one({}, { defaultTeeName: "" }).tees, "today's words where the event has no set yet").toBe("Tournament's tees");
  });

  it("a nine-hole index says so, and a plus handicap is written with its plus", () => {
    expect(one({ handicapType: "9" }).hcp).toBe("12.4 (9)");
    expect(one({ handicap: -2.4 }).hcp).toBe("+2.4");
  });

  it("an event where nobody chooses tees, or with no flights, says nothing of them", () => {
    const row = one({ flight: "Flight A" }, { showTees: false, showFlight: false });
    expect([row.tees, row.flight, row.line]).toEqual(["", "", "12.4"]);
  });

  it("NO HANDICAP: the row is lit and says so in words; the stored 0 is never printed as a scratch golfer", () => {
    const row = one({ handicap: 0, handicapSource: "none" });
    expect(row.marks).toEqual(["no-handicap"]);
    expect(FIELD_MARK_WORDS["no-handicap"]).toBe("No handicap");
    expect(row.lit).toBe(true);
    expect(row.hcp, "the cell under Hcp, in the app's one word for it").toBe("no index");
    expect(row.line, "said once on a phone: the mark says it").toBe("White");
    // CONTROL: a scratch golfer is a claim, printed, and not lit.
    const scratch = one({ handicap: 0, handicapSource: "manual" });
    expect([scratch.hcp, scratch.line, scratch.lit, scratch.marks]).toEqual(["0", "0 · White", false, []]);
  });

  it("PENDING: a ring and the words, never the lit ground alone; pending with no handicap is both, told apart without colour", () => {
    const row = one({ status: "pending" });
    expect([row.marks, row.ringed, row.lit]).toEqual([["pending"], true, false]);
    expect(FIELD_MARK_WORDS.pending).toBe("Pending approval");
    expect(row.reads, "it waits for a yes or a no: the old screen changes nothing of it either").toBe(true);
    const both = one({ status: "pending", handicapSource: "none", handicap: 0 });
    expect([both.marks, both.ringed, both.lit]).toEqual([["pending", "no-handicap"], true, true]);
    // CONTROL: a confirmed player has neither.
    expect([one().ringed, one().marks]).toEqual([false, []]);
  });

  it("WAITLISTED, WITHDRAWN and DISQUALIFIED each say so; a player out of the field owes nobody strokes, so is never lit", () => {
    expect(one({ status: "waitlisted" }).marks).toEqual(["waitlisted"]);
    expect(one({ status: "withdrawn" }).marks).toEqual(["withdrawn"]);
    expect(one({ status: "disqualified" }).marks).toEqual(["disqualified"]);
    expect([FIELD_MARK_WORDS.waitlisted, FIELD_MARK_WORDS.withdrawn, FIELD_MARK_WORDS.disqualified]).toEqual(["Waitlisted", "Withdrawn", "Disqualified"]);
    for (const status of ["withdrawn", "disqualified"] as const) {
      const out = one({ status, handicapSource: "none", handicap: 0 });
      expect([out.lit, out.marks], status).toEqual([false, [status]]);
      expect(out.reads, `${status}: nothing of the entry is changed from this row`).toBe(true);
    }
    // CONTROL: in the field with no index, the mark and the light are there.
    expect(one({ status: "waitlisted", handicapSource: "none", handicap: 0 }).marks).toEqual(["waitlisted", "no-handicap"]);
    expect(one().reads).toBe(false);
  });

  it("A GUEST is tagged, after what the row owes; a member carries no tag", () => {
    expect(one({ standing: "guest" }).marks).toEqual(["guest"]);
    expect(FIELD_MARK_WORDS.guest).toBe("Guest");
    expect(fieldMarks(player("g", "Zz Guest", { standing: "guest", status: "pending", handicapSource: "none" })), "the order: where they stand, what is owed, who they are").toEqual(["pending", "no-handicap", "guest"]);
    expect(one({ standing: "member" }).marks).toEqual([]);
    expect(one({ standing: "" }).marks, "an entry from before standings reads as a member").toEqual([]);
  });

  it("A NAME OF 40 LETTERS is handed on whole: nothing here shortens a name", () => {
    const long = "Zz Maria-Magdalena Fitzgerald-Montgomery";
    expect(long).toHaveLength(40);
    const row = fieldRows(input([player("p1", long)]))[0];
    expect(row.name).toBe(long);
    expect(row.changeName).toBe(`Change ${long}`);
  });

  it("TWO PLAYERS OF ONE NAME: both rows are there, and each press is told from the other by its place in the list", () => {
    const rows = fieldRows(input([player("b", "Zz Tess Marlow", { handicap: 20 }), player("a", "Zz Tess Marlow", { handicap: 9 }), player("c", "Zz Una Reid")]));
    expect(names(rows)).toEqual(["Zz Tess Marlow", "Zz Tess Marlow", "Zz Una Reid"]);
    expect(rows.map((r) => r.id), "one name: the order does not move between two draws of the page").toEqual(["a", "b", "c"]);
    expect(rows.map((r) => r.changeName)).toEqual(["Change Zz Tess Marlow, number 1", "Change Zz Tess Marlow, number 2", "Change Zz Una Reid"]);
    expect(new Set(rows.map((r) => r.changeName)).size, "two presses of one name").toBe(3);
    // The same name in another case, or with an accent, is the same name to the ear.
    const near = fieldRows(input([player("a", "Zz José Reid"), player("b", "zz jose reid")]));
    expect(near.map((r) => r.changeName)).toEqual(["Change Zz José Reid, number 1", "Change zz jose reid, number 2"]);
  });
});

describe("the order of the rows", () => {
  const field = [player("c", "Zz Cara Lowe", { seed: 1 }), player("a", "zz Adam Voss", { seed: 3 }), player("b", "Zz Beth Ames", { seed: 2 })];

  it("by name, whatever the case, and numbered by its place in the list", () => {
    const rows = fieldRows(input(field));
    expect(names(rows)).toEqual(["zz Adam Voss", "Zz Beth Ames", "Zz Cara Lowe"]);
    expect(rows.map((r) => r.place)).toEqual([1, 2, 3]);
  });

  it("THE SEEDED ORDER: where the format seeds, the rows are in seed order and the first column is the seed", () => {
    const rows = fieldRows(input(field, { seeded: true }));
    expect(names(rows)).toEqual(["Zz Cara Lowe", "Zz Beth Ames", "zz Adam Voss"]);
    expect(rows.map((r) => r.place)).toEqual([1, 2, 3]);
    // A late entry nobody has seeded yet comes after the seeds, by name, and is numbered by its place: never "0".
    const late = fieldRows(input([...field, player("z", "Zz Abe Late", { seed: 0 })], { seeded: true }));
    expect(names(late)).toEqual(["Zz Cara Lowe", "Zz Beth Ames", "zz Adam Voss", "Zz Abe Late"]);
    expect(late.map((r) => r.place)).toEqual([1, 2, 3, 4]);
    // CONTROL: the same four unseeded are by name.
    expect(names(fieldRows(input([...field, player("z", "Zz Abe Late", { seed: 0 })])))[0]).toBe("Zz Abe Late");
  });

  it("the waiting list and the entries awaiting approval are in the same list, by name; anybody out of the field comes after it", () => {
    const rows = fieldRows(input([player("w", "Zz Walt Out", { status: "withdrawn" }), player("d", "Zz Dee Queue", { status: "waitlisted" }), player("p", "Zz Pia Asks", { status: "pending" }), player("a", "Zz Abe Inn")]));
    expect(names(rows)).toEqual(["Zz Abe Inn", "Zz Dee Queue", "Zz Pia Asks", "Zz Walt Out"]);
  });

  it("OVER THE LIMIT: every confirmed player is a row, none is hidden and none is singled out: no rule says who is the one over", () => {
    const rows = fieldRows(input(Array.from({ length: 62 }, (_, i) => player(`p${i}`, `Zz Player ${String(i).padStart(2, "0")}`))));
    expect(rows).toHaveLength(62);
    expect(rows.flatMap((r) => r.marks)).toEqual([]);
    expect(fieldCount(62, 62, false)).toBe("62 players");
  });
});

describe("a filter and a search", () => {
  const field = [
    player("a", "Zz Abe Inn"),
    player("d", "Zz Dee Queue", { status: "waitlisted" }),
    player("p", "Zz Pia Asks", { status: "pending", handicapSource: "none", handicap: 0 }),
    player("n", "Zz Nan Owes", { handicapSource: "none", handicap: 0 }),
    player("w", "Zz Walt Out", { status: "withdrawn", handicapSource: "none", handicap: 0 }),
  ];
  const rows = fieldRows(input(field));
  const shown = (filter: Parameters<typeof fieldShown>[1], typed = "") => names(fieldShown(rows, filter, typed));

  it("each of the four figures shows its own rows", () => {
    expect(shown(null)).toEqual(["Zz Abe Inn", "Zz Dee Queue", "Zz Nan Owes", "Zz Pia Asks", "Zz Walt Out"]);
    expect(shown("confirmed")).toEqual(["Zz Abe Inn", "Zz Nan Owes"]);
    expect(shown("waitlisted")).toEqual(["Zz Dee Queue"]);
    expect(shown("pending")).toEqual(["Zz Pia Asks"]);
    expect(shown("no-handicap"), "whoever in the field owes one, confirmed or not; never a player who has withdrawn").toEqual(["Zz Nan Owes", "Zz Pia Asks"]);
  });

  it("a search finds a name by any of its words, in any order and any case, with or without its accents", () => {
    const some = fieldRows(input([player("a", "Zz José Núñez-Reid"), player("b", "Zz Joss Reid"), player("c", "Zz Una Marsh")]));
    const find = (typed: string) => names(fieldShown(some, null, typed));
    expect(find("jose")).toEqual(["Zz José Núñez-Reid"]);
    expect(find("REID jos")).toEqual(["Zz José Núñez-Reid", "Zz Joss Reid"]);
    expect(find("nunez")).toEqual(["Zz José Núñez-Reid"]);
    expect(find("  ")).toHaveLength(3);
    expect(find("reid marsh"), "every word typed must be in the one name").toEqual([]);
  });

  it("a search is inside the filter, never round it", () => {
    expect(shown("confirmed", "zz")).toEqual(["Zz Abe Inn", "Zz Nan Owes"]);
    expect(shown("waitlisted", "abe")).toEqual([]);
    // CONTROL: without the filter the same letters find him.
    expect(shown(null, "abe")).toEqual(["Zz Abe Inn"]);
  });

  it("200 WITH A SEARCH: the named player is the only row, and the count over the list is true", () => {
    const all = fieldRows(input(twoHundred()));
    expect(all).toHaveLength(200);
    expect(all.map((r) => r.place), "numbered 1 to 200, in order").toEqual(Array.from({ length: 200 }, (_, i) => i + 1));
    const found = fieldShown(all, null, "player 137");
    expect(names(found)).toEqual(["Zz Player 137"]);
    expect(found[0].place, "the place is the place in the whole list, not in what the search left").toBe(138);
    expect(fieldCount(found.length, all.length, true)).toBe("Showing 1 of 200");
    expect(fieldCount(200, 200, false)).toBe("200 players");
    expect(fieldCount(1, 1, false)).toBe("1 player");
    expect(fieldCount(200, 200, true), "a search that leaves everybody still says it is one").toBe("Showing 200 of 200");
  });

  it("a search that finds nobody says what was typed, as it was typed", () => {
    expect(nobodyMatches("  Quill ")).toBe("Nobody matches Quill.");
  });

  it("the search box is drawn from thirteen rows up", () => {
    expect(SEARCH_FROM).toBe(13);
  });
});
