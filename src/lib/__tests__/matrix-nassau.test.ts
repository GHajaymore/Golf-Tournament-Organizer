import { describe, it, expect } from "vitest";
import { playNassau, nassauIsDecided } from "../domain/nassau";
import type { HoleResult } from "../domain/types";

/**
 * THE NASSAU ENGINE: THREE SEPARATE MATCHES ON ONE CARD (foundation row M).
 *
 * Judged on the Rules of Golf (2023) and the Golf Pro's ruling of 6 Dec 2026, never on the engine's own output:
 *
 *   Rule 3.2a(3)  a match is won when a side leads by MORE holes than remain in THAT match's stipulated round.
 *   Rule 3.2a(4)  a match level after its last hole is extended unless the Terms let it end level; a nine cannot be
 *                 extended (hole 10 belongs to the next match), so a nine level after its ninth hole is HALVED.
 *   Definition    "stipulated round": a Nassau's Terms set three: holes 1-9, holes 10-18 and holes 1-18.
 *   Nothing in the Rules lets one match's result end another, so the eighteen's closeout never ends the back nine.
 *
 * Every card below is written "holes 1-9 | holes 10-18", A and B for the side that wins the hole, H halved, . for a hole
 * not played. The independent route is `byHand` at the foot of the file: a running lead and holes-to-play count, written
 * from Rule 3.2a(3) and sharing no code with `resolveMatch`.
 */

const card = (front: string, back = ""): HoleResult[] =>
  Array.from({ length: 18 }, (_, i) => {
    const c = (i < 9 ? front[i] : back[i - 9]) ?? ".";
    return c === "A" || c === "B" || c === "H" ? c : null;
  });

/** Rule 3.2a(3) by hand: is this stipulated round over, who won it, and how many holes were still to play. */
function byHand(seg: HoleResult[]): { over: boolean; winner: "A" | "B" | "H" | null; toPlay: number } {
  let a = 0;
  let b = 0;
  for (let i = 0; i < seg.length; i += 1) {
    const h = seg[i];
    if (h === null) return { over: false, winner: null, toPlay: seg.length - i };
    if (h === "A") a += 1;
    if (h === "B") b += 1;
    const toPlay = seg.length - (i + 1);
    if (Math.abs(a - b) > toPlay) return { over: true, winner: a > b ? "A" : "B", toPlay };
  }
  return { over: true, winner: a > b ? "A" : a < b ? "B" : "H", toPlay: 0 };
}

const seg = (n: ReturnType<typeof playNassau>, key: "front" | "back" | "overall") => n.segments.find((s) => s.key === key)!;

describe("a Nassau is three matches, each its own stipulated round", () => {
  it("eighteen holes are three matches: front 1-9, back 10-18, overall 1-18", () => {
    const n = playNassau(card("AAAAAAAAA", "BBBBBBBBB"));
    expect(n.segments.map((s) => s.key)).toEqual(["front", "back", "overall"]);
    // Front: A wins all nine, 9 UP. Back: B wins all nine, 9 UP. Overall: 9 - 9, all eighteen played, halved.
    expect(seg(n, "front").result?.winner).toBe("A");
    expect(seg(n, "back").result?.winner).toBe("B");
    expect(seg(n, "overall").result?.winner).toBe("H");
  });

  it("a nine-hole week is ONE match, not the same nine under two names", () => {
    const n = playNassau(card("AAAAAAAAA").slice(0, 9));
    expect(n.segments.map((s) => s.key)).toEqual(["overall"]);
  });

  it("the back nine does not depend on the front, and the front does not depend on the back", () => {
    // Front A 2 up (holes 1, 2), the rest halved; back B 3 up. Change the front to B's: the back nine is the same match.
    const a = playNassau(card("AAHHHHHHH", "BBBHHHHHH"));
    const b = playNassau(card("BBBBBHHHH", "BBBHHHHHH"));
    expect(seg(a, "back").result).toEqual(seg(b, "back").result);
    const c = playNassau(card("AAHHHHHHH", "AAAAAAAAA"));
    expect(seg(a, "front").result).toEqual(seg(c, "front").result);
  });
});

