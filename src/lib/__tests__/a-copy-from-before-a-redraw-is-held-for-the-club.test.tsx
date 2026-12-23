import { createElement, type ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MatchKeeper } from "@/components/MatchKeeper";
import { pendingKey, RETRY_EVERY_MS } from "@/lib/domain/pending-card";
import type { HoleResult } from "@/lib/domain/types";
import { act, pressable } from "./pressable";

/**
 * n13, THE PHONE'S COPY, HARD CASES WRITTEN BEFORE THE BUILD (Test Engineer, 23 Dec 2026). Final design
 * `design-redraw-race-final-2026-12-22.md`, amended 23 Dec: sections 4.1 to 4.4, rows 32, 33, 34, 36 and 55.
 *
 * Ann's phone kept three holes for the final as Ann v Bea (hole 1 won by Ann, hole 2 halved, hole 3 won by Bea) with no
 * signal. The secretary drew the final again as Cat v Ann. Ann reloads: the page now shows Cat v Ann (Cat side A), and
 * finds the copy on the device. By the design:
 *   4.1 the copy carries the pair it was made for (`seen`), and the save is handed the COPY's pair, never the page's;
 *   4.2 not for this draw: it is sent as it was made, WITHOUT being laid on the card (the screen keeps the club's card);
 *   4.3 it leaves the device only on the club's answer (`forGood`, or ok). Until then the card is READ-ONLY and says
 *       4.3-a's words; a tap would write over the copy and the old pair's holes would be on neither phone nor club;
 *   4.4 on `forGood`: the words become the club's (Q1 or 1-k) and the card opens; the next tap is sent with the PAGE's
 *       pair. 4.3-b: never one without the other (row 55's planted fault: the mark dropped, the card never opens).
 * RED on main: the copy is laid on Cat v Ann's card and pushed as the page's own, with no pair.
 *
 * The keeper's new props (`sides`, `drawnAgain`, design 4.1) are passed through ONE adapter below, so this file compiles
 * on main, where the keeper does not know them.
 */
type Drawn = { holes: HoleResult[]; onPick?: (hole: number, v: HoleResult) => void };
const drawn = vi.hoisted(() => ({ now: null as unknown }));
vi.mock("@/components/HoleResultCard", async () => {
  const { createElement: h } = await import("react");
  const { HoleSyncWords } = await import("@/components/HoleSync");
  return {
    HoleResultCard: (p: Drawn & { sync?: unknown[]; refusal?: string }) => {
      drawn.now = p;
      return h(HoleSyncWords, { sync: p.sync?.[0] as never, refusal: p.refusal });
    },
  };
});

const n = null;
/** 4.3-a, Ann's phone, a hole card (Fable, 23 Dec). */
const HELD = "This phone holds holes entered for zz-Ann v zz-Bea, before the final was drawn again. They are being sent to the club. This card opens as soon as the club answers.";
/** Q1, several holes, a pair WAS sent: the club's answer, shown as it comes. */
const TOLD = "This final was drawn again: it is now zz-Cat v zz-Ann. Holes 1 to 3 were not saved, and the club has been told.";

/** 1-l (a match drawn again before this shipped, Bea not in it now): no line is written, so the club was NOT told. */
const NOT_IN_IT = "This final was drawn again and you are not in it: it is now zz-Cat v zz-Ann. Nothing was saved.";
/**
 * THE ONE ADAPTER for Golf's item 6 (23 Dec): an answer that is FINAL without `forGood`'s forgetting (1-l, 3-c): the retry
 * stops, the copy stays on the phone, the chip reads "Not saved". HOW it is marked is the Principal Engineer's: a builder
 * whose mark is another field changes this line and nothing else.
 */
