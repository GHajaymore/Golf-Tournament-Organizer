import { createElement, Fragment, type ComponentType, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { KeptCards } from "@/components/KeptCards";
import { MatchKeeper } from "@/components/MatchKeeper";
import { MatchStrokeKeeper } from "@/components/MatchStrokeKeeper";
import { PlayClient } from "@/components/PlayClient";
import * as pendingCard from "@/lib/domain/pending-card";
import type { HoleResult } from "@/lib/domain/types";
import { act, pressable, type Pressable } from "./pressable";
import { readSource } from "./source";

/**
 * AN UNSENT SCORE FOR A MATCH THE PAGE NO LONGER DRAWS: SHOWN, SENT ONCE AS IT WAS MADE, AND ANSWERED. HARD CASES WRITTEN
 * BEFORE THE BUILD (Test Engineer, 23 Dec 2026). The Golf Product Lead's ruling of 23 Dec, section 3 (rows S1 to S8 and the
 * words), and the Principal Engineer's design of the same day.
 *
 * THE JOURNEY. Bea keeps the final, zz-Ann v zz-Bea, on her phone with no signal: hole 1 won by Ann. The secretary draws the
 * final again as zz-Cat v zz-Ann. Bea opens the page again and has no match on it, so no card is drawn and nothing sends that
 * hole or says it is there. By the ruling the page says, above "no match", in this order:
 *   1. `Not sent yet: on this phone only`
 *   2. `zz-Ann v zz-Bea, final`
 *   3. `This phone holds holes entered for zz-Ann v zz-Bea. The club does not have them yet. They are being sent to the club.`
 *   4. `Hole 1 won by zz-Ann.`
 * and no press. It is sent ONCE, with its own pair and where it was made. Then the club's answer:
 *   it wrote a line      `Not saved: the club has been told`, the match, the door's sentence, ONE press, Got it, no question
 *   it wrote none        the kept card as already ruled (`Not saved: kept on this phone only`, Remove from this phone)
 *   no answer            nothing changes, and it goes again when it can
 *
 * WHAT IS REAL. The copies are made by TAPPING the real keepers with no signal, so they hold whatever the build puts on a
 * copy; only a copy no tap can leave here is written by hand. My match is `KeptCards`; the round code is the whole
 * `PlayClient` on its "no match" screen, down to the server action's own arguments. Every expected value is worked by hand
 * from the ruling: pair ["ann", "bea"] in slot order, made in "e1" (My match says the event) or "e1|s1" (the round code says
 * the round too). What the club writes down is `…audit.test.ts`; the walk, and 320 px, are `e2e/` under the same name.
 *
 * THE ONE ADAPTER is below: `strandedCopiesFor`, and the two props the pages hand the block (`mine`, `doors`). A builder
 * whose names differ changes those lines only.
 *
 * On the base, a row is RED because the block does not exist, unless it says CONTROL.
 */

/* ── What stands in ────────────────────────────────────────────────────────────────────────────────────────────────── */

type Tapped = { holes?: HoleResult[]; onPick?: (hole: number, v: HoleResult) => void };
type Struck = { onSet: (id: string, hole: number, v: number) => void };
const drawn = vi.hoisted(() => ({ holes: null as unknown, strokes: null as unknown }));
vi.mock("@/components/HoleResultCard", () => ({ HoleResultCard: (p: unknown) => ((drawn.holes = p), null) }));
vi.mock("@/components/HoleByHoleCard", () => ({ HoleByHoleCard: (p: unknown) => ((drawn.strokes = p), null) }));

/** The files `PlayClient` asks for as it needs them, asked for at once: a test waits for them all before its first row. */
const files = vi.hoisted(() => ({ asked: [] as Promise<unknown>[] }));
vi.mock("next/dynamic", async () => {
  const { createElement: h } = await import("react");
  return {
    default: (load: () => Promise<unknown>) => {
      const file = { came: null as ComponentType<Record<string, unknown>> | null };
      files.asked.push(load().then((c) => void (file.came = c as ComponentType<Record<string, unknown>>)));
      const Asked = (p: Record<string, unknown>) => (file.came ? h(file.came, p) : null);
      return Asked;
    },
  };
});
vi.mock("@/components/PlayCardStep", () => ({ PlayCardStep: () => null }));
vi.mock("@/components/PlayGroupPart", () => ({ default: () => null }));
vi.mock("@/components/PlayGroupKeeping", () => ({ EndCheckPanel: () => null, FollowRefresh: () => null, KeepingBar: () => null, MatchFollow: () => null }));
vi.mock("@/components/PlayShell", async () => {
  const { createElement: h, Fragment: F } = await import("react");
  return { Shell: (p: { children?: ReactNode }) => h(F, null, p.children) };
});
vi.mock("@/app/actions/code-box", () => ({ openCode: async () => ({ ok: false }), openCodeForm: async () => null }));
const roundCode = vi.hoisted(() => ({ hears: (async () => ({ ok: true })) as (sent: unknown) => Promise<unknown> }));
vi.mock("@/app/actions/play", () => {
  const door = (kind: "holes" | "scores", readAs: "readHoles" | "read") => (matchId: string, cells: unknown[], opts: Record<string, unknown> = {}) =>
    roundCode.hears({ door: "code", kind, matchId, cells, read: opts[readAs], seen: opts.seen, madeIn: opts.madeIn, ball: opts.playerId });
  return {
    savePlayMatchHoles: door("holes", "readHoles"),
    savePlayMatchCard: door("scores", "read"),
    savePlayMatchResult: async () => ({ ok: false, error: "zz-no result is pressed here" }),
    leavePlay: async () => {},
    claimPlayerSlot: async () => ({ ok: false }),
    claimPlayerSlotForm: async () => null,
  };
});

/* ── The ruling's words, by hand ───────────────────────────────────────────────────────────────────────────────────── */

type Door = "me" | "code";
type Kind = "holes" | "scores";
const NOT_SENT = "Not sent yet: on this phone only";
const CLUB_TOLD = "Not saved: the club has been told";
const KEPT_HERE = "Not saved: kept on this phone only";
const PAIR = "zz-Ann v zz-Bea";
const HOLDS: Record<Kind, string> = {
  holes: "This phone holds holes entered for zz-Ann v zz-Bea. The club does not have them yet. They are being sent to the club.",
  scores: "This phone holds scores entered for zz-Ann v zz-Bea. The club does not have them yet. They are being sent to the club.",
};
/** What Bea's phone holds: hole 1 won by Ann; or her own strokes, 5 and 4. */
const ENTERED: Record<Kind, string> = { holes: "Hole 1 won by zz-Ann.", scores: "hole 1: 5, hole 2: 4." };
/** Q1's sentence for a player no longer in it: the door's, shown as it comes. */
const SENTENCE: Record<Kind, string> = {
  holes: 'This final was drawn again and you are no longer in it: it is now zz-Cat v zz-Ann. Your "hole 1 won by zz-Ann" was not saved, and the club has been told.',
  scores: "This final was drawn again and you are no longer in it: it is now zz-Cat v zz-Ann. Your scores for holes 1 and 2 were not saved, and the club has been told.",
};
/** 1-l: no line was written, so nobody was told. */
const NOT_IN_IT = "This final was drawn again and you are not in it: it is now zz-Cat v zz-Ann. Nothing was saved.";
/** A refusal like any other, with no mark: the club has nothing, and no other try will change it. */
const OWN_MATCH = "You can only enter scores for your own match.";
const MADE_IN: Record<Door, string> = { me: "e1", code: "e1|s1" };
const DOORS_AND_CARDS: Array<[Door, Kind]> = [["me", "holes"], ["me", "scores"], ["code", "holes"], ["code", "scores"]];

/* ── The club ──────────────────────────────────────────────────────────────────────────────────────────────────────── */

type Sent = { door: Door; kind: Kind; matchId: string; cells: unknown[]; read?: unknown[]; seen?: unknown; madeIn?: unknown; ball?: unknown };
type Answer = "no signal" | "told" | "no line" | "refused" | "fault" | "taken" | "hold";
let club: { answer: Answer; heard: Sent[]; release: (answer: Exclude<Answer, "hold" | "no signal">) => void };
function answerTo(sent: Sent, answer: Answer): unknown {
  if (answer === "fault") throw new Error("zz-the club could not write its line");
  if (answer === "told") return { ok: false, error: SENTENCE[sent.kind], forGood: true };
  if (answer === "no line") return { ok: false, error: NOT_IN_IT, stopped: "kept", at: "2026-12-28T14:05:00.000Z" };
  if (answer === "refused") return { ok: false, error: OWN_MATCH };
  return { ok: true, holes: sent.cells, card: sent.cells, cells: sent.cells };
}
/** `heard` holds what REACHED the club: a try with no signal is not one. */
async function reach(sent: Sent): Promise<unknown> {
  if (club.answer === "no signal") throw new TypeError("Failed to fetch");
  club.heard.push(sent);
  if (club.answer !== "hold") return answerTo(sent, club.answer);
  return new Promise((done, fail) => {
    club.release = (answer) => {
      try {
        done(answerTo(sent, answer));
      } catch (e) {
        fail(e);
      }
    };
  });
}
/** My match's two doors: the card, what it read, its pair, and where it was made, in that order. */
const myDoor = (kind: Kind) => (matchId: string, cells: unknown[], read?: unknown[], seen?: unknown, madeIn?: unknown) => reach({ door: "me", kind, matchId, cells, read, seen, madeIn });

/* ── THE ONE ADAPTER ───────────────────────────────────────────────────────────────────────────────────────────────── */

type Reader = { door: "me"; eventId: string; playerId: string } | { door: "code"; eventId: string; stageId: string; playerId: string };
type Stranded = { key: string; matchId: string; kind: Kind };
const reader = (door: Door, playerId: string): Reader => (door === "me" ? { door, eventId: "e1", playerId } : { door, eventId: "e1", stageId: "s1", playerId });
/** The design's one finder: `strandedCopiesFor(reader, mine, store)`. */
function strandedCopiesFor(who: Reader, mine: readonly string[]): Stranded[] {
  const read = (pendingCard as unknown as Record<string, unknown>).strandedCopiesFor;
  expect(typeof read, "pending-card.ts has no strandedCopiesFor (design, section 1: ONE pure reader of the send queue)").toBe("function");
  return (read as (r: Reader, m: readonly string[], s: unknown) => Stranded[])(who, mine, globalThis.localStorage);
}
const Cards = KeptCards as unknown as ComponentType<Record<string, unknown>>;
const Play = PlayClient as unknown as ComponentType<Record<string, unknown>>;
/** The page this person opens with no match of theirs drawn. `mine`: the ids of the matches the page knows are theirs. */
function page(door: Door, playerId: string, mine: readonly string[] = []): ReactElement {
  const list = { reader: reader(door, playerId), zone: "Europe/London", locale: "en-GB", mine };
  if (door === "me") return createElement(Cards, { ...list, doors: { holes: myDoor("holes"), scores: myDoor("scores") } });
  return createElement(Play, { stage: "no-match", keptCards: list, eventId: "e1", stageId: "s1", playerId, playerName: "zz-somebody", eventName: "zz-event", roundLabel: "Final", sessionCode: "" });
}

/* ── The phone ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

let phone: Awaited<ReturnType<typeof pressable>>;
/** A key whose write the phone's store refuses, as a full one does. */
let full: (key: string) => boolean = () => false;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
function wholeStore(kept: Map<string, string>): void {
  const store = {
    get length() {
      return kept.size;
    },
    key: (i: number) => [...kept.keys()][i] ?? null,
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full(k)) throw new Error("QuotaExceededError: zz-the phone's store is full");
      kept.set(k, String(v));
    },
    removeItem: (k: string) => void kept.delete(k),
    clear: () => kept.clear(),
  };
  Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true, writable: true });
}
let listening = new Map<string, Set<(e: unknown) => void>>();
function hearThePage(): void {
  listening = new Map();
  const on = (type: string, f: (e: unknown) => void) => void (listening.get(type) ?? listening.set(type, new Set()).get(type)!).add(f);
  const off = (type: string, f: (e: unknown) => void) => void listening.get(type)?.delete(f);
  Object.defineProperty(globalThis, "addEventListener", { value: on, configurable: true, writable: true });
  Object.defineProperty(globalThis, "removeEventListener", { value: off, configurable: true, writable: true });
}
/** The signal goes, or comes back: what the phone says of itself, and the event it fires. */
async function signal(on: boolean): Promise<void> {
  Object.defineProperty(globalThis, "navigator", { value: { userAgent: "", onLine: on }, configurable: true, writable: true });
  await act(async () => [...(listening.get(on ? "online" : "offline") ?? [])].forEach((f) => f({ type: on ? "online" : "offline" })));
}
/** A page opened, or opened again: whatever was on the screen is gone, and the phone's store is not. */
async function open(what: ReactElement): Promise<void> {
  phone.show(createElement("i"));
  phone.show(what);
  await wait(1_000);
}
const count = (words: string) => phone.text().split(words).length - 1;
const buttons = (name: string) => phone.box.all().filter((x: Pressable) => x.nodeName === "BUTTON" && x.textContent === name);
/** The smallest part of the screen that holds this heading and what is said under it: the block, whatever it is made of. */
function blockUnder(heading: string): Pressable {
  const said = phone.box.all().filter((x: Pressable) => x.nodeType === 1 && x.textContent.includes(heading) && x.textContent.trim().length > heading.length + 2);
  expect(said.length, `no block says "${heading}"`).toBeGreaterThan(0);
  return said[said.length - 1];
}
const keyOf = (id: string, stageId = "s1") => `tourneyhq:pending-card:${stageId}:${id}`;
const waiting = (key: string) => (phone.kept.has(key) ? (JSON.parse(phone.kept.get(key)!) as Record<string, unknown>) : null);
/** Every record in the kept store, whatever its key. */
const records = () =>
  [...phone.kept.entries()].filter(([k]) => k.startsWith("tourneyhq:not-taken:")).flatMap(([, v]) => JSON.parse(v) as Array<Record<string, unknown>>);

