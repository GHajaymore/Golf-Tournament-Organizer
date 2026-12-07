`import { describe, it, expect } from "vitest";
`import { fitCard, sendAgainstBase, type MatchCardCells, type MatchCardSave } from "@/lib/domain/match-card-base";
`import { readSource } from "./source";
`
`/**
` * THE MATCH CARD'S SCREEN AND ITS `read` ARE ONE THING (F1 part 2, 7 Dec 2026; QA gate ruling).
` *
` * Stale phone B saves hole 5, then hole 6. The first save reads blank and the server keeps phone A's holes 1 and 2
` * and returns them. If B's SCREEN never takes that card in but its `read` does, the second save sends blank holes
` * 1-2 against a read holding A's values, and writes the blanks over them. Both halves are pinned here, and each
` * fails on its own mutation:
` *   - the screen adopts the stored card (delete `adopt`'s use of the stored card: the screen stays blank);
` *   - the next read is the card the last accepted save returned (do not move `base`: the second read is blank).
` * There is no DOM in this test environment, so the keeper's logic is the pure \`sendAgainstBase\` it calls, and the
` * wiring (the keeper holds the base, hands it on, and sets its screen from \`adopt\`) is pinned by reading it.
` */
`
`const HOLES = 9;
`const blank = (): MatchCardCells => new Array(HOLES).fill(null);
`const at = (card: MatchCardCells, ...edits: Array<[number, number | null]>): MatchCardCells => {
`  const out = [...card];
`  for (const [i, v] of edits) out[i] = v;
`  return out;
`};
`/** A server whose row is `row`; it merges like `writeWhatChanged` for new holes only (enough for this pin). */
`function server(row: MatchCardCells) {
`  const reads: MatchCardCells[] = [];
`  const sentLog: MatchCardCells[] = [];
`  const save: MatchCardSave = async (_m, sent, read) => {
`    reads.push(read);
`    sentLog.push(sent);
`    // A hole is written when the phone changed it against its read; otherwise the stored one stands.
`    row = row.map((stored, i) => (sent[i] !== read[i] ? sent[i] : stored));
`    return { ok: true, card: [...row] };
`  };
`  return { save, reads, sentLog, row: () => row };
`}
`
`describe("a stale phone's second save", () => {
`  it("CONTROL: with nobody else writing, the screen and the read just follow its own holes", async () => {
`    const s = server(blank());
`    let screen = at(blank(), [0, 4]);
`    let base = blank();
`    const first = await sendAgainstBase({ save: s.save, matchId: "m", sent: screen, base, holes: HOLES });
`    if (!first.ok) throw new Error("refused");
`    base = first.base;
`    screen = first.adopt(screen);
`    expect(screen).toEqual(at(blank(), [0, 4]));
`    expect(base).toEqual(at(blank(), [0, 4]));
`  });
`
`  it("the screen takes in another phone's holes the first save returned, and the second save keeps them", async () => {
`    // Phone A already saved holes 1 and 2 (3 and 5); phone B opened the card blank.
`    const s = server(at(blank(), [0, 3], [1, 5]));
`    let screen = at(blank(), [4, 4]);
`    let base = blank();
`    const first = await sendAgainstBase({ save: s.save, matchId: "m", sent: screen, base, holes: HOLES });
`    if (!first.ok) throw new Error("refused");
`    base = first.base;
`    screen = first.adopt(screen);
`    // HALF ONE: the screen shows A's holes now.
`    expect(screen.slice(0, 5), "the screen never took in the card the server returned").toEqual([3, 5, null, null, 4]);
`    // B types hole 6 and saves again.
`    screen = at(screen, [5, 4]);
`    const second = await sendAgainstBase({ save: s.save, matchId: "m", sent: screen, base, holes: HOLES });
`    if (!second.ok) throw new Error("refused");
`    // HALF TWO: the read is the card the last accepted save returned, so the screen and the read agree.
`    expect(s.reads[1], "the second save's read is not the card the first one returned").toEqual(at(blank(), [0, 3], [1, 5], [4, 4]));
`    expect(s.sentLog[1].slice(0, 6), "the second save sent blank holes over another phone's").toEqual([3, 5, null, null, 4, 4]);
`    expect(s.row().slice(0, 6)).toEqual([3, 5, null, null, 4, 4]);
`  });
`
`  it("a hole typed while the save was out keeps what was typed and goes with the next save", async () => {
`    const s = server(at(blank(), [0, 3]));
`    const sent = at(blank(), [4, 4]);
`    const res = await sendAgainstBase({ save: s.save, matchId: "m", sent, base: blank(), holes: HOLES });
`    if (!res.ok) throw new Error("refused");
`    expect(res.adopt(at(sent, [5, 6])).slice(0, 6)).toEqual([3, null, null, null, 4, 6]);
`  });
`
`  it("a refusal moves nothing and says why", async () => {
`    const res = await sendAgainstBase({ save: async () => ({ ok: false, error: "hole 1 is now 3, you have 4" }), matchId: "m", sent: blank(), base: blank(), holes: HOLES });
`    expect(res).toEqual({ ok: false, error: "hole 1 is now 3, you have 4" });
`  });
`
`  it("fits a short or missing card to the round", () => {
`    expect(fitCard(undefined, 3)).toEqual([null, null, null]);
`    expect(fitCard([4], 3)).toEqual([4, null, null]);
`  });
`});
`
`describe("the keeper is wired to it (wiring)", () => {
`  const src = readSource("src/components/MatchStrokeKeeper.tsx");
`  it("holds a base that starts as the card drawn, sends it as the read, and moves it on", () => {
`    expect(src).toMatch(/const base = useRef<\(number \| null\)\[\]>\(drawn\)/);
`    expect(src).toMatch(/base: base\.current/);
`    expect(src).toMatch(/base\.current = res\.base/);
`  });
`  it("sets its screen from the card the save returned", () => {
`    expect(src).toMatch(/setCard\(\(current\) => res\.adopt\(current\)\)/);
`  });
`});
