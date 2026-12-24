import { createElement, type ComponentType } from "react";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MatchKeeper } from "@/components/MatchKeeper";
import { MatchStrokeKeeper } from "@/components/MatchStrokeKeeper";
import { forgetUnsent } from "@/components/usePlayKeeper";
import * as keptCopies from "@/lib/domain/kept-copies";
import * as pendingCard from "@/lib/domain/pending-card";
import { pendingKey, RETRY_EVERY_MS } from "@/lib/domain/pending-card";
import type { HoleResult } from "@/lib/domain/types";
import { act, pressable } from "./pressable";

/**
 * A CARD THE CLUB DID NOT TAKE IS SHOWN, NEVER SENT, AND GOES ONLY WHEN THE PLAYER REMOVES IT. HARD CASES WRITTEN BEFORE THE
 * BUILD (Test Engineer, 23 Dec 2026). Golf ruling `golf-ruling-redraw-race-2026-12-22.md`, "Kept card, Fable, 23 Dec" (K1 to
 * K8, its words, its five planted faults); design `design-redraw-race-final-2026-12-22.md`, "Kept copies on both doors,
 * Fable, 23 Dec" (KC1 to KC11, the record, `keptCopiesFor`, `KeptCards`). RED on main: none of it exists.
 *
 * THE JOURNEY: the play-off for third, zz-Cal v zz-Dee, is taken down while a phone holds three holes for it (hole 1 won by
 * Cal, hole 2 halved, hole 3 won by Dee). The club answers 3-c with the mark (`stopped: "kept"`) and the instant it did not
 * take them. The match is gone, so no keeper is drawn for it again; what the player finds is ONE block, at the top of
 * `/me/match` (or of the round code's page), in the ruling's words, in this order:
 *   1. `Not saved: kept on this phone only`
 *   2. `zz-Cal v zz-Dee, play-off for third`
 *   3. the club's sentence, as stored
 *   4. `Hole 1 won by zz-Cal, hole 2 halved, hole 3 won by zz-Dee.`
 *   5. `Not taken by the club at 14:05 on Sat 19 Dec.` (the CLUB's clock, `date-words`)
 *   6. `The club does not have this. Show this screen to the club. It will not be sent again.`
 *   7. ONE press, Remove from this phone, which asks first (Remove / Keep).
 *
 * WHO SEES IT ("Kept copies", section 4): `/me/match` lists a record whose `by.eventId` and `by.playerId` are the reader's,
 * whichever door kept it; the round code lists only `by.door === "code"` with its own `stageId` and `playerId`. Not
 * symmetric on purpose: the weaker door never opens what the stronger one kept.
 *
 * Every new name (`KeptCards`, `keptCopiesFor`, `notTakenKey`, the keepers' `kept` prop) is reached through the ONE adapter
 * below; a builder whose names differ changes those lines only. The page placements (top of main in every return of
 * `/me/match`; above `Screen` in `PlayClient`), the reload with no signal and the 320 px width are browser rows, written
 * against PR 2's head.
 */
type Drawn = { holes: HoleResult[]; onPick?: (hole: number, v: HoleResult) => void };
type Struck = { onSet: (id: string, hole: number, v: number) => void };
const drawn = vi.hoisted(() => ({ now: null as unknown, strokes: null as unknown }));
vi.mock("@/components/HoleResultCard", () => ({ HoleResultCard: (p: unknown) => ((drawn.now = p), null) }));
vi.mock("@/components/HoleByHoleCard", () => ({ HoleByHoleCard: (p: unknown) => ((drawn.strokes = p), null) }));

const n = null;
const E1 = "zz-event-1";
const S1 = "zz-stage-1";
const CAL = "zz-cal-id";
const DEE = "zz-dee-id";
const ANN = "zz-ann-id";
const BEA = "zz-bea-id";

/** The ruling's words ("Kept card, Fable, 23 Dec", the list). */
const HEADING = "Not saved: kept on this phone only";
const THREE_C = "This match is no longer on the club's list, so nothing was saved. Your card is still on this phone: show it to the club.";
const NOT_IN_IT = "This final was drawn again and you are not in it: it is now zz-Cat v zz-Ann. Nothing was saved.";
const PAIR = "zz-Cal v zz-Dee, play-off for third";
const HOLES = "Hole 1 won by zz-Cal, hole 2 halved, hole 3 won by zz-Dee.";
const WHEN = "Not taken by the club at 14:05 on Sat 19 Dec.";
const SHOW = "The club does not have this. Show this screen to the club. It will not be sent again.";
const ASK = "Remove this card from this phone? The club does not have it.";
/** The club's instant on the answer: 14:05 in London on Saturday 19 December 2026. */
const CLUB_AT = "2026-12-19T14:05:00.000Z";
const LONDON = "Europe/London";