/* ── Copies made as a person makes them: tapped, with no signal ────────────────────────────────────────────────────── */

const n = null;
const BLANK = [n, n, n, n, n, n];
const NAMES: Record<string, string> = { ann: "zz-Ann", bea: "zz-Bea", cat: "zz-Cat", dee: "zz-Dee" };
type Phone = { door: Door; on: string; ball?: string; matchId?: string; pair?: [string, string]; firstHole?: number; drawnAgain?: boolean };
const Tap = MatchKeeper as unknown as ComponentType<Record<string, unknown>>;
const Stroke = MatchStrokeKeeper as unknown as ComponentType<Record<string, unknown>>;
/** The match's own card, on `on`'s phone, as the page draws it while the match is theirs. */
function card(kind: Kind, { door, on, ball = on, matchId = "m1", pair = ["ann", "bea"], firstHole = 1, drawnAgain = false }: Phone): ReactElement {
  const [a, b] = pair;
  const common = {
    match: { id: matchId, aId: a, bId: b, aName: NAMES[a], bName: NAMES[b], aPlayers: [], bPlayers: [], aTeam: "", bTeam: "", aHandicap: 0, bHandicap: 0, holes: BLANK },
    holes: 6, pars: [4, 4, 4, 4, 4, 4], stageId: "s1", firstHole, drawnAgain,
    sides: { ids: pair, names: [NAMES[a], NAMES[b]] },
    kept: { door, playerId: on, eventId: "e1", stageId: "s1", matchWord: "final" },
  };
  const save = (k: Kind) => (id: string, cells: unknown[], read?: unknown[], seen?: unknown, madeIn?: unknown) => reach({ door, kind: k, matchId: id, cells, read, seen, madeIn });
  if (kind === "holes") return createElement(Tap, { ...common, saveHoles: save("holes"), saveResult: vi.fn() });
  return createElement(Stroke, {
    ...common, card: { strokes: BLANK, shots: [0, 0, 0, 0, 0, 0], sideBall: false, pickUps: false },
    yards: [], strokeIndex: [1, 2, 3, 4, 5, 6], holderId: ball, holderName: NAMES[ball], save: save("scores"),
  });
}
const tap = (hole: number, v: HoleResult) => act(() => (drawn.holes as Tapped).onPick?.(hole - 1, v));
const strike = (hole: number, v: number) => act(() => (drawn.strokes as Struck).onSet("me", hole - 1, v));
/** Hole 1 won by Ann, or 5 and 4, entered with no signal; then the page is left. Answers the key the copy is under. */
async function enteredWithNoSignal(kind: Kind, on: Phone): Promise<string> {
  club.answer = "no signal";
  await signal(false);
  await open(card(kind, on));
  if (kind === "holes") tap(1, "A");
  else {
    strike(1, 5);
    strike(2, 4);
  }
  await wait(1_000);
  phone.show(createElement("i"));
  await wait(10);
  const key = keyOf(kind === "holes" ? `match-a:${on.matchId ?? "m1"}` : `${on.ball ?? on.on}:${on.matchId ?? "m1"}`);
  expect(waiting(key), "CONTROL: what was entered with no signal is not on the phone").not.toBeNull();
  expect(club.heard, "CONTROL: the club has it already").toEqual([]);
  await signal(true);
  return key;
}
/** Bea's own entry, her page opened after the redraw, and this answer. */
async function openedAfterTheRedraw(door: Door, kind: Kind, answer: Answer): Promise<string> {
  const key = await enteredWithNoSignal(kind, { door, on: "bea" });
  club.answer = answer;
  await open(page(door, "bea"));
  return key;
}
/** A copy written by hand, for what no tap here can leave. */
const put = (key: string, copy: unknown) => phone.kept.set(key, typeof copy === "string" ? copy : JSON.stringify(copy));
const beas = (over: Record<string, unknown> = {}) => ({ strokes: ["A", n, n, n, n, n], read: BLANK, seen: ["ann", "bea"], names: ["zz-Ann", "zz-Bea"], madeIn: "e1", by: "bea", ...over });

