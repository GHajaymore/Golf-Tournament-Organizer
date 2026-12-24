import { createElement, type ComponentType, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MatchKeeper } from "@/components/MatchKeeper";
import { MatchStrokeKeeper } from "@/components/MatchStrokeKeeper";
import { PlayMatchStep } from "@/components/PlayMatchStep";
import * as pendingCard from "@/lib/domain/pending-card";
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
 * The keeper's new props (`sides`, `drawnAgain`, design 4.1; `kept`, "Kept copies on both doors", section 3) are passed
 * through ONE adapter below, so this file compiles on main, where the keeper does not know them.
 *
 * RETRY STOP (Fable, 23 Dec, design "Retry stop" sections 1 to 7; rows R1 to R8): an answer marked `stopped: "kept"` (1-l,
 * 3-c) stops the retry, MOVES the copy out of the send queue into `notTakenKey`, and the chip and the line read "Not
 * saved". Every new name (`notTakenKey`, the `kept` prop) is reached through the adapters below, so main reports which one
 * is missing rather than failing to compile.
 *
 * A SAVE SAYS WHERE ITS COPY WAS MADE (rows M1 to M5, 23 Dec, the ruling on PR 2's questions, section 8.3). Without them a
 * phone that never says it passes every server row, because the presses there send it by hand. Ids by hand: this page's event
 * is e1 and its round s1; the copy's are e0 and s0. My match says the event ("e1"); the round code says the event, a bar and
 * the round ("e1|s1"); /entry says nothing. Which word goes (the ruling, 9.1): a copy NOT for this draw goes as it was made,
 * its own word or none (M2, M2b, M3); a copy FOR this draw is laid on the card and queued again like any tap, so it goes with
 * this page's (M2c).
 */
type Drawn = { holes: HoleResult[]; onPick?: (hole: number, v: HoleResult) => void };
type Struck = { cards: { me: unknown[] }; onSet: (id: string, hole: number, v: number) => void };
const drawn = vi.hoisted(() => ({ now: null as unknown, strokes: null as unknown }));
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
/** The stroke card stood in for the same way (R4): the REAL mark for hole 1, from the props the keeper hands it. */
vi.mock("@/components/HoleByHoleCard", async () => {
  const { createElement: h } = await import("react");
  const { HoleSyncWords } = await import("@/components/HoleSync");
  return {
    HoleByHoleCard: (p: Struck & { sync?: unknown[]; refusal?: string }) => {
      drawn.strokes = p;
      return h(HoleSyncWords, { sync: p.sync?.[0] as never, refusal: p.refusal });
    },
  };
});
/** The round code's wrapper (R4): its three saves reach this file's club; its shell and group bar are stood in for. */
const roundCode = vi.hoisted(() => ({
  save: (async () => ({ ok: true })) as (...args: unknown[]) => Promise<unknown>,
  /** Which of the three was called, and the options it was handed (M4): the club sees the same call whichever it is. */
  sent: [] as Array<{ door: "holes" | "result" | "card"; opts: Record<string, unknown> }>,
}));
vi.mock("@/app/actions/play", () => {
  const door = (name: "holes" | "result" | "card", optsAt: number) => (...args: unknown[]) => {
    roundCode.sent.push({ door: name, opts: (args[optsAt] ?? {}) as Record<string, unknown> });
    return roundCode.save(...args);
  };
  return { savePlayMatchHoles: door("holes", 2), savePlayMatchResult: door("result", 3), savePlayMatchCard: door("card", 2), leavePlay: async () => {} };
});
vi.mock("@/components/PlayShell", async () => {
  const { createElement: h, Fragment: F } = await import("react");
  return { Shell: (p: { children?: ReactNode }) => h(F, null, p.children) };
});
vi.mock("@/components/PlayGroupKeeping", () => ({ EndCheckPanel: () => null, FollowRefresh: () => null, KeepingBar: () => null, MatchFollow: () => null }));

const n = null;
/** 4.3-a, Ann's phone, a hole card (Fable, 23 Dec). */
const HELD = "This phone holds holes entered for zz-Ann v zz-Bea, before the final was drawn again. They are being sent to the club. This card opens as soon as the club answers.";
/** Q1, several holes, a pair WAS sent: the club's answer, shown as it comes. */
const TOLD = "This final was drawn again: it is now zz-Cat v zz-Ann. Holes 1 to 3 were not saved, and the club has been told.";

/** 1-l (a match drawn again before this shipped, Bea not in it now): no line is written, so the club was NOT told. */
const NOT_IN_IT = "This final was drawn again and you are not in it: it is now zz-Cat v zz-Ann. Nothing was saved.";
/** The club's instant on the answer ("Kept copies on both doors", section 3: `stoppedKept(words, now)`, carried beside the mark). */
const CLUB_AT = "2026-12-19T14:05:00.000Z";
/**
 * THE ONE ADAPTER for Golf's item 6 (23 Dec): an answer that is FINAL without `forGood`'s forgetting (1-l, 3-c): the retry
 * stops, the copy stays on the phone, the chip reads "Not saved". The mark is the Principal Engineer's (Retry stop,
 * section 1: `stopped: "kept"`, RETURNED, made by `stoppedKept` and read by `sendFate`), with the club's instant beside it
 * ("Kept copies", section 3). A builder whose mark is another field changes this line and nothing else.
 */
const FINAL_KEPT_ANSWER = { ok: false, error: NOT_IN_IT, stopped: "kept", at: CLUB_AT };
type Answer = "offline" | "forGood" | "refused" | "fault" | "ok" | "finalKept" | "hold";
let club: { calls: unknown[][]; answer: Answer; release?: (answer: unknown) => void };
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
  // R6: the send is out, and answers when the row says so.
  if (club.answer === "hold") return new Promise((done) => void (club.release = done));
  return { ok: true };
};

