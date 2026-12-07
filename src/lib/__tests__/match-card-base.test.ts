import { describe, it, expect } from "vitest";
import { differsOnlyWhereUntouched, fitCard, sendAgainstBase, type MatchCardCells, type MatchCardSave } from "@/lib/domain/match-card-base";
import { readSource } from "./source";

/**
 * THE MATCH CARD'S SCREEN AND ITS `read` ARE ONE THING (F1 part 2, 7 Dec 2026; QA gate ruling).
 *
 * Stale phone B saves hole 5, then hole 6. The first save reads blank and the server keeps phone A's holes 1 and 2
 * and returns them. If B's SCREEN never takes that card in but its `read` does, the second save sends blank holes
 * 1-2 against a read holding A's values, and writes the blanks over them. Both halves are pinned here, and each
 * fails on its own mutation:
 *   - the screen adopts the stored card (delete `adopt`'s use of the stored card: the screen stays blank);
 *   - the next read is the card the last accepted save returned (do not move `base`: the second read is blank).
 * There is no DOM in this test environment, so the keeper's logic is the pure \`sendAgainstBase\` it calls, and the
 * wiring (the keeper holds the base, hands it on, and sets its screen from \`adopt\`) is pinned by reading it.
 */

const HOLES = 9;
const blank = (): MatchCardCells => new Array(HOLES).fill(null);
const at = (card: MatchCardCells, ...edits: Array<[number, number | null]>): MatchCardCells => {
  const out = [...card];
  for (const [i, v] of edits) out[i] = v;
  return out;
};
/** A server whose row is `row`; it merges like `writeWhatChanged` for new holes only (enough for this pin). */
function server(row: MatchCardCells) {
  const reads: MatchCardCells[] = [];
  const sentLog: MatchCardCells[] = [];
  const save: MatchCardSave = async (_m, sent, read) => {
    reads.push(read);
    sentLog.push(sent);
    // A hole is written when the phone changed it against its read; otherwise the stored one stands.
    row = row.map((stored, i) => (sent[i] !== read[i] ? sent[i] : stored));
    return { ok: true, card: [...row] };
  };
  return { save, reads, sentLog, row: () => row };
}

describe("a stale phone's second save", () => {
  it("CONTROL: with nobody else writing, the screen and the read just follow its own holes", async () => {
    const s = server(blank());
    let screen = at(blank(), [0, 4]);
    let base = blank();
    const first = await sendAgainstBase({ save: s.save, matchId: "m", sent: screen, base, holes: HOLES });
    if (!first.ok) throw new Error("refused");
    base = first.base;
    screen = first.adopt(screen);
    expect(screen).toEqual(at(blank(), [0, 4]));
    expect(base).toEqual(at(blank(), [0, 4]));
  });

  it("the screen takes in another phone's holes the first save returned, and the second save keeps them", async () => {
    // Phone A already saved holes 1 and 2 (3 and 5); phone B opened the card blank.
    const s = server(at(blank(), [0, 3], [1, 5]));
    let screen = at(blank(), [4, 4]);
    let base = blank();
    const first = await sendAgainstBase({ save: s.save, matchId: "m", sent: screen, base, holes: HOLES });
    if (!first.ok) throw new Error("refused");
    base = first.base;
    screen = first.adopt(screen);
    // HALF ONE: the screen shows A's holes now.
    expect(screen.slice(0, 5), "the screen never took in the card the server returned").toEqual([3, 5, null, null, 4]);
    // B types hole 6 and saves again.
    screen = at(screen, [5, 4]);
    const second = await sendAgainstBase({ save: s.save, matchId: "m", sent: screen, base, holes: HOLES });
    if (!second.ok) throw new Error("refused");
    // HALF TWO: the read is the card the last accepted save returned, so the screen and the read agree.
    expect(s.reads[1], "the second save's read is not the card the first one returned").toEqual(at(blank(), [0, 3], [1, 5], [4, 4]));
    expect(s.sentLog[1].slice(0, 6), "the second save sent blank holes over another phone's").toEqual([3, 5, null, null, 4, 4]);
    expect(s.row().slice(0, 6)).toEqual([3, 5, null, null, 4, 4]);
  });

  it("a hole typed while the save was out keeps what was typed and goes with the next save", async () => {
    const s = server(at(blank(), [0, 3]));
    const sent = at(blank(), [4, 4]);
    const res = await sendAgainstBase({ save: s.save, matchId: "m", sent, base: blank(), holes: HOLES });
    if (!res.ok) throw new Error("refused");
    expect(res.adopt(at(sent, [5, 6])).slice(0, 6)).toEqual([3, null, null, null, 4, 6]);
  });

  it("a refusal moves nothing and says why", async () => {
    const res = await sendAgainstBase({ save: async () => ({ ok: false, error: "hole 1 is now 3, you have 4" }), matchId: "m", sent: blank(), base: blank(), holes: HOLES });
    expect(res).toEqual({ ok: false, error: "hole 1 is now 3, you have 4" });
  });

  it("fits a short or missing card to the round", () => {
    expect(fitCard(undefined, 3)).toEqual([null, null, null]);
    expect(fitCard([4], 3)).toEqual([4, null, null]);
  });
});

