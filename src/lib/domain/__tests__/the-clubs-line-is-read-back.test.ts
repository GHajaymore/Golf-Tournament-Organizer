import { describe, expect, it } from "vitest";
import * as cardWrite from "../card-write";
import { holesOfACopy, scoresNotTakenWords, sentOnTheLine, toDoAbout, withTheNewSend, type CardCell, type HoleNotTaken, type NotTakenWhy } from "../card-write";

/**
 * THE CLUB'S LINE IS READ BACK BY THE NEXT SEND (24 Dec 2026). A line of scores a phone sent, for a player it keeps no card for now, holds
 * the only copy of them once the phone has been answered. Another send of the same phone ADDS to it, so it is first read back off its own
 * words: a figure the reading misses is a score the club loses. A person may be called anything, the line's own words included, so it is read by
 * the name it was written with, which stands on the line's row. The sentences are the golf ruling's and are held whole in
 * `scores-for-a-player-no-longer-in-the-group-in-words.test.ts`; here is that what one half writes the other half reads.
 */
const WHYS: NotTakenWhy[] = [
  { is: "another group", group: "Group 2" },
  // A club names its own groups, and may use the very words of another reason.
  { is: "another group", group: "The withdrawn, hole 9: 4" },
  { is: "no group" },
  { is: "withdrawn" },
  { is: "disqualified" },
  { is: "approved" },
  { is: "sender gone", how: "withdrawn" },
  { is: "sender gone", how: "disqualified" },
];
const HELD: [string, HoleNotTaken[], [number, CardCell[]][]][] = [
  ["one hole", [{ hole: 7, sent: 5, card: null }], [[7, [5]]]],
  ["one hole, sent twice", [{ hole: 7, sent: [5, 6], card: 4 }], [[7, [5, 6]]]],
  ["a score, a pick-up and a clear", [{ hole: 1, sent: 12, card: 4 }, { hole: 2, sent: "P", card: null }, { hole: 18, sent: null, card: "P" }], [[1, [12]], [2, ["P"]], [18, [null]]]],
  ["three sends of one hole beside one of another", [{ hole: 10, sent: ["P", null, 4], card: 3 }, { hole: 11, sent: 3, card: null }], [[10, ["P", null, 4]], [11, [3]]]],
];
const NAMES: [string, string][] = [
  ["zz-Ann", "zz-Bea"],
  ["zz-Ann O'Neil Jr.", "zz-Bea, the 2nd"],
  ["zz-Hole 3", "zz-Bea: 4"],
  // Names that hold the line's own words.
  ["zz-Ann, hole 2: 5", "zz-Bea, hole 9: 4"],
  ["zz-Ann's phone sent scores for zz-Cat", "zz-Bea is withdrawn."],
  ["zz-Ann is disqualified", "zz-Bea's card is approved."],
  ["zz-Ann's scores, hole 1: 3. It was not saved: zz-Ann", "zz-Bea, hole 1: 4. They were not saved: zz-Bea is withdrawn. zz-Bea's card has hole 1: 4."],
];
/** Every pair of them, on somebody else's phone and on the player's own. */
const LINES = NAMES.flatMap(([sender, player]) => [{ sender, player, own: false }, { sender, player: sender, own: true }, { sender: player, player, own: true }]);
/** Whether the line says its scores may be from before a Clear of the card (golf ruling, 25 Dec 2026), as the next send asks it. */
const saysIt = (line: string, sender: string): boolean => {
  const ask = (cardWrite as unknown as { saysBeforeTheClear?: (line: string, sender: string) => boolean }).saysBeforeTheClear;
  if (!ask) throw new Error("not built yet: saysBeforeTheClear in domain/card-write.ts");
  return ask(line, sender);
};

