import { describe, expect, it } from "vitest";
import { twoAnswers, type CardCell } from "../card-write";
import { memoryFound, memoryKept } from "../club-card";
import type { KeptHole } from "../phone-card";
import { matchCardQuestion } from "../match-card-base";
import { clubSinceWords, keptCopy, leaveChangedSince, notAtTheClub, notPutBackWords, notSavedWords, putBack, readInDoubt, readKeptTyping, sinceTheClear, typedKey, waitsOnTheClub } from "../kept-typing";
import { pendingKey } from "../pending-card";

const n = null;

/** Worked by hand: the player and marker answer for each hole's score (Rule 3.3b), so only a hole BOTH scored is in question. */
describe("twoAnswers: two people scored the same hole", () => {
  it("the two cards differ only there, and neither drops a hole nobody disputes", () => {
    // Read blank. Here: 5 on the 1st, 4 on the 4th. The club since: 6 on the 1st, 3 on the 2nd.
    expect(twoAnswers({ shown: [5, n, n, 4], base: [n, n, n, n], stored: [6, 3, n, n] })).toEqual({ mine: [5, 3, n, 4], theirs: [6, 3, n, 4] });
  });
  it("nothing to ask where both say the same, or only one changed it", () => {
    expect(twoAnswers({ shown: [5, n], base: [n, n], stored: [5, 3] })).toBeNull();
    expect(twoAnswers({ shown: [5, 4], base: [n, 4], stored: [n, 6] })).toBeNull();
  });
  it("a hole the club has blanked since is a change like any other", () => {
    expect(twoAnswers({ shown: [5], base: [4], stored: [n] })).toEqual({ mine: [5], theirs: [n] });
  });
});

/** A Stableford hole also says whether the ball was picked up (Rule 21.1): a 6 holed and a pick-up recorded at 6 are two answers. */
describe("on a card that says picked up beside its figure", () => {
  it("a 6 holed here and a pick-up at the club are asked about, though both are a 6", () => {
    expect(twoAnswers<KeptHole>({ shown: ["H6", "P6"], base: [n, n], stored: ["P6", "P6"] })).toEqual({ mine: ["H6", "P6"], theirs: ["P6", "P6"] });
    expect(notAtTheClub<KeptHole>(["H6"], ["P6"])).toEqual([0]);
  });
  it("a 6 nobody spoke of and a 6 holed are one answer: nothing is asked, waiting or put back", () => {
    expect(twoAnswers<KeptHole>({ shown: ["H6"], base: [n], stored: [6] })).toBeNull();
    expect(notAtTheClub<KeptHole>(["H6"], [6])).toEqual([]);
    expect(putBack<KeptHole>({ cells: ["H6"], read: [n] }, [6], 1)).toBeNull();
  });
  it("a pick-up kept here goes back as one, over the 6 the club holds", () => {
    expect(putBack<KeptHole>({ cells: ["P6", n], read: [n, n] }, ["H6", 4], 2)).toEqual({ cells: ["P6", 4], read: [n, 4], holes: [0] });
  });
  it("who won a hole is compared letter for letter", () => {
    expect(notAtTheClub<"A" | "B" | "H" | null>(["A", "H", "B", n], ["B", n, "B", n])).toEqual([0, 1]);
    expect(putBack<"A" | "B" | "H" | null>({ cells: ["A"], read: [n] }, ["B"], 1)).toEqual({ cells: ["A"], read: [n], holes: [0] });
  });
});

describe("matchCardQuestion: the same, on a match card", () => {
  it("a pick-up over a score typed here is asked; one elsewhere is drawn and kept, whichever is chosen", () => {
    const asked = matchCardQuestion({ shown: [5, n, 4], base: [n, n, n], theirs: ["P", "P", n] })!;
    expect([asked.mine, asked.theirs]).toEqual([[5, "P", 4], ["P", "P", 4]]);
    expect(asked.keep).toEqual({ strokes: [5, "P", 4], read: ["P", "P", n] });
    expect(asked.take).toEqual({ strokes: ["P", "P", 4], read: ["P", "P", n] });
  });
});