/* ── THE ONE ADAPTER ───────────────────────────────────────────────────────────────────────────────────────────────── */

type Reader = { door: "me"; eventId: string; playerId: string } | { door: "code"; eventId: string; stageId: string; playerId: string };
type KeptBy = { door: "me" | "code"; playerId: string; eventId: string; stageId: string; matchWord: string };
/** The kept copy's key (Retry stop, section 2). */
function notTakenKey(stageId: string, id: string): string {
  const made = (pendingCard as unknown as Record<string, unknown>).notTakenKey;
  expect(typeof made, "pending-card.ts has no notTakenKey (Retry stop, section 2)").toBe("function");
  return (made as (s: string, i: string) => string)(stageId, id);
}
/** ONE reader (Kept copies, section 3): `keptCopiesFor(reader, store)`, newest first. */
function keptCopiesFor(reader: Reader, store: unknown): Array<{ matchId?: string; kind?: string; at?: string }> {
  const read = (keptCopies as unknown as Record<string, unknown>).keptCopiesFor;
  expect(typeof read, "kept-copies.ts has no keptCopiesFor (Kept copies, section 3: ONE reader of the kept records)").toBe("function");
  return (read as (r: Reader, s: unknown) => Array<{ matchId?: string; kind?: string; at?: string }>)(reader, store);
}
const KEPT_CARDS = join(process.cwd(), "src", "components", "KeptCards.tsx");
/** ONE client component (Kept copies, section 5): props `reader`, `zone`, `locale`, all REQUIRED. */
async function keptCards(): Promise<ComponentType<Record<string, unknown>>> {
  expect(existsSync(KEPT_CARDS), "src/components/KeptCards.tsx does not exist (Kept copies, section 5: ONE client component)").toBe(true);
  const id = "@/components/KeptCards";
  const mod = (await import(/* @vite-ignore */ id)) as Record<string, unknown>;
  expect(typeof mod.KeptCards, "KeptCards.tsx exports no KeptCards").toBe("function");
  return mod.KeptCards as ComponentType<Record<string, unknown>>;
}
/** The 3-c answer, with the mark and the club's instant (Retry stop, section 1; Kept copies, section 3). */
const keptAnswer = (words: string, at: string = CLUB_AT) => ({ ok: false, error: words, stopped: "kept", at });

/* ── The phone ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

let phone: Awaited<ReturnType<typeof pressable>>;
let club: { calls: unknown[][]; answer: unknown };
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const tap = (hole: number, v: HoleResult) => act(() => (drawn.now as Drawn).onPick?.(hole - 1, v));
const save = async (...args: unknown[]) => {
  club.calls.push(args);
  return club.answer;
};
/** Every request the page makes to anybody: a kept card is never sent, so this stays empty. */
const requests = vi.fn(async () => new Response("{}"));
/** The store whole (`length`, `key`), over `pressable`'s own map, as the kept list is found by its prefix. */
function wholeStore(kept: Map<string, string>) {
  const store = {
    get length() {
      return kept.size;
    },
    key: (i: number) => [...kept.keys()][i] ?? null,
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, String(v)),
    removeItem: (k: string) => void kept.delete(k),
    clear: () => kept.clear(),
  };
  Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true, writable: true });
  return store;
}
let store: ReturnType<typeof wholeStore>;
let heard = new Map<string, Set<(e: unknown) => void>>();
function hearThePage(): void {
  heard = new Map();
  const on = (type: string, f: (e: unknown) => void) => void (heard.get(type) ?? heard.set(type, new Set()).get(type)!).add(f);
  const off = (type: string, f: (e: unknown) => void) => void heard.get(type)?.delete(f);
  Object.defineProperty(globalThis, "addEventListener", { value: on, configurable: true, writable: true });
  Object.defineProperty(globalThis, "removeEventListener", { value: off, configurable: true, writable: true });
}
const fire = (type: "online" | "offline") => act(() => heard.get(type)?.forEach((f) => f({ type })));
const signal = (on: boolean) => Object.defineProperty(globalThis, "navigator", { value: { userAgent: "", onLine: on }, configurable: true, writable: true });