describe("what the line says is what is read back", () => {
  for (const [what, holes, held] of HELD) {
    it(`${what}, for every reason and any name`, () => {
      for (const why of WHYS) {
        for (const { sender, player, own } of LINES) {
          const { club } = scoresNotTakenWords({ sender, player, own, why, holes });
          expect([...sentOnTheLine(club, sender)], club).toEqual(held);
          // And with the sentence about a Clear in it, which no figure may be lost behind.
          const cleared = scoresNotTakenWords({ sender, player, own, why, holes, beforeAClear: true }).club;
          expect(cleared, "CONTROL: the two lines differ").not.toBe(club);
          expect([...sentOnTheLine(cleared, sender)], cleared).toEqual(held);
        }
      }
    });
  }

  it("and what is to be done about it is what was said when it was written, for every reason and any name", () => {
    for (const why of WHYS) {
      for (const [, holes] of HELD) {
        for (const { sender, player, own } of LINES) {
          // A line stored before there was a sentence about a Clear, and one with it.
          for (const beforeAClear of [false, true]) {
            const { club, tail } = scoresNotTakenWords({ sender, player, own, why, holes, beforeAClear });
            // Nobody opens the card of a player who left; it is there to be entered, or reopened, for every other reason.
            expect(toDoAbout(club, sender, player), club).toEqual({ tail, opens: why.is !== "withdrawn" && why.is !== "disqualified" });
          }
        }
      }
    }
  });

  it("whether it says that its scores may be from before a Clear, for the next send to keep, for every reason and any name", () => {
    for (const why of WHYS) {
      for (const [, holes] of HELD) {
        for (const { sender, player, own } of LINES) {
          for (const beforeAClear of [false, true]) {
            const { club } = scoresNotTakenWords({ sender, player, own, why, holes, beforeAClear });
            expect(saysIt(club, sender), club).toBe(beforeAClear);
          }
        }
      }
    }
    expect(saysIt("zz-Ann's score was corrected, hole 1: 5 to 6.", "zz-Ann"), "a line that is not one of these").toBe(false);
  });

  it("withdrawn, and the card cleared as well: nothing to do, and never to enter them", () => {
    const line = "zz-Ann's phone sent scores for zz-Bea, hole 1: 6, hole 2: 7. They were not saved: zz-Bea is withdrawn. They may be from before the club cleared zz-Bea's card. zz-Bea's card has hole 1: blank, hole 2: blank.";
    expect(toDoAbout(line, "zz-Ann", "zz-Bea")).toEqual({ tail: "Nothing to do unless zz-Bea is put back.", opens: false });
    expect([...sentOnTheLine(line, "zz-Ann")]).toEqual([[1, [6]], [2, [7]]]);
  });

  it("a player whose name was corrected since: the same thing is to be done, about the name they have now", () => {
    const holes = [{ hole: 7, sent: 5, card: null }];
    const said = (why: NotTakenWhy) => toDoAbout(scoresNotTakenWords({ sender: "zz-Ann", player: "zz-Bea", why, holes }).club, "zz-Ann", "zz-Beatrice");
    expect(said({ is: "withdrawn" })).toEqual({ tail: "Nothing to do unless zz-Beatrice is put back.", opens: false });
    expect(said({ is: "approved" })).toEqual({ tail: "If the card is wrong, reopen it and enter it.", opens: true });
    expect(said({ is: "no group" })).toEqual({ tail: "If zz-Beatrice played that hole, enter it on zz-Beatrice's card.", opens: true });
    const cleared = (why: NotTakenWhy) => toDoAbout(scoresNotTakenWords({ sender: "zz-Ann", player: "zz-Bea", why, holes, beforeAClear: true }).club, "zz-Ann", "zz-Beatrice");
    expect(cleared({ is: "withdrawn" })).toEqual({ tail: "Nothing to do unless zz-Beatrice is put back.", opens: false });
    expect(cleared({ is: "no group" })).toEqual({ tail: "Enter it on zz-Beatrice's card only if it belongs to the round being played now.", opens: true });
  });

  it("a line above it says its scores may be from before a Clear: what is said under both does not ask for them all to be entered", () => {
    const { club } = scoresNotTakenWords({ sender: "zz-Ann", player: "zz-Bea", why: { is: "no group" }, holes: [{ hole: 7, sent: 5, card: null }] });
    expect(toDoAbout(club, "zz-Ann", "zz-Bea", true)).toEqual({ tail: "Enter it on zz-Bea's card only if it belongs to the round being played now.", opens: true });
  });

  it("CONTROL: a line that is not one of these holds nothing", () => {
    for (const other of ["", "zz-Ann's score was corrected, hole 1: 5 to 6.", "Read the scores a phone sent for a player it no longer keeps score for", scoresNotTakenWords({ sender: "zz-Cat", player: "zz-Bea", why: { is: "no group" }, holes: [{ hole: 7, sent: 5, card: null }] }).club]) expect(sentOnTheLine(other, "zz-Ann").size, other).toBe(0);
  });
});

describe("another send added to it", () => {
  const add = (had: [number, CardCell[]][], ...sent: [number, CardCell][]) => [...withTheNewSend(new Map(had), sent.map(([hole, cell]) => ({ hole, cell })))];

  it("nothing sent before goes: a hole not sent again stays, and a second score stands after the first", () => {
    expect(add([[1, [6]], [2, [7]]], [2, 5], [3, 4])).toEqual([[1, [6]], [2, [7, 5]], [3, [4]]]);
  });

  it("the same figure again is not said twice, and the last one pressed stands last", () => {
    expect(add([[1, [6]]], [1, 6])).toEqual([[1, [6]]]);
    expect(add([[1, [6, 5]]], [1, 6])).toEqual([[1, [5, 6]]]);
    expect(add([[1, [6]]], [1, null], [1, "P"])).toEqual([[1, [6, null, "P"]]]);
  });

  it("the holes stand in the card's order, whichever was sent first", () => {
    expect(add([[11, [4]]], [2, 5]).map(([hole]) => hole)).toEqual([2, 11]);
  });

  it("what it was handed is left as it was", () => {
    const had = new Map<number, CardCell[]>([[1, [6]]]);
    withTheNewSend(had, [{ hole: 1, cell: 5 }]);
    expect([...had]).toEqual([[1, [6]]]);
  });
});

describe("which holes a copy holds", () => {
  const read = [4, null, 3, null];

  it("with the order of its presses: the holes pressed, a cleared one too, and no other", () => {
    expect(holesOfACopy({ cells: [4, 5, null, 6], read, pressed: [null, 1, 3, null] })).toEqual([{ index: 1, cell: 5 }, { index: 2, cell: null }]);
  });

  it("without it: a score that is not just the one the page had read, and never a blank", () => {
    expect(holesOfACopy({ cells: [4, 5, null, 6], read, pressed: null })).toEqual([{ index: 1, cell: 5 }, { index: 3, cell: 6 }]);
  });

  it("a hole pressed back to what the page had read is still a press", () => {
    expect(holesOfACopy({ cells: [4], read: [4], pressed: [2] })).toEqual([{ index: 0, cell: 4 }]);
  });
});