describe("a nine level after its ninth hole is halved; an unplayed nine is pending", () => {
  it("all nine played and level: complete and halved (Rule 3.2a(4) with the Terms), not extended", () => {
    // Front: A wins 1, B wins 2, seven halved: A 1 - B 1, nothing to play. Halved.
    const f = seg(playNassau(card("ABHHHHHHH")), "front").result!;
    expect(f.complete).toBe(true);
    expect(f.winner).toBe("H");
    expect(f.resultText).toBe("AS");
  });

  it("the back nine untouched is no result at all: not halved, not conceded (Rule 3.2b)", () => {
    const n = playNassau(card("AAAAAHHHH"));
    expect(seg(n, "back").result).toBeNull();
    expect(seg(n, "back").played).toBe(0);
    // The front is over (5 up, nine played) and so is nothing else: the eighteen has 9 to play, 5 up is not enough.
    expect(nassauIsDecided(card("AAAAAHHHH"))).toBe(false);
  });

  it("an untouched card is not decided", () => {
    expect(nassauIsDecided(card(""))).toBe(false);
  });
});

describe("the eighteen's closeout ends the eighteen only (Golf Pro, 6 Dec)", () => {
  // Worked by hand, Example 1: holes 1-17 played, `AAAHHHHHH | BHHHHHHH`, hole 18 not played.
  //   Front: A 3 - B 0, nine played: A 3 UP.
  //   Eighteen: after 17, A 3 - B 1 = 2 up, 1 to play: 2 > 1, closed out 2&1 for A.
  //   Back: B won hole 10, holes 11-17 halved: B 1 up with hole 18 to play: NOT over.
  const seventeen = card("AAAHHHHHH", "BHHHHHHH");

  it("after 17: front and eighteen are over, the back nine is not, so the Nassau is not decided", () => {
    const n = playNassau(seventeen);
    expect(seg(n, "front").result?.complete).toBe(true);
    expect(seg(n, "overall").result?.complete).toBe(true);
    expect(seg(n, "overall").result?.resultText).toBe("2&1");
    expect(seg(n, "back").result?.complete).toBe(false);
    expect(n.decided).toBe(2);
    expect(nassauIsDecided(seventeen)).toBe(false);
  });

  it.each([
    // hole 18 -> back nine: A: level 1-1, halved. B: B 2 UP. H: B 1 UP.
    ["A", "H", "AS"],
    ["B", "B", "2 UP"],
    ["H", "B", "1 UP"],
  ] as const)("hole 18 won by %s settles the back nine: winner %s, %s", (last, winner, text) => {
    const h = card("AAAHHHHHH", `BHHHHHHH${last}`);
    const back = seg(playNassau(h), "back").result!;
    expect(back.complete).toBe(true);
    expect(back.winner).toBe(winner);
    expect(back.resultText).toBe(text);
    expect(nassauIsDecided(h)).toBe(true);
  });

  it("a 9&8 closeout on the 10th still leaves the back nine live", () => {
    // A wins holes 1-10: 10 up with 8 to play, closed out 10&8. The back nine is one hole old: A 1 up, 8 to play.
    const h = card("AAAAAAAAA", "A");
    const n = playNassau(h);
    expect(seg(n, "overall").result?.resultText).toBe("10&8");
    expect(seg(n, "back").result?.complete).toBe(false);
    expect(nassauIsDecided(h)).toBe(false);
  });

  // Worked by hand, Example 2: holes 1-15 `AAAAHHHHH | HHHHHH`, back nine level with 3 to play.
  //   Eighteen: after 15, A 4 up with 3 to play: 4 > 3, closed out 4&3.
  it.each([
    // [holes 16-18, back complete?, back winner, back text]
    ["BBB", true, "B", "2&1"], // after 17 B 2 up with 1 to play: B wins 2&1; hole 18 is not part of it
    ["ABH", true, "H", "AS"], // A 1 - B 1 after 18: halved
    ["AAA", true, "A", "2&1"],
    ["HB.", false, null, ""], // B 1 up with 1 to play, 18 not played: unfinished
    ["...", false, null, ""],
  ] as const)("after the eighteen closed 4&3, holes 16-18 `%s` give the back nine: complete=%s winner=%s", (last, complete, winner, text) => {
    const h = card("AAAAHHHHH", `HHHHHH${last}`);
    const n = playNassau(h);
    expect(seg(n, "overall").result?.resultText).toBe("4&3");
    const back = seg(n, "back").result!;
    expect(back.complete).toBe(complete);
    expect(back.winner).toBe(winner);
    expect(back.resultText).toBe(text);
  });
});