/** The play-off as the phone drew it: Cal side A, Dee side B. */
const playoff = {
  id: "m1", aId: CAL, bId: DEE, aName: "zz-Cal", bName: "zz-Dee", aPlayers: [], bPlayers: [], aTeam: "", bTeam: "",
  aHandicap: 0, bHandicap: 0, holes: [n, n, n, n, n, n],
};
const by = (playerId: string, door: KeptBy["door"] = "me", matchWord = "play-off for third"): KeptBy => ({ door, playerId, eventId: E1, stageId: S1, matchWord });
const me = (playerId: string): Reader => ({ door: "me", eventId: E1, playerId });
const code = (playerId: string, stageId = S1): Reader => ({ door: "code", eventId: E1, stageId, playerId });

const Keeper = MatchKeeper as unknown as ComponentType<Record<string, unknown>>;
const Stroke = MatchStrokeKeeper as unknown as ComponentType<Record<string, unknown>>;
/** The tap card for the play-off, kept for `who` (the keepers' REQUIRED `kept` prop, Kept copies section 3). */
const tapCard = (who: KeptBy, shown: typeof playoff = playoff) =>
  createElement(Keeper, {
    match: shown, holes: 6, pars: [4, 4, 4, 4, 4, 4], stageId: S1, saveHoles: save, saveResult: save,
    sides: { ids: [shown.aId, shown.bId], names: [shown.aName, shown.bName] }, drawnAgain: false, kept: who,
  });
/** The list, as a page draws it once the match is gone. */
async function list(reader: Reader | null, zone = LONDON, locale = "en-GB") {
  const Cards = await keptCards();
  phone.show(createElement("i"));
  phone.show(createElement(Cards, { reader, zone, locale }));
  await wait(10);
}
/** A press is stopped with the mark: the card goes, the record stays (the starting point of K1, K6, KC1, KC5, KC6, KC9). */
async function stoppedOn(who: KeptBy, words: string, taps: Array<[number, HoleResult]>, shown: typeof playoff = playoff) {
  club.answer = keptAnswer(words);
  phone.show(tapCard(who, shown));
  await wait(10);
  for (const [hole, v] of taps) tap(hole, v);
  await wait(1_000);
  expect(club.calls.length, "CONTROL: the card went to the club").toBeGreaterThan(0);
  phone.show(createElement("i"));
  await wait(10);
}
const count = (text: string, words: string) => text.split(words).length - 1;

