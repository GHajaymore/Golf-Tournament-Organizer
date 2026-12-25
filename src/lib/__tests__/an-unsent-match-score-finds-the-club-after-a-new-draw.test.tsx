import { createElement, Fragment, type ComponentType, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { KeptCards } from "@/components/KeptCards";
import { MatchKeeper } from "@/components/MatchKeeper";
import { MatchStrokeKeeper } from "@/components/MatchStrokeKeeper";
import { PlayClient } from "@/components/PlayClient";
import * as keptCopies from "@/lib/domain/kept-copies";
import type { HoleResult } from "@/lib/domain/types";
import { act, pressable, type Pressable } from "./pressable";
import { readSource } from "./source";

/**
 * AN UNSENT SCORE FOR A MATCH THE PAGE NO LONGER DRAWS: SHOWN, SENT ONCE AS IT WAS MADE, AND ANSWERED. HARD CASES WRITTEN
 * BEFORE THE BUILD (Test Engineer, 23 Dec 2026; brought onto "no score lost, part 1", 24 Dec). The Golf Product Lead's rulings of
 * 23 Dec (rows S1 to S8 and the words, then sections 3, 4 and 5), and the Principal Engineer's design of the same day with its
 * answers (section 7). Where they differ, Golf says what people are told, and section 5 is the last word on whose a copy at the
 * round code is, on strokes that wait, on a player who has left the field, and on Saved after a reload.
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
 *   it TOOK it           `Saved: the club has it`, the match, what it saved, Got it, which draws the page again
 *   only for now         (`wait`) still Not sent yet, with why; it goes again on each opening and with the signal, on no timer
 *   only for a moment    (`wait: "moment"`) another save landed first, or the tournament was busy: still Not sent yet, tried again by itself
 *   no answer            nothing changes, and it goes again when it can
 *
 * WHOSE IT IS. At My match a person has proved who they are, so a copy is its maker's and nobody else's. At the round code a name
 * is chosen, or given by the app, and never proved: a copy made in this round, TAPPED OR STROKES (Golf 5.2: one condition), is THE
 * PHONE'S, whoever it is opened as, once the list no longer offers that match with that pair; until then it is its maker's.
 *
 * WHAT PART 1 PROVES ALREADY, and is not proved again here. In `a-copy-from-before-a-redraw-is-held-for-the-club.test.tsx`: a tapped
 * card on screen keeps a plain refusal in its queue (row 36), what a copy says of whose it is as it is made (W1 to W3), the last word
 * on a card, its stop and its kept copy (R1 to R8). In `a-kept-card-is-shown-and-never-sent.test.tsx`: the kept card itself (K1 to
 * K8, KC1 to KC11). WHAT PART 1 OPENED, and is: an answer that may have been taken (`mayHold`), a copy that remembers scores sent and
 * never answered for (`unheard`), a copy tapped over a Final result, and an answer heard after a later one.
 *
 * THE LIST is the one last seen on this phone. The round code's page holds no list of the round today, live or stored: a claimed
 * phone is handed its own matches only (`play/page.tsx`), and with no signal no page is served at all (`public/sw.js` answers
 * four static files). So the page must be handed it (`offered`), and "with no signal" is true of a page already open.
 *
 * WHAT IS REAL. The copies are made by TAPPING the real keepers with no signal, so they hold whatever the build puts on a
 * copy; only a copy no tap can leave here is written by hand. My match is `KeptCards`; the round code is the whole
 * `PlayClient` on its "no match" screen, down to the server action's own arguments. Every expected value is worked by hand
 * from the ruling: pair ["ann", "bea"] in slot order, made in "e1" (My match says the event) or "e1|s1" (the round code says
 * the round too). What the club writes down is `…audit.test.ts`; the walk, and 320 px, are `e2e/` under the same name.
 *
 * THE ONE ADAPTER is below: `strandedCopiesFor`, what the pages hand the block (`mine`, `offered`, `doors`), and the two marks
 * of an answer that is only for now (`wait`). A builder whose names differ changes those lines only.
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
/** Got it on a saved block draws the page again, so the match is on it. */
const again = vi.hoisted(() => ({ drawn: 0 }));
vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ refresh: () => void (again.drawn += 1), push: () => {}, replace: () => {} }) }));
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
/**
 * Q1's sentence for a player no longer in it: the door's, shown as it comes. A tapped card at the round code was opened under a
 * name the app chose, so there it says "This phone's" and never "you" (Golf 3a); a stroke card was opened under the name asked for.
 */
const HER_SCORES = "This final was drawn again and you are no longer in it: it is now zz-Cat v zz-Ann. Your scores for holes 1 and 2 were not saved, and the club has been told.";
const SENTENCE: Record<Door, Record<Kind, string>> = {
  me: {
    holes: 'This final was drawn again and you are no longer in it: it is now zz-Cat v zz-Ann. Your "hole 1 won by zz-Ann" was not saved, and the club has been told.',
    scores: HER_SCORES,
  },
  code: {
    holes: 'This final was drawn again: it is now zz-Cat v zz-Ann. This phone\'s "hole 1 won by zz-Ann" was not saved, and the club has been told.',
    scores: HER_SCORES,
  },
};
/** The club took it after all (Golf 3b). */
const SAVED = "Saved: the club has it";
const SAVED_WHAT: Record<Door, Record<Kind, string>> = {
  me: { holes: "The club saved hole 1 for zz-Ann v zz-Bea.", scores: "The club saved your scores for holes 1 and 2 for zz-Ann v zz-Bea." },
  code: { holes: "The club saved hole 1 for zz-Ann v zz-Bea.", scores: "The club saved this phone's scores for holes 1 and 2 for zz-Ann v zz-Bea." },
};
/** Only for now (Golf 3c): the door's own sentence, and what is said round it. */
const NOT_STARTED = "This tournament hasn’t been published to players yet, so play hasn’t started. An organizer can publish it from the dashboard.";
const CODE_ENDED = "Your session expired. Enter the round code again.";
/** Golf 5.3b: strokes are "scores" where a tapped card says "holes". */
const THESE: Record<Kind, string> = { holes: "these holes", scores: "these scores" };
const FOR_NOW: Record<Kind, string> = {
  holes: `The club cannot take these holes yet: ${NOT_STARTED} They are kept on this phone and sent again each time this page is opened.`,
  scores: `The club cannot take these scores yet: ${NOT_STARTED} They are kept on this phone and sent again each time this page is opened.`,
};
const ENTER_THE_CODE: Record<Kind, string> = {
  holes: "The round code on this phone has ended, so these holes cannot be sent. Enter the round code again and they are sent.",
  scores: "The round code on this phone has ended, so these scores cannot be sent. Enter the round code again and they are sent.",
};
/** Golf 5.3d: whoever left the field cannot mend it by entering the code again, so this answer is not "for now". */
const LEFT_THE_FIELD = "You're not in this round any more. Ask the organizer.";
/** Part 1's own answer that is not a last word: the club was busy, or failed after the card may have been written. */
const BUSY = "Something else on this tournament is being saved right now. Try again in a moment.";
/** The writer of tapped holes says this: the row moved between the read and the write, and the same send is taken a moment later. */
const BEATEN = "This match is being changed on another phone. Try again in a moment.";
/** Golf 4.2: strokes on a phone opened as somebody who is not the ball's player. */
const HOLDS_BEAS = "This phone holds scores entered for zz-Bea in zz-Ann v zz-Bea. The club does not have them yet. They are being sent to the club.";
/** S7 and S4b (Golf 3a): on the CARD, where this phone still has the match. */
const HELD_FOR_THE_CLUB = "This phone holds holes entered for zz-Ann v zz-Bea, before the final was drawn again. They are being sent to the club. This card opens as soon as the club answers.";
/** Made at the round code, read at My match by the same player (Golf 3d). */
const MADE_AT_THE_CODE: Record<Kind, string> = {
  holes: "This phone holds holes entered at the round code for zz-Ann v zz-Bea. The club does not have them yet. Open the round code on this phone to send them.",
  scores: "This phone holds scores entered at the round code for zz-Ann v zz-Bea. The club does not have them yet. Open the round code on this phone to send them.",
};
/** 1-l: no line was written, so nobody was told. */
const NOT_IN_IT = "This final was drawn again and you are not in it: it is now zz-Cat v zz-Ann. Nothing was saved.";
/** A refusal like any other, with no mark: the club has nothing, and no other try will change it. */
const OWN_MATCH = "You can only enter scores for your own match.";
const MADE_IN: Record<Door, string> = { me: "e1", code: "e1|s1" };
const DOORS_AND_CARDS: Array<[Door, Kind]> = [["me", "holes"], ["me", "scores"], ["code", "holes"], ["code", "scores"]];

