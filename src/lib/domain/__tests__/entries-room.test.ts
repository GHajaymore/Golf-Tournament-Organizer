import { describe, expect, it } from "vitest";
import { answeredWords, confirmedFigure, entriesFigures, removeButton, removeQuestion, removedSaid } from "../entries-room";
import { fieldRows, placedAt, type FieldPlayer } from "../field-rows";
import { GUEST_WORDS, guestFigure } from "../guest-entry";

/** WHAT THE ENTRIES ROOM SAYS ABOUT THE WHOLE FIELD (page 80). Counted by hand; every name is invented. */
const player = (id: string, over: Partial<FieldPlayer> = {}): FieldPlayer => ({ id, name: `Zz ${id}`, status: "confirmed", handicap: 12, handicapType: "18", handicapSource: "manual", seed: 0, teeId: null, ...over });
const rowsOf = (players: FieldPlayer[]) => fieldRows({ players, tees: [], defaultTeeName: "", seeded: false, showTees: false, showFlight: false });

describe("the four figures", () => {
  it("Confirmed says the places: of a limit, without one, and over it", () => {
    expect([confirmedFigure(38, 60), confirmedFigure(38, 0), confirmedFigure(62, 60), confirmedFigure(60, 60), confirmedFigure(0, 60)]).toEqual(["38 of 60", "38 · unlimited field", "62 of 60 · 2 over", "60 of 60", "0 of 60"]);
  });

  it("each counts its own rows, and 'No handicap' is whoever owes one, a scratch golfer not among them", () => {
    const rows = rowsOf([player("a"), player("b", { handicapSource: "none", handicap: 0 }), player("c", { handicap: 0 }), player("d", { status: "waitlisted" }), player("e", { status: "pending" }), player("f", { status: "pending" })]);
    expect(entriesFigures(rows, 60).map((f) => [f.filter, f.figure, f.count])).toEqual([
      ["confirmed", "3 of 60", 3],
      ["waitlisted", "1", 1],
      ["pending", "2", 2],
      ["no-handicap", "1", 1],
    ]);
  });
});

describe("a row that was answered", () => {
  it("says where an accepted entry landed, by the club's own answer", () => {
    expect([answeredWords("accepted", "confirmed"), answeredWords("accepted", "waitlisted"), answeredWords("accepted", "pending"), answeredWords("declined", "pending"), answeredWords("withdrawn", "confirmed"), answeredWords("removed", "confirmed")]).toEqual([
      "Accepted, in the field",
      "Accepted, on the waitlist",
      "Accepted",
      "Declined",
      "Withdrawn",
      "Removed",
    ]);
  });

  it("the row keeps its number, and the press of one of two players of one name keeps the number it was told apart by", () => {
    const [, second] = rowsOf([player("a", { name: "Zz Ann Two" }), player("b", { name: "Zz Ann Two" })]);
    expect(second.changeName).toMatch(/, number 2$/);
    expect(placedAt(second, 5)).toMatchObject({ place: 5, changeName: second.changeName.replace("2", "5") });
    expect(placedAt(second, 2), "a row already in its place is the same row").toBe(second);
  });
});

describe("several removed together", () => {
  const ask = (over: Partial<Parameters<typeof removeQuestion>[0]>) => removeQuestion({ names: ["Zz Ann", "Zz Bo"], freeing: 2, confirmed: 60, waiting: 5, capacity: 60, ...over });
  it("says who moves in before the press: as many as places come free, no more than wait, and nobody while the field is still over", () => {
    expect(ask({})).toContain("Remove 2 players? 2 places will be free, so the first 2 on the waiting list move in and are emailed.");
    expect(ask({ waiting: 1 }), "two places come free though one person waits").toContain("2 places will be free, so the first on the waiting list moves in and is emailed.");
    expect(ask({ confirmed: 62 }), "62 less 2 is a full field").toContain("Remove 2 players from this tournament?");
    expect(ask({ confirmed: 61 }), "61 less 2 leaves one place").toContain("1 place will be free");
    expect(ask({ names: ["Zz Ann"], freeing: 0 })).toContain("Remove Zz Ann from this tournament?");
    expect(ask({})).toContain("Anyone who has already played is withdrawn instead, so their results stay.");
  });

  it("the press counts who is ticked, and the answer says all that was done", () => {
    expect([removeButton(0), removeButton(1), removeButton(3)]).toEqual(["Remove players", "Remove 1 player", "Remove 3 players"]);
    expect(removedSaid({ deleted: 1, withdrawn: 1, movedIn: ["Zz Cy"] })).toBe("2 removed. Moved in from the waiting list: Zz Cy. 1 player has played, so that entry was withdrawn rather than deleted — their results are kept.");
  });
});

describe("the committee's figure for a guest who waits", () => {
  it("a net event wants a figure that reads as a handicap; a plus is a plus; a gross event wants none", () => {
    expect(guestFigure("", "18", true)).toMatchObject({ value: null, ready: false, hint: GUEST_WORDS.figureNeeded("18") });
    expect(guestFigure("18", "18", true)).toMatchObject({ value: 18, ready: true, hint: GUEST_WORDS.theyGave("18") });
    expect(guestFigure("+2.4", "", true)).toMatchObject({ value: -2.4, ready: true });
    expect(guestFigure("abc", "18", true)).toMatchObject({ value: null, ready: false });
    expect(guestFigure("", "", false)).toMatchObject({ value: null, ready: true, hint: GUEST_WORDS.grossOnly });
  });
});