const FINAL_KEPT_ANSWER = { ok: false, error: NOT_IN_IT, final: true };
type Answer = "offline" | "forGood" | "refused" | "fault" | "ok" | "finalKept";
let club: { calls: unknown[][]; answer: Answer };
let phone: Awaited<ReturnType<typeof pressable>>;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
/** A tap, if the card takes one: a read-only card may hand no `onPick` at all. */
const tap = (hole: number, v: HoleResult) => act(() => (drawn.now as Drawn).onPick?.(hole - 1, v));
const save = async (...args: unknown[]) => {
  club.calls.push(args);
  if (club.answer === "offline") throw new TypeError("Failed to fetch");
  if (club.answer === "fault") throw new Error("zz-the club could not write its line");
  if (club.answer === "forGood") return { ok: false, error: TOLD, forGood: true };
  if (club.answer === "finalKept") return FINAL_KEPT_ANSWER;
  if (club.answer === "refused") return { ok: false, error: "zz-a refusal the club may yet take" };
  return { ok: true };
};
/** The pair each call was handed: the LAST argument (design 4.1, `MatchCardSave` gains `seen` last). */
const pairOf = (call: unknown[]) => (call.length > 3 ? call[call.length - 1] : undefined) ?? null;
/** The final as the page draws it NOW, after the redraw: Cat v Ann. */
const match = {
  id: "m1", aId: "cat", bId: "ann", aName: "zz-Cat", bName: "zz-Ann", aPlayers: [], bPlayers: [], aTeam: "", bTeam: "",
  aHandicap: 0, bHandicap: 0, holes: [n, n, n, n, n, n],
};
const KEY = pendingKey("s1", "match-a:m1");
/** The copy Ann's phone made on Ann v Bea (design 4.1: `QueuedMatchCard` gains `seen` and `names`). */
const STAMPED_COPY = JSON.stringify({ strokes: ["A", "H", "B", n, n, n], read: [n, n, n, n, n, n], seen: ["ann", "bea"], names: ["zz-Ann", "zz-Bea"] });
const PAIRLESS_COPY = JSON.stringify({ strokes: ["A", "H", "B", n, n, n], read: [n, n, n, n, n, n] });
const OLD_ARRAY_COPY = JSON.stringify(["A", "H", "B"]);

/** THE ONE ADAPTER: the keeper with the page's sides and whether the match was drawn again (design 4.1, REQUIRED props). */
const Keeper = MatchKeeper as unknown as ComponentType<Record<string, unknown>>;
const keeper = (shown: typeof match = match) =>
  createElement(Keeper, {
    match: shown, holes: 6, pars: [4, 4, 4, 4, 4, 4], stageId: "s1", saveHoles: save, saveResult: vi.fn(),
    sides: { ids: ["cat", "ann"], names: ["zz-Cat", "zz-Ann"] }, drawnAgain: true,
  });
async function open(copy: string | null, answer: Answer, shown: typeof match = match) {
  club = { calls: [], answer };
  phone = await pressable(createElement("i"));
  if (copy !== null) phone.kept.set(KEY, copy);
  phone.show(keeper(shown));
  await wait(1_000);
}
const blank = () => (drawn.now as Drawn).holes.every((h) => h === null);

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  phone?.close();
  vi.useRealTimers();
});

describe("row 32 (S1): a copy made on Ann v Bea, found on Cat v Ann's page (RED on main)", () => {
  it("the save is handed the COPY's pair [Ann, Bea], never the page's, and Cat v Ann's card stays blank", async () => {
    await open(STAMPED_COPY, "offline");
    expect(club.calls.length, "the copy was never sent: it is the only place those holes are").toBeGreaterThan(0);
    for (const call of club.calls) expect(pairOf(call), "the copy went with the PAGE's pair (Cat v Ann): Ann's 'A' would be Cat's hole").toEqual(["ann", "bea"]);
    expect(blank(), "Ann v Bea's holes were laid on Cat v Ann's card").toBe(true);
  });

  it("a copy with NO pair on a match drawn again: sent with none (the club refuses it in 1-k's words), never laid on the card", async () => {
    await open(PAIRLESS_COPY, "offline");
    expect(club.calls.length).toBeGreaterThan(0);
    for (const call of club.calls) expect(pairOf(call), "a pair-less copy was handed a pair it never had").toBeNull();
    expect(blank(), "a copy from before the redraw was laid on Cat v Ann's card").toBe(true);
  });

  it("the OLD array copy (from before 12 Dec): sent as made, with none; the card stays blank", async () => {
    await open(OLD_ARRAY_COPY, "offline");
    expect(club.calls.length).toBeGreaterThan(0);
    for (const call of club.calls) expect(pairOf(call)).toBeNull();
    expect(blank(), "the old copy was laid on Cat v Ann's card (`recoveredMatchCard` said send, and `goOn` put it on screen)").toBe(true);
  });
});