describe("the engine against Rule 3.2a(3) worked by hand, over a deterministic sweep of cards", () => {
  // A small linear generator, fixed seed: the same 400 cards every run. Cards are a played prefix (a round in progress) of
  // 18 holes with a random number of holes returned.
  const cards: HoleResult[][] = [];
  let seed = 20261206;
  const next = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  for (let i = 0; i < 400; i += 1) {
    const played = Math.floor(next() * 19);
    cards.push(Array.from({ length: 18 }, (_, k) => (k >= played ? null : (["A", "B", "H"] as const)[Math.floor(next() * 3)])));
  }
  const ranges = { front: [0, 9], back: [9, 18], overall: [0, 18] } as const;

  it("every segment's complete flag and winner equal the hand count", () => {
    for (const c of cards) {
      const n = playNassau(c);
      for (const s of n.segments) {
        const [from, to] = ranges[s.key];
        const hand = byHand(c.slice(from, to));
        const touched = c.slice(from, to).some((h) => h !== null);
        if (!touched) {
          expect(s.result).toBeNull();
          continue;
        }
        expect(s.result?.complete, JSON.stringify(c) + s.key).toBe(hand.over);
        expect(s.result?.winner ?? null, JSON.stringify(c) + s.key).toBe(hand.winner);
      }
    }
  });

  it("holes played after a segment's OWN closeout change nothing for that segment", () => {
    for (const c of cards) {
      for (const key of ["front", "back", "overall"] as const) {
        const [from, to] = ranges[key];
        const hand = byHand(c.slice(from, to));
        if (!hand.over || hand.toPlay === 0) continue;
        // Overwrite the holes after the closeout with the opposite result and compare the segment's outcome.
        const flipped = c.map((h, i) => {
          const after = i >= to - hand.toPlay && i < to;
          return after && h !== null ? (h === "A" ? "B" : h === "B" ? "A" : "H") : h;
        }) as HoleResult[];
        const before = seg(playNassau(c), key).result!;
        const after = seg(playNassau(flipped), key).result!;
        expect(after.winner, JSON.stringify(c) + key).toBe(before.winner);
        expect(after.resultText, JSON.stringify(c) + key).toBe(before.resultText);
      }
    }
  });

  it("decided counts the over segments, and the Nassau is decided only when all three are", () => {
    for (const c of cards) {
      const n = playNassau(c);
      const overCount = (["front", "back", "overall"] as const).filter((k) => {
        const [from, to] = ranges[k];
        const part = c.slice(from, to);
        return part.some((h) => h !== null) && byHand(part).over;
      }).length;
      expect(n.decided, JSON.stringify(c)).toBe(overCount);
      expect(nassauIsDecided(c), JSON.stringify(c)).toBe(overCount === 3);
    }
  });

  it("swapping the sides negates the balance and keeps every verdict", () => {
    const swap = (h: HoleResult): HoleResult => (h === "A" ? "B" : h === "B" ? "A" : h);
    for (const c of cards) {
      const n = playNassau(c);
      const m = playNassau(c.map(swap));
      expect(m.balance + 0, JSON.stringify(c)).toBe(0 - n.balance);
      expect(m.decided).toBe(n.decided);
      expect(Math.abs(n.balance)).toBeLessThanOrEqual(3);
    }
  });
});