/* ── The club ──────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** THE MARKS (part of the one adapter below) of a refusal that is only for now: the code's session ended, and everything else. */
const WAIT = { ended: { wait: "code" }, later: { wait: "later" }, beaten: { wait: "moment" } } as const;
type Sent = { door: Door; kind: Kind; matchId: string; cells: unknown[]; read?: unknown[]; seen?: unknown; madeIn?: unknown; ball?: unknown };
type Answer = "no signal" | "told" | "no line" | "refused" | "left" | "busy" | "later" | "ended" | "beaten" | "fault" | "taken" | "taken beside another phone's" | "hold";
let club: { answer: Answer; heard: Sent[]; release: (answer: Exclude<Answer, "hold" | "no signal">) => void };
function answerTo(sent: Sent, answer: Answer): unknown {
  if (answer === "fault") throw new Error("zz-the club could not write its line");
  if (answer === "told") return { ok: false, error: SENTENCE[sent.door][sent.kind], forGood: true };
  if (answer === "no line") return { ok: false, error: NOT_IN_IT, stopped: "kept", at: "2026-12-28T14:05:00.000Z" };
  if (answer === "refused") return { ok: false, error: OWN_MATCH };
  if (answer === "left") return { ok: false, error: LEFT_THE_FIELD };
  if (answer === "busy") return { ok: false, error: BUSY, mayHold: true };
  if (answer === "later") return { ok: false, error: NOT_STARTED, ...WAIT.later };
  if (answer === "ended") return { ok: false, error: CODE_ENDED, ...WAIT.ended };
  if (answer === "beaten") return { ok: false, error: BEATEN, ...WAIT.beaten };
  // The stored card may hold a hole another phone saved: hole 3, which this phone never entered.
  const stored = answer === "taken" ? sent.cells : sent.cells.map((v, i) => (i === 2 ? (sent.kind === "holes" ? "B" : 6) : v));
  return { ok: true, holes: stored, card: stored, cells: stored };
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
/** `sends`: false where this page shows it and another one sends it (made at the round code, read at My match). */
type Stranded = { key: string; matchId: string; kind: Kind; sends: boolean };
/** The round's list as this page was handed it: each match with its pair, and nothing of who can be chosen (Golf 5.2). Null where none may be shown. */
type Offered = { matches: Array<{ id: string; seen: [string, string] }> } | null;
const reader = (door: Door, playerId: string): Reader => (door === "me" ? { door, eventId: "e1", playerId } : { door, eventId: "e1", stageId: "s1", playerId });
/** The final drawn again as Cat v Ann: Bea is in no match. */
const LIST: NonNullable<Offered> = { matches: [{ id: "m1", seen: ["cat", "ann"] }] };
/** The same final, not drawn again; and Dee's match beside it. */
const AS_IT_WAS: NonNullable<Offered> = { matches: [{ id: "m1", seen: ["ann", "bea"] }, { id: "m2", seen: ["dee", "cat"] }] };
/** The design's one finder: `strandedCopiesFor(reader, { mine, offered }, store)`. */
function strandedCopiesFor(who: Reader, mine: readonly string[], offered: Offered): Stranded[] {
  const read = (keptCopies as unknown as Record<string, unknown>).strandedCopiesFor;
  expect(typeof read, "kept-copies.ts has no strandedCopiesFor (design, section 1: ONE pure reader of the send queue)").toBe("function");
  return (read as (r: Reader, knows: { mine: readonly string[]; offered: Offered }, s: unknown) => Stranded[])(who, { mine, offered }, globalThis.localStorage);
}
const Cards = KeptCards as unknown as ComponentType<Record<string, unknown>>;
const Play = PlayClient as unknown as ComponentType<Record<string, unknown>>;
/** The page this person opens with no match of theirs drawn. `mine`: the ids of the matches the page knows are theirs. `offered`: the round's list, at the round code only. */
function page(door: Door, playerId: string, mine: readonly string[] = [], offered: Offered = LIST): ReactElement {
  const list = { reader: reader(door, playerId), zone: "Europe/London", locale: "en-GB", mine, offered: door === "code" ? offered : null };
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
/** Whose a copy says it is, all four words of it. */
const by = (playerId: string, door: Door = "me", stageId = "s1") => ({ door, playerId, eventId: "e1", stageId });
const beas = (over: Record<string, unknown> = {}) => ({ strokes: ["A", n, n, n, n, n], read: BLANK, seen: ["ann", "bea"], names: ["zz-Ann", "zz-Bea"], madeIn: "e1", by: by("bea"), ...over });
/** The same copy made at the round code, in this round or another. */
const atTheCode = (playerId = "bea", stageId = "s1", over: Record<string, unknown> = {}) => beas({ madeIn: `e1|${stageId}`, by: by(playerId, "code", stageId), ...over });

beforeAll(async () => {
  await Promise.all(files.asked);
});
beforeEach(async () => {
  vi.useFakeTimers();
  drawn.holes = null;
  drawn.strokes = null;
  again.drawn = 0;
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
      expect(said, `the ${load} load does not hold the door's sentence as it came`).toContain(SENTENCE[door][kind]);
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
    expect(told[0]).toMatchObject({ told: true, matchId: "m1", words: SENTENCE[door][kind] });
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

  it("the club TOOK it, beside another phone's hole 3 (the final is Ann v Bea again): Saved, in the ruled words; ONE send, off the phone; Got it puts it away and draws the page again", async () => {
    const key = await openedAfterTheRedraw(door, kind, "taken beside another phone's");
    await wait(60_000);
    expect(club.heard, "another phone's hole on the stored card was read as this copy not taken: it is sent for ever").toHaveLength(1);
    expect(phone.kept.has(key), "taken, and still in the send queue").toBe(false);
    const block = blockUnder(SAVED);
    const said = block.textContent;
    const at = [SAVED, PAIR, SAVED_WHAT[door][kind]].map((line) => said.indexOf(line));
    expect(at, "it said it was being sent, and then not that it was saved").not.toContain(-1);
    expect([...at].sort((a, b) => a - b), "the lines are not in the ruling's order").toEqual(at);
    expect(phone.text(), "said as not saved or not sent, and the club has it").not.toMatch(/Not saved|Not sent yet/);
    expect(buttons("Got it"), "not ONE press").toHaveLength(1);
    expect(again.drawn, "drawn again before anybody pressed").toBe(0);
    // Golf 5.3c: the page is drawn again by itself, and the match is Bea's on it now. Nothing but Got it takes the block away.
    phone.show(page(door, "bea", ["m1"], AS_IT_WAS));
    await wait(1_000);
    expect(phone.text(), "the page's own refresh took Saved away before anybody read it").toContain(SAVED_WHAT[door][kind]);
    phone.press(phone.button("Got it"));
    await wait(10);
    expect(phone.text(), "Got it did not put it away in one press").not.toContain(SAVED);
    expect(again.drawn, "the page was not drawn again, so the match is still not on it").toBe(1);
    await open(page(door, "bea"));
    await wait(60_000);
    expect(phone.text(), "it came back after Got it").not.toMatch(/Saved|Not saved|Not sent yet/);
    expect(club.heard, "sent again after it was taken").toHaveLength(1);
  });

  it("taken, and the page opened again with no press (Golf 5.3c): no block, nothing kept on the phone and nothing sent; the match's own card shows the hole", async () => {
    const key = await openedAfterTheRedraw(door, kind, "taken");
    expect(phone.text(), "CONTROL: it was taken, and said").toContain(SAVED);
    await open(page(door, "bea", ["m1"], AS_IT_WAS));
    await wait(60_000);
    expect(phone.text(), "a stored Saved is a second copy of the truth, and it can go stale").not.toMatch(/Saved|Not saved|Not sent yet/);
    expect(phone.kept.has(key)).toBe(false);
    expect(records(), "a record was kept of what the club holds").toEqual([]);
    expect(club.heard).toHaveLength(1);
  });
});

/* ── S6 and S7, and the rest of whose it is ────────────────────────────────────────────────────────────────────────── */

/** A person who has proved who they are: S6 as first ruled. The round code's strokes left this list with Golf 5.2. */
const ITS_MAKERS: Array<[Door, Kind]> = [["me", "holes"], ["me", "scores"]];
describe.each(ITS_MAKERS)("whose it is, its maker's, %s, %s", (door, kind) => {
  it("S6 CONTROL (green on the base). Cat on the same phone: no block, no send, Bea's copy untouched", async () => {
    const key = await enteredWithNoSignal(kind, { door, on: "bea" });
    const made = phone.kept.get(key);
    club.answer = "told";
    await open(page(door, "cat"));
    await wait(60_000);
    expect(phone.text(), "another player is shown what Bea entered").not.toMatch(/zz-Ann v zz-Bea|Not sent yet|Not saved/);
    expect(club.heard, "sent under another player's name").toEqual([]);
    expect(phone.kept.get(key), "Bea's only copy was touched").toBe(made);
  });

  it("S6. then Bea opens it: hers is shown and sent; and Cat is not shown the answer either (RED on the base)", async () => {
    await enteredWithNoSignal(kind, { door, on: "bea" });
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
});

/**
 * S6 TURNED AT THE ROUND CODE (Golf, section 4). By hand: a phone tapped hole 1 as Ann, the first player, with no signal. The final
 * was drawn again without Ann as zz-Cat v zz-Bea. The phone is then opened as Dee, who plays zz-Dee v zz-Cat (m2). Nobody can open
 * the round as Ann with that match again, so the phone is the only one that can say or send it.
 */
describe("whose it is at the round code, once its match is gone: the phone's (RED on the base)", () => {
  const WITHOUT_ANN: Offered = { matches: [{ id: "m1", seen: ["cat", "bea"] }, { id: "m2", seen: ["dee", "cat"] }] };

  it("a tapped copy: shown as Ann with no signal, then as Dee; the signal comes back: ONE send as it was made; the answer says no 'you' and is there for Dee after a reload", async () => {
    const key = await enteredWithNoSignal("holes", { door: "code", on: "ann" });
    const made = waiting(key);
    await signal(false);
    club.answer = "no signal";
    for (const who of ["ann", "dee"]) {
      await open(page("code", who, who === "dee" ? ["m2"] : [], WITHOUT_ANN));
      const said = blockUnder(NOT_SENT).textContent;
      expect(said, `opened as ${who}: what the phone holds is hidden`).toContain(HOLDS.holes);
      expect(said).toContain(ENTERED.holes);
      expect(waiting(key), `a page opened as ${who} changed whose the copy says it is: only a card that takes it may`).toEqual(made);
    }
    club.answer = "told";
    await signal(true);
    await wait(16_000);
    expect(club.heard, "not sent once").toHaveLength(1);
    expect(club.heard[0]).toMatchObject({ door: "code", kind: "holes", matchId: "m1", seen: ["ann", "bea"], madeIn: "e1|s1", cells: ["A", n, n, n, n, n] });
    expect(club.heard[0].ball, "a tapped card is nobody's ball").toBeUndefined();
    for (const load of ["first", "second"]) {
      const told = blockUnder(CLUB_TOLD).textContent;
      expect(told, `the ${load} load`).toContain(SENTENCE.code.holes);
      expect(told, "nobody knows who holds this phone").not.toMatch(/\byour?\b/i);
      await open(page("code", "dee", ["m2"], WITHOUT_ANN));
    }
    expect(club.heard, "sent again on a later load").toHaveLength(1);
  });

  it.each<[Kind]>([["holes"], ["scores"]])("CONTROL (green on the base). %s, while the list still offers that match with that pair: no block and no send, as Dee; its own card is one press away", async (kind) => {
    const key = await enteredWithNoSignal(kind, { door: "code", on: "ann" });
    const made = phone.kept.get(key);
    club.answer = "told";
    await open(page("code", "dee", ["m2"], AS_IT_WAS));
    await wait(60_000);
    expect(phone.text(), "said as stranded, and its card is one press away").not.toMatch(/Not sent yet|Not saved/);
    expect(club.heard, "sent behind the back of the card that holds it").toEqual([]);
    expect(phone.kept.get(key), "the only copy was touched").toBe(made);
  });

  /** Golf 5.2. Bea is dropped from the final and still confirmed, so her name is still there to be chosen, and nobody will: she has no match. */
  it("strokes: their maker dropped from the match and still in the round, the phone opened as Dee: shown as zz-Bea's, sent ONCE as Bea's ball, answered, and never in Dee's name", async () => {
    const key = await enteredWithNoSignal("scores", { door: "code", on: "bea" });
    const made = waiting(key);
    club.answer = "hold";
    await open(page("code", "dee", ["m2"], { matches: [...LIST.matches, { id: "m2", seen: ["dee", "bea"] }] }));
    const said = blockUnder(NOT_SENT).textContent;
    expect(said, "whose ball it is, is not said to a phone that is not Bea").toContain(HOLDS_BEAS);
    expect(said).toContain("zz-Bea's scores, hole 1: 5, hole 2: 4.");
    expect(waiting(key), "a page opened as Dee changed whose the copy says it is").toEqual(made);
    expect(club.heard).toHaveLength(1);
    expect(club.heard[0]).toMatchObject({ door: "code", kind: "scores", matchId: "m1", seen: ["ann", "bea"], madeIn: "e1|s1", ball: "bea", cells: [5, 4, n, n, n, n] });
    await act(async () => club.release("told"));
    await wait(60_000);
    expect(phone.text(), "answered, and the phone does not say so").toContain(CLUB_TOLD);
    expect(phone.kept.has(key), "still in the send queue").toBe(false);
    expect(club.heard, "sent again after its answer").toHaveLength(1);
  });

  it("the phone opened as Cat ON the redrawn final (CONTROL, green on the base): that card says it and sends it once; this block does not also", async () => {
    await enteredWithNoSignal("holes", { door: "code", on: "ann" });
    club.answer = "hold";
    await open(createElement(Fragment, null, page("code", "cat", ["m1"], WITHOUT_ANN), card("holes", { door: "code", on: "cat", pair: ["cat", "bea"], drawnAgain: true })));
    expect(count(HELD_FOR_THE_CLUB), "not said once").toBe(1);
    expect(phone.text(), "said twice on one screen").not.toContain(NOT_SENT);
    expect((drawn.holes as Tapped).holes, "the hole against Bea was laid on the new final's card").toEqual(BLANK);
    expect(club.heard, "sent by both").toHaveLength(1);
    expect(club.heard[0].seen).toEqual(["ann", "bea"]);
  });
});

/** Golf 3d: a player who scored at the code and signs in has no reason to open the code again. */
describe.each<[Kind]>([["holes"], ["scores"]])("made at the round code, read at My match, %s", (kind) => {
  it("the same player is shown it, with where to go and no press, and My match never sends it (RED on the base)", async () => {
    const key = await enteredWithNoSignal(kind, { door: "code", on: "bea" });
    const made = phone.kept.get(key);
    club.answer = "told";
    await open(page("me", "bea"));
    await signal(false);
    await signal(true);
    await wait(60_000);
    const block = blockUnder(NOT_SENT);
    expect(block.textContent, "not told where it is sent from").toContain(MADE_AT_THE_CODE[kind]);
    expect(block.textContent).toContain(ENTERED[kind]);
    expect(block.textContent, "a page that does not send it says it is being sent").not.toContain("They are being sent");
    expect(block.all().filter((x) => x.nodeName === "BUTTON"), "offers a press").toEqual([]);
    expect(club.heard, "sent by a page whose session is not the round's").toEqual([]);
    expect(phone.kept.get(key), "the only copy was touched").toBe(made);
  });

  it("CONTROL (green on the base). Another player signed in on that phone is shown nothing", async () => {
    await enteredWithNoSignal(kind, { door: "code", on: "bea" });
    await open(page("me", "cat"));
    await wait(60_000);
    expect(phone.text()).toBe("");
    expect(club.heard).toEqual([]);
  });
});

describe.each<[Door]>([["me"], ["code"]])("beside the card that holds it, %s", (door) => {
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
    await open(page(door, "bea", ["m2", "m1"], { matches: [{ id: "m1", seen: ["ann", "bea"] }, { id: "m2", seen: ["bea", "dee"] }] }));
    await wait(60_000);
    expect(phone.text(), "said as stranded, and its card is one press away").not.toContain(NOT_SENT);
    expect(club.heard, "sent behind the back of the card that holds it").toEqual([]);
    expect(waiting(key)).not.toBeNull();
    await open(card("holes", { door, on: "bea" }));
    await wait(1_000);
    expect(club.heard, "its own card did not send it").toHaveLength(1);
  });

  it("S7 and S4b, CONTROL (green on the base). Ann, still in the final (at the round code, any phone that kept it): the card says it in the ruled words and sends it once; this block does not also", async () => {
    await enteredWithNoSignal("holes", { door, on: "ann" });
    club.answer = "hold";
    await open(createElement(Fragment, null, page(door, "ann", ["m1"]), card("holes", { door, on: "ann", pair: ["cat", "ann"], drawnAgain: true })));
    expect(count(HELD_FOR_THE_CLUB), "the card does not say, once and in the ruled words, that it waits for the club").toBe(1);
    expect(phone.text(), "said twice on one screen").not.toContain(NOT_SENT);
    expect((drawn.holes as Tapped).holes, "Ann's hole against Bea was laid on the new final's card, where side A is Cat").toEqual(BLANK);
    expect(club.heard, "sent by both").toHaveLength(1);
    expect(club.heard[0].seen).toEqual(["ann", "bea"]);
  });
});

/**
 * A REFUSAL THAT IS ONLY FOR NOW (Golf 3c). Only the round code's doors give one: My match throws before it answers, which is no
 * answer at all. Told, and the copy waits: never a kept card, never dropped, never tried on a timer.
 */
describe.each<[Kind]>([["holes"], ["scores"]])("only for now, code, %s (RED on the base)", (kind) => {
  it("play has not started: still Not sent yet, with why; no try for a minute; one on each opening and one with the signal, saying nothing new; and the club is told in the end", async () => {
    const key = await enteredWithNoSignal(kind, { door: "code", on: "bea" });
    const made = waiting(key);
    club.answer = "later";
    const saidWhy = () => {
      const block = blockUnder(NOT_SENT);
      expect(block.textContent, "the door's reason, or what happens next, is not said in the ruled words").toContain(FOR_NOW[kind]);
      expect(block.textContent, "the other card's word").not.toContain(kind === "holes" ? THESE.scores : THESE.holes);
      expect(block.textContent, "says it is on its way, and the club will not take it yet").not.toContain("They are being sent to the club.");
      expect(block.textContent).toContain(ENTERED[kind]);
      expect(block.all().filter((x) => x.nodeName === "BUTTON"), "offers a press").toEqual([]);
      expect(phone.text(), "put away as not saved: the club would have taken it tomorrow").not.toContain("Not saved");
      expect(waiting(key), "the only copy is not under its key as it was made").toEqual(made);
    };
    await open(page("code", "bea"));
    saidWhy();
    await wait(60_000);
    expect(club.heard, "tried again on a timer").toHaveLength(1);
    await open(page("code", "bea"));
    expect(club.heard, "not tried on the next opening").toHaveLength(2);
    saidWhy();
    await signal(false);
    await signal(true);
    await wait(1_000);
    expect(club.heard, "not tried ONCE when the signal came back").toHaveLength(3);
    saidWhy();
    club.answer = "told";
    await open(page("code", "bea"));
    expect(phone.text(), "the club can take its line now, and was never asked again").toContain(CLUB_TOLD);
    expect(phone.kept.has(key)).toBe(false);
  });

  it("the round code on this phone has ended: says to enter it again, in the ruled words and not the door's; entered again, it is sent", async () => {
    const key = await enteredWithNoSignal(kind, { door: "code", on: "bea" });
    club.answer = "ended";
    await open(page("code", "bea"));
    const said = blockUnder(NOT_SENT).textContent;
    expect(said, "what to do is not said in the ruled words").toContain(ENTER_THE_CODE[kind]);
    expect(said, "promises a try that cannot work").not.toMatch(/each time this page is opened|They are being sent to the club/);
    await wait(60_000);
    expect(club.heard, "tried again on a timer").toHaveLength(1);
    expect(waiting(key), "put away, and entering the code again would have sent it").not.toBeNull();
    club.answer = "told";
    await open(page("code", "bea"));
    expect(phone.text()).toContain(CLUB_TOLD);
  });

  it("the player has left the field (Golf 5.3d): NOT for now. A kept card with the door's sentence, what was entered and Remove; the code again is not asked for, and nothing goes again", async () => {
    const key = await enteredWithNoSignal(kind, { door: "code", on: "bea" });
    club.answer = "left";
    for (const load of ["first", "second"]) {
      await open(page("code", "bea"));
      const said = blockUnder(KEPT_HERE).textContent;
      expect(said, `the ${load} load does not hold the door's sentence`).toContain(LEFT_THE_FIELD);
      expect(said, "the player has nothing to show the committee").toContain(ENTERED[kind]);
      expect(buttons("Remove from this phone")).toHaveLength(1);
      expect(phone.text(), "sends somebody back to a code that cannot help").not.toMatch(/Enter the round code again|each time this page is opened|Not sent yet/);
      await signal(false);
      await signal(true);
      await wait(60_000);
    }
    expect(club.heard, "tried again").toHaveLength(1);
    expect(phone.kept.has(key), "still in the send queue").toBe(false);
  });
});

/**
 * THE ROADS PART 1 OPENED. By hand: 1. the club can answer "busy" with `mayHold`, which says it may have the card after all; 2. a copy
 * can carry `unheard`, the scores sent before it that nobody answered for; 3. a copy can be tapped over a Final result (`over`);
 * 4. an answer given up on after 20 seconds can still come, after a later one.
 */
describe.each(DOORS_AND_CARDS)("what part 1 opened, %s, %s (RED on the base)", (door, kind) => {
  it("busy, and it may hold it: no last word. Still Not sent yet, in the queue with its pair, never kept as not taken; tried again by itself, and Saved when the club says it has it", async () => {
    const key = await openedAfterTheRedraw(door, kind, "busy");
    expect(club.heard, "CONTROL: it was sent").toHaveLength(1);
    expect(phone.text(), "read as the club's last word").toContain(NOT_SENT);
    expect(phone.text(), "false: the club may have it").not.toMatch(/Not saved|The club does not have this/);
    expect(records(), "kept as not taken, and the club may have it").toEqual([]);
    expect(waiting(key), "not in the queue as it was entered").toMatchObject({
      strokes: kind === "holes" ? ["A", n, n, n, n, n] : [5, 4, n, n, n, n], seen: ["ann", "bea"], madeIn: MADE_IN[door],
    });
    club.answer = "taken";
    await wait(21_000);
    expect(club.heard, "not tried again").toHaveLength(2);
    expect(club.heard[1].seen, "the second try lost its pair").toEqual(["ann", "bea"]);
    expect(phone.text()).toContain(SAVED);
    expect(phone.kept.has(key)).toBe(false);
  });

  it("another save landed first (`wait: moment`): nothing is wrong with the copy and nobody has to do anything, so it is tried again by itself on the page left open, and Saved when it is taken", async () => {
    const key = await openedAfterTheRedraw(door, kind, "beaten");
    expect(club.heard, "CONTROL: it was sent").toHaveLength(1);
    expect(blockUnder(NOT_SENT).textContent, "says the club cannot take it yet, or that only opening the page again sends it").toContain("They are being sent to the club.");
    expect(waiting(key), "the only copy left the queue").not.toBeNull();
    expect(records(), "kept as not taken, and the club takes it in a moment").toEqual([]);
    club.answer = "taken";
    await wait(21_000);
    expect(club.heard, "the page stayed open, and it was never tried again").toHaveLength(2);
    expect(club.heard[1].seen, "the second try lost its pair").toEqual(["ann", "bea"]);
    expect(phone.text()).toContain(SAVED);
    expect(phone.kept.has(key)).toBe(false);
    await wait(60_000);
    expect(club.heard, "taken, and sent again").toHaveLength(2);
  });

  it("an answer heard after a later one: the club is told once, it is said once, and there is no third send", async () => {
    const key = await openedAfterTheRedraw(door, kind, "hold");
    const first = club.release;
    // Out for longer than a send is waited for (20 seconds), and the signal comes back: the copy goes again.
    await wait(21_000);
    await signal(false);
    await signal(true);
    expect(club.heard, "CONTROL: a send taken for lost was not followed by another").toHaveLength(2);
    await act(async () => club.release("told"));
    await wait(10);
    expect(phone.text()).toContain(CLUB_TOLD);
    await act(async () => first("told"));
    await wait(60_000);
    expect(count(CLUB_TOLD), "said twice, or taken away by the late one").toBe(1);
    expect(records(), "not ONE record").toHaveLength(1);
    expect(phone.kept.has(key), "the late answer put it back in the queue").toBe(false);
    expect(club.heard, "sent a third time").toHaveLength(2);
  });
});

/** The copy and the send of one hole put back, by hand. */
describe("what part 1 opened: a copy says what it was made over, tapped (RED on the base)", () => {
  it("hole 1 was sent as Ann's, never answered for, and taken off again: it is sent blank naming Ann's as read, so the club takes it off and asks nobody", async () => {
    put(keyOf("match-a:m1"), beas({ strokes: [n, "H", n, n, n, n], unheard: [[0, ["A"]]] }));
    club.answer = "hold";
    await open(page("me", "bea"));
    expect(club.heard, "not sent once").toHaveLength(1);
    expect(club.heard[0].cells).toEqual([n, "H", n, n, n, n]);
    expect(club.heard[0].read, "the scores sent before it were forgotten: the club asks Bea about her own hole").toEqual(["A", n, n, n, n, n]);
  });

  it("a hole tapped over a Final result: sent with that result as what it read, every hole of it", async () => {
    const result = ["A", "A", "A", "A", n, n];
    put(keyOf("match-a:m1"), beas({ strokes: [n, "B", n, n, n, n], read: result, over: true }));
    club.answer = "hold";
    await open(page("me", "bea"));
    expect(club.heard, "not sent once").toHaveLength(1);
    expect(club.heard[0].cells).toEqual([n, "B", n, n, n, n]);
    expect(club.heard[0].read, "the result it was tapped over was not named, whole").toEqual(result);
  });

  it("CONTROL (green on the base). Every hole tapped over a Final result taken off again: a blank card is never sent over the result, nor said to be on its way", async () => {
    put(keyOf("match-a:m1"), beas({ strokes: BLANK, read: ["A", "A", "A", "A", n, n], over: true }));
    club.answer = "taken";
    await open(page("me", "bea"));
    await wait(60_000);
    expect(club.heard, "a blank card was sent over a result nobody touched").toEqual([]);
    expect(phone.text(), "nothing was entered, and the phone says it is on its way").not.toContain("They are being sent to the club.");
  });
});

/** Only the round code keeps another player's ball: My match keeps the player's own. */
describe("a scorer's copy of another ball, code", () => {
  /** Dee keeps Bea's ball in zz-Ann v zz-Bea and is in neither pair, so the match is not in her own list however it stands. */
  it("while the round still offers that match with that pair: the scorer's only. Bea's page has none of it; Dee's shows it and sends it as Bea's (RED on the base)", async () => {
    await enteredWithNoSignal("scores", { door: "code", on: "dee", ball: "bea" });
    club.answer = "told";
    await open(page("code", "bea", ["m1"], AS_IT_WAS));
    expect(club.heard, "sent from the page of the ball's player, who did not enter it").toEqual([]);
    expect(phone.text()).not.toMatch(/Not sent yet|Not saved/);
    await open(page("code", "dee", ["m2"], AS_IT_WAS));
    expect(phone.text(), "the scorer is not told").toContain(CLUB_TOLD);
    expect(club.heard).toHaveLength(1);
    expect(club.heard[0].ball, "Bea's strokes were sent as Dee's own").toBe("bea");
  });

  it("once it does not (Golf 5.2): the phone's. Opened as Eve it is shown as zz-Bea's and sent ONCE as Bea's ball (RED on the base)", async () => {
    await enteredWithNoSignal("scores", { door: "code", on: "dee", ball: "bea" });
    club.answer = "hold";
    await open(page("code", "eve"));
    expect(blockUnder(NOT_SENT).textContent).toContain(HOLDS_BEAS);
    expect(club.heard).toHaveLength(1);
    expect(club.heard[0].ball, "Bea's strokes were sent as Eve's own, or as Dee's").toBe("bea");
  });
});

/* ── What the finder keeps and leaves ──────────────────────────────────────────────────────────────────────────────── */

describe("the finder (RED on the base: it does not exist)", () => {
  const found = (who: Reader = reader("me", "bea"), mine: readonly string[] = [], offered: Offered = who.door === "code" ? LIST : null) =>
    strandedCopiesFor(who, mine, offered).map((s) => `${s.kind} ${s.matchId}${s.sends ? "" : " (shown only)"}`).sort();

  it("reads the match and the kind off the key, and every copy of Bea's for a match that is not hers now", () => {
    put(keyOf("match-a:m1"), beas());
    put(keyOf("bea:m3", "s2"), beas({ strokes: [5, 4, n, n, n, n], seen: ["dee", "bea"], names: ["zz-Dee", "zz-Bea"], by: by("bea", "me", "s2") }));
    put(keyOf("match-a:m2"), beas());
    expect(found(), "all three, whichever round they are of").toEqual(["holes m1", "holes m2", "scores m3"]);
    expect(found(undefined, ["m2"]), "a match Bea still has is not stranded, and only that one").toEqual(["holes m1", "scores m3"]);
  });

  it("whose: who pressed it, not who is in it, a match of two sides too (its pair holds team ids); a copy that does not say is nobody's, and stays on the phone", () => {
    put(keyOf("match-a:m1"), beas());
    put(keyOf("match-a:m4"), beas({ by: by("ann") }));
    put(keyOf("match-a:m7"), beas({ seen: ["t1", "t2"], names: ["zz-Reds", "zz-Blues"] }));
    const nobodys = [keyOf("match-a:m5"), keyOf("match-a:m6")];
    put(nobodys[0], beas({ by: undefined }));
    // Somebody's id and nothing else of the four: not read at all.
    put(nobodys[1], beas({ by: "bea" }));
    expect(found(), "Ann's press is not Bea's, though Bea was in that match").toEqual(["holes m1", "holes m7"]);
    expect(found(reader("me", "ann"))).toEqual(["holes m4"]);
    expect(found(reader("me", "cat"))).toEqual([]);
    expect(found(reader("me", ""))).toEqual([]);
    expect(nobodys.map((k) => phone.kept.has(k)), "a copy it cannot place was removed").toEqual([true, true]);
  });

  it("where it was made: My match sends its own event's, and shows what this player made at the round code, whichever round; the round code has its own round's and nothing else", () => {
    put(keyOf("match-a:m1"), beas());
    put(keyOf("match-a:m2"), atTheCode());
    put(keyOf("match-a:m3"), beas({ madeIn: "e0", by: { ...by("bea"), eventId: "e0" } }));
    put(keyOf("match-a:m4", "s0"), atTheCode("bea", "s0"));
    put(keyOf("match-a:m5"), atTheCode("ann"));
    expect(found()).toEqual(["holes m1", "holes m2 (shown only)", "holes m4 (shown only)"]);
    expect(found(reader("code", "bea")), "a copy at the code is the phone's once its match is gone, whoever made it").toEqual(["holes m2", "holes m5"]);
  });

  it("whose, at the round code, ONE condition for tapped and strokes (Golf 5.2): the list offers that match with that pair, its maker's only; it does not, the phone's; no list at all, its maker's only", () => {
    put(keyOf("match-a:m1"), atTheCode("ann"));
    put(keyOf("bea:m1"), atTheCode("bea", "s1", { strokes: [5, 4, n, n, n, n] }));
    // Dee keeps Bea's ball in another match: hers whatever the list says.
    put(keyOf("bea:m3"), atTheCode("dee", "s1", { strokes: [5, 4, n, n, n, n], seen: ["cat", "bea"], names: ["zz-Cat", "zz-Bea"] }));
    const dee = reader("code", "dee");
    const m3 = { id: "m3", seen: ["cat", "bea"] as [string, string] };
    const list = (...m1: Array<[string, string]>): Offered => ({ matches: [...m1.map((seen) => ({ id: "m1", seen })), m3] });
    expect(found(dee, [], list(["cat", "ann"])), "drawn again").toEqual(["holes m1", "scores m1", "scores m3"]);
    expect(found(dee, [], list()), "taken down").toEqual(["holes m1", "scores m1", "scores m3"]);
    expect(found(dee, [], list(["ann", "bea"])), "its own card is one press away").toEqual(["scores m3"]);
    expect(found(reader("code", "cat"), ["m3"], list(["ann", "bea"])), "Dee's, and Cat was shown it").toEqual([]);
    expect(found(dee, ["m1"], list(["cat", "ann"])), "the phone has that match now: its card says it").toEqual(["scores m3"]);
    // A lineup not announced yet: the page may show no pairs, so it was handed none.
    expect(found(dee, [], null)).toEqual(["scores m3"]);
    expect(found(reader("code", "bea"), [], null), "Bea's own went unseen with the lineup").toEqual(["scores m1"]);
    expect(found(reader("code", "ann"), [], null)).toEqual(["holes m1"]);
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
    for (const [i, junk] of ["{not json", "", "null", "5", '"zz"', "[]", "{}", '{"madeIn":5,"by":{"door":"me","playerId":"bea","eventId":"e1","stageId":"s1"}}', '{"madeIn":"e1","by":{"door":"desk","playerId":"bea","eventId":"e1","stageId":"s1"}}', '{"madeIn":"e1","by":{"door":"me","playerId":"bea"}}'].entries()) put(keyOf(`match-a:j${i}`), junk);
    put("tourneyhq:pending-card:", beas());
    put("tourneyhq:pending-card:s1", beas());
    put("zz-another-app", "{not json");
    put(keyOf("match-a:m1"), beas());
    const before = [...phone.kept.entries()];
    expect(found()).toEqual(["holes m1"]);
    expect([...phone.kept.entries()], "something was removed").toEqual(before);
  });
});

/* ── The words that are read off the copy, its match being gone ───────────────────────────────────────────────────────────── */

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

  it("order: what is not sent yet is above what was answered, however new the answer (RED on the base)", async () => {
    await enteredWithNoSignal("holes", { door: "me", on: "bea" });
    club.answer = "told";
    await open(page("me", "bea"));
    club.heard = [];
    await enteredWithNoSignal("scores", { door: "me", on: "bea", matchId: "m3", pair: ["dee", "bea"] });
    club.answer = "hold";
    await open(page("me", "bea"));
    const at = [NOT_SENT, CLUB_TOLD].map((words) => phone.text().indexOf(words));
    expect(at, "not both on the page").not.toContain(-1);
    expect(at[0], "what the club does not have yet is under what is settled").toBeLessThan(at[1]);
  });

  it("the club's answer beside a card kept earlier for the same match, neither saying its pair: BOTH are on the phone; the kept one is the only copy of its figures (RED on the base)", async () => {
    const pairless = beas({ seen: undefined, names: undefined, strokes: [n, "H", n, n, n, n] });
    put("tourneyhq:not-taken:s1:match-a:m1", [{ v: 1, by: by("bea"), matchId: "m1", kind: "holes", names: null, matchWord: "final", holder: null, firstHole: 1, copy: pairless, words: NOT_IN_IT, at: "2026-12-27T10:00:00.000Z" }]);
    put(keyOf("match-a:m1"), beas({ seen: undefined, names: undefined }));
    club.answer = "told";
    await open(page("me", "bea"));
    expect(phone.text(), "CONTROL: it was answered").toContain(CLUB_TOLD);
    expect(records(), "the answer took the place of the kept card").toHaveLength(2);
    expect(phone.text(), "the kept card's hole is on no screen").toContain("Hole 2 halved.");
  });

  it.each(DOORS_AND_CARDS)("%s, %s: the phone's store will not keep the answer: it is said on this visit; not put away, it is sent and said again; Got it then takes the copy off the phone (RED on the base)", async (door, kind) => {
    const key = await enteredWithNoSignal(kind, { door, on: "bea" });
    full = (k) => k.startsWith("tourneyhq:not-taken:");
    club.answer = "told";
    await open(page(door, "bea"));
    expect(club.heard, "CONTROL: it was sent and answered").toHaveLength(1);
    expect(phone.kept.has(key), "forgotten, and the club's answer kept nowhere: a reload finds nothing at all").toBe(true);
    expect(blockUnder(CLUB_TOLD).textContent, "answered, and nobody is told").toContain(SENTENCE[door][kind]);
    await wait(60_000);
    expect(club.heard, "sent again on this visit, after its answer").toHaveLength(1);
    await open(page(door, "bea"));
    expect(club.heard, "not sent again on the next load").toHaveLength(2);
    expect(blockUnder(CLUB_TOLD).textContent).toContain(SENTENCE[door][kind]);
    phone.press(phone.button("Got it"));
    await wait(10);
    expect(phone.kept.has(key), "Got it left it in the queue: it is sent and said for ever").toBe(false);
    expect(phone.text()).not.toContain(CLUB_TOLD);
  });

  /** The redraw fix's own keepers, found by the design (section 7, answer 10): each takes the copy off the phone before it puts it back. */
  const OPENED_AS: Array<[Kind, string, boolean]> = [["holes", "the same pair", false], ["holes", "another pair", true], ["scores", "the same pair", false], ["scores", "another pair", true]];
  it.each(OPENED_AS)("%s, a CARD opened again for %s while the store takes no write, no signal: the only copy is still on the phone (RED on the base)", async (kind, _pair, drawnAgain) => {
    const key = await enteredWithNoSignal(kind, { door: "me", on: "bea" });
    const made = waiting(key);
    full = () => true;
    club.answer = "no signal";
    await signal(false);
    await open(card(kind, { door: "me", on: "bea", drawnAgain, ...(drawnAgain ? { pair: ["cat", "bea"] as [string, string] } : {}) }));
    await wait(60_000);
    phone.show(createElement("i"));
    await wait(10);
    expect(waiting(key), "taken off the phone to be sent, and could not be put back").toEqual(made);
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

  it("CONTROL (green on the base). The club's last word to a card on screen is said ON the card: nothing is left to press Got it on", async () => {
    club.answer = "told";
    await open(card(kind, { door: "me", on: "bea" }));
    enter();
    await wait(1_000);
    expect(club.heard, "CONTROL: it was sent").toHaveLength(1);
    expect(phone.kept.has(keyOf(id))).toBe(false);
    expect(records(), "said on the card, and kept to be said again").toEqual([]);
  });

  it("CONTROL (green on the base). The last word stands over an answer heard after it: a first send that failed late does not put the card back on its way", async () => {
    club.answer = "hold";
    await open(card(kind, { door: "me", on: "bea" }));
    enter();
    await wait(1_000);
    const first = club.release;
    // Out for longer than a send is waited for (20 seconds), and the signal comes back: the same card goes again.
    await wait(21_000);
    await signal(false);
    await signal(true);
    expect(club.heard, "CONTROL: a send taken for lost was not followed by another").toHaveLength(2);
    await act(async () => club.release("told"));
    await wait(10);
    // No answer at all, so the club may hold it: with no last word said, that is a reason to send the club's card once more.
    await act(async () => first("fault"));
    await wait(60_000);
    expect(club.heard, "sent again after the club's last word").toHaveLength(2);
  });
});

/** The tapped card's half is row 36 of part 1's own test (the header). */
it("CONTROL (green on the base). A plain refusal of a STROKE card on screen stays in its queue to be tried: it is not put away as kept", async () => {
  club.answer = "refused";
  await open(card("scores", { door: "me", on: "bea" }));
  strike(1, 5);
  await wait(1_000);
  expect(club.heard.length, "CONTROL: it was sent").toBeGreaterThan(0);
  expect(waiting(keyOf("bea:m1")), "a refusal the club may yet take left the queue").not.toBeNull();
  expect(records()).toEqual([]);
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

/** The block stands above the card on one screen and reads the phone once: without a nudge it is false until the next load. */
describe.each<[Kind]>([["holes"], ["scores"]])("the block and a card on one screen, %s, with no reload (RED on the base)", (kind) => {
  const enter = () => (kind === "holes" ? tap(1, "A") : strike(1, 5));
  const both = () => createElement(Fragment, null, page("me", "bea", ["m1"]), card(kind, { door: "me", on: "bea" }));

  it("the card is refused for good: the kept block is there at once; its next hole is taken: the block goes at once", async () => {
    club.answer = "no line";
    await open(both());
    enter();
    await wait(1_000);
    expect(records(), "CONTROL: the refused card was kept").toHaveLength(1);
    expect(phone.text(), "kept, and not said until the page is opened again").toContain(KEPT_HERE);
    club.answer = "taken";
    await open(both());
    expect(phone.text(), "CONTROL: still kept on the next load").toContain(KEPT_HERE);
    if (kind === "holes") tap(2, "H");
    else strike(2, 4);
    await wait(1_000);
    expect(club.heard.length, "CONTROL: the next hole went").toBeGreaterThan(1);
    expect(phone.text(), "false: the club has it now").not.toContain(KEPT_HERE);
  });
});

/** Golf, section 4, item 3: the person who opens it sees the figures, can change them, and is the one who sends them. */
it("CONTROL (green on the base). Whose a copy says it is changes when that person's CARD takes it, and never because a page was opened", async () => {
  const key = await enteredWithNoSignal("holes", { door: "me", on: "ann" });
  await signal(false);
  club.answer = "no signal";
  const whose = () => (waiting(key)?.by as { playerId?: string } | undefined)?.playerId;
  expect(whose()).toBe("ann");
  await open(page("me", "bea", ["m1"]));
  expect(whose(), "a page was opened, and the copy is now said to be Bea's").toBe("ann");
  await open(card("holes", { door: "me", on: "bea" }));
  expect(whose(), "Bea's card holds it and sends it, and the copy still says Ann").toBe("bea");
});

/* ── One copy of the rule ──────────────────────────────────────────────────────────────────────────────────────────── */

describe("one place decides what an answer does to a copy (the redraw review, point 4)", () => {
  const KEEPERS = ["MatchKeeper.tsx", "MatchStrokeKeeper.tsx"];

  it("neither keeper decides for itself whether a copy for another pair has heard the last word: the queue does (RED on the base: both do)", () => {
    const own = KEEPERS.filter((file) => /throw new Error\(\s*\w+\.error\s*\)/.test(readSource("src", "components", file)));
    expect(own, "a third sender would be a third copy of this rule: lift it into usePendingCard first").toEqual([]);
  });

  it("CONTROL (green on the base). Only the queue writes a card down as not taken", () => {
    const writers = [...KEEPERS, "KeptCards.tsx", "PlayClient.tsx", "PlayMatchStep.tsx"].filter((file) => /\bkeepNotTaken\(/.test(readSource("src", "components", file)));
    expect(writers).toEqual([]);
    expect(readSource("src", "components", "usePendingCard.ts"), "CONTROL: the queue does write it").toMatch(/\bkeepNotTaken\(/);
  });
});

/* ── Written by the BUILDER, after Golf's two confirmations of 24 Dec 2026 (section 5) ─────────────────────────────── */

/** By hand: the final stood as Ann won 3&2, written out as holes 1 to 4 to Ann; the phone tapped hole 2 to Bea over it, and nothing else. */
describe("5.1: a copy says a hole is cleared only where the person cleared it", () => {
  const RESULT = ["A", "A", "A", "A", n, n];
  const keptAsIs = (copy: Record<string, unknown>) => [
    { v: 1, by: by("bea"), matchId: "m1", kind: "holes", names: ["zz-Ann", "zz-Bea"], matchWord: "final", holder: null, firstHole: 1, copy, words: NOT_IN_IT, at: "2026-12-28T14:05:00.000Z" },
  ];

  it("over a Final result, waiting and kept: the one hole on it, and none that nobody touched", async () => {
    const over = beas({ strokes: [n, "B", n, n, n, n], read: RESULT, over: true });
    put(keyOf("match-a:m1"), over);
    club.answer = "hold";
    await open(page("me", "bea"));
    expect(blockUnder(NOT_SENT).textContent).toContain("Hole 2 won by zz-Bea.");
    expect(phone.text(), "Bea is told she cleared a hole she never touched").not.toMatch(/cleared/i);
    phone.kept.clear();
    put("tourneyhq:not-taken:s1:match-a:m1", keptAsIs(over));
    await open(page("me", "bea"));
    expect(blockUnder(KEPT_HERE).textContent).toContain("Hole 2 won by zz-Bea.");
    expect(phone.text(), "the kept card says a hole was cleared that nobody touched").not.toMatch(/cleared/i);
  });

  it("CONTROL. A hole the person did clear is still said: hole 1 was Ann's when it was read, and was taken off", async () => {
    put("tourneyhq:not-taken:s1:match-a:m1", keptAsIs(beas({ strokes: [n, "H", n, n, n, n], read: ["A", n, n, n, n, n] })));
    await open(page("me", "bea"));
    expect(blockUnder(KEPT_HERE).textContent, "a real Clear is not said").toMatch(/Hole 1 cleared, hole 2 halved\./);
  });
});

/** By hand: Bea left the field, and the club said so once. Dee then opens the round on that phone; the list holds Cat v Ann and Dee v Cat, so nobody can open Ann v Bea again. */
describe.each<[Kind]>([["holes"], ["scores"]])("5.2: an answered copy is never sent again under any name, code, %s", (kind) => {
  it("answered 'not in this round any more', then the phone opened as Dee: no request at all, and the kept card still shows, with Remove", async () => {
    const key = await enteredWithNoSignal(kind, { door: "code", on: "bea" });
    club.answer = "left";
    await open(page("code", "bea"));
    expect(club.heard, "CONTROL: it was sent once, as Bea").toHaveLength(1);
    club.answer = "told";
    for (const load of ["first", "second"]) {
      await open(page("code", "dee", ["m2"], { matches: [...LIST.matches, { id: "m2", seen: ["dee", "cat"] }] }));
      await signal(false);
      await signal(true);
      await wait(60_000);
      expect(club.heard, `the ${load} load as Dee sent it again: the holes would stand against a name that did not enter them`).toHaveLength(1);
      const said = blockUnder(KEPT_HERE).textContent;
      expect(said, "the only copy is on no screen").toContain(ENTERED[kind]);
      expect(said).toContain(LEFT_THE_FIELD);
      expect(buttons("Remove from this phone")).toHaveLength(1);
    }
    expect(phone.kept.has(key), "back in the send queue").toBe(false);
  });

  it("CONTROL. While the list still offers that match with that pair, the kept card is its maker's: Dee is not shown it", async () => {
    await enteredWithNoSignal(kind, { door: "code", on: "bea" });
    club.answer = "left";
    await open(page("code", "bea"));
    await open(page("code", "dee", ["m2"], AS_IT_WAS));
    expect(phone.text()).not.toMatch(/Not saved|Not sent yet/);
    await open(page("code", "bea"));
    expect(phone.text(), "and it is still on the phone, for Bea").toContain(KEPT_HERE);
  });
});

/* ── Written by the BUILDER, after the Principal Engineer's review of 24 Dec 2026 (C2 and C5) ──────────────────────── */

/** The page goes behind the lock screen or another app, and comes back: the same page, drawn once. */
function theFront() {
  const hears = new Set<() => void>();
  Object.assign(globalThis.document, {
    visibilityState: "visible",
    addEventListener: (type: string, f: () => void) => void (type === "visibilitychange" && hears.add(f)),
    removeEventListener: (type: string, f: () => void) => void (type === "visibilitychange" && hears.delete(f)),
  });
  return {
    hears,
    goes: async (state: "hidden" | "visible") => {
      Object.assign(globalThis.document, { visibilityState: state });
      await act(async () => [...hears].forEach((f) => f()));
      await wait(1_000);
    },
  };
}

describe.each<[Kind]>([["holes"], ["scores"]])("C2: refused only for now, and the page brought back to the front, code, %s", (kind) => {
  it("tried once each time it comes back, never when it goes, and never on a timer; told in the end, and then it listens no more (RED before)", async () => {
    const key = await enteredWithNoSignal(kind, { door: "code", on: "bea" });
    const front = theFront();
    club.answer = "later";
    await open(page("code", "bea"));
    expect(club.heard, "CONTROL: sent when the page was opened").toHaveLength(1);
    // The queue listens for the page going away as well (`useSaveBeforeLeaving`), so this is counted and not known.
    const whileItWaits = front.hears.size;
    await front.goes("hidden");
    await wait(60_000);
    expect(club.heard, "tried as the page went away, or on a timer").toHaveLength(1);
    await front.goes("visible");
    expect(club.heard, "the page came back, and nothing was tried").toHaveLength(2);
    expect(phone.text()).toContain(NOT_SENT);
    await wait(60_000);
    expect(club.heard, "tried again on a timer").toHaveLength(2);
    expect(front.hears.size, "one more listener for each answer").toBe(whileItWaits);
    club.answer = "told";
    await front.goes("hidden");
    await front.goes("visible");
    expect(club.heard).toHaveLength(3);
    expect(phone.text()).toContain(CLUB_TOLD);
    expect(phone.kept.has(key)).toBe(false);
    expect(front.hears.size, "still listening with nothing to send").toBeLessThan(whileItWaits);
  });

  it("the page is left while it waits: it listens no more", async () => {
    await enteredWithNoSignal(kind, { door: "code", on: "bea" });
    const front = theFront();
    club.answer = "later";
    await open(page("code", "bea"));
    expect(front.hears.size, "CONTROL: it was listening").toBeGreaterThan(0);
    phone.show(createElement("i"));
    await wait(10);
    expect(front.hears.size).toBe(0);
  });

  it("CONTROL. Answered for good, the page coming back sends nothing", async () => {
    await enteredWithNoSignal(kind, { door: "code", on: "bea" });
    const front = theFront();
    club.answer = "no line";
    await open(page("code", "bea"));
    expect(phone.text()).toContain(KEPT_HERE);
    await front.goes("hidden");
    await front.goes("visible");
    expect(club.heard).toHaveLength(1);
  });
});

/** By hand: Bea's kept card, made at this round's code. The list holds Cat v Ann and Dee v Cat, so with its pair it is the phone's (Golf 5.2); saying none, nobody can tell. */
describe("C5: a kept card that says no pair is its maker's alone", () => {
  const kept = (copy: Record<string, unknown>) => [
    { v: 1, by: by("bea", "code"), matchId: "m1", kind: "holes", names: null, matchWord: "final", holder: null, firstHole: 1, copy, words: LEFT_THE_FIELD, at: "2026-12-28T14:05:00.000Z" },
  ];
  const asDee = () => page("code", "dee", ["m2"], { matches: [...LIST.matches, { id: "m2", seen: ["dee", "cat"] }] });

  it.each([["none", undefined], ["one nobody can read", "ann v bea"]])("its pair is %s: Dee is not shown it, Bea is, and it is still on the phone (RED before)", async (_what, seen) => {
    put("tourneyhq:not-taken:s1:match-a:m1", kept(atTheCode("bea", "s1", { seen, names: undefined })));
    await open(asDee());
    expect(phone.text(), "a card that names no pair is shown under every name").not.toContain(KEPT_HERE);
    expect(records()).toHaveLength(1);
    await open(page("code", "bea"));
    expect(blockUnder(KEPT_HERE).textContent).toContain(LEFT_THE_FIELD);
    expect(buttons("Remove from this phone")).toHaveLength(1);
  });

  it("CONTROL (Golf 5.2). With its pair, and the list no longer offering it: Dee is shown it", async () => {
    put("tourneyhq:not-taken:s1:match-a:m1", kept(atTheCode()));
    await open(asDee());
    expect(blockUnder(KEPT_HERE).textContent).toContain(LEFT_THE_FIELD);
  });
});