describe("row 33 (S2): the copy is not forgotten before the club answers (RED on main)", () => {
  it("no signal for 65 s and across a second mount: still on the device; the card is read-only, a tap writes nothing", async () => {
    await open(STAMPED_COPY, "offline");
    await wait(65_000);
    expect(phone.kept.get(KEY), "the copy left the device with no answer from the club").toBe(STAMPED_COPY);
    const before = club.calls.length;
    tap(1, "B");
    await wait(1_000);
    expect(phone.kept.get(KEY), "a tap on the read-only card wrote over the old pair's copy").toBe(STAMPED_COPY);
    expect(club.calls.slice(before).filter((c) => pairOf(c) !== null && JSON.stringify(pairOf(c)) !== JSON.stringify(["ann", "bea"])), "a tap went to the club with the page's pair while the copy waits").toEqual([]);
    phone.show(createElement("i"));
    phone.show(keeper());
    await wait(1_000);
    expect(phone.kept.get(KEY), "the copy was dropped by a second mount").toBe(STAMPED_COPY);
  });

  it("then the club answers forGood: the copy is forgotten", async () => {
    await open(STAMPED_COPY, "offline");
    club.answer = "forGood";
    await wait(RETRY_EVERY_MS + 5_000);
    expect(phone.kept.has(KEY), "refused for good, and still on the device: the card would stay read-only").toBe(false);
  });

  it("a thrown answer that is not a network fault (the club's line failing): KEPT, and tried again", async () => {
    await open(STAMPED_COPY, "fault");
    const first = club.calls.length;
    await wait(RETRY_EVERY_MS * 2 + 5_000);
    expect(phone.kept.get(KEY), "a thrown answer is no answer: the copy must stay").toBe(STAMPED_COPY);
    expect(club.calls.length, "a thrown answer was not tried again").toBeGreaterThan(first);
  });
});

describe("row 55 (4.3-a, 4.3-b): the read-only card says so, and opens on the club's answer (RED on main)", () => {
  it("while unanswered: 4.3-a's three sentences above the card; on forGood: the club's words, the card takes a tap, sent with the PAGE's pair", async () => {
    await open(STAMPED_COPY, "offline");
    expect(phone.text(), "the read-only card does not say why (4.3-a)").toContain(HELD);
    club.answer = "forGood";
    await wait(RETRY_EVERY_MS + 5_000);
    expect(phone.text(), "the club's answer is not shown").toContain(TOLD);
    expect(phone.text(), "the card still says it is waiting for the club").not.toContain(HELD);
    club.answer = "ok";
    const before = club.calls.length;
    tap(1, "B");
    await wait(1_000);
    const after = club.calls.slice(before);
    expect(after.length, "the card never opened: Ann cannot score her new final at the first tee (4.3-b)").toBeGreaterThan(0);
    expect(pairOf(after[after.length - 1]), "the new final's tap went without the page's pair (Cat v Ann)").toEqual(["cat", "ann"]);
    expect((after[after.length - 1][1] as HoleResult[])[0], "hole 1 won by Ann is side B on Cat v Ann").toBe("B");
  });
});

describe("rows 34 and 36: every push carries the pair; a refusal WITHOUT forGood is still retried", () => {
  it("34. a fresh page (no copy): a tap is sent with the page's pair (RED on main: no pair is sent)", async () => {
    await open(null, "ok");
    tap(1, "B");
    await wait(1_000);
    expect(club.calls.length).toBe(1);
    expect(pairOf(club.calls[0])).toEqual(["cat", "ann"]);
  });

  it("36. CONTROL: a refusal with no forGood stays in the queue and goes again (green on main, stays green)", async () => {
    await open(null, "refused");
    tap(1, "B");
    await wait(1_000);
    expect(club.calls.length, "CONTROL: the tap was sent").toBe(1);
    await wait(RETRY_EVERY_MS * 4 + 5_000);
    expect(club.calls.length, "a refusal the club may yet take was dropped: only forGood leaves the queue").toBeGreaterThan(1);
  });
});

describe("1-l on the phone (Golf, 23 Dec, item 6; RED on main): the retry stops, the copy stays, the chip reads Not saved", () => {
  /** Bea's old page: the final as she drew it, Ann v Bea. */
  const oldPage = { ...match, aId: "ann", bId: "bea", aName: "zz-Ann", bName: "zz-Bea" };
  it("Bea taps hole 1 on a backfilled final she is not in now: answered once, never sent again, kept on the phone, 'Not saved' (never 'Not sent')", async () => {
    await open(null, "finalKept", oldPage);
    tap(1, "A");
    await wait(1_000);
    expect(club.calls.length, "CONTROL: the tap went to the club once").toBe(1);
    await wait(RETRY_EVERY_MS * 4 + 5_000);
    expect(club.calls.length, "a final answer is still in the send queue: a retry that never ends (item 6)").toBe(1);
    expect(phone.kept.has(KEY), "the copy left the phone: nothing was saved and no line was written, so it is the only record").toBe(true);
    const mark = phone.find("hole 1's mark", (x) => x.getAttribute("data-hole-sync") !== null);
    expect(mark.textContent, "hole 1 does not read Not saved").toMatch(/Not saved/);
    expect(mark.textContent, "'Not sent' promises another try (item 6)").not.toMatch(/Not sent/);
    expect(phone.text(), "1-l's words are not on the screen").toContain(NOT_IN_IT);
  });
});