beforeAll(async () => {
  await Promise.all(files.asked);
});
beforeEach(async () => {
  vi.useFakeTimers();
  drawn.holes = null;
  drawn.strokes = null;
  full = () => false;
  club = { answer: "taken", heard: [], release: () => {} };
  roundCode.hears = (sent) => reach(sent as Sent);
  phone = await pressable(createElement("i"));
  wholeStore(phone.kept);
  hearThePage();
});
afterEach(() => {
  phone?.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/* ── S1 to S5, at each door and for each card ──────────────────────────────────────────────────────────────────────── */

describe.each(DOORS_AND_CARDS)("S1 to S5, %s, %s (RED on the base: no block, and nothing is sent)", (door, kind) => {
  it("S1/S4. shown before the club has answered, in the ruling's lines and order, with no press; ONE send, with its own pair and where it was made", async () => {
    const key = await openedAfterTheRedraw(door, kind, "hold");
    const block = blockUnder(NOT_SENT);
    const said = block.textContent;
    const at = [NOT_SENT, PAIR, HOLDS[kind], ENTERED[kind]].map((line) => said.indexOf(line));
    expect(at, "a line of the ruling is missing from the block").not.toContain(-1);
    expect([...at].sort((a, b) => a - b), "the lines are not in the ruling's order").toEqual(at);
    expect(block.all().filter((x) => x.nodeName === "BUTTON" || x.nodeName === "A" || x.nodeName === "INPUT"), "a card on its way offers a press").toEqual([]);
    expect(phone.text(), "said as answered, and the club has not answered").not.toContain("Not saved");
    expect(waiting(key), "the copy left the phone before the club answered").not.toBeNull();

    expect(club.heard, "not sent once").toHaveLength(1);
    const [sent] = club.heard;
    expect(sent.matchId).toBe("m1");
    expect(sent.kind, "sent to the other card's door").toBe(kind);
    expect(sent.seen, "not sent with its own pair").toEqual(["ann", "bea"]);
    expect(sent.madeIn, "not sent with where it was made").toBe(MADE_IN[door]);
    expect(sent.cells, "not sent as it was entered").toEqual(kind === "holes" ? ["A", n, n, n, n, n] : [5, 4, n, n, n, n]);
    expect(sent.read, "sent without what it was read from: the club would name holes nobody changed").toEqual(BLANK);
    expect([undefined, "bea"], "sent as another player's ball").toContain(sent.ball);

    await act(async () => club.release("told"));
    await wait(10);
    expect(phone.text(), "the answer is not shown").toContain(CLUB_TOLD);
    expect(phone.text(), "said as unsent after the club answered").not.toContain(NOT_SENT);
    await wait(60_000);
    expect(club.heard, "sent again after its answer").toHaveLength(1);
  });

  it("S2. no signal: shown, nothing reaches the club for a minute, still on the phone; the signal comes back: ONE send, then the answer", async () => {
    const key = await enteredWithNoSignal(kind, { door, on: "bea" });
    await signal(false);
    club.answer = "no signal";
    await open(page(door, "bea"));
    expect(phone.text(), "nothing is said of it with no signal").toContain(NOT_SENT);
    await wait(60_000);
    expect(phone.text(), "the block went while it waited").toContain(NOT_SENT);
    expect(phone.text(), "no signal was read as the club's answer").not.toContain("Not saved");
    expect(waiting(key), "the only copy went while there was no signal").not.toBeNull();

    club.answer = "told";
    await signal(true);
    await wait(16_000);
    expect(club.heard, "not sent once when the signal came back").toHaveLength(1);
    expect(club.heard[0].seen).toEqual(["ann", "bea"]);
    expect(phone.text()).toContain(CLUB_TOLD);
    expect(phone.text()).not.toContain(NOT_SENT);
  });

  it("S3. answered with a line: the door's sentence and Got it, through a reload; ONE press, no question, and it stays gone; never sent again", async () => {
    const key = await openedAfterTheRedraw(door, kind, "told");
    for (const load of ["first", "second"]) {
      const said = blockUnder(CLUB_TOLD).textContent;
      expect(said, `the ${load} load does not name the match`).toContain(PAIR);
      expect(said, `the ${load} load does not hold the door's sentence as it came`).toContain(SENTENCE[kind]);
      expect(buttons("Got it"), `the ${load} load does not offer ONE press`).toHaveLength(1);
      expect(buttons("Remove from this phone"), "asks to remove what the club has").toHaveLength(0);
      expect(phone.kept.has(key), "still in the send queue after the club's last word").toBe(false);
      if (load === "first") await open(page(door, "bea"));
    }
    phone.press(phone.button("Got it"));
    await wait(10);
    expect(phone.text(), "Got it did not put it away in one press").not.toContain(CLUB_TOLD);
    expect(phone.text(), "Got it asked a question: nothing is lost, the club has it").not.toMatch(/Remove|\?/);
    await open(page(door, "bea"));
    await wait(60_000);
    expect(phone.text(), "it came back after Got it").not.toContain(CLUB_TOLD);
    expect(club.heard, "sent again on a later load").toHaveLength(1);
  });

  it("S3. what is kept until Got it is marked told and holds none of the figures: the club has them", async () => {
    await openedAfterTheRedraw(door, kind, "told");
    const told = records();
    expect(told, "nothing keeps the answer through a reload").toHaveLength(1);
    expect(told[0]).toMatchObject({ told: true, matchId: "m1", words: SENTENCE[kind] });
    expect(JSON.stringify(told), "the figures are still on the phone").not.toMatch(/"copy"|"strokes"|"read"/);
  });

  it("S5. answered with no line (1-l): it becomes the kept card, with Remove from this phone; nothing is sent again, on this load or the next", async () => {
    const key = await openedAfterTheRedraw(door, kind, "no line");
    for (const load of ["first", "second"]) {
      const said = blockUnder(KEPT_HERE).textContent;
      expect(said, `the ${load} load does not hold the door's sentence`).toContain(NOT_IN_IT);
      expect(said, `the ${load} load does not show what was entered: this phone holds the only copy`).toContain(ENTERED[kind]);
      expect(buttons("Remove from this phone")).toHaveLength(1);
      expect(buttons("Got it"), "one press would lose the only copy").toHaveLength(0);
      expect(phone.text(), "says the club has been told, and nobody was").not.toContain(CLUB_TOLD);
      await wait(60_000);
      if (load === "first") await open(page(door, "bea"));
    }
    expect(phone.kept.has(key), "still in the send queue").toBe(false);
    expect(club.heard, "sent again after the club's last word").toHaveLength(1);
  });

  it("a plain refusal, with no mark: kept with the door's sentence and the phone's time, and never sent again", async () => {
    const key = await enteredWithNoSignal(kind, { door, on: "bea" });
    // Monday 28 December 2026, five past two in the afternoon in London, by the phone: this answer carries no time.
    vi.setSystemTime(new Date("2026-12-28T14:05:00.000Z"));
    club.answer = "refused";
    await open(page(door, "bea"));
    const said = blockUnder(KEPT_HERE).textContent;
    expect(said, "the door's sentence is not kept").toContain(OWN_MATCH);
    expect(said, "what was entered is not shown").toContain(ENTERED[kind]);
    expect(said, "the time is not said").toContain("Not taken by the club at 14:05 on Mon 28 Dec.");
    await wait(60_000);
    await open(page(door, "bea"));
    expect(phone.text(), "the only copy went").toContain(KEPT_HERE);
    expect(club.heard, "a refusal was tried again").toHaveLength(1);
    expect(phone.kept.has(key), "still in the send queue").toBe(false);
  });

  it("the club could not write its line (thrown): no answer, so it is still Not sent yet and on the phone as made, and goes again", async () => {
    const key = await enteredWithNoSignal(kind, { door, on: "bea" });
    const made = waiting(key);
    club.answer = "fault";
    await open(page(door, "bea"));
    expect(club.heard, "CONTROL: it was sent").toHaveLength(1);
    expect(phone.text(), "a failure was read as an answer").toContain(NOT_SENT);
    expect(phone.text()).not.toContain("Not saved");
    expect(waiting(key), "the copy is not as it was made").toEqual(made);
    club.answer = "told";
    await wait(21_000);
    expect(club.heard, "not tried again").toHaveLength(2);
    expect(club.heard[1].seen, "the second try lost its pair").toEqual(["ann", "bea"]);
    expect(phone.text()).toContain(CLUB_TOLD);
  });

  it("the club TOOK it (the final is Ann v Bea again): off the phone, never sent again, and nothing false is said", async () => {
    const key = await openedAfterTheRedraw(door, kind, "taken");
    expect(club.heard, "not sent").toHaveLength(1);
    expect(phone.kept.has(key), "taken, and still in the send queue").toBe(false);
    await open(page(door, "bea"));
    await wait(60_000);
    expect(phone.text(), "said as not saved, and the club has it").not.toContain("Not saved");
    expect(phone.text(), "said as not sent, and the club has it").not.toContain(NOT_SENT);
    expect(club.heard).toHaveLength(1);
  });
});

/* ── S6 and S7, and the rest of whose it is ────────────────────────────────────────────────────────────────────────── */

describe.each<[Door]>([["me"], ["code"]])("whose it is, %s", (door) => {
  it("S6 CONTROL (green on the base). Cat on the same phone: no block, no send, Bea's copy untouched", async () => {
    const key = await enteredWithNoSignal("holes", { door, on: "bea" });
    const made = phone.kept.get(key);
    club.answer = "told";
    await open(page(door, "cat"));
    await wait(60_000);
    expect(phone.text(), "another player is shown what Bea entered").not.toMatch(/zz-Ann v zz-Bea|Not sent yet|Not saved/);
    expect(club.heard, "sent under another player's name").toEqual([]);
    expect(phone.kept.get(key), "Bea's only copy was touched").toBe(made);
  });

  it("S6. then Bea opens it: hers is shown and sent; and Cat is not shown the answer either (RED on the base)", async () => {
    await enteredWithNoSignal("holes", { door, on: "bea" });
    club.answer = "told";
    await open(page(door, "cat"));
    await open(page(door, "bea"));
    expect(phone.text(), "Bea is not shown her own").toContain(CLUB_TOLD);
    expect(club.heard).toHaveLength(1);
    await open(page(door, "cat"));
    expect(phone.text(), "the club's answer to Bea is shown to Cat").not.toMatch(/zz-Bea|Not saved/);
    await open(page(door, "bea"));
    expect(phone.text(), "Bea's answer went while Cat had the phone").toContain(CLUB_TOLD);
  });

  it("CONTROL (green on the base). A copy the club already answered: nothing is waiting, nothing is said, nothing is sent", async () => {
    club.answer = "taken";
    await open(card("holes", { door, on: "bea" }));
    tap(1, "A");
    await wait(1_000);
    expect(club.heard, "CONTROL: hole 1 was sent and taken").toHaveLength(1);
    await open(page(door, "bea"));
    await wait(60_000);
    expect(phone.text()).not.toMatch(/Not sent yet|Not saved/);
    expect(club.heard).toHaveLength(1);
  });

  it("CONTROL (green on the base). Two matches on one phone: a copy for a match Bea still has is not listed and not sent; its own card sends it", async () => {
    const key = await enteredWithNoSignal("holes", { door, on: "bea" });
    club.answer = "taken";
    await open(page(door, "bea", ["m2", "m1"]));
    await wait(60_000);
    expect(phone.text(), "said as stranded, and its card is one press away").not.toContain(NOT_SENT);
    expect(club.heard, "sent behind the back of the card that holds it").toEqual([]);
    expect(waiting(key)).not.toBeNull();
    await open(card("holes", { door, on: "bea" }));
    await wait(1_000);
    expect(club.heard, "its own card did not send it").toHaveLength(1);
  });

  it("S7 CONTROL (green on the base). Ann, still in the final: her card says it and sends it once; this block does not also", async () => {
    await enteredWithNoSignal("holes", { door, on: "ann" });
    club.answer = "hold";
    await open(createElement(Fragment, null, page(door, "ann", ["m1"]), card("holes", { door, on: "ann", pair: ["cat", "ann"], drawnAgain: true })));
    expect(phone.text(), "CONTROL: the card does not say it waits for the club").toContain("before the final was drawn again");
    expect(phone.text(), "said twice on one screen").not.toContain(NOT_SENT);
    expect((drawn.holes as Tapped).holes, "Ann's hole against Bea was laid on the new final's card, where side A is Cat").toEqual(BLANK);
    expect(club.heard, "sent by both").toHaveLength(1);
    expect(club.heard[0].seen).toEqual(["ann", "bea"]);
  });
});

/** Only the round code keeps another player's ball: My match keeps the player's own. */
describe("a scorer's copy of another ball, code", () => {
  it("is the scorer's: Dee, who keeps the card, is shown it and sends it as Bea's; Bea's own page has none of it (RED on the base)", async () => {
    await enteredWithNoSignal("scores", { door: "code", on: "dee", ball: "bea" });
    club.answer = "told";
    await open(page("code", "bea"));
    expect(club.heard, "sent from the page of the ball's player, who did not enter it").toEqual([]);
    expect(phone.text()).not.toMatch(/Not sent yet|Not saved/);
    await open(page("code", "dee"));
    expect(phone.text(), "the scorer is not told").toContain(CLUB_TOLD);
    expect(club.heard).toHaveLength(1);
    expect(club.heard[0].ball, "Bea's strokes were sent as Dee's own").toBe("bea");
  });
});

/* ── What the finder keeps and leaves ──────────────────────────────────────────────────────────────────────────────── */

describe("the finder (RED on the base: it does not exist)", () => {
  const found = (who: Reader = reader("me", "bea"), mine: readonly string[] = []) => strandedCopiesFor(who, mine).map((s) => `${s.kind} ${s.matchId}`).sort();

  it("reads the match and the kind off the key, and every copy of Bea's for a match that is not hers now", () => {
    put(keyOf("match-a:m1"), beas());
    put(keyOf("bea:m3", "s2"), beas({ strokes: [5, 4, n, n, n, n], seen: ["dee", "bea"], names: ["zz-Dee", "zz-Bea"] }));
    put(keyOf("match-a:m2"), beas());
    expect(found(), "all three, whichever round they are of").toEqual(["holes m1", "holes m2", "scores m3"]);
    expect(found(undefined, ["m2"]), "a match Bea still has is not stranded, and only that one").toEqual(["holes m1", "scores m3"]);
  });

  it("whose: who pressed it, not who is in it; a copy from the build before, which does not say, is the players' in its pair", () => {
    put(keyOf("match-a:m1"), beas());
    put(keyOf("match-a:m4"), beas({ by: "ann" }));
    put(keyOf("match-a:m5"), beas({ by: undefined }));
    put(keyOf("match-a:m6"), beas({ by: undefined, seen: ["cat", "ann"], names: ["zz-Cat", "zz-Ann"] }));
    expect(found(), "Ann's press is not Bea's, though Bea was in that match").toEqual(["holes m1", "holes m5"]);
    expect(found(reader("me", "ann"))).toEqual(["holes m4", "holes m5", "holes m6"]);
    expect(found(reader("me", "cat"))).toEqual(["holes m6"]);
    expect(found(reader("me", ""))).toEqual([]);
  });

  it("where it was made: this event at My match, this event and this round at the round code, and never the other door's", () => {
    put(keyOf("match-a:m1"), beas());
    put(keyOf("match-a:m2"), beas({ madeIn: "e1|s1" }));
    put(keyOf("match-a:m3"), beas({ madeIn: "e0" }));
    put(keyOf("match-a:m4", "s0"), beas({ madeIn: "e1|s0" }));
    expect(found()).toEqual(["holes m1"]);
    expect(found(reader("code", "bea"))).toEqual(["holes m2"]);
  });

  it("a copy that does not say where it was made is nobody's to show: left alone, and still on the phone, beside one that is found", () => {
    put(keyOf("match-a:m1"), beas());
    const left: Array<[string, unknown]> = [
      [keyOf("match-a:m2"), beas({ madeIn: undefined })],
      [keyOf("match-a:m3"), ["A", "H", "B"]],
      [keyOf("match:m4"), ["A", n, n]],
      // A stroke-play card, filed under the round and the player: not a match's, and not this change's.
      [keyOf("bea"), [4, 5, n, n, n, n]],
    ];
    for (const [key, copy] of left) put(key, copy);
    const before = [...phone.kept.entries()];
    expect(found()).toEqual(["holes m1"]);
    expect([...phone.kept.entries()], "a copy it does not know was changed or removed").toEqual(before);
  });

  it("anything unreadable is passed over: never thrown on, never removed, and what is Bea's is still found", () => {
    for (const [i, junk] of ["{not json", "", "null", "5", '"zz"', "[]", "{}", '{"madeIn":5,"by":"bea"}', '{"madeIn":"e1","by":7,"seen":"bea"}'].entries()) put(keyOf(`match-a:j${i}`), junk);
    put("tourneyhq:pending-card:", beas());
    put("tourneyhq:pending-card:s1", beas());
    put("zz-another-app", "{not json");
    put(keyOf("match-a:m1"), beas());
    const before = [...phone.kept.entries()];
    expect(found()).toEqual(["holes m1"]);
    expect([...phone.kept.entries()], "something was removed").toEqual(before);
  });
});

/* ── The words that need more than the queue holds today ───────────────────────────────────────────────────────────── */

describe.each<[Door]>([["me"], ["code"]])("the words, from a copy whose match is gone, %s (RED on the base)", (door) => {
  it("line 2 says what the match was: zz-Ann v zz-Bea, final; and so does the answer", async () => {
    await openedAfterTheRedraw(door, "holes", "hold");
    expect(blockUnder(NOT_SENT).textContent, "the round's word was lost with the match").toContain(`${PAIR}, final`);
    await act(async () => club.release("told"));
    await wait(10);
    expect(blockUnder(CLUB_TOLD).textContent, "the answer lost the round's word").toContain(`${PAIR}, final`);
  });

  it("a back nine: the first hole is the 10th", async () => {
    await enteredWithNoSignal("holes", { door, on: "bea", firstHole: 10 });
    club.answer = "hold";
    await open(page(door, "bea"));
    expect(blockUnder(NOT_SENT).textContent, "hole 10 was called hole 1").toContain("Hole 10 won by zz-Ann.");
  });

  it("strokes say whose they are: the player's own at My match, the ball a scorer keeps at the round code", async () => {
    const on = door === "me" ? "bea" : "dee";
    await enteredWithNoSignal("scores", { door, on, ball: "bea" });
    club.answer = "hold";
    await open(page(door, on));
    expect(blockUnder(NOT_SENT).textContent, "whose strokes they are was lost with the match").toContain("zz-Bea's scores, hole 1: 5, hole 2: 4.");
  });
});

it("a copy with no names on it (a side still to be decided): A match on this phone, sent with no pair (RED on the base)", async () => {
  put(keyOf("match-a:m1"), beas({ seen: undefined, names: undefined }));
  club.answer = "hold";
  await open(page("me", "bea"));
  const said = blockUnder(NOT_SENT).textContent;
  expect(said).toContain("A match on this phone");
  expect(said).toContain("This phone holds holes entered for a match that is no longer on this page.");
  expect(club.heard).toHaveLength(1);
  expect(club.heard[0].seen ?? null, "given a pair it never had").toBeNull();
});

/* ── Two at once, and a store that will not have it ────────────────────────────────────────────────────────────────── */

describe("two copies, and a full store", () => {
  it("two copies: a block and ONE send each, with its own pair; Got it puts away one and leaves the other (RED on the base)", async () => {
    await enteredWithNoSignal("holes", { door: "me", on: "bea" });
    await enteredWithNoSignal("scores", { door: "me", on: "bea", matchId: "m3", pair: ["dee", "bea"] });
    club.answer = "told";
    await open(page("me", "bea"));
    await wait(60_000);
    expect(count(CLUB_TOLD), "not a block each").toBe(2);
    expect(club.heard.map((s) => `${s.kind} ${s.matchId} ${String(s.seen)}`).sort(), "not one send each, with its own pair").toEqual(["holes m1 ann,bea", "scores m3 dee,bea"]);
    phone.press(buttons("Got it")[0]);
    await wait(10);
    expect(count(CLUB_TOLD), "one press put both away, or neither").toBe(1);
    await open(page("me", "bea"));
    expect(count(CLUB_TOLD)).toBe(1);
  });

  it.each(DOORS_AND_CARDS)("%s, %s: the phone's store will not keep the answer: the copy is still on the phone, never on neither (RED on the base)", async (door, kind) => {
    const key = await enteredWithNoSignal(kind, { door, on: "bea" });
    full = (k) => k.startsWith("tourneyhq:not-taken:");
    club.answer = "told";
    await open(page(door, "bea"));
    expect(club.heard.length, "CONTROL: it was sent and answered").toBeGreaterThan(0);
    expect(phone.kept.has(key), "forgotten, and the club's answer kept nowhere: a reload finds nothing at all").toBe(true);
  });

  it("CONTROL (green on the base). The store takes no write at all, and the club has not answered: opening the page does not lose the only copy", async () => {
    const key = await enteredWithNoSignal("holes", { door: "me", on: "bea" });
    const made = waiting(key);
    full = () => true;
    club.answer = "no signal";
    await signal(false);
    await open(page("me", "bea"));
    await wait(60_000);
    expect(waiting(key), "picked up to be sent, and could not be put back").toEqual(made);
  });

  it("CONTROL (green on the base). A store that cannot be read (blocked): the page draws, says nothing and sends nothing", async () => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get: () => {
        throw new Error("SecurityError: zz-the store is blocked");
      },
    });
    await open(createElement(Fragment, null, page("me", "bea"), createElement("p", null, "zz-the page")));
    expect(phone.text()).toBe("zz-the page");
    expect(club.heard).toEqual([]);
  });

  it("CONTROL (green on the base). Nobody is named (reader null): nothing is listed and nothing is sent", async () => {
    put(keyOf("match-a:m1"), beas());
    await open(createElement(Cards, { reader: null, zone: "Europe/London", locale: "en-GB", mine: [], doors: { holes: myDoor("holes"), scores: myDoor("scores") } }));
    await wait(60_000);
    expect(phone.text()).toBe("");
    expect(club.heard).toEqual([]);
  });

  it("CONTROL (green on the base). The server's page and the first one here agree: neither has read the phone", async () => {
    put(keyOf("match-a:m1"), beas());
    expect(renderToStaticMarkup(page("me", "bea")), "read while drawing: the page would not match the server's").toBe("");
  });
});

