import { describe, it, expect } from "vitest";
import { writeWhatChanged, cardConflictWords, adoptStored } from "../card-write";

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