/**
 * THE ONE ADAPTER for the kept copy's key (Retry stop, section 2: `notTakenKey(stageId, id)`, beside `clubHeldKey`). Not on
 * main: the row says which name is missing.
 */
function notTakenKey(stageId: string, id: string): string {
  const made = (pendingCard as unknown as Record<string, unknown>).notTakenKey;
  expect(typeof made, "pending-card.ts has no notTakenKey (Retry stop, section 2: the copy MOVES out of the send queue to its own key)").toBe("function");
  return (made as (s: string, i: string) => string)(stageId, id);
}
/** What a kept key holds: a short list of records ("Kept copies", section 3); one record is read as a list of one. */
function keptRecords(key: string): Array<{ by?: { playerId?: string }; matchId?: string; copy?: { strokes?: unknown[] } }> {
  const raw = phone.kept.get(key);
  if (raw === undefined) return [];
  const v = JSON.parse(raw) as unknown;
  return (Array.isArray(v) ? v : [v]) as Array<{ by?: { playerId?: string }; matchId?: string; copy?: { strokes?: unknown[] } }>;
}

/**
 * THE PHONE'S STORE, WHOLE. `pressable` gives `getItem`/`setItem`/`removeItem` over `phone.kept`; the kept list is found by
 * its prefix (`store.length`, `store.key(i)`, "Kept copies", section 3), so this lays the rest over the SAME map. `refuse`
 * makes one key's write throw as a full store does (R5). `pressable`'s `close()` puts the old store back.
 */
function wholeStore(kept: Map<string, string>, refuse: (key: string) => boolean = () => false): void {
  const store = {
    get length() {
      return kept.size;
    },
    key: (i: number) => [...kept.keys()][i] ?? null,
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (refuse(k)) throw new Error("QuotaExceededError: zz-the phone's store is full");
      kept.set(k, String(v));
    },
    removeItem: (k: string) => void kept.delete(k),
    clear: () => kept.clear(),
  };
  Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true, writable: true });
}
/** The page's own `online` / `offline` events: `pressable` drops every listener, so these are kept to be fired (R1, R7, R8). */
let heard = new Map<string, Set<(e: unknown) => void>>();
function hearThePage(): void {
  heard = new Map();
  const on = (type: string, f: (e: unknown) => void) => void (heard.get(type) ?? heard.set(type, new Set()).get(type)!).add(f);
  const off = (type: string, f: (e: unknown) => void) => void heard.get(type)?.delete(f);
  Object.defineProperty(globalThis, "addEventListener", { value: on, configurable: true, writable: true });
  Object.defineProperty(globalThis, "removeEventListener", { value: off, configurable: true, writable: true });
}
const fire = (type: "online" | "offline") => act(() => heard.get(type)?.forEach((f) => f({ type })));
/** Every status line on the screen (`role="status"`), as the person reads it. */
const statusLines = () => phone.box.all().filter((x) => x.getAttribute("role") === "status").map((x) => x.textContent);
/**
 * The pair each call was handed: the one LIST after the match, the card and the read (design 4.1, `MatchCardSave` gains
 * `seen`). Found by what it is, not by being last: a save also says where its copy was made, and that is a word, not a list.
 */
const pairOf = (call: unknown[]) => call.slice(3).find((sent) => Array.isArray(sent)) ?? null;
/** Where the copy was made, found the same way: the one WORD after the match, the card and the read; null where none was sent. */
const madeInOfCall = (call: unknown[]) => call.slice(3).find((sent) => typeof sent === "string") ?? null;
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

/**
 * Whose phone session keeps a copy the club did not take ("Kept copies on both doors", section 3: both keepers take ONE
 * new REQUIRED prop `kept`; `by.playerId` is the SESSION's player; `stageId` is the round, REQUIRED by section 1 of the
 * ruling on PR 2's questions). Invented ids.
 */
type KeptBy = { door: "me" | "code"; playerId: string; eventId: string; stageId: string; matchWord: string };
const keptBy = (playerId: string, door: KeptBy["door"] = "me"): KeptBy => ({ door, playerId, eventId: "e1", stageId: "s1", matchWord: "final" });
/** THE ONE ADAPTER: the keeper with the page's sides, whether the match was drawn again (design 4.1) and `kept` (REQUIRED props). */
const Keeper = MatchKeeper as unknown as ComponentType<Record<string, unknown>>;
const keeper = (shown: typeof match = match, by: KeptBy | null = keptBy("ann"), saveResult: (...args: unknown[]) => unknown = vi.fn()) =>
  createElement(Keeper, {
    match: shown, holes: 6, pars: [4, 4, 4, 4, 4, 4], stageId: "s1", saveHoles: save, saveResult,
    sides: { ids: ["cat", "ann"], names: ["zz-Cat", "zz-Ann"] }, drawnAgain: true, kept: by,
  });