/* ── What this change may not do to a card on screen ───────────────────────────────────────────────────────────────── */

describe.each<[Kind, string]>([["holes", "match-a:m1"], ["scores", "bea:m1"]])("a card on screen keeps its own rules, %s", (kind, id) => {
  const enter = () => (kind === "holes" ? tap(1, "A") : strike(1, 5));

  it("CONTROL (green on the base). A plain refusal of a card on screen stays in its queue to be tried: it is not put away as kept", async () => {
    club.answer = "refused";
    await open(card(kind, { door: "me", on: "bea" }));
    enter();
    await wait(1_000);
    expect(club.heard.length, "CONTROL: it was sent").toBeGreaterThan(0);
    expect(waiting(keyOf(id)), "a refusal the club may yet take left the queue").not.toBeNull();
    expect(records()).toEqual([]);
  });

  it("CONTROL (green on the base). The club's last word to a card on screen is said ON the card: nothing is left to press Got it on", async () => {
    club.answer = "told";
    await open(card(kind, { door: "me", on: "bea" }));
    enter();
    await wait(1_000);
    expect(club.heard, "CONTROL: it was sent").toHaveLength(1);
    expect(phone.kept.has(keyOf(id))).toBe(false);
    expect(records(), "said on the card, and kept to be said again").toEqual([]);
  });
});