/** A record as the design writes it ("Kept copies", section 3), for the rows that start from what is on the phone. */
function record(over: Record<string, unknown> = {}) {
  return {
    v: 1,
    by: { door: "me", playerId: CAL, eventId: E1, stageId: S1 },
    matchId: "m1",
    kind: "holes",
    names: ["zz-Cal", "zz-Dee"],
    matchWord: "play-off for third",
    holder: null,
    copy: { strokes: ["A", "H", "B", n, n, n], read: [n, n, n, n, n, n], seen: [CAL, DEE], names: ["zz-Cal", "zz-Dee"] },
    words: THREE_C,
    at: CLUB_AT,
    ...over,
  };
}
const put = (key: string, ...records: unknown[]) => phone.kept.set(key, JSON.stringify(records));

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", requests);
  requests.mockClear();
  drawn.now = null;
  drawn.strokes = null;
  club = { calls: [], answer: { ok: true } };
  phone = await pressable(createElement("i"));
  store = wholeStore(phone.kept);
  hearThePage();
});
afterEach(() => {
  phone?.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("K1 to K8 (Golf, Kept card, 23 Dec; RED on main)", () => {
  it("K1. 3-c answered, the match gone: the block says whose match, which, each hole and when; nothing is sent on load, on online, or in 20 s", async () => {
    await stoppedOn(by(CAL), THREE_C, [[1, "A"], [2, "H"], [3, "B"]]);
    const sent = club.calls.length;
    await list(me(CAL));
    const text = phone.text();
    expect(text, "K1: no block for the card the club did not take (the list reads the send queue's key, or nothing)").toContain(HEADING);
    expect(text, "the block does not say whose match it was (the record was written without names)").toContain(PAIR);
    expect(text, "the club's sentence is not shown as stored").toContain(THREE_C);
    expect(text, "the holes entered are not written out, each with its result").toContain(HOLES);
    expect(text, "line 5 does not say when the club did not take it, by the club's clock").toContain(WHEN);
    expect(text, "line 6 is not the ruling's").toContain(SHOW);
    await fire("online");
    await wait(20_000);
    expect(club.calls.length, "the kept card was sent again after the match was gone").toBe(sent);
    expect(requests, "the list asked the club for something: it reads the device, never the club").not.toHaveBeenCalled();
  });

  it("K2. the signal is lost after the page is drawn: the block is still there and Remove still works", async () => {
    const key = notTakenKey(S1, "match-a:m1");
    put(key, record());
    await list(me(CAL));
    expect(phone.text(), "CONTROL: the block is drawn").toContain(HEADING);
    signal(false);
    await fire("offline");
    await wait(1_000);
    expect(phone.text(), "the block went with the signal: it reads the device, never the club").toContain(HEADING);
    phone.press(phone.button("Remove from this phone"));
    phone.press(phone.button("Remove"));
    await wait(10);
    expect(phone.text(), "Remove did nothing with no signal").not.toContain(HEADING);
    expect(phone.kept.has(key), "Remove with no signal left the record on the phone").toBe(false);
  });

  it("K3. Remove from this phone asks first; Keep keeps the block and the key; Remove takes both, and they stay gone after a reload", async () => {
    const key = notTakenKey(S1, "match-a:m1");
    put(key, record());
    await list(me(CAL));
    phone.press(phone.button("Remove from this phone"));
    expect(phone.text(), "Remove did not ask first (the record is the only place those figures are)").toContain(ASK);
    expect(phone.kept.has(key), "the record went before the player answered the question").toBe(true);
    phone.press(phone.button("Keep"));
    await wait(10);
    expect(phone.text(), "Keep took the block away").toContain(HEADING);
    expect(phone.kept.has(key), "Keep removed the record").toBe(true);
    phone.press(phone.button("Remove from this phone"));
    phone.press(phone.button("Remove"));
    await wait(10);
    expect(phone.text(), "Remove left the block").not.toContain(HEADING);
    expect(phone.kept.has(key), "Remove left the record on the phone").toBe(false);
    await list(me(CAL));
    expect(phone.text(), "the removed card came back after a reload").not.toContain(HEADING);
  });

  it("K4. another player signed in on the same phone: no block, and the record stays", async () => {
    const key = notTakenKey(S1, "match-a:m1");
    put(key, record());
    await list(me(ANN));
    expect(phone.text(), "another player's kept card was shown (the list is not filtered by player)").not.toContain(HEADING);
    expect(phone.kept.has(key), "another player's reading removed the record").toBe(true);
    await list(me(CAL));
    expect(phone.text(), "CONTROL: the owner sees it on the same phone").toContain(HEADING);
  });

  it("K5. the block holds exactly one press before the question, none named Send, Try, Save or Open, and no card with cells", async () => {
    put(notTakenKey(S1, "match-a:m1"), record());
    await list(me(CAL));
    const presses = phone.box.all().filter((x) => x.nodeName === "BUTTON" || x.nodeName === "A");
    expect(presses.map((x) => x.getAttribute("aria-label") ?? x.textContent), "the block is not one press, Remove from this phone").toEqual(["Remove from this phone"]);
    for (const p of presses) expect(p.textContent, "a press that would send, retry, save or open a card the club will never take").not.toMatch(/send|try|save|open/i);
    expect(phone.box.all().filter((x) => x.nodeName === "INPUT"), "the block draws boxes a person could type in").toEqual([]);
    expect(drawn.now, "the block draws the card with live cells (cells invite a tap)").toBeNull();
  });

  it("K6. 1-l: Bea, no longer in the final, reloads /me/match: her kept copy is listed with 1-l's sentence", async () => {
    const final = { ...playoff, aId: ANN, bId: BEA, aName: "zz-Ann", bName: "zz-Bea" };
    await stoppedOn(by(BEA, "me", "final"), NOT_IN_IT, [[1, "A"]], final);
    await list(me(BEA));
    const text = phone.text();
    expect(text, "Bea's kept copy is not listed").toContain(HEADING);
    expect(text, "not the pair and the round's word Bea's card was for").toContain("zz-Ann v zz-Bea, final");
    expect(text, "not 1-l's sentence, as stored").toContain(NOT_IN_IT);
    expect(text, "the hole Bea entered is not written out").toContain("Hole 1 won by zz-Ann.");
  });

  it("K7. two kept copies for different pairs: two blocks, newest first", async () => {
    put(notTakenKey(S1, "match-a:m1"), record({ at: "2026-12-19T14:05:00.000Z" }));
    put(
      notTakenKey(S1, "match-a:m2"),
      record({
        matchId: "m2", names: ["zz-Cal", "zz-Eve"], matchWord: "final", at: "2026-12-19T15:30:00.000Z",
        copy: { strokes: ["B", n, n, n, n, n], read: [n, n, n, n, n, n], seen: [CAL, "zz-eve-id"], names: ["zz-Cal", "zz-Eve"] },
      }),
    );
    await list(me(CAL));
    const text = phone.text();
    expect(count(text, HEADING), "two kept copies for different pairs are not two blocks").toBe(2);
    expect(text.indexOf("zz-Cal v zz-Eve, final"), "the newer kept copy is not first").toBeLessThan(text.indexOf(PAIR));
    expect(text.indexOf("zz-Cal v zz-Eve, final"), "CONTROL: the newer block is on the screen").toBeGreaterThanOrEqual(0);
  });
});

describe("KC1 to KC11 (Principal Engineer, Kept copies on both doors, 23 Dec; RED on main)", () => {
  it("KC1. round code, 3-c answered, the match gone: the round code's page lists it; nothing is sent on load, on online, or in 20 s", async () => {
    await stoppedOn(by(CAL, "code"), THREE_C, [[1, "A"], [2, "H"], [3, "B"]]);
    const sent = club.calls.length;
    await list(code(CAL));
    const text = phone.text();
    expect(text, "the round code's page does not list the card its door kept").toContain(HEADING);
    for (const line of [PAIR, THREE_C, HOLES, WHEN]) expect(text, `the round code's block lacks: ${line}`).toContain(line);
    await fire("online");
    await wait(20_000);
    expect(club.calls.length, "a kept card was sent again from the round code's page").toBe(sent);
    expect(requests, "the round code's list asked the club for something").not.toHaveBeenCalled();
  });

  it("KC2. same phone, same code, ANOTHER name taken: no block, the key still there. KC2b: the same player under another round's code: no block", async () => {
    const key = notTakenKey(S1, "match-a:m1");
    put(key, record({ by: { door: "code", playerId: CAL, eventId: E1, stageId: S1 } }));
    await list(code(DEE));
    expect(phone.text(), "KC2: another name taken on the same code sees the first name's kept card").not.toContain(HEADING);
    expect(phone.kept.has(key), "KC2: another name's reading removed the record").toBe(true);
    await list(code(CAL, "zz-stage-2"));
    expect(phone.text(), "KC2b: the same player under ANOTHER round's code sees it (the reader ignores stageId)").not.toContain(HEADING);
    await list(code(CAL));
    expect(phone.text(), "CONTROL: the name that kept it, on that round's code, sees it").toContain(HEADING);
  });

  it("KC3. the code session ended: nobody is named, nothing is listed, nothing removed; the same name taken again: the block is back", async () => {
    const key = notTakenKey(S1, "match-a:m1");
    put(key, record({ by: { door: "code", playerId: CAL, eventId: E1, stageId: S1 } }));
    await list(null);
    expect(phone.text(), "a page with no session listed somebody's kept card").not.toContain(HEADING);
    expect(phone.kept.has(key), "the session ending removed the record").toBe(true);
    await list(code(CAL));
    expect(phone.text(), "the same name taken again: the block is not back").toContain(HEADING);
  });

  it("KC4. kept at the round code, Cal signs in: /me/match lists it. Kept at /me/match by signed-in Dee, Dee's name taken by code: NO block", async () => {
    put(notTakenKey(S1, "match-a:m1"), record({ by: { door: "code", playerId: CAL, eventId: E1, stageId: S1 } }));
    await list(me(CAL));
    expect(phone.text(), "a copy kept by code under Cal's name is not listed when Cal signs in (the stronger door reads the weaker's)").toContain(HEADING);
    phone.kept.clear();
    put(notTakenKey(S1, "match-a:m1"), record({ by: { door: "me", playerId: DEE, eventId: E1, stageId: S1 } }));
    await list(code(DEE));
    expect(phone.text(), "a copy kept by signed-in Dee is opened by a round code and a name picked from a list (the code reader ignores by.door)").not.toContain(HEADING);
    await list(me(DEE));
    expect(phone.text(), "CONTROL: signed-in Dee sees it").toContain(HEADING);
  });

  it("KC5. two players, one phone, the SAME tap match, each stopped in turn: each sees exactly their own; one's Remove leaves the other's", async () => {
    await stoppedOn(by(CAL), THREE_C, [[1, "A"]]);
    await stoppedOn(by(DEE), THREE_C, [[2, "H"]]);
    await list(me(CAL));
    expect(count(phone.text(), HEADING), "Cal does not see exactly one block").toBe(1);
    expect(phone.text(), "the first player's kept card was replaced").toContain("Hole 1 won by zz-Cal.");
    expect(phone.text(), "Cal is shown Dee's card").not.toContain("Hole 2 halved.");
    await list(me(DEE));
    expect(count(phone.text(), HEADING), "Dee does not see exactly one block").toBe(1);
    expect(phone.text(), "Dee's kept card is not shown").toContain("Hole 2 halved.");
    phone.press(phone.button("Remove from this phone"));
    phone.press(phone.button("Remove"));
    await wait(10);
    await list(me(CAL));
    expect(phone.text(), "Dee's Remove took Cal's kept card too (Remove deletes the whole key)").toContain("Hole 1 won by zz-Cal.");
  });

  it("KC6. a scorer keeping another ball on stroke cards, stopped: listed for the scorer; line 4 names the ball's player", async () => {
    club.answer = keptAnswer(THREE_C);
    phone.show(
      createElement(Stroke, {
        match: playoff, card: { strokes: [n, n, n, n, n, n], shots: [0, 0, 0, 0, 0, 0], sideBall: false, pickUps: false },
        holes: 6, pars: [4, 4, 4, 4, 4, 4], yards: [], strokeIndex: [1, 2, 3, 4, 5, 6], firstHole: 1, stageId: S1,
        holderId: DEE, holderName: "zz-Dee", save, kept: by(CAL, "code"),
        sides: { ids: [CAL, DEE], names: ["zz-Cal", "zz-Dee"] }, drawnAgain: false,
      }),
    );
    await wait(10);
    act(() => (drawn.strokes as Struck).onSet("me", 0, 5));
    act(() => (drawn.strokes as Struck).onSet("me", 1, 4));
    await wait(1_000);
    expect(club.calls.length, "CONTROL: Dee's card went to the club").toBeGreaterThan(0);
    expect(phone.kept.has(pendingKey(S1, `${DEE}:m1`)), "CONTROL: the stopped card left the send queue").toBe(false);
    await list(code(CAL));
    expect(phone.text(), "the scorer's kept card is not listed for the scorer (by.playerId taken from the ball's holder)").toContain(HEADING);
    expect(phone.text(), "line 4 does not name the ball's player").toContain("zz-Dee's scores, hole 1: 5, hole 2: 4.");
    await list(code(DEE));
    expect(phone.text(), "the ball's player, by code, sees the scorer's kept card").not.toContain(HEADING);
  });

  it("KC7. keptCopiesFor: an entry that is not an object, has no `by`, or another `v` is listed for nobody and is still in the store", () => {
    const key = notTakenKey(S1, "match-a:m1");
    const bad = notTakenKey(S1, "match-a:m9");
    // Only the last is whole; each malformed one carries another match id, so a listed one is seen by its id.
    put(key, "zz-not-an-object", { v: 1, matchId: "m2", words: THREE_C }, record({ v: 2, matchId: "m3" }), record({ matchId: "m1" }));
    phone.kept.set(bad, "zz-not json {");
    const before = new Map(phone.kept);
    for (const reader of [me(CAL), me(DEE), code(CAL)]) {
      let listed: Array<{ matchId?: string }> = [];
      expect(() => (listed = keptCopiesFor(reader, store)), "a malformed entry was thrown on").not.toThrow();
      expect(listed.map((r) => r.matchId).filter((m) => m !== "m1"), "a malformed entry was listed").toEqual([]);
    }
    expect(keptCopiesFor(me(CAL), store).map((r) => r.matchId), "CONTROL: the good entry beside them is listed for its owner").toEqual(["m1"]);
    expect(new Map(phone.kept), "reading removed or rewrote a malformed entry: it is never removed").toEqual(before);
  });

  it("KC8. 'the card moved to another phone' (forgetUnsent) leaves the kept record", () => {
    const key = notTakenKey(S1, "match-a:m1");
    put(key, record());
    phone.kept.set(pendingKey(S1, "match-a:m1"), JSON.stringify({ strokes: ["A", n, n, n, n, n], read: [n, n, n, n, n, n] }));
    forgetUnsent(S1, ["match-a:m1", `${CAL}:m1`]);
    expect(phone.kept.has(pendingKey(S1, "match-a:m1")), "CONTROL: the unsent card was forgotten").toBe(false);
    expect(phone.kept.has(key), "forgetUnsent also removed the kept record: the only place those figures are").toBe(true);
  });

  it("KC9. Cal's kept copy for a pair is not laid on Dee's card for the same pair on a shared phone", async () => {
    await stoppedOn(by(CAL), THREE_C, [[1, "A"]]);
    const sent = club.calls.length;
    phone.show(tapCard(by(DEE)));
    await wait(10);
    expect((drawn.now as Drawn).holes.every((h) => h === null), "Cal's kept holes were laid on Dee's card (the mounted keeper reads without the `by` filter)").toBe(true);
    expect(phone.text(), "Cal's kept sentence is shown above Dee's card").not.toContain(THREE_C);
    phone.show(createElement("i"));
    phone.show(tapCard(by(CAL)));
    await wait(RETRY_EVERY_MS + 5_000);
    expect((drawn.now as Drawn).holes[0], "CONTROL: Cal's own card holds Cal's kept hole").toBe("A");
    expect(phone.text(), "CONTROL: Cal's card says why it was not saved").toContain(THREE_C);
    expect(club.calls.length, "the mounted keeper SENT the kept copy (read at mount, never sent)").toBe(sent);
  });

  // The review of ac670efed: "Not saved. Not saved. This match has been changed since." Once is enough, as at the refusal itself.
  it("KC12. the club's sentence opens with “Not saved.”: the card opened again says it once, and the sentence whole", async () => {
    const REST = "zz-Dee did not turn up for this match. Reload to see it.";
    await stoppedOn(by(CAL), `Not saved. ${REST}`, [[1, "A"]]);
    phone.show(tapCard(by(CAL)));
    await wait(10);
    expect((drawn.now as Drawn).holes[0], "STAGING: the kept hole is on the card").toBe("A");
    const said = phone.box.all().filter((x) => x.getAttribute("role") === "status").map((x) => x.textContent);
    expect(said).toContain(`Not saved. ${REST}`);
    expect(count(phone.text(), "Not saved. Not saved.")).toBe(0);
  });

  it.each([
    { said: "Result: zz-Cal won 3&2.", winner: 0, margin: "3&2" },
    { said: "Result: match halved.", winner: 1, margin: "" },
  ])("KC10. a result answered 'kept': a record of that kind is written and listed ($said)", async ({ said, winner, margin }) => {
    club.answer = keptAnswer(THREE_C);
    phone.show(tapCard(by(CAL)));
    await wait(10);
    const inputs = (name: string) => phone.box.all().filter((x) => x.nodeName === "INPUT" && x.props.name === name);
    phone.fire(inputs("playmode")[1], "onChange");
    phone.fire(inputs("playwinner")[winner], "onChange");
    if (margin) phone.fire(phone.find("By how much", (x) => x.nodeName === "INPUT" && String(x.props.placeholder ?? "").includes("3&2")), "onChange", { target: { value: margin } });
    phone.press(phone.button("Save result"));
    await wait(RETRY_EVERY_MS);
    expect(club.calls.length, "CONTROL: the result went to the club").toBeGreaterThan(0);
    phone.show(createElement("i"));
    expect(keptCopiesFor(me(CAL), store).map((r) => r.kind), "a result answered 'kept' outside the queue was not kept").toContain("result");
    await list(me(CAL));
    expect(phone.text(), "the kept result is not listed in the ruling's words").toContain(said);
  });

  it("KC11. line 5 is the club's time, not the browser's (Auckland club, 14:05 on Sat 19 Dec there)", async () => {
    put(notTakenKey(S1, "match-a:m1"), record({ at: "2026-12-19T01:05:00.000Z" }));
    await list(me(CAL), "Pacific/Auckland", "en-GB");
    expect(phone.text(), "line 5 is not written in the club's zone").toContain(WHEN);
    expect(phone.text(), "line 5 is written in the browser's zone (01:05)").not.toMatch(/01[:.]05/);
  });
});