describe("path 1: a card queued while the previous save was out is sent with the read it was built on", () => {
  it("never turns another phone's hole to blank, though the base has moved on since it was queued", async () => {
    // Phone A's holes 1-2 (3, 5) are on the row. B's hole-5 save is out; B presses hole 6 on a screen that has
    // not yet taken A's holes in: the card [_,_,_,_,4,4] was built on the BLANK read.
    const s = server(at(blank(), [0, 3], [1, 5], [4, 4]));
    const queuedStrokes = at(blank(), [4, 4], [5, 4]);
    const builtOn = at(blank(), [4, 4]); // the base the screen held when hole 6 was pressed (after hole 5 saved here)
    const res = await sendAgainstBase({ save: s.save, matchId: "m", sent: queuedStrokes, base: builtOn, holes: HOLES });
    if (!res.ok) throw new Error("refused");
    expect(s.row().slice(0, 6), "B's second save wrote blanks over A's holes").toEqual([3, 5, null, null, 4, 4]);
    expect(res.theirsWins).toBe(true);
  });
  it("CONTROL: the same card against the NEWEST read (what the keeper used to send) does blank A's holes", async () => {
    const s = server(at(blank(), [0, 3], [1, 5], [4, 4]));
    const newest = at(blank(), [0, 3], [1, 5], [4, 4]);
    await sendAgainstBase({ save: s.save, matchId: "m", sent: at(blank(), [4, 4], [5, 4]), base: newest, holes: HOLES });
    expect(s.row().slice(0, 6)).toEqual([null, null, null, null, 4, 4]);
  });
});

describe("path 2: a save that landed with another phone's holes is landed", () => {
  it("is theirsWins when the stored card differs only on holes this phone did not change", async () => {
    const s = server(at(blank(), [0, 3], [1, 5]));
    const res = await sendAgainstBase({ save: s.save, matchId: "m", sent: at(blank(), [4, 4]), base: blank(), holes: HOLES });
    if (!res.ok) throw new Error("refused");
    expect(res.serverHolds?.slice(0, 5)).toEqual([3, 5, null, null, 4]);
    expect(res.theirsWins, "the queue would be refused and re-sent 15 s later").toBe(true);
  });
  it("is NOT theirsWins when a hole this phone changed came back different", () => {
    // sent hole 1 = 4 against a read of blank; the row says 3 on that very hole.
    expect(differsOnlyWhereUntouched(at(blank(), [0, 4]), blank(), at(blank(), [0, 3]))).toBe(false);
    // a deliberate clear (3 -> blank) that the row did not take is also real.
    expect(differsOnlyWhereUntouched(blank(), at(blank(), [0, 3]), at(blank(), [0, 3]))).toBe(false);
  });
  it("a card that is exactly what was sent is landed", () => {
    expect(differsOnlyWhereUntouched(at(blank(), [2, 4]), blank(), at(blank(), [2, 4]))).toBe(true);
  });
});

describe("the keeper is wired to it (wiring)", () => {
  const src = readSource("src/components/MatchStrokeKeeper.tsx");
  it("keeps the screen and its base in one state, queues each card WITH its read, and sends that read", () => {
    expect(src).toMatch(/useState<\{ cells: \(number \| null\)\[\]; base: \(number \| null\)\[\] \}>/);
    expect(src).toMatch(/queue\.push\(\{ strokes: nextCard, read: screen\.base \}\)/);
    expect(src).toMatch(/base: fitCard\(value\.read, holeCount\)/);
    expect(src).not.toMatch(/base\.current/);
  });
  it("a pressed hole pairs its cells with the base they were built on, not the newest one", () => {
    expect(src).toMatch(/setScreen\(\{ cells: nextCard, base: screen\.base \}\)/);
    expect(src).not.toMatch(/cells: nextCard, base: s\.base/);
  });
  it("moves the base on with the card the save returned, and sets its screen from it", () => {
    expect(src).toMatch(/setScreen\(\(s\) => \(\{ cells: res\.adopt\(s\.cells\), base: res\.serverHolds \?\? s\.base \}\)\)/);
  });
  it("tells the queue a save that brought back another phone's holes landed", () => {
    expect(src).toMatch(/theirsWins: res\.theirsWins/);
  });
});
