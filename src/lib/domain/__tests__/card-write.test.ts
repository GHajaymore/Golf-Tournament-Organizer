import { describe, it, expect } from "vitest";
import { writeWhatChanged, cardConflictWords, adoptStored, takeInStored, takenInWords } from "../card-write";
import { figuresOf } from "../phone-card";

const N = null;

describe("writeWhatChanged: only what this screen changed, only if the stored hole is the one it read", () => {
  it("keeps a hole the screen did not touch, and writes the one it did", () => {
    const r = writeWhatChanged({ read: [4, 4, N, N], sent: [4, 4, N, 6], stored: [4, 4, 5, N] });
    expect(r).toEqual({ ok: true, card: [4, 4, 5, 6], wrote: [3] });
  });

  it("refuses a hole both changed, naming it with both values", () => {
    const r = writeWhatChanged({ read: [4, 4], sent: [4, 7], stored: [4, 5] });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.conflicts).toEqual([{ index: 1, read: 4, theirs: 5, mine: 7 }]);
    expect(cardConflictWords(r.conflicts)).toContain("hole 2 is now 5, you have 7");
    expect(cardConflictWords(r.conflicts, 10)).toContain("hole 11 is now 5");
  });

  it("is not a conflict when the stored hole already says what the screen sends", () => {
    expect(writeWhatChanged({ read: [4, 4], sent: [4, 5], stored: [4, 5] })).toEqual({ ok: true, card: [4, 5], wrote: [] });
  });

  it("clearing a hole is a change like any other", () => {
    expect(writeWhatChanged({ read: [4, 5], sent: [4, N], stored: [4, 5] })).toEqual({ ok: true, card: [4, N], wrote: [1] });
    expect(writeWhatChanged({ read: [4, 5], sent: [4, N], stored: [4, 6] }).ok).toBe(false);
  });

  it("a card that was blank when read and has since been written is a conflict on the hole both set", () => {
    expect(writeWhatChanged({ read: [N, N], sent: [4, N], stored: [5, N] }).ok).toBe(false);
  });

  it("cards of different lengths are compared hole by hole, a short one reading as blanks", () => {
    expect(writeWhatChanged({ read: [4], sent: [4, N, 6], stored: [4, 5] })).toEqual({ ok: true, card: [4, 5, 6], wrote: [2] });
  });
});

describe("adoptStored: what the screen holds after the server answered", () => {
  it("takes the server's holes where the person has typed nothing since, and keeps what they typed since", () => {
    // sent [4,4,N]; the server holds [4,5,6]; the person has since typed hole 3 = 3
    expect(adoptStored([4, 4, 3], [4, 4, N], [4, 5, 6])).toEqual([4, 5, 3]);
    expect(adoptStored([4, 4, N], [4, 4, N], [4, 5, 6])).toEqual([4, 5, 6]);
  });
});

describe("takeInStored: how a phone takes in what the club holds", () => {
  it("every way one hole can stand: the club's change is never lost, the phone's alone is kept, and nothing moves unsaid", () => {
    const figures = [N, 4, 5, 6];
    let tried = 0;
    for (const base of figures) for (const mine of figures) for (const club of figures) {
      tried += 1;
      const at = JSON.stringify({ base, mine, club });
      const { card, changed, both } = takeInStored({ shown: [mine], base: [base], stored: [club] });
      const clubChanged = club !== base;
      const phoneChanged = mine !== base;
      // What somebody at the club has changed is what the card says, whatever this phone did.
      if (clubChanged) expect(card, at).toEqual([club]);
      // What only this phone changed is kept, to be sent.
      else expect(card, at).toEqual([mine]);
      expect(both, at).toEqual(clubChanged && phoneChanged && mine !== club ? [0] : []);
      expect(changed, at).toEqual(card[0] === mine ? [] : [{ index: 0, now: card[0], had: mine, both: both.length > 0 }]);
      // The point of it: the card sent next, with the club's as what was read, is never refused and never undoes the club's.
      const next = writeWhatChanged({ read: [club], sent: figuresOf(card), stored: [club] });
      expect(next.ok && (clubChanged ? next.card[0] === club : next.card[0] === mine), at).toBe(true);
    }
    expect(tried).toBe(64);
  });

  it("each hole by itself, in cards of different lengths", () => {
    expect(takeInStored({ shown: [4, 4, 5, 7], base: [4, 4], stored: [4, 6, N, 5] })).toEqual({
      card: [4, 6, 5, 5],
      changed: [{ index: 1, now: 6, had: 4, both: false }, { index: 3, now: 5, had: 7, both: true }],
      both: [3],
    });
  });

  it("says each hole by its own number, its figure now, and the one this phone had where both changed it", () => {
    const { changed } = takeInStored({ shown: [4, 5, 4], base: [4, N, 4], stored: [6, 7, N] });
    expect(takenInWords("Ben’s", changed, 10)).toBe("Ben’s card was changed at the club or on another phone. Hole 10 is now 6; hole 11 is now 7, you had 5; hole 12 is now blank. Check it.");
    expect(takenInWords("Ben’s", [])).toBe("");
    // A score this phone sent itself is nobody else's change, and is said apart from one that is.
    const ours = changed.map((c, i) => ({ ...c, both: false, ours: i === 0 }));
    expect(takenInWords("Your", ours.slice(0, 1), 10)).toBe("Your card now has what this phone sent before the page was loaded again. Hole 10 is now 6. Check it.");
    expect(takenInWords("Your", ours, 10)).toBe(
      "Your card now has what this phone sent before the page was loaded again. Hole 10 is now 6. Your card was changed at the club or on another phone. Hole 11 is now 7; hole 12 is now blank. Check it.",
    );
  });
});