/** The typed score is on the card, so the club's is said beside it: the only place this screen shows it. */
describe("clubSinceWords: the club's score under one put back as typed", () => {
  it("names each hole the club has changed since, with what it holds there now, and no other", () => {
    // Typed here: 5 on the 1st over a blank, 4 on the 2nd over a 3, 6 on the 3rd over a blank. The club since: 6 on the 1st, the 3 still, the 3rd picked up.
    const stored: CardCell[] = [6, 3, "P"];
    const back = putBack<CardCell>({ cells: [5, 4, 6], read: [n, 3, n] }, stored, 3)!;
    expect(back.cells).toEqual([5, 4, 6]);
    // A back nine: the course's own numbers.
    expect(clubSinceWords("Ann", back, stored, 10)).toBe("Ann: the club now holds another score than the one typed here (hole 10: 6, hole 12: picked up).");
  });
  it("a score the club has taken away is said as blank; nothing changed since, nothing said", () => {
    expect(clubSinceWords("Ann", putBack<CardCell>({ cells: [5], read: [4] }, [n], 1)!, [n], 1)).toContain("(hole 1: blank)");
    expect(clubSinceWords("Ann", putBack<CardCell>({ cells: [5], read: [4] }, [4], 1)!, [4], 1)).toBe("");
  });
});