async function open(copy: string | null, answer: Answer, shown: typeof match = match, by: KeptBy | null = keptBy("ann"), refuse?: (key: string) => boolean) {
  club = { calls: [], answer };
  roundCode.save = save;
  roundCode.sent = [];
  phone = await pressable(createElement("i"));
  wholeStore(phone.kept, refuse);
  hearThePage();
  if (copy !== null) phone.kept.set(KEY, copy);
  phone.show(keeper(shown, by));
  await wait(1_000);
}
const blank = () => (drawn.now as Drawn).holes.every((h) => h === null);
/** The Final result form, as the person fills it in: side A won by 3&2 (a result six holes can hold), and Save result. */
function pressResult(): void {
  const inputs = (name: string) => phone.box.all().filter((x) => x.nodeName === "INPUT" && x.props.name === name);
  phone.fire(inputs("playmode")[1], "onChange");
  phone.fire(inputs("playwinner")[0], "onChange");
  phone.fire(phone.find("By how much", (x) => x.nodeName === "INPUT" && String(x.props.placeholder ?? "").includes("3&2")), "onChange", { target: { value: "3&2" } });
  phone.press(phone.button("Save result"));
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  phone?.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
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

/**
 * ROW 32's stroke half, and 4.3-a's stroke words. Ann's copy is her own card for Ann v Bea: 5, 4, 5. `MatchStrokeKeeper`
 * always laid a found copy on the card and pushed it as the page's own; by 4.2 it goes as it was made and the card stays
 * the club's. Its key is `<holder>:<match id>` (design section 4), its cells are strokes.
 */
describe("row 32 (S1), the stroke card: a copy made on Ann v Bea, found on Cat v Ann's page (RED on main)", () => {
  const STROKE_KEY = pendingKey("s1", "ann:m1");
  const NO_READ = [n, n, n, n, n, n];
  const HELD_SCORES = "This phone holds scores entered for zz-Ann v zz-Bea, before the final was drawn again. They are being sent to the club. This card opens as soon as the club answers.";
  async function openStrokes(copy: Record<string, unknown>): Promise<string> {
    await open(null, "offline");
    const kept = JSON.stringify(copy);
    phone.kept.set(STROKE_KEY, kept);
    const Stroke = MatchStrokeKeeper as unknown as ComponentType<Record<string, unknown>>;
    phone.show(createElement("i"));
    phone.show(
      createElement(Stroke, {
        match, card: { strokes: NO_READ, shots: [0, 0, 0, 0, 0, 0], sideBall: false, pickUps: false },
        holes: 6, pars: [4, 4, 4, 4, 4, 4], yards: [], strokeIndex: [1, 2, 3, 4, 5, 6], firstHole: 1, stageId: "s1",
        holderId: "ann", holderName: "zz-Ann", save, kept: keptBy("ann"),
        sides: { ids: ["cat", "ann"], names: ["zz-Cat", "zz-Ann"] }, drawnAgain: true,
      }),
    );
    await wait(1_000);
    return kept;
  }
  const cardIsBlank = () => (drawn.strokes as Struck).cards.me.every((v) => v === null);

  it("sent with the COPY's pair and its strokes, never laid on Cat v Ann's card; still on the phone; 4.3-a's stroke words above it", async () => {
    const kept = await openStrokes({ strokes: [5, 4, 5, n, n, n], read: NO_READ, seen: ["ann", "bea"], names: ["zz-Ann", "zz-Bea"] });
    expect(club.calls.length, "the copy was never sent: it is the only place those strokes are").toBeGreaterThan(0);
    for (const call of club.calls) {
      expect(pairOf(call), "Ann's strokes for Ann v Bea went with the PAGE's pair (Cat v Ann), or with none").toEqual(["ann", "bea"]);
      expect((call[1] as unknown[]).slice(0, 3), "the copy was not sent as it was made").toEqual([5, 4, 5]);
    }
    expect(cardIsBlank(), "Ann's strokes for Ann v Bea were laid on her card for Cat v Ann").toBe(true);
    expect(phone.kept.get(STROKE_KEY), "the copy left the device with no answer from the club").toBe(kept);
    expect(phone.text(), "the read-only stroke card does not say why (4.3-a: 'holds scores entered for')").toContain(HELD_SCORES);
  });

  it("a copy with NO pair: sent with none, never laid on the card", async () => {
    await openStrokes({ strokes: [5, 4, 5, n, n, n], read: NO_READ });
    expect(club.calls.length).toBeGreaterThan(0);
    for (const call of club.calls) expect(pairOf(call), "a pair-less copy was handed a pair it never had").toBeNull();
    expect(cardIsBlank(), "a copy from before the redraw was laid on Cat v Ann's card").toBe(true);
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

  it("34. a result met holes entered somewhere else, and the person kept theirs: this phone's own hole goes with the page's pair (RED on main)", async () => {
    // Ann taps hole 1 (side B) with no signal. Another phone gives hole 2, halved. She phones in a result; the club says the
    // match has moved on; she answers No to replacing it. The club's hole 2 comes onto her card with her hole 1, and that card
    // is sent: hers of Cat v Ann, so with Cat v Ann.
    await open(null, "offline");
    const asked: string[] = [];
    vi.stubGlobal("confirm", (words: string) => {
      asked.push(words);
      return asked.length === 1; // Yes to "This replaces the 1 hole already entered"; No to replacing the other phone's hole.
    });
    phone.show(keeper(match, keptBy("ann"), async () => {
      club.answer = "ok";
      return { ok: false, error: "zz-entered somewhere else", changed: { holes: [n, "H", n, n, n, n], result: false } };
    }));
    tap(1, "B");
    await wait(1_000);
    pressResult();
    const before = club.calls.length;
    // Her two answers are drawn first: one long wait holds every drawing to its end, and the retry would have nothing to send.
    await wait(1_000);
    await wait(RETRY_EVERY_MS + 5_000);
    expect(asked, "CONTROL: the person was asked twice: over their own hole, then over the other phone's").toHaveLength(2);
    const after = club.calls.slice(before);
    const last = after[after.length - 1];
    expect(last?.[1], "CONTROL: hole 1 of this phone and hole 2 of the other went as one card").toEqual(["B", "H", n, n, n, n]);
    for (const call of after) expect(pairOf(call), "the card put together with the other phone's holes was sent with no pair (`goOn` pushed it bare)").toEqual(["cat", "ann"]);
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

/** A copy NOT for this draw (the page draws Cat v Ann): the final as Ann v Bea, in event e0 (at its round code: round s0). */
const madeElsewhere = (madeIn?: string) =>
  JSON.stringify({ strokes: ["A", "H", "B", n, n, n], read: [n, n, n, n, n, n], seen: ["ann", "bea"], names: ["zz-Ann", "zz-Bea"], ...(madeIn === undefined ? {} : { madeIn }) });

/** A copy FOR this draw, Cat v Ann, from before this shipped: it holds the pair, and does not say where it was made. */
const FOR_THIS_DRAW = { read: [n, n, n, n, n, n], seen: ["cat", "ann"], names: ["zz-Cat", "zz-Ann"] };

describe("rows M1 to M5: a save says where its copy was made (RED on main)", () => {
  it.each([
    { on: "My match", door: "me" as const, made: "e1" },
    { on: "the round code", door: "code" as const, made: "e1|s1" },
  ])("M1. a tap on this page ($on): the save and the copy on the phone both say $made", async ({ door, made }) => {
    await open(null, "offline", match, keptBy("ann", door));
    tap(1, "B");
    await wait(1_000);
    expect(club.calls.length, "CONTROL: the tap was sent").toBeGreaterThan(0);
    for (const call of club.calls) expect(madeInOfCall(call), "a save does not say where its copy was made").toBe(made);
    const copy = JSON.parse(phone.kept.get(KEY) ?? "{}") as { madeIn?: unknown };
    expect(copy.madeIn, "the copy on the phone does not say where it was made: a reload would lose it").toBe(made);
  });

  it("M2. a copy not for this draw (Ann v Bea, found on Cat v Ann) is sent with its OWN word, never this page's", async () => {
    await open(madeElsewhere("e0"), "offline");
    expect(club.calls.length, "CONTROL: the copy was sent").toBeGreaterThan(0);
    for (const call of club.calls) {
      expect(pairOf(call), "CONTROL: it is the copy for the other draw that was sent").toEqual(["ann", "bea"]);
      expect(madeInOfCall(call), "the page's own was sent for a copy made elsewhere").not.toBe("e1");
      expect(madeInOfCall(call), "a copy that says where it was made was sent without saying so").toBe("e0");
    }
  });

  it("M2b. a copy not for this draw that does not say (made before this shipped) is sent with none, never this page's", async () => {
    await open(madeElsewhere(), "offline");
    expect(club.calls.length, "CONTROL: the copy was sent").toBeGreaterThan(0);
    for (const call of club.calls) {
      expect(pairOf(call), "CONTROL: it is the copy that was sent").toEqual(["ann", "bea"]);
      expect(madeInOfCall(call), "a copy that did not say was given the page's").toBeNull();
    }
  });

  it("M2c. a copy FOR this draw that does not say is laid on the card and sent like any tap: with this page's word", async () => {
    // Hole 1 to Ann (side B on Cat v Ann), hole 2 halved, hole 3 to Cat.
    await open(JSON.stringify({ ...FOR_THIS_DRAW, strokes: ["B", "H", "A", n, n, n] }), "offline");
    expect(club.calls.length, "CONTROL: the copy was sent").toBeGreaterThan(0);
    for (const call of club.calls) {
      expect((call[1] as HoleResult[]).slice(0, 3), "CONTROL: with the holes it holds").toEqual(["B", "H", "A"]);
      expect(pairOf(call), "a copy for this draw was sent without the pair").toEqual(["cat", "ann"]);
      expect(madeInOfCall(call), "a copy for this draw was sent as it was found, not with this page's word").toBe("e1");
    }
    expect((drawn.now as Drawn).holes.slice(0, 3), "a copy for this draw was not laid on the card").toEqual(["B", "H", "A"]);
    const copy = JSON.parse(phone.kept.get(KEY) ?? "{}") as { madeIn?: unknown };
    expect(copy.madeIn, "the copy on the phone still does not say where it was made: it was not queued again like a tap").toBe("e1");
  });

  /** The stroke card's page for Ann, on Cat v Ann, with what this phone holds under her card's key. `more`: another ball, or another door. */
  async function strokePage(copy: string | null, more: Record<string, unknown> = {}) {
    await open(null, "offline");
    if (copy !== null) phone.kept.set(pendingKey("s1", "ann:m1"), copy);
    const Stroke = MatchStrokeKeeper as unknown as ComponentType<Record<string, unknown>>;
    phone.show(createElement("i"));
    phone.show(
      createElement(Stroke, {
        match, card: { strokes: [n, n, n, n, n, n], shots: [0, 0, 0, 0, 0, 0], sideBall: false, pickUps: false },
        holes: 6, pars: [4, 4, 4, 4, 4, 4], yards: [], strokeIndex: [1, 2, 3, 4, 5, 6], firstHole: 1, stageId: "s1",
        holderId: "ann", holderName: "zz-Ann", save, kept: keptBy("ann"),
        sides: { ids: ["cat", "ann"], names: ["zz-Cat", "zz-Ann"] }, drawnAgain: true, ...more,
      }),
    );
    await wait(1_000);
  }
  const STROKES_ELSEWHERE = { strokes: [5, 4, 5, n, n, n], read: [n, n, n, n, n, n], seen: ["ann", "bea"], names: ["zz-Ann", "zz-Bea"] };

  it("M3. the stroke card: a tap says this page; a copy not for this draw says its own; one that does not say is sent with none", async () => {
    await strokePage(null);
    act(() => (drawn.strokes as Struck).onSet("me", 0, 5));
    await wait(1_000);
    expect(club.calls.length, "CONTROL: the stroke was sent").toBeGreaterThan(0);
    for (const call of club.calls) expect(madeInOfCall(call), "a stroke card's save does not say where its copy was made").toBe("e1");
    phone.close();

    await strokePage(JSON.stringify({ ...STROKES_ELSEWHERE, madeIn: "e0" }));
    expect(club.calls.length, "CONTROL: the copy was sent").toBeGreaterThan(0);
    for (const call of club.calls) {
      expect(pairOf(call), "CONTROL: it is the card for the other draw that was sent").toEqual(["ann", "bea"]);
      expect(madeInOfCall(call), "the page's own was sent for a stroke card made elsewhere").not.toBe("e1");
      expect(madeInOfCall(call), "a stroke card that says where it was made was sent without saying so").toBe("e0");
    }
    phone.close();

    await strokePage(JSON.stringify(STROKES_ELSEWHERE));
    expect(club.calls.length, "CONTROL: the copy was sent").toBeGreaterThan(0);
    for (const call of club.calls) {
      expect(pairOf(call), "CONTROL: it is the card for the other draw that was sent").toEqual(["ann", "bea"]);
      expect(madeInOfCall(call), "a stroke card that did not say was given the page's").toBeNull();
    }
  });

  it("M2c, the stroke card. a copy FOR this draw that does not say is laid on the card and sent with this page's word", async () => {
    await strokePage(JSON.stringify({ ...FOR_THIS_DRAW, strokes: [5, 4, 5, n, n, n] }));
    expect(club.calls.length, "CONTROL: the copy was sent").toBeGreaterThan(0);
    for (const call of club.calls) {
      expect((call[1] as unknown[]).slice(0, 3), "CONTROL: with the strokes it holds").toEqual([5, 4, 5]);
      expect(pairOf(call), "a stroke card for this draw was sent without the pair").toEqual(["cat", "ann"]);
      expect(madeInOfCall(call), "a stroke card for this draw was sent as it was found, not with this page's word").toBe("e1");
    }
    expect((drawn.strokes as Struck).cards.me.slice(0, 3), "a stroke card for this draw was not laid on the screen").toEqual([5, 4, 5]);
  });

  /** The round code's page for Ann on Cat v Ann: event e1, round s1, with what this phone holds. */
  async function roundCodePage(kept: Record<string, string>, more: Record<string, unknown> = {}) {
    await open(null, "offline", match, keptBy("ann", "code"));
    phone.show(createElement("i"));
    phone.kept.clear();
    for (const [key, copy] of Object.entries(kept)) phone.kept.set(key, copy);
    club.calls = [];
    roundCode.sent = [];
    const Step = PlayMatchStep as unknown as ComponentType<Record<string, unknown>>;
    phone.show(
      createElement(Step, {
        stage: "score", match, holes: 6, pars: [4, 4, 4, 4, 4, 4], stageId: "s1", playerId: "ann", playerName: "zz-Ann",
        roundLabel: "Final", eventName: "zz-Club", eventId: "e1",
        sides: { ids: ["cat", "ann"], names: ["zz-Cat", "zz-Ann"] }, drawnAgain: true, ...more,
      }),
    );
    await wait(1_000);
  }
  const strokeCard = { strokes: [n, n, n, n, n, n], shots: [0, 0, 0, 0, 0, 0], sideBall: false, pickUps: false };
  const saysAll = (door: "holes" | "result" | "card", made: string, why: string) => {
    const sent = roundCode.sent.filter((s) => s.door === door);
    expect(sent.length, `CONTROL: the round code's ${door} save was called`).toBeGreaterThan(0);
    for (const s of sent) expect(s.opts.madeIn, why).toBe(made);
  };

  it("M4. the round code hands on the copy's own word: the holes", async () => {
    await roundCodePage({ [KEY]: madeElsewhere("e0|s0") });
    saysAll("holes", "e0|s0", "the round code's holes do not say where their copy was made");
  });

  it("M4. the round code hands on the copy's own word: one player's stroke card", async () => {
    await roundCodePage({ [pendingKey("s1", "ann:m1")]: JSON.stringify({ ...STROKES_ELSEWHERE, madeIn: "e0|s0" }) }, { strokeCard });
    saysAll("card", "e0|s0", "the round code's stroke card does not say where its copy was made");
  });

  it("M4. the round code hands on the copy's own word: every ball a group's scorer keeps", async () => {
    await roundCodePage({ [pendingKey("s1", "ann:m1")]: JSON.stringify({ ...STROKES_ELSEWHERE, madeIn: "e0|s0" }) }, {
      strokeCard,
      group: { members: [], me: "ann", keeperId: "ann", keeperName: "zz-Ann", epoch: 1 },
      strokeBalls: [{ id: "cat", name: "zz-Cat", card: strokeCard }, { id: "ann", name: "zz-Ann", card: strokeCard }],
    });
    saysAll("card", "e0|s0", "a ball the group's scorer keeps does not say where its copy was made");
    expect(roundCode.sent.filter((s) => s.door === "card").map((s) => s.opts.playerId), "CONTROL: it is the scorer's own-ball wrapper that was called").toContain("ann");
  });

  it("M4. a Final result is pressed on this page, outside the queue: it says THIS page (e1|s1)", async () => {
    await roundCodePage({});
    club.answer = "ok";
    pressResult();
    await wait(1_000);
    saysAll("result", "e1|s1", "the round code's result does not say where it was pressed");
  });

  /** W1 to W4 (23 Dec 2026): from its first tap a copy says whose it is, so none without an owner is ever on a phone. */
  const DOORS = [
    { on: "My match", door: "me" as const, made: "e1" },
    { on: "the round code", door: "code" as const, made: "e1|s1" },
  ];
  /** What a copy says beyond its cells, its read (and whether that read is a Final result: `over`), its pair and where it was made. */
  const saysOf = (key: string) => {
    const { strokes, read, over: _over, seen, names, madeIn, ...rest } = JSON.parse(phone.kept.get(key) ?? "{}") as Record<string, unknown>;
    expect([strokes, read, seen, names].every(Array.isArray), "CONTROL: the copy is on the phone, with its pair").toBe(true);
    return { madeIn, rest };
  };
  /** The save is handed the pair and where the copy was made after its read, and nothing else. */
  const handedNoMore = (made: string | null) => {
    expect(club.calls.length, "CONTROL: the copy was sent").toBeGreaterThan(0);
    for (const call of club.calls) expect(call.slice(3), "a save was handed more than the pair and where the copy was made").toEqual([["cat", "ann"], ...(made === null ? [] : [made])]);
  };

  it.each(DOORS)("W1. a tap ($on): the copy says who pressed, by which door, what the match is called and its first hole; the save is handed none of it", async ({ door, made }) => {
    await open(null, "offline", match, keptBy("ann", door));
    tap(1, "B");
    await wait(1_000);
    // A card from the 1st does not say so: only the 10th is written.
    expect(saysOf(KEY)).toEqual({ madeIn: made, rest: { by: { door, playerId: "ann", eventId: "e1", stageId: "s1" }, matchWord: "final" } });
    handedNoMore(made);
    phone.show(createElement("i"));
    phone.kept.clear();
    phone.show(createElement(Keeper, { ...keeper(match, keptBy("ann", door)).props, firstHole: 10 }));
    await wait(10);
    tap(1, "B");
    await wait(1_000);
    expect(saysOf(KEY).rest, "a card from the 10th does not say where it starts").toEqual({ by: { door, playerId: "ann", eventId: "e1", stageId: "s1" }, matchWord: "final", firstHole: 10 });
  });

  it.each(DOORS)("W2. a stroke card Ann keeps for Cat ($on): the copy says the same, and names Cat; `by` is Ann; the save is handed none of it", async ({ door, made }) => {
    await strokePage(null, { holderId: "cat", holderName: "zz-Cat", firstHole: 10, kept: keptBy("ann", door) });
    act(() => (drawn.strokes as Struck).onSet("me", 0, 5));
    await wait(1_000);
    expect(saysOf(pendingKey("s1", "cat:m1"))).toEqual({
      madeIn: made,
      rest: { by: { door, playerId: "ann", eventId: "e1", stageId: "s1" }, matchWord: "final", firstHole: 10, holder: "zz-Cat" },
    });
    handedNoMore(made);
  });

  it("W3. the desk (kept: null): neither card's copy says anything of whose it is", async () => {
    await open(null, "offline", match, null);
    tap(1, "B");
    await wait(1_000);
    expect(saysOf(KEY)).toEqual({ madeIn: undefined, rest: {} });
    handedNoMore(null);
    phone.close();
    await strokePage(null, { firstHole: 10, kept: null });
    act(() => (drawn.strokes as Struck).onSet("me", 0, 5));
    await wait(1_000);
    expect(saysOf(pendingKey("s1", "ann:m1"))).toEqual({ madeIn: undefined, rest: {} });
    handedNoMore(null);
  });

  it.each([
    { card: "the holes", door: "holes" as const, more: {} },
    { card: "one player's stroke card", door: "card" as const, more: { strokeCard } },
    {
      card: "a ball the group's scorer keeps",
      door: "card" as const,
      more: {
        strokeCard,
        group: { members: [], me: "ann", keeperId: "ann", keeperName: "zz-Ann", epoch: 1 },
        strokeBalls: [{ id: "cat", name: "zz-Cat", card: strokeCard }, { id: "ann", name: "zz-Ann", card: strokeCard }],
      },
    },
  ])("W4. the round code's own save is handed none of it: $card", async ({ door, more }) => {
    await roundCodePage({}, { matchWord: "final", firstHole: 10, ...more });
    if (door === "holes") tap(1, "B");
    else act(() => (drawn.strokes as Struck).onSet("me", 0, 5));
    await wait(1_000);
    // Whichever of the scorer's two balls was drawn last took the score: one copy is on the phone, and Ann pressed.
    const copies = [...phone.kept.keys()].filter((k) => k.startsWith(pendingKey("s1", "")));
    expect(copies, "CONTROL: one copy is on the phone").toHaveLength(1);
    expect(saysOf(copies[0]).rest, "CONTROL: the copy says it").toMatchObject({ by: { door: "code", playerId: "ann", eventId: "e1", stageId: "s1" }, matchWord: "final", firstHole: 10 });
    const sent = roundCode.sent.filter((s) => s.door === door);
    expect(sent.length, "CONTROL: the round code's save was called").toBeGreaterThan(0);
    for (const s of sent) expect(Object.keys(s.opts).filter((k) => ["by", "matchWord", "firstHole", "holder"].includes(k)), "the save was handed what is for the phone alone").toEqual([]);
  });

  it("M5. /entry keeps no copy for anybody (kept: null): no save says where it was made", async () => {
    await open(null, "offline", match, null);
    tap(1, "B");
    await wait(1_000);
    expect(club.calls.length, "CONTROL: the tap was sent").toBeGreaterThan(0);
    for (const call of club.calls) {
      expect(pairOf(call), "CONTROL: the pair still goes from /entry").toEqual(["cat", "ann"]);
      expect(madeInOfCall(call), "/entry sent the page's event: it keeps no copy, and has nowhere to name").toBeNull();
    }
  });
});

describe("1-l on the phone (Golf, 23 Dec, item 6; RED on main): the retry stops, the copy stays, the chip reads Not saved", () => {
  /** Bea's old page: the final as she drew it, Ann v Bea. */
  const oldPage = { ...match, aId: "ann", bId: "bea", aName: "zz-Ann", bName: "zz-Bea" };
  it("Bea taps hole 1 on a backfilled final she is not in now: answered once, never sent again, kept on the phone, 'Not saved' (never 'Not sent')", async () => {
    const kept = notTakenKey("s1", "match-a:m1");
    await open(null, "finalKept", oldPage, keptBy("bea"));
    tap(1, "A");
    await wait(1_000);
    expect(club.calls.length, "CONTROL: the tap went to the club once").toBe(1);
    await wait(RETRY_EVERY_MS * 4 + 5_000);
    expect(club.calls.length, "a final answer is still in the send queue: a retry that never ends (item 6)").toBe(1);
    // Retry stop, section 2: the copy MOVES to its own key; the send queue's key is EMPTY.
    expect(phone.kept.has(kept), "the copy left the phone: nothing was saved and no line was written, so it is the only record").toBe(true);
    expect(phone.kept.has(KEY), "the stopped copy was left under the send queue's key: the next mount sends it again (Retry stop, section 2)").toBe(false);
    const mark = phone.find("hole 1's mark", (x) => x.getAttribute("data-hole-sync") !== null);
    expect(mark.textContent, "hole 1 does not read Not saved").toMatch(/Not saved/);
    expect(mark.textContent, "'Not sent' promises another try (item 6)").not.toMatch(/Not sent/);
    expect(phone.text(), "1-l's words are not on the screen").toContain(NOT_IN_IT);
  });
});

/**
 * RETRY STOP, rows R1 to R8 (Principal Engineer, Fable, 23 Dec, design section "Retry stop", section 6). RED on main unless
 * CONTROL: main has no mark, so a "kept" answer is a plain refusal, sent again every 15 s.
 */
describe("Retry stop: a kept answer stops the retry, the copy moves to its own key, the line says Not saved (RED on main unless CONTROL)", () => {
  const oldPage = { ...match, aId: "ann", bId: "bea", aName: "zz-Ann", bName: "zz-Bea" };
  /** Bea's tap answered 1-l, with the mark: the starting point of R1, R2 and R3. */
  async function stopped() {
    await open(null, "finalKept", oldPage, keptBy("bea"));
    tap(1, "A");
    await wait(1_000);
    expect(club.calls.length, "CONTROL: the tap went to the club once").toBe(1);
  }

  it("R1. after the stop, the signal coming back sends nothing", async () => {
    await stopped();
    await fire("online");
    await wait(1_000);
    await fire("online");
    await wait(RETRY_EVERY_MS + 5_000);
    expect(club.calls.length, "the signal came back and the stopped copy was sent again (the send still held it: fact a)").toBe(1);
  });

  it("R2. a second mount sends nothing; the copy is still kept; the stored sentence is shown above the card", async () => {
    const kept = notTakenKey("s1", "match-a:m1");
    await stopped();
    phone.show(createElement("i"));
    phone.show(keeper(oldPage, keptBy("bea")));
    await wait(RETRY_EVERY_MS * 2 + 5_000);
    expect(club.calls.length, "sent again on the second mount: the stopped copy was left in the send queue (Retry stop, section 2)").toBe(1);
    expect(phone.kept.has(kept), "the kept copy went on the second mount: it is the only record").toBe(true);
    expect(phone.text(), "after a reload the keeper does not say why this card was not saved (Retry stop, section 3, last bullet)").toContain(NOT_IN_IT);
  });

  it("R3. the status line is 'Not saved. <the sentence>', never Sent, Not sent or Try saving again", async () => {
    await stopped();
    const lines = statusLines();
    expect(lines.some((t) => t.includes(`Not saved. ${NOT_IN_IT}`)), `the status line is not 'Not saved. <the sentence>' (it reads ${JSON.stringify(lines)})`).toBe(true);
    for (const t of lines) expect(t, "the status line promises a send the club will never take (Retry stop, section 3)").not.toMatch(/\bsent\b|try saving again/i);
  });

  it("R4. the stroke keeper: answered once, never sent again, the copy moved to its own key, 'Not saved'", async () => {
    const kept = notTakenKey("s1", "bea:m1");
    await open(null, "finalKept", oldPage, keptBy("bea"));
    const Stroke = MatchStrokeKeeper as unknown as ComponentType<Record<string, unknown>>;
    phone.show(createElement("i"));
    phone.show(
      createElement(Stroke, {
        match: oldPage, card: { strokes: [n, n, n, n, n, n], shots: [0, 0, 0, 0, 0, 0], sideBall: false, pickUps: false },
        holes: 6, pars: [4, 4, 4, 4, 4, 4], yards: [], strokeIndex: [1, 2, 3, 4, 5, 6], firstHole: 1, stageId: "s1",
        holderId: "bea", holderName: "zz-Bea", save, kept: keptBy("bea"),
        sides: { ids: ["ann", "bea"], names: ["zz-Ann", "zz-Bea"] }, drawnAgain: true,
      }),
    );
    await wait(10);
    act(() => (drawn.strokes as Struck).onSet("me", 0, 5));
    await wait(1_000);
    expect(club.calls.length, "CONTROL: hole 1 went to the club once").toBe(1);
    await wait(RETRY_EVERY_MS * 4 + 5_000);
    expect(club.calls.length, "the stroke card's kept answer is still in the send queue (the mark dropped by the keeper or `sendAgainstBase`)").toBe(1);
    expect(phone.kept.has(kept), "the stroke card's copy left the phone").toBe(true);
    expect(phone.kept.has(pendingKey("s1", "bea:m1")), "the stroke card's stopped copy was left in the send queue").toBe(false);
    const mark = phone.find("hole 1's mark", (x) => x.getAttribute("data-hole-sync") !== null);
    expect(mark.textContent, "the stroke card's hole 1 does not read Not saved").toMatch(/Not saved/);
  });

  it("R4. the round code's wrapper (PlayMatchStep): the mark survives its rebuild of the answer", async () => {
    const kept = notTakenKey("s1", "match-a:m1");
    await open(null, "finalKept", oldPage, keptBy("bea", "code"));
    const Step = PlayMatchStep as unknown as ComponentType<Record<string, unknown>>;
    phone.show(createElement("i"));
    phone.show(
      createElement(Step, {
        stage: "score", match: oldPage, holes: 6, pars: [4, 4, 4, 4, 4, 4], stageId: "s1", playerId: "bea", playerName: "zz-Bea",
        roundLabel: "Final", eventName: "zz-Club", eventId: "e1",
        sides: { ids: ["ann", "bea"], names: ["zz-Ann", "zz-Bea"] }, drawnAgain: true,
      }),
    );
    await wait(10);
    tap(1, "A");
    await wait(1_000);
    expect(club.calls.length, "CONTROL: the round code's tap went to the club once").toBe(1);
    await wait(RETRY_EVERY_MS * 4 + 5_000);
    expect(club.calls.length, "the round code's wrapper dropped the mark: the kept answer is sent again every 15 s").toBe(1);
    expect(phone.kept.has(kept), "the round code's copy left the phone").toBe(true);
    expect(phone.kept.has(KEY), "the round code's stopped copy was left in the send queue").toBe(false);
  });

  it("R5. the store refuses the kept write: the copy is still under the send queue's key (never a moment on neither)", async () => {
    const kept = notTakenKey("s1", "match-a:m1");
    await open(null, "finalKept", oldPage, keptBy("bea"), (k) => k === kept);
    tap(1, "A");
    await wait(1_000);
    expect(club.calls.length, "CONTROL: the tap went to the club once").toBe(1);
    expect(phone.kept.has(kept), "CONTROL: the store refused the kept copy").toBe(false);
    expect(phone.kept.has(KEY), "the send queue's copy was removed before the kept copy was written: on neither phone key nor club (Retry stop, section 2)").toBe(true);
  });

  it("R6. a newer card pushed while the send was out is sent, and the kept copy is the newer", async () => {
    const kept = notTakenKey("s1", "match-a:m1");
    await open(null, "hold", oldPage, keptBy("bea"));
    tap(1, "A");
    await wait(1_000);
    expect(club.calls.length, "CONTROL: hole 1 is out").toBe(1);
    club.answer = "finalKept";
    tap(2, "H");
    await wait(1_000);
    await act(async () => club.release?.(FINAL_KEPT_ANSWER));
    await wait(2_000);
    expect(club.calls.length, "the card pushed while hole 1 was out was never sent: the stop took a newer copy than the one answered").toBe(2);
    expect((club.calls[1][1] as HoleResult[]).slice(0, 2), "the newer card does not hold both holes").toEqual(["A", "H"]);
    const mine = keptRecords(kept).filter((r) => r.matchId === undefined || r.matchId === "m1");
    expect(mine, "the newer kept copy did not replace the older for the same pair, door and player").toHaveLength(1);
    expect((mine[0].copy?.strokes ?? []).slice(0, 2), "the kept copy is the older one: hole 2 is on neither").toEqual(["A", "H"]);
  });

  it("R7. refused for good, then the signal comes back: nothing is sent", async () => {
    await open(null, "forGood");
    tap(1, "B");
    await wait(1_000);
    expect(club.calls.length, "CONTROL: the tap went to the club once").toBe(1);
    await fire("online");
    await wait(1_000);
    await fire("online");
    await wait(RETRY_EVERY_MS + 5_000);
    expect(club.calls.length, "refused for good, and the signal coming back sent it again (Retry stop, section 7, fault 2's twin for 4.4)").toBe(1);
  });

  it("R8. CONTROL: no signal, then signal: sent again (a network failure is no answer; green on main, stays green)", async () => {
    await open(null, "offline");
    tap(1, "B");
    await wait(1_000);
    expect(club.calls.length, "CONTROL: the tap was tried").toBe(1);
    club.answer = "ok";
    await fire("online");
    await wait(500);
    expect(club.calls.length, "no signal, then signal: the tap was not sent again (a TypeError was read as a stop)").toBeGreaterThan(1);
  });

  /**
   * R9 (QA's ruling on RS1, 24 Dec). The next hole after a stop is a new wait, and its clock starts with it. By hand: hole 1 was
   * refused for good, hole 2 is typed with the club unreachable, so 2 holes are on this phone and nowhere else; 31 minutes is
   * past the half hour at which a card of one or two holes says so. Without the clock the line read "Saving…" to the end of the round.
   */
  const LONG_WAIT_SAID = /^2 holes are only on this phone\. Nothing has reached the club for a while\. .*Show this card to the committee\.$/;
  it.each([
    { row: "R9. hole 1 refused for good, then hole 2 typed", first: "finalKept" as const },
    { row: "R9. CONTROL: the same two holes, and no stop", first: "offline" as const },
  ])("$row with the club unreachable: 31 minutes on, the status line says nothing has reached the club", async ({ first }) => {
    await open(null, first, oldPage, keptBy("bea"));
    tap(1, "A");
    await wait(1_000);
    expect(club.calls.length, "CONTROL: hole 1 went to the club once").toBe(1);
    expect(statusLines().some((t) => t.startsWith("Not saved.")), "CONTROL: only the refusal for good stops the card").toBe(first === "finalKept");
    club.answer = "offline";
    tap(2, "H");
    await wait(1_000);
    expect((club.calls[club.calls.length - 1][1] as HoleResult[]).slice(0, 2), "CONTROL: hole 2 was tried, with hole 1").toEqual(["A", "H"]);
    expect(statusLines().filter((t) => LONG_WAIT_SAID.test(t)), "CONTROL: a second after the tap it is no long wait").toEqual([]);
    await wait(31 * 60_000);
    const lines = statusLines();
    expect(lines.some((t) => LONG_WAIT_SAID.test(t)), `31 minutes with nothing reaching the club, and the status line does not say so (it reads ${JSON.stringify(lines)})`).toBe(true);
  });
});