/**
 * A KEPT COPY LAID BACK ON ITS OWN CARD AND THEN TAKEN IS NOT "KEPT ON THIS PHONE ONLY" ANY MORE (the redraw review's
 * question 1). The club refused a card for good and it was kept; the card is opened again, holds it, and the next hole is
 * taken, that card with it. The block still said "The club does not have this", and that is now false.
 */
describe.each<[Kind, string]>([["holes", "match-a:m1"], ["scores", "bea:m1"]])("a kept copy the club has since taken, %s", (kind, id) => {
  const keptKey = `tourneyhq:not-taken:s1:${id}`;
  const record = (over: Record<string, unknown> = {}, copy: Record<string, unknown> = {}) => ({
    v: 1, by: { door: "me", playerId: "bea", eventId: "e1", stageId: "s1" }, matchId: "m1", kind, names: ["zz-Ann", "zz-Bea"], matchWord: "final", holder: kind === "holes" ? null : "zz-Bea", firstHole: 1,
    copy: { ...beas(kind === "holes" ? {} : { strokes: [5, n, n, n, n, n] }), ...copy }, words: NOT_IN_IT, at: "2026-12-28T14:05:00.000Z", ...over,
  });
  const nextHole = () => (kind === "holes" ? tap(2, "H") : strike(2, 4));
  async function theNextHoleIs(answer: Answer): Promise<void> {
    club.answer = answer;
    await open(card(kind, { door: "me", on: "bea" }));
    expect(club.heard, "CONTROL: a kept card is not sent as it is opened").toEqual([]);
    nextHole();
    await wait(1_000);
    expect(club.heard.length, "CONTROL: the next hole went").toBeGreaterThan(0);
    expect(club.heard[0].cells.slice(0, 2), "CONTROL: the kept hole was on the card, and went with it").toEqual(kind === "holes" ? ["A", "H"] : [5, 4]);
  }

  it("taken: its record goes, and the block no longer says the club does not have it (RED on the base)", async () => {
    put(keptKey, [record()]);
    await theNextHoleIs("taken");
    expect(records(), "the club has it, and the phone still keeps it as not taken").toEqual([]);
    await open(page("me", "bea", ["m1"]));
    expect(phone.text(), "false: the club has this now").not.toContain("The club does not have this.");
  });

  it("CONTROL (green on the base). Refused for good again: still kept, once", async () => {
    put(keptKey, [record()]);
    await theNextHoleIs("no line");
    expect(records(), "the only copy went, or is there twice").toHaveLength(1);
  });

  it("CONTROL (green on the base). A refusal the club may yet take clears nothing", async () => {
    put(keptKey, [record()]);
    await theNextHoleIs("refused");
    expect(records()).toHaveLength(1);
  });

  it("taken: ONLY that record goes. The pair before's, another player's, and another kind's stay (RED on the base: the first is not cleared)", async () => {
    const others = [
      record({ names: ["zz-Cat", "zz-Bea"], at: "2026-12-27T10:00:00.000Z" }, { seen: ["cat", "bea"], names: ["zz-Cat", "zz-Bea"] }),
      record({ by: { door: "me", playerId: "ann", eventId: "e1", stageId: "s1" }, at: "2026-12-27T11:00:00.000Z" }),
      record({ kind: "result", copy: { winner: "A", margin: "3&2", seen: ["ann", "bea"] }, at: "2026-12-27T12:00:00.000Z" }),
    ];
    put(keptKey, [...others, record()]);
    await theNextHoleIs("taken");
    expect(records().map((r) => r.at).sort(), "a card the club still does not have went with it, or the taken one stayed").toEqual(others.map((r) => r.at).sort());
  });
});

/* ── One copy of the rule ──────────────────────────────────────────────────────────────────────────────────────────── */

describe("one place decides what an answer does to a copy (the redraw review, point 4)", () => {
  const KEEPERS = ["MatchKeeper.tsx", "MatchStrokeKeeper.tsx"];

  it("neither keeper decides for itself whether a copy for another pair has heard the last word: the queue does (RED on the base: both do)", () => {
    const own = KEEPERS.filter((file) => /throw new Error\(\s*res\.error\s*\)/.test(readSource("src", "components", file)));
    expect(own, "a third sender would be a third copy of this rule: lift it into usePendingCard first").toEqual([]);
  });

  it("CONTROL (green on the base). Only the queue writes a card down as not taken", () => {
    const writers = [...KEEPERS, "KeptCards.tsx", "PlayClient.tsx", "PlayMatchStep.tsx"].filter((file) => /\bkeepNotTaken\(/.test(readSource("src", "components", file)));
    expect(writers).toEqual([]);
    expect(readSource("src", "components", "usePendingCard.ts"), "CONTROL: the queue does write it").toMatch(/\bkeepNotTaken\(/);
  });
});