describe("what is typed and not at the club", () => {
  it("counts a hole typed, changed or cleared", () => {
    expect(notAtTheClub([5, 4, n, 3], [n, 4, 6, 4])).toEqual([0, 2, 3]);
  });

  it("goes back over the club's card as it is now, and the save names what this device had read only where both changed", () => {
    // Typed over a blank card: 5 on the 1st, 4 on the 2nd. The club since: 6 on the 1st, 3 on the 3rd.
    expect(putBack<CardCell>({ cells: [5, 4, n], read: [n, n, n] }, [6, n, 3], 3)).toEqual({ cells: [5, 4, 3], read: [n, n, 3], holes: [0, 1] });
  });
  it("or, on a match between two players, a hole both changed stays the club's and is the one to say", () => {
    const back = putBack<CardCell>({ cells: [5, 4, n], read: [n, n, n] }, [6, n, 3], 3)!;
    expect(leaveChangedSince(back, [6, n, 3])).toEqual({ cells: [6, 4, 3], read: [6, n, 3], holes: [1], left: [0] });
    // Blanked by the club since is changed too. Nothing changed since: all of it goes back.
    expect(leaveChangedSince({ cells: [6], read: [5], holes: [0] }, [n])).toEqual({ cells: [n], read: [n], holes: [], left: [0] });
    expect(leaveChangedSince({ cells: [6], read: [5], holes: [0] }, [5])).toEqual({ cells: [6], read: [5], holes: [0], left: [] });
  });
  it("is not put back where the club already has it (the save landed, its answer was lost)", () => {
    expect(putBack<CardCell>({ cells: [5, n], read: [n, n] }, [5, 3], 2)).toBeNull();
  });

  it("a hole put back to what the club last said is still waiting where a save with its answer lost carried something else", () => {
    /** The figures sent for each hole and not answered for, in turn. */
    const unheard = (holes: Record<number, CardCell[]>) => memoryFound<CardCell>(Object.entries(holes).map(([hole, values]) => [Number(hole), values]));
    // The club said blank. A 5 on the 2nd was sent, its answer lost, and taken off again: the club may hold the 5.
    expect(readInDoubt<CardCell>([4, n, n], [4, n, n], unheard({ 1: [5] }))).toEqual([4, 5, n]);
    // Two lost: 5, then 6. Nothing lost, or lost with this very score in it: the club's own word.
    expect(readInDoubt<CardCell>([n], [n], unheard({ 0: [5, 6] }))).toEqual([6]);
    expect(readInDoubt<CardCell>([n], [n], unheard({ 0: [5, n] }))).toEqual([5]);
    expect(readInDoubt<CardCell>([4, 3], [4, 3], unheard({ 0: [4], 1: [3] }))).toEqual([4, 3]);
    expect(readInDoubt<CardCell>([4, 3], [4, 3], unheard({}))).toEqual([4, 3]);
    // A hole already different from the club's word is waiting whatever was sent, read as the club said it.
    expect(readInDoubt<CardCell>([6], [4], unheard({ 0: [5] }))).toEqual([4]);
  });

  /** QA's ruling of 20 Dec 2026, item 4. Worked by hand: what a person would say of the hole when the page is opened again. */
  it("the copy brings back every score sent and not heard of, and one that says nothing of them is an older page's", () => {
    const kept = readKeptTyping('{"cells":[4],"read":[4],"unheard":[[0,[5,6]]]}');
    expect(memoryKept<CardCell>(kept!.unheard!)).toEqual([[0, [5, 6]]]);
    expect(readKeptTyping('{"cells":[4],"read":[4],"unheard":[]}')!.unheard!.size, "nothing had been sent").toBe(0);
    expect(readKeptTyping('{"cells":[4],"read":[4]}')!.unheard).toBeUndefined();
  });
  it.each<{ what: string; cells: CardCell[]; unheard: CardCell[]; stored: CardCell[]; back: ReturnType<typeof putBack<CardCell>> }>([
    { what: "put back to the 4 after a 5 unheard, and the 5 landed", cells: [4], unheard: [5], stored: [5], back: { cells: [4], read: [4], holes: [0] } },
    { what: "the same, and the 5 has not landed: no hole is put back, and the card still waits", cells: [4], unheard: [5], stored: [4], back: { cells: [4], read: [4], holes: [] } },
    { what: "put back to the 4 with nothing ever sent, and the club still has it: nothing to put back", cells: [4], unheard: [], stored: [4], back: null },
    { what: "put back to the 4 with nothing ever sent, and somebody else scored a 7: theirs", cells: [4], unheard: [], stored: [7], back: null },
    { what: "a 5 sent and unheard, and it landed: nothing to put back", cells: [5], unheard: [5], stored: [5], back: null },
    { what: "a 5 typed and never sent", cells: [5], unheard: [], stored: [4], back: { cells: [5], read: [4], holes: [0] } },
  ])("$what", ({ cells, unheard, stored, back }) => {
    expect(putBack<CardCell>({ cells, read: [4], unheard: memoryFound<CardCell>(unheard.length > 0 ? [[0, unheard]] : []) }, stored, 1)).toEqual(back);
  });

  it("lives apart from the copy a phone sends by itself, and a damaged one is nothing kept", () => {
    expect(typedKey("r", "ann")).not.toBe(pendingKey("r", "ann"));
    expect(readKeptTyping(null)).toBeNull();
    expect(readKeptTyping("{oops")).toBeNull();
    expect(readKeptTyping("[4,4]")).toBeNull();
    expect(readKeptTyping('{"cells":[4],"read":[null]}')).toEqual({ cells: [4], read: [n] });
    expect(readKeptTyping('{"cells":[4],"read":[null],"off":[0,"x"]}')).toEqual({ cells: [4], read: [n], off: [0] });
    expect(readKeptTyping('{"cells":[4],"read":[null],"unheard":"x","off":[]}')).toEqual({ cells: [4], read: [n] });
    expect(readKeptTyping('{"cells":[4],"read":[null],"from":{"p":"zzannspage1","seen":3,"n":[2]}}'), "the order of its presses, as it was found").toEqual({ cells: [4], read: [n], from: { p: "zzannspage1", seen: 3, n: [2] } });
  });

  /**
   * The club had 4, 6, 4. Clear was pressed and no answer came: it holds that, or nothing. Every score below was chosen apart, so
   * the one that is there says where it came from.
   */
  describe("a Clear with no answer", () => {
    const OLD = [4, 6, 4, n];
    const NONE = [n, n, n, n];
    const ALL = [0, 1, 2, 3];
    /** The Clear was sent and not heard of, so each hole may be blank at the club. */
    const BLANKED = memoryFound<CardCell>(ALL.map((hole) => [hole, [n]]));
    const onScreen = (now: CardCell[], off: number[]) => ({ now, read: OLD, unheard: BLANKED, off });
    const kept = (now: CardCell[], off: number[]) => keptCopy<CardCell>(onScreen(now, off));

    it("what it was to take off is not kept, and a score typed after it is, with what the club may hold there", () => {
      expect(kept(OLD, ALL)).toBeNull();
      expect(waitsOnTheClub<CardCell>(onScreen(OLD, ALL)), "though it waits on the screen: in doubt, every hole reads as blank").toEqual([0, 1, 2]);
      // 7 on the 4th. Then 6 on the 2nd, the same score again: the club last said 6 there, and may hold a blank.
      expect(kept([4, 6, 4, 7], [0, 1, 2])).toEqual({ cells: [4, 6, 4, 7], read: OLD, unheard: BLANKED, off: [0, 1, 2] });
      expect(kept(OLD, [0, 2, 3])).toEqual({ cells: OLD, read: OLD, unheard: BLANKED, off: [0, 2, 3] });
      expect(keptCopy<CardCell>({ now: [5], read: [n], unheard: null }), "CONTROL: with no Clear, the two cards and nothing else").toEqual({ cells: [5], read: [n] });
      expect(keptCopy<CardCell>({ now: [5], read: [5], unheard: null })).toBeNull();
    });

    it.each([
      { club: "cleared, and nobody since", stored: NONE, cells: [n, n, n, 7], left: [] as number[] },
      { club: "never cleared", stored: OLD, cells: [4, 6, 4, 7], left: [] },
      { club: "cleared, and a 9 on the 1st since", stored: [9, n, n, n], cells: [9, n, n, 7], left: [] },
      { club: "cleared, and an 8 on the 4th since", stored: [n, n, n, 8], cells: [n, n, n, 8], left: [3] },
    ])("opened again, the club $club: only the 7 typed after it is put back", ({ stored, cells, left }) => {
      const since = sinceTheClear(kept([4, 6, 4, 7], [0, 1, 2])!, stored, 4);
      expect(since.asked).toEqual([]);
      const back = leaveChangedSince(putBack(since, stored, 4)!, stored);
      expect(back.cells).toEqual(cells);
      expect(back.read, "and the next save names the club's card").toEqual(stored);
      expect(back.left).toEqual(left);
    });

    it("a score the club was never known to have, typed before the Clear, is the one to say, unless the club has it", () => {
      const copy = kept([4, 6, 4, 5], ALL)!;
      // Nothing of these holes goes from here again, so nothing is left in doubt.
      expect(sinceTheClear(copy, NONE, 4)).toEqual({ cells: NONE, read: NONE, unheard: new Map(), asked: [3] });
      expect(sinceTheClear(copy, [4, 6, 4, 5], 4)).toEqual({ cells: [4, 6, 4, 5], read: [4, 6, 4, 5], unheard: new Map(), asked: [] });
    });

    it("what a save of this device left with no answer is nobody else's change", () => {
      // 6 sent and lost, 7 typed over it.
      const unheard = memoryFound<CardCell>([[0, [6]]]);
      const copy = { cells: [7], read: [n], unheard };
      expect(sinceTheClear<CardCell>(copy, [6], 1)).toEqual({ cells: [7], read: [6], unheard, asked: [] });
      expect(sinceTheClear<CardCell>(copy, [5], 1), "CONTROL: a 5 is").toEqual({ cells: [7], read: [n], unheard, asked: [] });
    });

    it("is said: these come off, and are not kept", () => {
      const said = (cleared: [number, number], onDevice = true) =>
        notSavedWords([{ name: "Ann", holes: 3, cleared: cleared[0] }, { name: "Ben", holes: 2, cleared: cleared[1] }], onDevice, "");
      const who = "Not saved yet: Ann (3 holes), Ben (2 holes).";
      expect(said([3, 2])).toBe(`${who} These were being cleared. Reload to see what is saved. `);
      expect(said([3, 2], false)).toBe(said([3, 2]));
      expect(said([2, 2])).toBe(`${who} Kept on this device only, except what Clear was to take off. `);
      expect(said([2, 2], false)).toBe(`${who} This browser cannot keep them, so do not close this page first. `);
      expect(said([0, 0])).toBe(`${who} Kept on this device only. `);
    });
  });

  it("is said plainly: whose, how many, where, and what to press", () => {
    expect(notSavedWords([{ name: "Ann", holes: 1 }, { name: "Ben", holes: 2 }, { name: "Cy", holes: 0 }], true, "Press Save.")).toBe(
      "Not saved yet: Ann (1 hole), Ben (2 holes). Kept on this device only. Press Save.",
    );
    expect(notSavedWords([{ name: "Ann v Ben", holes: 3, what: "the final result" }], true, "Press Save."), "a result is not a number of holes").toBe(
      "Not saved yet: Ann v Ben (the final result). Kept on this device only. Press Save.",
    );
    expect(notSavedWords([{ name: "Ann", holes: 1 }], false, "")).toMatch(/cannot keep them, so do not close this page first/);
    expect(notSavedWords([{ name: "Ann", holes: 0 }], true, "Press Save.")).toBe("");
    // The 10th and the 12th on a back nine, by the course's own numbers.
    expect(notPutBackWords("Ann", [0, 2], [5, n, "P"], 10, "The card is final.")).toBe(
      "Ann: this device had scores not saved (hole 10: 5, hole 12: picked up). The card is final.",
    );
  });
});
