import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScoreEntryClient, type EntryMatch } from "@/components/ScoreEntryClient";
import { typedKey } from "@/lib/domain/kept-typing";
import { BOTH_ABSENT } from "@/lib/domain/absent-pair";
import { concessionMark } from "@/lib/domain/concession-stands";
import { heldAs } from "@/lib/domain/entry-under";
import { deriveNetHoles, marginRefusal, marginToHoles } from "@/lib/domain/match";
import { NO_NINES, readResultOnly, resultOnlyColumn, type ResultOnly } from "@/lib/domain/result-only";
import { typedResultOf } from "@/lib/domain/typed-result";
import type { HoleResult } from "@/lib/domain/types";
import { act, pressable } from "./pressable";
import { clubRow, clubWorksTheCards } from "./stand-in-match-club";

/**
 * EVERY STATE SCORE ENTRY CAN BE IN AFTER A SAVE THAT FAILED (19 Dec 2026, the testers' gate on the true-reason change).
 *
 * The screen said "press Save them now" with no such button on it, once a second tap had taken the hole off or a later tap had
 * taken the whole card. And a Final result sent again by that button went as the holes it is written out in: the club then held a
 * card nobody had played, and a Nassau was paid on it.
 *
 * The real screen against a club that keeps its own record, by the server's own rules (`stand-in-match-club.ts`): every answer
 * carries the match, as theirs do, and an entry under scores is put back by the club and never by the screen. Each save is
 * taken, refused on purpose (not stored), sent with no signal (not stored), or LOST (stored, and the screen hears a failure). Two things are asked in every row: a button the words name is on the screen, and where nothing is said to be waiting
 * the screen shows exactly what the club holds.
 */
type How = "ok" | "refused" | "nosignal" | "lost";
const club = vi.hoisted(() => {
  const it = {
    next: [] as string[],
    calls: [] as { name: string; args: unknown[] }[],
    held: {} as Record<string, import("./stand-in-match-club").ClubMatch>,
    /** The save that stays on its way until `arrive`, by name. */
    hold: "",
    arrive: () => {},
    /** The match a change of course makes of the cards, where it makes another. */
    rework: null as null | ("A" | "B" | "H" | null)[],
    otherEvent: "",
    /** The matches each stroke and each Clear said it may have started from. */
    named: [] as unknown[],
    /** The pair each stroke said it was typed for. */
    seen: [] as unknown[],
    /** The pair m1 is now, as it is said, once it has been drawn again: a stroke typed for another is refused in words. */
    pair: "",
    /** The stroke cards each Clear said its screen had. */
    strokes: [] as unknown[],
    /** Whether each stroke said the match on the screen stands over it. */
    stands: [] as boolean[],
    /** A result somebody enters between the next stroke going in and its match being worked. */
    meanwhile: null as null | { holes: ("A" | "B" | "H" | null)[]; mark: string },
    /** Who concedes as each next Final result is on its way, by player id: the club answers as `landedMeanwhile` does. */
    concedes: [] as string[],
    /** Whose concession stands at the club, by player id: a result then meets it as it does at the door (`concessionStands`). */
    conceded: "",
    /** Who has confirmed each match at the club, by match: a desk whose save names no such confirmation is asked first (`domain/confirmation-seen.ts`). */
    confirmedBy: {} as Record<string, string>,
  };
  /** One save at the club: what it wrote is the club's even where the answer never comes back. */
  const at = async (name: string, args: unknown[], write: () => unknown): Promise<unknown> => {
    it.calls.push({ name, args });
    const how = it.next.shift() ?? "ok";
    if (it.hold === name) await new Promise<void>((resolve) => void (it.arrive = resolve));
    if (how === "refused") throw Object.assign(new Error("An error occurred in the Server Components render."), { digest: it.otherEvent });
    if (how === "nosignal") throw new TypeError("Failed to fetch");
    const said = write();
    if (how === "lost") throw new TypeError("Failed to fetch");
    return said;
  };
  return Object.assign(it, { at });
});
const drawn = vi.hoisted(() => ({
  now: null as null | { onSet: (id: string, hole: number, v: number | null) => void; cards: Record<string, (number | null)[]> },
  /** The list of courses. */
  list: null as null | { disabled?: boolean; onChange: (id: string) => void },
}));
vi.mock("@/components/CoursePicker", () => ({
  CoursePicker: (props: NonNullable<typeof drawn.list>) => {
    drawn.list = props;
    return null;
  },
}));
vi.mock("@/components/HoleByHoleCard", () => ({
  HoleByHoleCard: (props: NonNullable<typeof drawn.now>) => {
    drawn.now = props;
    return null;
  },
}));
vi.mock("@/app/actions/tournament", async () => {
  const { OTHER_EVENT_DIGEST } = await import("@/lib/domain/shown-event");
  const { deriveNetHoles, marginToHoles } = await import("@/lib/domain/match");
  const { RESULT_STANDS_MEANWHILE } = await import("@/lib/domain/match-started-from");
  const { clubClears, clubRow, clubTakesCard, clubTakesHoles, clubTakesResult } = await import("./stand-in-match-club");
  const { heldAs } = await import("@/lib/domain/entry-under");
  const { concessionStands } = await import("@/lib/domain/concession-stands");
  const names = { a: "Ann Zz", b: "Ben Yy" };
  club.otherEvent = OTHER_EVENT_DIGEST;
  const { at } = club;
  const unused = async () => ({ ok: true });
  const { CHANGING_TAKES_THE_CONFIRMATION_OFF, confirmedSinceWords, holesChangedLines, sawTheConfirmation } = await import("@/lib/domain/confirmation-seen");
  /**
   * The desk's question, as the door asks it (`services/confirmation-seen.ts`): the match is confirmed at the club and the save
   * names no such confirmation, so nothing is written and the answer has the lines of the box. Null where it is not asked.
   */
  const askedFirst = (id: string, says: unknown, sent: HoleResult[]) => {
    const by = club.confirmedBy[id];
    const held = club.held[id];
    if (by === undefined || says === undefined || sawTheConfirmation(says, { holes: JSON.stringify(held.holes), forfeitedBy: "", confirmedBy: by })) return null;
    const first = confirmedSinceWords(by, null);
    const said = [first, ...holesChangedLines(held.holes, sent, 1, names), CHANGING_TAKES_THE_CONFIRMATION_OFF];
    return { ok: false, error: first, confirmed: { by, seen: { card: held.holes, forfeitedBy: "" }, said }, match: heldAs(clubRow(held)) };
  };
  /** A save that goes over a confirmed match takes the confirmation off, as the door's write does. */
  const takesItOff = (id: string) => {
    if (club.confirmedBy[id] === undefined) return;
    delete club.confirmedBy[id];
    club.held[id].status = undefined;
  };
  return {
    // After the card it started from: nothing, the pair on the screen, the concession it drew, its order, and LAST the confirmation its screen has shown.
    saveMatchHoles: (id: string, sent: HoleResult[], from: HoleResult[][], ...more: unknown[]) =>
      at("holes", [id, sent, from], () => askedFirst(id, more[4], sent) ?? (takesItOff(id), clubTakesHoles(club.held[id], sent, from))),
    // Everything the screen handed over, as it handed it over: parameters given names here would follow a wrong order without a word.
    applyMatchResult: (...handed: unknown[]) =>
      at("result", handed, () => {
        const [id, winner, margin, nines, from, , concession, unpressed] = handed as [string, "A" | "B" | "H", string, ResultOnly | null, HoleResult[][], unknown, string | undefined, unknown];
        const here = club.conceded.startsWith(id) ? club.conceded : "";
        const standing = here === "" ? "none" : concessionStands({ row: { forfeitedBy: here, absentSide: "" }, by: "staff", drew: concession, cup: false, beneath: false });
        const by = club.concedes.shift() ?? (standing === "stands" ? here : undefined);
        const held = club.held[id];
        if (by === undefined) {
          if (standing === "may-go") club.conceded = "";
          return clubTakesResult(held, marginToHoles(winner, margin, 4), nines, from, unpressed !== true);
        }
        const error = `Not saved. This match has been entered somewhere else since you opened it: ${by === `${id}a` ? names.a : names.b} conceded. Reload to see it. If that is wrong, enter the result again.`;
        return { ok: false, error, changed: { holes: held.holes, result: true, conceded: true }, match: { ...heldAs(clubRow(held)), forfeitedBy: by } };
      }),
    saveMatchScorecard: (id: string, slot: "A" | "B", sent: (number | null)[], read: (number | null)[], seen?: unknown, from?: HoleResult[][], stands = false) =>
      at("strokes", [id, slot, sent], () => {
        club.seen.push(seen);
        if (club.pair !== "" && JSON.stringify(seen) !== club.pair) return { ok: false, error: "This match was drawn again." };
        club.named.push(from);
        club.stands.push(stands);
        const works = (a: (number | null)[], b: (number | null)[]) => deriveNetHoles(a, b, 0, 0, [1, 2, 3, 4]);
        const said = clubTakesCard(club.held[id], slot, { sent, read, from, stands, works, names });
        const { meanwhile } = club;
        if (!meanwhile) return said;
        club.meanwhile = null;
        Object.assign(club.held[id], meanwhile);
        return { ok: false, error: RESULT_STANDS_MEANWHILE, mayHold: true, match: heldAs(clubRow(club.held[id])) };
      }),
    clearMatch: (id: string, _seen?: unknown, from?: HoleResult[][], _concession?: string, strokes?: unknown) =>
      at("clear", [id], () => {
        club.named.push(from);
        club.strokes.push(strokes);
        return clubClears(club.held[id], from, strokes, names);
      }),
    // This desk confirms it: the club holds it as confirmed, by this desk's name.
    confirmMatch: (id: string) =>
      at("confirm", [id], () => {
        club.confirmedBy[id] = "Dan Vv";
        club.held[id].status = "confirmed";
        return { ok: true, status: "confirmed", outstanding: 0 };
      }),
    confirmMatches: unused, disputeMatch: unused, forfeitMatch: unused, reopenMatch: unused,
  };
});
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => <a>{p.children}</a> }));
vi.mock("@/app/actions/courses", () => ({
  setMatchCourse: (id: string, course: string | null, nine: string) =>
    club.at("venue", [id, course, nine], () => {
      if (!club.rework) return { ok: true };
      Object.assign(club.held[id], { holes: club.rework, mark: "" });
      return { ok: true, reworked: club.rework };
    }),
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
}));

/**
 * The status line's own word. The screen's text is read as one string with nothing between two blocks, so the word may touch the capital
 * letter of the sentence after it ("SavedEnter each player's..."): a word boundary there missed it, whichever way it was asked.
 */
const SAYS_SAVED = /\bSaved(?![a-z])/;
const n = null;
/** "2&1" over four holes, by hand: two up with one to play is over on the 3rd, and the 4th is not played. */
const TWO_AND_ONE: HoleResult[] = ["H", "A", "A", n];
const SAVE = "Save them now";
const TWO_COURSES = [{ id: "c1", name: "North" }, { id: "c2", name: "South" }];
let phone: Awaited<ReturnType<typeof pressable>>;
const wait = (ms = 10) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const says = (...how: How[]) => club.next.push(...how);
const press = async (name: string | RegExp) => {
  phone.press(phone.button(name));
  // Clear asks first, and its yes is on the line under it (1 Jan 2027).
  if (name === "Clear") phone.press(phone.button("Clear the match"));
  await wait();
};
/** A press with its answer still out, so the next one is made before it comes. */
const quick = (name: string | RegExp) => phone.press(phone.button(name));
const ann = (hole: number) => `Hole ${hole} to Ann Zz`;
const ben = (hole: number) => `Hole ${hole} to Ben Yy`;
/** Another way to enter the same match, with what is on the screen still on it. */
const quickBy = (mode: RegExp) => {
  if (phone.box.all().some((x) => x.nodeName === "BUTTON" && /Enter it a different way/.test(x.textContent))) quick(/Enter it a different way/);
  quick(mode);
};
const enterBy = async (mode: RegExp) => {
  quickBy(mode);
  await wait();
};

const theMatch = (id: string, over: Partial<EntryMatch> = {}): EntryMatch => ({
  id, aId: `${id}a`, bId: `${id}b`, aName: "Ann Zz", bName: "Ben Yy", aHandicap: 0, bHandicap: 0, groupName: "", round: 1, label: "Match 1",
  holes: [n, n, n, n], status: "pending", aStrokes: [n, n, n, n], bStrokes: [n, n, n, n], ...over,
});
/** The page opened, on what the club holds now, with the entry it keeps under that; what this browser kept is still in it. */
const open = async (kept: "hole-results" | "match-result" | "gross-cards", ...matches: EntryMatch[]) => {
  for (const m of matches) {
    club.held[m.id] ??= { holes: m.holes, mark: m.resultOnly ? resultOnlyColumn(m.holes, m.resultOnly) : "", sides: { A: m.aStrokes, B: m.bStrokes } };
  }
  phone.show(<i />);
  const served = matches.map((m) => ({ ...m, kept: heldAs(clubRow(club.held[m.id])).kept }));
  phone.show(<ScoreEntryClient pars={[4, 4, 4, 4]} strokeIndex={[1, 2, 3, 4]} matches={served} venues={TWO_COURSES} format="Match Play" isStaff scoreInput={kept} />);
  await wait();
};

/** The page drawn again where it stands, as any save of this desk makes it: nothing is loaded again, and what was typed is still on it. */
const drawnAgain = async (kept: "hole-results" | "match-result" | "gross-cards", ...matches: EntryMatch[]) => {
  phone.show(<ScoreEntryClient pars={[4, 4, 4, 4]} strokeIndex={[1, 2, 3, 4]} matches={matches} venues={TWO_COURSES} format="Match Play" isStaff scoreInput={kept} />);
  await wait();
};

const thereIs = (name: string) => phone.box.all().some((x) => x.nodeName === "BUTTON" && x.textContent.trim() === name);
const namesIt = () => /press Save them now/i.test(phone.text());
/** The holes as the screen shows them pressed. */
const onScreen = (): HoleResult[] =>
  [1, 2, 3, 4].map((hole) => {
    const pressed = (name: string) => phone.button(name).getAttribute("aria-pressed") === "true";
    return pressed(ann(hole)) ? "A" : pressed(ben(hole)) ? "B" : pressed(`Hole ${hole} halved`) ? "H" : n;
  });
const sent = (name: string) => club.calls.filter((c) => c.name === name).map((c) => c.args);
const typeIn = (slot: "A" | "B", hole: number, v: number | null) => act(() => drawn.now!.onSet(slot, hole, v));
/** The save held on its way (`club.hold`) gets there, and so does everything behind it. */
const arrives = async () => {
  club.hold = "";
  club.arrive();
  await wait();
};
const choose = async (course: string) => {
  act(() => drawn.list!.onChange(course));
  await wait();
};
/** The players' own phones, at the club: their cards, and the match made again from them, as the server makes it. */
const onAPhone = (cards: { A?: (number | null)[]; B?: (number | null)[] }) => {
  const m = club.held.m1;
  m.sides = { ...m.sides, ...cards };
  clubWorksTheCards(m, (a, b) => deriveNetHoles(a, b, 0, 0, [1, 2, 3, 4]));
};

beforeEach(async () => {
  vi.useFakeTimers();
  Object.assign(club, { next: [], calls: [], held: {}, hold: "", rework: null, named: [], seen: [], pair: "", strokes: [], stands: [], meanwhile: null, concedes: [], conceded: "", confirmedBy: {} });
  phone = await pressable(<i />);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a hole tapped on the desk's match card", () => {
  type Row = { state: string; does: () => Promise<void>; waiting: boolean; screen: HoleResult[]; club: HoleResult[]; words: string };
  const rows: Row[] = [
    {
      state: "refused",
      does: async () => (says("refused"), await press(ann(3))),
      waiting: true, screen: [n, n, "A", n], club: [n, n, n, n], words: "press Save them now",
    },
    {
      state: "refused, tapped off again, and that refused as well",
      does: async () => (says("refused", "refused"), await press(ann(3)), await press(ann(3))),
      waiting: false, screen: [n, n, n, n], club: [n, n, n, n], words: "Ann Zz v Ben Yy shows what the club holds, and nothing on it is waiting to be sent.",
    },
    {
      state: "refused, tapped off again, and that taken",
      does: async () => (says("refused"), await press(ann(3)), await press(ann(3))),
      waiting: false, screen: [n, n, n, n], club: [n, n, n, n], words: "Saved",
    },
    {
      state: "two holes tapped fast, the first refused and the second taken with the whole card",
      does: async () => (says("refused"), quick(ann(3)), quick(ben(4)), await wait()),
      waiting: false, screen: [n, n, "A", "B"], club: [n, n, "A", "B"], words: "Saved",
    },
    {
      state: "two holes tapped fast, the first taken and the second refused",
      does: async () => (says("ok", "refused"), quick(ann(3)), quick(ben(4)), await wait()),
      waiting: true, screen: [n, n, "A", "B"], club: [n, n, "A", n], words: "press Save them now",
    },
    {
      state: "the answer lost, and the club has the hole",
      does: async () => (says("lost"), await press(ann(3))),
      waiting: true, screen: [n, n, "A", n], club: [n, n, "A", n], words: "Press Save them now when the signal is back.",
    },
    {
      state: "the answer lost, and the hole tapped off with no signal: the club still has it",
      does: async () => (says("lost", "nosignal"), await press(ann(3)), await press(ann(3))),
      waiting: true, screen: [n, n, n, n], club: [n, n, "A", n], words: "Press Save them now when the signal is back.",
    },
    {
      state: "the answer lost, and the hole tapped off with another tournament open by then",
      does: async () => (says("lost", "refused"), await press(ann(3)), await press(ann(3))),
      waiting: true, screen: [n, n, n, n], club: [n, n, "A", n], words: "press Save them now",
    },
    {
      state: "the answer lost, and the hole tapped off with the signal back",
      does: async () => (says("lost"), await press(ann(3)), await press(ann(3))),
      waiting: false, screen: [n, n, n, n], club: [n, n, n, n], words: "Saved",
    },
    {
      state: "the answer lost, and the next hole taken with the whole card",
      does: async () => (says("lost"), await press(ann(3)), await press(ben(4))),
      waiting: false, screen: [n, n, "A", "B"], club: [n, n, "A", "B"], words: "Saved",
    },
  ];

  it.each(rows)("$state", async (row) => {
    await open("hole-results", theMatch("m1"));
    await row.does();
    expect(onScreen()).toEqual(row.screen);
    expect(club.held.m1.holes, "CONTROL: what the club holds").toEqual(row.club);
    expect(phone.text()).toContain(row.words);
    expect(phone.text(), "a pressed hole is a switch: pressing it again takes it off").not.toMatch(/press it again/i);
    expect(thereIs(SAVE), "the button").toBe(row.waiting);
    if (namesIt()) expect(thereIs(SAVE), `the words name a button that is not on the screen: ${phone.text()}`).toBe(true);
    // And pressed, the club ends with what is on the screen.
    if (row.waiting) await press(SAVE);
    expect(club.held.m1.holes).toEqual(row.screen);
    expect(onScreen()).toEqual(row.screen);
    expect(thereIs(SAVE), "nothing is waiting once it is in").toBe(false);
  });

  it("Clear asks first: one press sends nothing, and the same place is then Keep", async () => {
    await open("hole-results", theMatch("m1", { holes: ["A", "B", n, n] }));
    phone.press(phone.button("Clear"));
    await wait();
    expect(phone.text()).toContain("Clear Ann Zz v Ben Yy? Every hole, the result and both cards are taken off.");
    phone.press(phone.button("Keep"));
    await wait();
    expect(phone.text()).not.toContain("Every hole, the result and both cards are taken off.");
    expect(sent("clear"), "a press of Clear and a second on the same place cleared the match").toEqual([]);
    await press("Clear");
    expect(sent("clear")).toHaveLength(1);
    expect(thereIs("Clear the match"), "the question outlived its answer").toBe(false);
  });

  it("Clear with its answer lost: the card still on the screen may be gone at the club, so it waits and can be sent", async () => {
    await open("hole-results", theMatch("m1", { holes: ["A", "B", n, n] }));
    says("lost");
    await press("Clear");
    expect(sent("clear"), "CONTROL: the press was sent").toHaveLength(1);
    expect(club.held.m1.holes, "CONTROL: it landed").toEqual([n, n, n, n]);
    expect(onScreen()).toEqual(["A", "B", n, n]);
    await press(SAVE);
    expect(club.held.m1.holes).toEqual(["A", "B", n, n]);
  });
});

/**
 * A STROKE AND A CLEAR NAME THE MATCH THIS SCREEN STARTED FROM (`domain/match-started-from.ts`), the second send after a lost
 * answer included. The club above asks the rule of its own record, so a result another phone entered stands.
 */
describe("a result another phone entered, and a stroke or a Clear from this screen", () => {
  const cards = () => theMatch("m1", { holes: ["A", n, n, n], aStrokes: [4, n, n, n], bStrokes: [5, n, n, n] });
  const entered = (card: HoleResult[] = TWO_AND_ONE) => Object.assign(club.held.m1, { holes: card, mark: resultOnlyColumn(card, NO_NINES) });
  const stands = () => expect(club.held.m1).toMatchObject({ holes: TWO_AND_ONE, mark: resultOnlyColumn(TWO_AND_ONE, NO_NINES) });
  const stroke = async (slot: "A" | "B", hole: number, v: number) => {
    typeIn(slot, hole, v);
    await wait();
  };

  it("a stroke from the older picture is not saved over it, and the screen says what the club holds", async () => {
    await open("gross-cards", cards());
    entered();
    await stroke("A", 1, 6);
    stands();
    expect(club.held.m1.sides.A, "nor is the stroke kept under it").toEqual([4, n, n, n]);
    expect(phone.text()).toContain("This match already has a result: Ann Zz won 2&1. Your strokes were not saved over it. Reload to see it.");
    expect(phone.text()).not.toMatch(SAYS_SAVED);
    expect(club.named).toEqual([[["A", n, n, n]]]);
  });

  it("a stroke whose answer was lost, sent again by the button after the result: the result stands", async () => {
    await open("gross-cards", cards());
    says("lost");
    await stroke("A", 1, 6);
    expect(club.held.m1.sides.A, "CONTROL: it landed").toEqual([4, 6, n, n]);
    entered();
    await press(SAVE);
    expect(sent("strokes"), "CONTROL: it went again").toHaveLength(2);
    stands();
  });

  it("a Clear from the older picture clears nothing, and says so; after a reload it clears", async () => {
    await open("gross-cards", cards());
    entered();
    expect(phone.text(), "CONTROL: the result is not on this screen yet").not.toContain("3 played · 1 to play");
    await press("Clear");
    stands();
    expect(phone.text(), "the answer says what the club holds, and that is drawn").toContain("3 played · 1 to play");
    expect(club.held.m1.sides.A, "the cards under it stay too").toEqual([4, n, n, n]);
    expect(phone.text()).toContain("This match has a result you have not seen: Ann Zz won 2&1. Nothing was cleared.");
    await open("gross-cards", theMatch("m1", { holes: TWO_AND_ONE, resultOnly: NO_NINES, aStrokes: [4, n, n, n], bStrokes: [5, n, n, n] }));
    await press("Clear");
    expect(club.held.m1).toMatchObject({ holes: [n, n, n, n], mark: "" });
    expect(club.named.at(-1)).toEqual([TWO_AND_ONE]);
  });

  it("a Clear whose answer was lost, then the result entered elsewhere, then a stroke: the result stands", async () => {
    await open("gross-cards", cards());
    says("lost");
    await press("Clear");
    expect(club.held.m1.holes, "CONTROL: it landed").toEqual([n, n, n, n]);
    entered();
    await stroke("A", 1, 6);
    stands();
    expect(phone.text()).toContain("This match already has a result: Ann Zz won 2&1.");
  });

  /**
   * THE SAME PRESS AGAIN, AFTER ITS ANSWER WAS LOST. It landed; somebody then entered that match again. The words say to reload, and
   * a second press names what this screen had and the blank its first one may have left, so what was entered since is neither.
   */
  const BLANK: (number | null)[] = [n, n, n, n];
  const LOST = "We cannot tell whether that match was cleared. Reload to see what the club holds before you press Clear again.";
  const entries: { what: string; enter: () => unknown; holes: HoleResult[]; on: string }[] = [
    { what: "some holes", enter: () => Object.assign(club.held.m1, { holes: ["B", "B", n, n], mark: "" }), holes: ["B", "B", n, n], on: "2 holes" },
    { what: "both players' strokes", enter: () => onAPhone({ A: [5, 5, n, n], B: [4, 4, n, n] }), holes: ["B", "B", n, n], on: "2 holes" },
    { what: "one player's strokes, which decide no hole", enter: () => onAPhone({ B: [4, n, n, n] }), holes: [n, n, n, n], on: "1 hole" },
  ];
  /** Three holes played: a fault that puts one hole back beside another's cannot be seen on a card of one. Ann has the 1st and the 3rd, Ben the 2nd. */
  const OLD_A = [4, 6, 4, n];
  const OLD_B = [5, 5, 5, n];
  const OLD: HoleResult[] = ["A", "B", "A", n];
  const three = (id = "m1", over: Partial<EntryMatch> = {}) => theMatch(id, { holes: OLD, aStrokes: OLD_A, bStrokes: OLD_B, ...over });
  const lostThen = async (how: "lost" | "nosignal", enter: () => unknown) => {
    await open("gross-cards", three());
    says(how);
    await press("Clear");
    expect(phone.text()).toContain(LOST);
    expect(phone.text(), "never told to press it again as it is").not.toMatch(/press it again|when the signal is back/i);
    expect(club.held.m1.sides.A, "CONTROL: whether it landed").toEqual(how === "lost" ? BLANK : OLD_A);
    enter();
    return structuredClone(club.held.m1);
  };

  it.each(entries)("a Clear with its answer lost, then $what entered elsewhere, then Clear again: it stands, and the screen says so", async ({ enter, holes, on }) => {
    const since = await lostThen("lost", enter);
    expect(since.holes, "CONTROL: what was entered").toEqual(holes);
    await press("Clear");
    expect(sent("clear"), "CONTROL: it went again").toHaveLength(2);
    expect(club.held.m1).toEqual(since);
    expect(club.named.at(-1)).toEqual([OLD, BLANK]);
    expect(club.strokes.at(-1)).toEqual({ A: [OLD_A, BLANK], B: [OLD_B, BLANK] });
    expect(phone.text()).toContain(`This match has scores you have not seen, on ${on}. Nothing was cleared. Reload to see them, then clear it if that is right.`);
    expect(phone.text()).not.toMatch(SAYS_SAVED);
  });

  /** The page opened again on what the club holds now, and the two cards it shows. */
  const reopen = (...also: EntryMatch[]) => {
    const { holes, sides } = club.held.m1;
    return open("gross-cards", theMatch("m1", { holes, aStrokes: sides.A, bStrokes: sides.B }), ...also);
  };
  const screen = () => drawn.now!.cards;
  const nothingWaits = () => {
    expect(thereIs(SAVE), "nothing is waiting to go over the club's").toBe(false);
    expect(phone.text()).not.toContain("Not saved yet");
  };

  it.each(entries)("the page opened again after it shows $what and nothing else, and Clear names that and takes it off", async ({ enter }) => {
    const since = await lostThen("lost", enter);
    await reopen();
    expect(screen()).toEqual(since.sides);
    nothingWaits();
    await press("Clear");
    expect(club.named.at(-1)).toEqual([since.holes]);
    expect(club.strokes.at(-1)).toEqual({ A: [since.sides.A], B: [since.sides.B] });
    expect(club.held.m1).toMatchObject({ holes: BLANK, sides: { A: BLANK, B: BLANK } });
    expect(phone.text()).toMatch(SAYS_SAVED);
  });

  it.each(entries)("the page opened again after $what, and a stroke on the 4th: the 4th is all that changes", async ({ enter }) => {
    const { sides } = await lostThen("lost", enter);
    await reopen();
    await stroke("A", 3, 5);
    const card = [...sides.A.slice(0, 3), 5];
    expect(sent("strokes")).toEqual([["m1", "A", card]]);
    expect(club.held.m1.sides).toEqual({ A: card, B: sides.B });
    nothingWaits();
  });

  // What the words say: "Reload to see what the club holds".
  it.each(["lost", "nosignal"] as const)("(%s) the page opened again, and nobody entered anything: what the club holds, and nothing is waiting", async (how) => {
    const { sides } = await lostThen(how, () => {});
    expect(phone.text(), "and until then nobody is told they are kept here").toContain(
      "Not saved yet: Ann Zz (3 holes), Ben Yy (3 holes). These were being cleared. Reload to see what is saved.",
    );
    await reopen();
    expect(screen()).toEqual(sides);
    nothingWaits();
    expect(phone.text()).not.toContain("this device had");
    expect(phone.kept.size, "and nothing is left on the device").toBe(0);
  });

  describe.each(["lost", "nosignal"] as const)("(%s) a stroke typed after the Clear, with no signal", (how) => {
    it.each([
      { on: "a hole nobody had played", hole: 3, v: 7 },
      { on: "a hole the old card had", hole: 0, v: 7 },
      { on: "a hole the old card had, the same score again", hole: 1, v: 6 },
    ])("$on: it is there when the page is opened again, and goes; nothing else does", async ({ hole, v }) => {
      const { sides } = await lostThen(how, () => {});
      says("nosignal");
      await stroke("A", hole, v);
      expect(phone.text()).toContain("Kept on this device only, except what Clear was to take off.");
      await reopen();
      const card = sides.A.map((had, i) => (i === hole ? v : had));
      expect(screen()).toEqual({ A: card, B: sides.B });
      // The same score where the Clear had no answer waits too: the Clear may still land and take it off, and Save sends it over that.
      expect(thereIs(SAVE)).toBe(true);
      await press(SAVE);
      expect(club.held.m1.sides).toEqual({ A: card, B: sides.B });
      nothingWaits();
      expect(phone.text()).not.toContain("this device had");
    });

    it("typed before it, the hole is not put back, and is said", async () => {
      await open("gross-cards", three());
      says("nosignal", how);
      await stroke("A", 3, 5);
      await press("Clear");
      const { sides } = structuredClone(club.held.m1);
      await reopen();
      expect(screen()).toEqual(sides);
      nothingWaits();
      expect(phone.text()).toContain(
        "Ann Zz: this device had scores not saved (hole 4: 5). You pressed Clear after that, so it was not put back. Type again anything that is missing.",
      );
      expect(phone.text(), "Ben had none").not.toContain("Ben Yy: this device had");
    });
  });

  it("a stroke typed after the Clear, and another hole entered elsewhere: both are there, and no old one", async () => {
    await lostThen("lost", () => {});
    says("nosignal");
    await stroke("A", 3, 7);
    onAPhone({ A: [9, n, n, n], B: [8, n, n, n] });
    await reopen();
    expect(screen()).toEqual({ A: [9, n, n, 7], B: [8, n, n, n] });
    await press(SAVE);
    expect(club.held.m1.sides).toEqual({ A: [9, n, n, 7], B: [8, n, n, n] });
    nothingWaits();
  });

  it("a stroke typed after the Clear where the club has another now is said, and the club's is the one shown", async () => {
    await lostThen("lost", () => {});
    says("nosignal");
    await stroke("A", 0, 7);
    onAPhone({ A: [9, n, n, n], B: [8, n, n, n] });
    await reopen();
    expect(screen()).toEqual({ A: [9, n, n, n], B: [8, n, n, n] });
    expect(phone.text()).toContain("Ann Zz: this device had scores not saved (hole 1: 7). The club’s card is different there, so that is shown. Type again anything that is missing.");
    nothingWaits();
  });

  // 6 went and its answer was lost; corrected to 7 with no signal. The club's 6 is this phone's own, and nobody else's.
  it("a stroke typed over this phone's own, whose answer was lost: it is put back, and nothing is said of another", async () => {
    await open("gross-cards", three());
    says("lost", "nosignal");
    await stroke("A", 3, 6);
    await stroke("A", 3, 7);
    expect(club.held.m1.sides.A, "CONTROL: the club has the 6").toEqual([4, 6, 4, 6]);
    await reopen();
    expect(screen().A).toEqual([4, 6, 4, 7]);
    expect(phone.text()).not.toContain("this device had");
    await press(SAVE);
    expect(club.held.m1.sides.A).toEqual([4, 6, 4, 7]);
  });

  it("two matches, each with a Clear nobody answered: each opens as the club has it", async () => {
    const other = { aName: "Cat Xx", bName: "Dee Ww", label: "Match 2" };
    await open("gross-cards", three(), three("m2", other));
    says("lost", "lost");
    await press("Clear");
    await press(/Cat Xx v Dee Ww/);
    await press("Clear");
    expect([club.held.m1.sides.A, club.held.m2.sides.A], "CONTROL: both landed").toEqual([BLANK, BLANK]);
    club.held.m2.sides = { A: BLANK, B: [4, n, n, n] };
    await reopen(theMatch("m2", { ...other, bStrokes: [4, n, n, n] }));
    expect(screen()).toEqual({ A: BLANK, B: BLANK });
    nothingWaits();
    await press(/Cat Xx v Dee Ww/);
    expect(screen()).toEqual({ A: BLANK, B: [4, n, n, n] });
    expect(phone.text()).not.toContain("this device had");
  });

  // The refusal brings the club's card, with nothing on the 2nd and the 3rd: so the Clear landed, and those strokes went with it.
  it("with the page left open: a stroke refused over what was entered since takes the cleared ones off the screen, and they are not sent", async () => {
    await lostThen("lost", () => onAPhone({ A: [9, n, n, n], B: [8, n, n, n] }));
    await stroke("A", 3, 5);
    expect(phone.text(), "CONTROL: refused").toContain("hole 1 is now 9, you have 4");
    expect(screen().A).toEqual([9, n, n, 5]);
    await press(SAVE);
    expect(club.held.m1.sides).toEqual({ A: [9, n, n, 5], B: [8, n, n, n] });
    expect(screen()).toEqual({ A: [9, n, n, 5], B: [8, n, n, n] });
    nothingWaits();
  });

  // The 4th typed to Ann is on its way when Clear is pressed. It is on the screen, so the Clear is to take it off with the rest.
  it("a stroke still on its way when Clear is pressed: it lands first, and the Clear takes the match off", async () => {
    await open("gross-cards", three());
    club.hold = "strokes";
    await stroke("A", 3, 7);
    await press("Clear");
    expect([sent("strokes").length, sent("clear").length], "CONTROL: the stroke is out, and the Clear waits behind it").toEqual([1, 0]);
    await arrives();
    expect(club.calls.map((c) => c.name)).toEqual(["strokes", "clear"]);
    expect(phone.text()).not.toContain("Nothing was cleared");
    expect(club.held.m1, "the match and both cards are gone").toMatchObject({ holes: BLANK, sides: { A: BLANK, B: BLANK } });
    expect(club.strokes.at(-1), "it named the card as the stroke left it").toEqual({ A: [[4, 6, 4, 7]], B: [OLD_B] });
    expect(screen()).toEqual({ A: BLANK, B: BLANK });
    nothingWaits();
  });

  // By hand: Ann's 3 for her 4 on the 3rd still beats Ben's 5, so the two old cards go on making Ann, Ben, Ann under the new hole.
  it("a Clear with its answer lost, then a stroke typed and a hole tapped with no signal: opened again, those two are waiting and nothing from before the Clear", async () => {
    await lostThen("lost", () => {});
    says("nosignal");
    await stroke("A", 2, 3);
    await enterBy(/Hole-by-hole result/);
    says("nosignal");
    await press(ben(4));
    expect(onScreen(), "CONTROL: the old holes are on the screen until then").toEqual(["A", "B", "A", "B"]);
    expect(club.held.m1, "CONTROL: the club has none of it").toMatchObject({ holes: BLANK, sides: { A: BLANK, B: BLANK } });
    await reopen();
    expect(screen()).toEqual({ A: [n, n, 3, n], B: BLANK });
    await enterBy(/Hole-by-hole result/);
    expect(onScreen()).toEqual([n, n, n, "B"]);
    expect(phone.text()).not.toContain("this device had");
    await press(SAVE);
    expect(club.held.m1).toMatchObject({ holes: [n, n, n, "B"], sides: { A: [n, n, 3, n], B: BLANK } });
    nothingWaits();
  });

  describe("holes tapped, and Clear with its answer lost", () => {
    const TAPS: HoleResult[] = ["A", "B", "A", n];
    const reopenTaps = () => open("hole-results", theMatch("m1", { holes: club.held.m1.holes }));
    const clearLost = async (how: "lost" | "nosignal") => {
      await open("hole-results", theMatch("m1", { holes: TAPS }));
      says(how);
      await press("Clear");
      expect(onScreen(), "CONTROL: still on the screen").toEqual(TAPS);
    };

    it.each(["lost", "nosignal"] as const)("(%s) the page opened again shows what the club holds, and nothing is waiting", async (how) => {
      await clearLost(how);
      await reopenTaps();
      expect(onScreen()).toEqual(how === "lost" ? BLANK : TAPS);
      nothingWaits();
      expect(phone.text()).not.toContain("this device had");
    });

    it("a hole tapped here and never sent, and a phone has given it to the other side by the time the page is opened again: said in words that name nobody", async () => {
      await open("hole-results", theMatch("m1"));
      says("nosignal");
      await press(ann(3));
      club.held.m1.holes = [n, n, "B", n];
      await reopenTaps();
      expect(onScreen(), "the club's card").toEqual([n, n, "B", n]);
      expect(phone.text()).toContain("Ann Zz v Ben Yy: this device had scores not saved (hole 3: Ann Zz). The match has been changed since, so the club’s card is shown. Tap again anything that is missing.");
      nothingWaits();
    });

    it("one hole entered elsewhere since, and the 4th tapped here after the Clear: those two are on the screen, and no old one", async () => {
      await clearLost("lost");
      says("nosignal");
      await press(ann(4));
      club.held.m1.holes = ["B", n, n, n];
      await reopenTaps();
      expect(onScreen()).toEqual(["B", n, n, "A"]);
      await press(SAVE);
      expect(club.held.m1.holes).toEqual(["B", n, n, "A"]);
      nothingWaits();
    });
  });

  it.each(["lost", "nosignal"] as const)("CONTROL: %s, and nobody entered anything: Clear pressed again clears it, and says Saved", async (how) => {
    await lostThen(how, () => {});
    await press("Clear");
    expect(club.held.m1).toMatchObject({ holes: BLANK, sides: { A: BLANK, B: BLANK } });
    expect(phone.text()).toMatch(SAYS_SAVED);
    expect(phone.text()).not.toContain(LOST);
  });

  // The answer is no, and the 5 is on the club's card all the same (`mayHold`): taken off here, it is to come off there too.
  it("a result entered in the moment a stroke is saved stands over it, and the stroke taken off is off the club's card as well", async () => {
    await open("gross-cards", theMatch("m1"));
    club.meanwhile = { holes: TWO_AND_ONE, mark: resultOnlyColumn(TWO_AND_ONE, NO_NINES) };
    await stroke("A", 0, 5);
    stands();
    expect(club.held.m1.sides.A, "CONTROL: the stroke went in first").toEqual([5, n, n, n]);
    expect(phone.text()).toContain("A result was entered or signed off for this match while you were saving. It stands.");
    typeIn("A", 0, n);
    await wait();
    expect(club.held.m1.sides.A).toEqual([n, n, n, n]);
    stands();
  });

  it("CONTROL: a stroke typed over a Final result this screen was shown is taken, and the result goes", async () => {
    await open("gross-cards", theMatch("m1", { holes: TWO_AND_ONE, resultOnly: NO_NINES }));
    await stroke("A", 0, 5);
    expect(club.named).toEqual([[TWO_AND_ONE]]);
    expect(club.held.m1).toMatchObject({ holes: [n, n, n, n], sides: { A: [5, n, n, n] } });
  });
});

describe("a Final result on the desk", () => {
  const margin = () => phone.find("the margin", (x) => x.nodeName === "INPUT" && x.props.placeholder === "3&2");
  const quickApply = (typed = "2&1") => {
    phone.fire(margin(), "onChange", { target: { value: typed } });
    quick(/Apply result/);
  };
  const apply = async (typed = "2&1") => {
    quickApply(typed);
    await wait();
  };
  /** The club holds it as a result: its card, with the mark that says nobody played it. */
  const heldAsResult = (id: string, card: HoleResult[], nines: ResultOnly = NO_NINES) =>
    expect(club.held[id]).toMatchObject({ holes: card, mark: resultOnlyColumn(card, nines) });

  it("by hand: 2&1 over four holes is two up with one to play", () => {
    expect(marginToHoles("A", "2&1", 4)).toEqual(TWO_AND_ONE);
  });

  it.each(["lost", "nosignal"] as const)("%s, then Save them now: it goes again as the result, and no holes are made up", async (how) => {
    await open("match-result", theMatch("m1"));
    says(how);
    await apply();
    expect(phone.text()).toContain("That result is not saved, because there is no signal. Press Save them now when the signal is back.");
    expect(phone.text()).toContain("Ann Zz v Ben Yy (the final result)");
    await press(SAVE);
    expect(sent("holes"), "a result was sent as holes").toEqual([]);
    expect(sent("result").map((a) => a.slice(0, 4))).toEqual([["m1", "A", "2&1", n], ["m1", "A", "2&1", n]]);
    heldAsResult("m1", TWO_AND_ONE);
    expect(thereIs(SAVE)).toBe(false);
  });

  describe("and Clear with its answer lost", () => {
    const blank: HoleResult[] = [n, n, n, n];
    const asTheClubHas = () => {
      const { holes, mark } = club.held.m1;
      return open("match-result", theMatch("m1", { holes, ...(mark ? { resultOnly: NO_NINES } : {}) }));
    };
    const clearLost = async (how: "lost" | "nosignal", held: Partial<EntryMatch>) => {
      await open("match-result", theMatch("m1", held));
      says(how);
      await press("Clear");
    };

    it.each(["lost", "nosignal"] as const)("(%s) the result it was to take off is the club's to show when the page is opened again", async (how) => {
      await clearLost(how, { holes: TWO_AND_ONE, resultOnly: NO_NINES });
      expect(club.held.m1.holes, "CONTROL: whether it landed").toEqual(how === "lost" ? blank : TWO_AND_ONE);
      await asTheClubHas();
      // The match's own words: the empty margin box gives "2&1" as its example.
      expect(phone.text().includes("Ann 2&1")).toBe(how === "nosignal");
      expect(phone.text()).not.toContain("this device had");
      expect(thereIs(SAVE)).toBe(false);
    });

    it.each(["lost", "nosignal"] as const)("(%s) a result entered after it, with no signal: it comes back, and goes", async (how) => {
      await clearLost(how, { holes: ["A", n, n, n] });
      says("nosignal");
      await apply();
      await asTheClubHas();
      expect(phone.text()).toContain("Ann Zz v Ben Yy (the final result)");
      await press(SAVE);
      heldAsResult("m1", TWO_AND_ONE);
      expect(thereIs(SAVE)).toBe(false);
    });

    it.each(["lost", "nosignal"] as const)("(%s) a result that was waiting before it is not put back, and is said", async (how) => {
      await open("match-result", theMatch("m1"));
      says("nosignal", how);
      await apply();
      await press("Clear");
      await asTheClubHas();
      expect(phone.text()).toContain(
        "Ann Zz v Ben Yy: this device had a final result not saved (Ann Zz won 2&1). You pressed Clear after that, so it was not put back. Enter the result again if it still stands.",
      );
      expect(thereIs(SAVE)).toBe(false);
      expect(club.held.m1.holes).toEqual(blank);
    });
  });

  it("never sent, and a phone has entered a hole by the time the page is opened again: it is not put back over that, and is said in words that name nobody", async () => {
    await open("match-result", theMatch("m1"));
    says("nosignal");
    await apply();
    await open("match-result", theMatch("m1", { holes: ["B", n, n, n] }));
    expect(phone.text()).toContain(
      "Ann Zz v Ben Yy: this device had a final result not saved (Ann Zz won 2&1). The match has been changed since, so the club’s card is shown. Enter the result again if it still stands.",
    );
    expect(thereIs(SAVE)).toBe(false);
  });

  it("the nines a Nassau asked for go with it the second time too", async () => {
    await open("match-result", theMatch("m1", { asksNines: true }));
    const front = phone.box.all().filter((x) => x.nodeName === "INPUT" && String(x.props.name).endsWith("-front"));
    phone.fire(front[0], "onChange");
    says("nosignal");
    await apply();
    await press(SAVE);
    expect(sent("result").map((a) => a[3])).toEqual([{ front: "A", back: n }, { front: "A", back: n }]);
    heldAsResult("m1", TWO_AND_ONE, { front: "A", back: n });
  });

  it("refused: the match is as it was, the words name Apply result, and nothing is said to be waiting", async () => {
    await open("match-result", theMatch("m1"));
    says("refused");
    await apply();
    expect(phone.text()).toContain("then come back here and press Apply result again.");
    expect([thereIs(SAVE), namesIt()]).toEqual([false, false]);
    await press(/Apply result/);
    heldAsResult("m1", TWO_AND_ONE);
    expect(phone.text()).toMatch(SAYS_SAVED);
  });

  /**
   * A CONCESSION RECORDED AS THE RESULT IS ON ITS WAY (the Golf Product Lead, 24 Dec 2026): nothing is written, and the desk is
   * asked before it is, in the words the match card already asks in. Only a yes sends it again. What the club does with either is
   * `a-concession-and-a-typed-result-meet.audit.test.ts`.
   */
  describe("and somebody concedes as it is on its way", () => {
    const TOLD = "Not saved. The club has Ann Zz conceded, entered somewhere else. Reload to see it.";
    const ASKED = "This match has been entered somewhere else since you opened it: Ann Zz conceded. Replace that with Ann Zz won 2&1?";
    let asked: string[];
    let answers: boolean[];
    beforeEach(() => {
      asked = [];
      answers = [];
      vi.stubGlobal("confirm", (words: string) => {
        asked.push(words);
        return answers.shift() ?? false;
      });
    });

    it("no: it is sent once, the concession stands, and the screen says who conceded", async () => {
      await open("match-result", theMatch("m1"));
      club.concedes = ["m1a"];
      await apply();
      expect(asked).toEqual([ASKED]);
      expect(sent("result"), "it was sent again with nobody saying yes").toHaveLength(1);
      expect(sent("result")[0][6], "the press does not say that its page drew nobody conceding").toBe("");
      expect(club.held.m1.holes).toEqual([n, n, n, n]);
      expect(phone.text()).toContain(TOLD);
      expect([thereIs(SAVE), namesIt()], "a result nobody said yes to is waiting to go").toEqual([false, false]);
    });

    it.each([
      ["a concession, as one", { forfeitedBy: "m1a" }, "Conceded by Ann."],
      ["a pair that did not turn up, which conceded nothing", { forfeitedBy: "m1a", absentSide: "m1a" }, "Ann did not turn up."],
    ])("under the card the desk is told of %s", async (_what, over, says) => {
      await open("match-result", theMatch("m1", over));
      expect(phone.text().match(/Conceded by Ann[.]|Ann did not turn up[.]/g)).toEqual([says]);
    });

    // "Ann Y." is what tells the two apart on this screen, and the sentence's own full stop made it "Conceded by Ann Y..".
    it.each([
      ["a concession", { forfeitedBy: "m1b" }, "Conceded by Ann Yy."],
      ["a pair that did not turn up", { forfeitedBy: "m1b", absentSide: "m1b" }, "Ann Yy did not turn up."],
    ])("two who share a first name, %s: the one who gave it up is written out", async (_what, over, says) => {
      await open("match-result", theMatch("m1", { bName: "Ann Yy", ...over }));
      expect(phone.text().match(/Conceded by [^.]*[.]+|Ann \S+ did not turn up[.]+/g)).toEqual([says]);
    });

    it("yes: it goes again, over the holes the club said it holds, naming who conceded, and is saved", async () => {
      await open("match-result", theMatch("m1"));
      club.held.m1.holes = ["B", n, n, n];
      club.concedes = ["m1a"];
      answers = [true];
      await apply();
      expect(asked).toEqual([ASKED]);
      expect(sent("result").map((a) => a[4]).at(-1), "it does not say which match it was told of").toEqual([["B", n, n, n]]);
      expect(sent("result").map((a) => a[6]), "the yes does not say which concession it is for").toEqual(["", "m1a"]);
      heldAsResult("m1", TWO_AND_ONE);
      expect(phone.text()).toMatch(SAYS_SAVED);
      expect(phone.text()).not.toContain("Not saved");
    });

    it.each([
      ["a concession", { forfeitedBy: "m1a" }, "m1a"],
      ["a pair that did not turn up", { forfeitedBy: "m1a", absentSide: "m1a" }, concessionMark({ forfeitedBy: "m1a", absentSide: "m1a" })],
    ])("a page that drew %s says so with its first press, and is asked nothing (case 11)", async (_what, over, drew) => {
      await open("match-result", theMatch("m1", over));
      await apply();
      expect(asked).toEqual([]);
      expect(sent("result").map((a) => a[6])).toEqual([drew]);
      heldAsResult("m1", TWO_AND_ONE);
    });

    /*
     * TYPED BEFORE THE CONCESSION, AND SENT AFTER IT (24 Dec 2026, second pass). The result was typed on a page that drew no concession,
     * and its save was lost. The page is drawn again where it stands, by any other save of this desk, and now draws one. "Save them
     * now" sends what was typed before: it is no word about a concession that came after it, so the desk is asked, by name.
     */
    const typedThenConceded = async () => {
      await open("match-result", theMatch("m1"));
      says("nosignal");
      await apply();
      expect(thereIs(SAVE), "STAGING: the result is waiting").toBe(true);
      club.conceded = "m1a";
      await drawnAgain("match-result", theMatch("m1", { forfeitedBy: "m1a" }));
      expect(thereIs(SAVE), "STAGING: the page drawn again has kept what was typed").toBe(true);
    };

    it.each([
      { said: "no", answer: false, conceded: "m1a", holes: [n, n, n, n] as HoleResult[] },
      { said: "yes", answer: true, conceded: "", holes: TWO_AND_ONE },
    ])("a result waiting to go, and the page drawn again with a concession on it: Save them now asks about it by name first, and $said is what is done", async ({ answer, conceded, holes }) => {
      await typedThenConceded();
      answers = [answer];
      await press(SAVE);
      expect(asked, "the concession was taken off with nobody asked").toEqual([ASKED]);
      expect({ conceded: club.conceded, holes: club.held.m1.holes }).toEqual({ conceded, holes });
      if (!answer) expect(phone.text()).toContain(TOLD);
      expect(sent("holes"), "a result was sent as holes").toEqual([]);
    });

    it("CONTROL: Apply result pressed by hand on that same page is a word about what it draws: nothing is asked, and the concession comes off", async () => {
      await typedThenConceded();
      await apply();
      expect(asked).toEqual([]);
      expect(sent("result").at(-1)?.[6]).toBe("m1a");
      expect(club.conceded).toBe("");
      heldAsResult("m1", TWO_AND_ONE);
    });

    it("CONTROL: drawn again with nobody conceding, Save them now asks nothing, and the result goes in", async () => {
      await open("match-result", theMatch("m1"));
      says("nosignal");
      await apply();
      await drawnAgain("match-result", theMatch("m1"));
      await press(SAVE);
      expect(asked).toEqual([]);
      heldAsResult("m1", TWO_AND_ONE);
    });

    it("a yes is for the concession it named: another recorded since is asked about by its own name, and a no there leaves it", async () => {
      await open("match-result", theMatch("m1"));
      club.concedes = ["m1a", "m1b"];
      answers = [true, false];
      await apply();
      expect(asked).toEqual([ASKED, ASKED.replace("Ann Zz conceded", "Ben Yy conceded")]);
      expect(sent("result")).toHaveLength(2);
      expect(club.held.m1.holes).toEqual([n, n, n, n]);
      expect(phone.text()).toContain(TOLD.replace("Ann Zz", "Ben Yy"));
    });

    it("CONTROL: a hole entered on a phone meanwhile is not a concession: the club's card is drawn and said, with no question", async () => {
      await open("match-result", theMatch("m1"));
      club.held.m1.holes = ["B", n, n, n];
      await apply();
      expect(asked).toEqual([]);
      expect(club.held.m1.holes).toEqual(["B", n, n, n]);
      expect(phone.text()).toContain("This match was changed elsewhere");
      expect(phone.text(), "the club's card is not on the screen").toContain("1 up with 3 to play");
    });
  });

  it("waiting beside a hole of another match: one press sends the one as a result and the other as a hole", async () => {
    phone.kept.set(typedKey("match", "m2:holes"), JSON.stringify({ cells: ["B", n, n, n], read: [n, n, n, n] }));
    await open("match-result", theMatch("m1"), theMatch("m2", { aName: "Cat Xx", bName: "Dee Ww", label: "Match 2" }));
    says("lost");
    await apply();
    await press(SAVE);
    heldAsResult("m1", TWO_AND_ONE);
    expect(sent("holes").map((a) => a[0])).toEqual(["m2"]);
    expect(club.held.m2.holes).toEqual(["B", n, n, n]);
    expect(thereIs(SAVE)).toBe(false);
  });

  it("waiting when the page is opened again: it comes back as a result, and goes as one", async () => {
    await open("match-result", theMatch("m1"));
    says("nosignal");
    await apply();
    await open("match-result", theMatch("m1"));
    expect(phone.text()).toContain("Ann Zz v Ben Yy (the final result)");
    await press(SAVE);
    expect(sent("holes")).toEqual([]);
    heldAsResult("m1", TWO_AND_ONE);
  });

  it.each(["nosignal", "lost"] as const)("a hole tapped over one (%s) and taken off again: the club ends with the result, not a blank card", async (how) => {
    await open("hole-results", theMatch("m1", { holes: TWO_AND_ONE, resultOnly: NO_NINES }));
    expect(onScreen(), "CONTROL: a result has no holes to show").toEqual([n, n, n, n]);
    says(how, "nosignal");
    await press(ben(1));
    await press(ben(1));
    if (thereIs(SAVE)) await press(SAVE);
    heldAsResult("m1", TWO_AND_ONE);
    expect(onScreen()).toEqual([n, n, n, n]);
    expect(namesIt()).toBe(false);
  });

  // The blank card that takes the stroke off made no match of it at all. The club keeps the result under the stroke, and puts it back.
  it.each(["nosignal", "lost"] as const)("a stroke typed over one (%s) and taken off again: the club ends with the result, not no match at all", async (how) => {
    await open("gross-cards", theMatch("m1", { holes: TWO_AND_ONE, resultOnly: NO_NINES }));
    says(how);
    act(() => drawn.now!.onSet("A", 0, 5));
    await wait();
    expect(thereIs(SAVE), "CONTROL: the stroke is waiting").toBe(true);
    act(() => drawn.now!.onSet("A", 0, n));
    await wait();
    expect(club.held.m1.sides.A).toEqual([n, n, n, n]);
    expect(sent("strokes"), "CONTROL: the club may hold the 5, so taking it off is sent").toHaveLength(2);
    expect(sent("result"), "nobody entered a result here").toEqual([]);
    heldAsResult("m1", TWO_AND_ONE);
    expect(thereIs(SAVE)).toBe(false);
  });

  /** By hand: one up is the last hole won. Over four holes there is no 3&2. */
  const ONE_UP: HoleResult[] = ["H", "H", "H", "A"];
  const stroke = async (v: number | null) => {
    typeIn("A", 0, v);
    await wait();
  };

  it("a hole tapped over one and taken off again, both refused: no hole comes back, and nothing is there to put one over it", async () => {
    await open("hole-results", theMatch("m1", { holes: TWO_AND_ONE, resultOnly: NO_NINES }));
    says("refused", "refused");
    await press(ben(1));
    expect(onScreen(), "CONTROL: the hole is tapped").toEqual(["B", n, n, n]);
    await press(ben(1));
    expect(onScreen()).toEqual([n, n, n, n]);
    expect([thereIs(SAVE), namesIt()]).toEqual([false, false]);
    expect(phone.text()).toContain("Ann Zz v Ben Yy shows what the club holds, and nothing on it is waiting to be sent.");
    heldAsResult("m1", TWO_AND_ONE);
  });

  it("a hole tapped over one, the answer lost, and taking it off refused: the result waits, and the button sends it", async () => {
    await open("hole-results", theMatch("m1", { holes: TWO_AND_ONE, resultOnly: NO_NINES }));
    says("lost", "refused");
    await press(ben(1));
    expect(club.held.m1.holes, "CONTROL: the club has the hole").toEqual(["B", n, n, n]);
    await press(ben(1));
    expect(onScreen()).toEqual([n, n, n, n]);
    expect([thereIs(SAVE), namesIt()]).toEqual([true, true]);
    await press(SAVE);
    heldAsResult("m1", TWO_AND_ONE);
    expect(thereIs(SAVE)).toBe(false);
  });

  /**
   * ANOTHER DESK CLEARS THE MATCH, AND THIS ONE STILL SHOWS THE RESULT (24 Dec 2026). Worked from the Golf Product Lead's rulings: a
   * Clear is ended by a person who enters a result and by nothing else, and the person whose screen still showed it is told once,
   * never beside "Saved". This desk sends no result by itself: the club puts one back, and Clear takes off what it kept as well.
   */
  describe("another desk has cleared the match", () => {
    /** The Golf Product Lead's words, copied from the ruling. "Not saved." goes in front only where something was refused. */
    const OFF = "The result shown here has been taken off the match since. Reload to see it. If the match has been played, enter the result again.";
    const PUT_BACK = "the result the other desk cleared is on the match again, and nobody pressed it";
    const BLANK: HoleResult[] = [n, n, n, n];
    const otherDeskClears = (id = "m1") => void Object.assign(club.held[id], { holes: BLANK, mark: "", under: undefined, sides: { A: [n, n, n, n], B: [n, n, n, n] } });
    const opensOnTheResult = () => open("hole-results", theMatch("m1", { holes: TWO_AND_ONE, resultOnly: NO_NINES }));
    const times = (words: string) => phone.text().split(words).length - 1;
    /** What each result sent said of who sent it: true would be "nobody pressed it". */
    const marks = () => sent("result").map((a) => a[7]);
    const staysCleared = (refused: "refused" | "taken") => {
      expect(club.held.m1.holes, PUT_BACK).toEqual(BLANK);
      expect(onScreen(), "the screen still shows something the club does not hold").toEqual(BLANK);
      expect(times(OFF), "the person must be told, once, that the result was taken off the match").toBe(1);
      expect(times(`Not saved. ${OFF}`), "\"Not saved.\" is for a save that was refused, and for no other").toBe(refused === "refused" ? 1 : 0);
      expect(phone.text(), "the screen says Saved beside it").not.toMatch(SAYS_SAVED);
      expect([thereIs(SAVE), namesIt()], "nothing of hers is waiting, and she is asked to send the old result").toEqual([false, false]);
      expect(sent("result"), "the old result went from this desk, and nobody pressed it").toEqual([]);
    };

    it("a hole tapped on, and refused: the match stays blank, and she is told once, with the hole named", async () => {
      await opensOnTheResult();
      otherDeskClears();
      await press(ben(1));
      staysCleared("refused");
      expect(phone.text(), "the hole she tapped is off the screen, and nothing says so").toContain("this screen had hole 1: Ben Yy.");
    });

    it.each(["reaches the club", "never leaves"])("on and off before any answer, and the tap %s: she is told once, and nothing is put back", async (tap) => {
      await opensOnTheResult();
      otherDeskClears();
      if (tap === "never leaves") says("nosignal");
      quick(ben(1));
      quick(ben(1));
      await wait();
      staysCleared("taken");
    });

    it("the tap never leaves, and the hole is tapped off with the signal back: the same", async () => {
      await opensOnTheResult();
      otherDeskClears();
      says("nosignal");
      await press(ben(1));
      await press(ben(1));
      staysCleared("taken");
    });

    it.each([true, false])("the tap lands and its answer is lost, then the hole is tapped off (cleared in between: %s)", async (cleared) => {
      await opensOnTheResult();
      says("lost");
      await press(ben(1));
      expect(club.held.m1.holes, "CONTROL: the hole landed").toEqual(["B", n, n, n]);
      if (cleared) otherDeskClears();
      await press(ben(1));
      if (cleared) return staysCleared("taken");
      heldAsResult("m1", TWO_AND_ONE);
      expect(times(OFF), "CONTROL: nobody cleared it, and she is told that somebody did").toBe(0);
      expect(phone.text(), "CONTROL: the club put it back, and it is said to be there").toMatch(SAYS_SAVED);
      expect([thereIs(SAVE), marks()]).toEqual([false, []]);
    });

    it("no signal for the tap or for taking it off, then Save them now: it stays cleared, and she is told", async () => {
      await opensOnTheResult();
      otherDeskClears();
      says("nosignal", "nosignal");
      await press(ben(1));
      await press(ben(1));
      expect(times(OFF), "CONTROL: the club has said nothing yet").toBe(0);
      await press(SAVE);
      staysCleared("taken");
    });

    // Refused with another event open, the club never judged anything. The next press is the first it answers.
    it("both refused for another reason, then a hole tapped again: the match stays blank, and she is told once", async () => {
      await opensOnTheResult();
      otherDeskClears();
      says("refused", "refused");
      await press(ben(1));
      await press(ben(1));
      expect(times(OFF), "CONTROL: the club has not said that the result was taken off").toBe(0);
      expect([thereIs(SAVE), namesIt()]).toEqual([false, false]);
      await press(ben(1));
      staysCleared("refused");
    });

    // A page's saves reach the club in the order they were sent, so the tap is answered before the press behind it.
    it.each([
      { typed: "2&1", card: TWO_AND_ONE },
      { typed: "1 UP", card: ONE_UP },
    ])("the tap is still out when she presses Apply result ($typed): her press stands, and nothing says it was taken off", async ({ typed, card }) => {
      await opensOnTheResult();
      otherDeskClears();
      club.hold = "holes";
      await press(ben(1));
      const tapArrives = club.arrive;
      await enterBy(/Final result only/);
      club.hold = "result";
      await apply(typed);
      const pressArrives = club.arrive;
      expect(marks(), "CONTROL: her press is on its way, as a press").toEqual([false]);
      club.hold = "";
      tapArrives();
      await wait();
      expect(club.held.m1.holes, PUT_BACK).toEqual(BLANK);
      pressArrives();
      await wait();
      heldAsResult("m1", card);
      expect(times(OFF), "her result is saved, and she is told that it was taken off").toBe(0);
      expect(phone.text()).toMatch(SAYS_SAVED);
      expect([thereIs(SAVE), marks()], "something went again after her press").toEqual([false, [false]]);
    });

    it.each(["hole", "stroke"])("a %s saved over it, then the Clear, then taken off again: she is told once, and nothing is put back", async (what) => {
      await opensOnTheResult();
      if (what === "stroke") await enterBy(/Full scorecard/);
      const toggle = (v: number | null) => (what === "hole" ? press(ben(1)) : stroke(v));
      await toggle(5);
      expect(club.held.m1.under, "CONTROL: the club keeps the result under it").toBeTruthy();
      otherDeskClears();
      await toggle(n);
      expect(club.held.m1.holes, PUT_BACK).toEqual(BLANK);
      expect(times(OFF), "the person must be told, once, that the result was taken off the match").toBe(1);
      expect(phone.text(), "the screen says Saved beside it").not.toMatch(SAYS_SAVED);
      expect([thereIs(SAVE), namesIt(), sent("result")]).toEqual([false, false, []]);
    });

    it("a stroke typed over it and refused, and taken off again after the Clear: the same as a hole", async () => {
      await opensOnTheResult();
      await enterBy(/Full scorecard/);
      says("refused");
      await stroke(5);
      otherDeskClears();
      await stroke(n);
      expect(club.held.m1.holes, PUT_BACK).toEqual(BLANK);
      expect(times(OFF)).toBe(1);
      expect(phone.text(), "the screen says Saved beside it").not.toMatch(SAYS_SAVED);
      expect([thereIs(SAVE), namesIt(), sent("result")]).toEqual([false, false, []]);
    });

    it("told so, she enters the result again: it is a press, it is saved, and the sentence goes", async () => {
      await open("match-result", theMatch("m1", { holes: TWO_AND_ONE, resultOnly: NO_NINES }));
      otherDeskClears();
      await enterBy(/Hole-by-hole result/);
      await press(ben(1));
      staysCleared("refused");
      await enterBy(/Final result only/);
      await apply();
      // The match, who won, by how much, no nines, the card it was typed over, the pair on the screen, that nobody had conceded, and that somebody pressed it.
      // Then its order, which this press has none of, and LAST the confirmation this screen has shown of the match: none (27 Dec 2026).
      expect(sent("result"), "the press was not handed over in the order the club reads it").toStrictEqual([["m1", "A", "2&1", n, [BLANK], ["m1a", "m1b"], "", false, undefined, "none"]]);
      heldAsResult("m1", TWO_AND_ONE);
      expect(phone.text()).toMatch(SAYS_SAVED);
      expect(times(OFF), "the result is saved, and the sentence still says it is off").toBe(0);
      // Golf's row 2d.
      expect(phone.text(), "the result is saved, and the hole tapped before it is still asked for").not.toContain("this screen had hole 1");
    });

    it("told so, a hole is tapped and has no signal: it waits, goes with Save them now, and no result goes with it", async () => {
      await opensOnTheResult();
      otherDeskClears();
      await press(ben(1));
      staysCleared("refused");
      says("nosignal");
      await press(ann(2));
      expect(thereIs(SAVE), "CONTROL: the hole is waiting").toBe(true);
      expect(phone.text(), "Save them now does not name what it sends").toContain("Ann Zz v Ben Yy (1 hole)");
      expect(times(OFF), "she has tapped a hole on this match, and is still told").toBe(0);
      await press(SAVE);
      expect(sent("result"), "the cleared result went").toEqual([]);
      expect([club.held.m1.mark, club.held.m1.holes], PUT_BACK).toEqual(["", [n, "A", n, n]]);
      expect(times(OFF), "she has scored on, and is still told").toBe(0);
    });

    /**
     * HOW LONG THE SENTENCE STAYS (Golf Product Lead's rulings, 24 Dec 2026, ruling 1; each row has his number). It belongs to one match, and
     * stands while that match is the one open and the club's copy of it is blank. A figure typed does not put it away: the match has no
     * result still, and "Saved" beside a card with one player's figures reads as though it had.
     */
    describe("she types a card over it", () => {
      const showsTheResult = () => theMatch("m1", { holes: TWO_AND_ONE, resultOnly: NO_NINES });
      const noResult = (why: string) => expect([club.held.m1.holes, readResultOnly(clubRow(club.held.m1))], why).toEqual([BLANK, null]);
      const catAndDee = (over: Partial<EntryMatch> = {}) => theMatch("m2", { aName: "Cat Xx", bName: "Dee Ww", label: "Match 2", ...over });
      const figure = async (slot: "A" | "B", hole: number, v: number | null) => {
        typeIn(slot, hole - 1, v);
        await wait();
      };
      /** The status line's own word, and never the sentence with it. */
      const saysSaved = (why: string) => {
        expect(times(OFF), why).toBe(0);
        expect(phone.text(), "it is in, and the screen does not say so").toMatch(SAYS_SAVED);
      };
      const saysItIsOff = (why: string) => {
        expect(times(OFF), why).toBe(1);
        expect(phone.text(), "the screen says Saved over a match with no result").not.toMatch(SAYS_SAVED);
      };
      /** Row 1a, which every other starts from. */
      const firstFigure = async (...others: EntryMatch[]) => {
        await open("gross-cards", showsTheResult(), ...others);
        otherDeskClears();
        await figure("A", 1, 5);
        saysItIsOff("1a: the first figure is in, and she is not told that the result is gone");
        expect(phone.text(), "1a: the figure was taken, so nothing says that it was not").not.toContain("Not saved.");
        noResult("1a: a result is on the match");
        expect(club.held.m1.sides, "1a: the figure").toEqual({ A: [5, n, n, n], B: BLANK });
      };

      it("1a, 1b, 1c: her figures one after another: told until one hole holds both players', and not again when that hole goes", async () => {
        await firstFigure();
        await figure("A", 2, 6);
        saysItIsOff("1b: the second figure put the sentence away, and the match has no result still");
        noResult("1b: a result is on the match");
        expect(club.held.m1.sides, "1b: both figures").toEqual({ A: [5, 6, n, n], B: BLANK });
        await figure("B", 3, 4);
        saysItIsOff("1b: the other player's figure on another hole makes no hole");
        await figure("B", 1, 6);
        // By hand: 5 against 6 is Ann's hole. The other two have one figure each.
        expect(club.held.m1.holes, "CONTROL: one hole has both figures").toEqual(["A", n, n, n]);
        saysSaved("1c: the match is being scored, and she is still told");
        await figure("B", 1, n);
        expect(club.held.m1.holes, "CONTROL: blank again, by her own hand").toEqual(BLANK);
        saysSaved("1c: put away, it came back");
      });

      /** The line under the card in its two parts: the one that says Saving or Saved, with the height it keeps, and what is under it. */
      const statusLine = () => {
        const [line, ...under] = phone.find("the status line", (x) => x.nodeName === "DIV" && x.props.role === "status").children;
        return { line: line.textContent.trim(), icons: line.children.length, under: under.map((x) => x.textContent.trim()), height: [line.style.lineHeight, line.style.minHeight] };
      };

      // Above the card it once was: whatever comes and goes there at a figure moves the boxes she is typing in, twice: a tap meant for one lands on another.
      it.each(["taken", "not taken for want of signal"])("a figure on its way, and then %s: the sentence stays in its own place, and the line over it keeps the height of one line", async (how) => {
        await firstFigure();
        const still = statusLine();
        expect(still, "taken: there is nothing to say but the sentence").toMatchObject({ line: "", icons: 0, under: [OFF] });
        expect(still.height, "with no word in it the line is not there, and the boxes move up").toEqual(["1.55", "1.55em"]);
        club.hold = "strokes";
        if (how !== "taken") says("nosignal");
        await figure("A", 2, 6);
        expect(statusLine(), "the sentence went while the figure was on its way, and the boxes with it").toEqual({ ...still, line: "Saving…", icons: 1 });
        await arrives();
        if (how === "taken") return expect(statusLine(), "the answer moved the boxes").toEqual(still);
        expect(statusLine().line, "why it is not saved").toContain("That score is not saved, because there is no signal.");
        expect(statusLine().under, "and the sentence, where it was").toEqual([OFF]);
      });

      it("1d, 1e: a hole tapped on another match: Saved there, and Saved when she comes back and types on", async () => {
        await firstFigure(catAndDee());
        quick(/Cat Xx v Dee Ww/);
        await enterBy(/Hole-by-hole result/);
        await press("Hole 1 to Cat Xx");
        expect(club.held.m2.holes, "1d: the hole").toEqual(["A", n, n, n]);
        saysSaved("1d: Saved is held back from a match nothing happened to");
        quick(/Ann Zz v Ben Yy/);
        await enterBy(/Full scorecard/);
        await figure("A", 2, 6);
        expect(club.held.m1.sides.A, "1e: the figures").toEqual([5, 6, n, n]);
        saysSaved("1e: she was told while she was on it, and is told again");
      });

      // Golf's note 1 on the build: pressed there while a save is out, the first is said once more, by its name, and goes at the next press.
      it("1d, with a figure of the first match still on its way: said by name over the second, and gone from there and from the first at the next press", async () => {
        await firstFigure(catAndDee());
        club.hold = "strokes";
        await figure("A", 2, 6);
        quick(/Cat Xx v Dee Ww/);
        await enterBy(/Hole-by-hole result/);
        await press("Hole 1 to Cat Xx");
        await arrives();
        expect([club.held.m1.sides.A, club.held.m2.holes], "CONTROL: the figure and the hole are in").toEqual([[5, 6, n, n], ["A", n, n, n]]);
        saysItIsOff("1d: said once, over the second match");
        expect(times(`Ann Zz v Ben Yy: ${OFF}`), "1d: and whose it is").toBe(1);
        await press("Hole 2 to Cat Xx");
        saysSaved("1d: Saved is held back from a match nothing happened to");
        quick(/Ann Zz v Ben Yy/);
        await enterBy(/Full scorecard/);
        await figure("A", 3, 4);
        saysSaved("1d: it came back with her");
      });

      it("1f: her own Clear on that match, taken: the Clear's words and no sentence", async () => {
        await firstFigure();
        await press("Clear");
        expect(club.held.m1, "CONTROL: it was taken").toMatchObject({ holes: BLANK, mark: "", sides: { A: BLANK, B: BLANK } });
        saysSaved("1f: she cleared it herself, and is told that somebody did");
      });

      it.each(["refused", "nosignal"] as const)("1f, the other way: her own Clear not taken (%s): the match has no result still, and she is still told", async (how) => {
        await firstFigure();
        says(how);
        await press("Clear");
        expect(club.held.m1.sides.A, "CONTROL: it was not taken").toEqual([5, n, n, n]);
        saysItIsOff("a Clear that did nothing put the sentence away");
      });

      it("a hole tapped while her Clear is out, and the Clear refused: neither was taken, and she is still told", async () => {
        await firstFigure();
        await enterBy(/Hole-by-hole result/);
        club.hold = "clear";
        says("refused");
        await press("Clear");
        await press(ben(2));
        expect(phone.text(), "CONTROL: the hole was not entered").toContain("was being changed when that score came");
        await arrives();
        expect(sent("holes"), "CONTROL: and not sent").toEqual([]);
        saysItIsOff("a hole nobody entered put the sentence away");
      });

      it("1g: Apply result: Saved, and it is hers, as a press", async () => {
        await firstFigure();
        await enterBy(/Final result only/);
        await apply();
        heldAsResult("m1", TWO_AND_ONE);
        expect(marks(), "it went as one nobody pressed").toEqual([false]);
        saysSaved("1g: a result is in, and she is told that it is off");
      });

      it("1h: the second figure with no signal: why it is not saved, and the sentence", async () => {
        await firstFigure();
        says("nosignal");
        await figure("A", 2, 6);
        expect(phone.text()).toContain("That score is not saved, because there is no signal. Press Save them now when the signal is back.");
        saysItIsOff("1h: the failure took the place of the sentence");
        expect(club.held.m1.sides.A, "1h: the first figure only").toEqual([5, n, n, n]);
        await press(SAVE);
        expect(club.held.m1.sides.A, "CONTROL: sent again, it is in").toEqual([5, 6, n, n]);
        saysItIsOff("the button that sent it put the sentence away");
      });

      // A Final result is drawn with no hole on the card, so the card in front of her is as blank as after the Clear.
      it.each([
        ["1 UP", ONE_UP],
        ["2&1 to the other player", marginToHoles("B", "2&1", 4)],
        ["halved", marginToHoles("H", "", 4)],
      ])("1i: the other desk enters a Final result after all (%s), and she types on: it is the club's, and nothing says it is off", async (_what, card) => {
        await firstFigure();
        Object.assign(club.held.m1, { holes: card, mark: resultOnlyColumn(card, NO_NINES) });
        await figure("A", 2, 6);
        heldAsResult("m1", card);
        expect(times(OFF), "1i: the club has a result, and she is told that it was taken off").toBe(0);
        await enterBy(/Hole-by-hole result/);
        expect(onScreen(), "CONTROL: a card with a hole on it is another row").toEqual(BLANK);
        expect(times(OFF), "1i: looked at another way, it came back").toBe(0);
      });

      it("1i, why a hole is enough to look for: every Final result there can be has one, and a blank card with the mark on it is no result", () => {
        const margins = Array.from({ length: 18 }, (_, i) => i + 1).flatMap((lead) => [`${lead} UP`, ...Array.from({ length: 18 }, (_, i) => `${lead}&${i + 1}`)]);
        for (const holes of [4, 9, 18]) {
          const cards = [marginToHoles("H", "", holes), ...(["A", "B"] as const).flatMap((by) => margins.filter((m) => marginRefusal(by, m, holes) === null).map((m) => marginToHoles(by, m, holes)))];
          expect(cards.length, "CONTROL: there are margins to try").toBeGreaterThan(4);
          for (const card of cards) expect([typedResultOf(card, NO_NINES) !== null, card.some((h) => h !== null)], JSON.stringify(card)).toEqual([true, true]);
          expect(typedResultOf(new Array<HoleResult>(holes).fill(null), { front: "A", back: "A" })).toBeNull();
        }
      });

      it("1j: the page opened again: a blank card, and no sentence", async () => {
        await firstFigure();
        await open("hole-results", theMatch("m1", { aStrokes: [5, n, n, n] }));
        expect(onScreen()).toEqual(BLANK);
        expect(times(OFF)).toBe(0);
      });

      it("1k: two matches cleared, and both answers come together: both are said, the other by name, and the next press keeps only the open one's", async () => {
        await open("gross-cards", showsTheResult(), catAndDee({ holes: TWO_AND_ONE, resultOnly: NO_NINES }));
        otherDeskClears();
        otherDeskClears("m2");
        club.hold = "strokes";
        await figure("A", 1, 5);
        quick(/Cat Xx v Dee Ww/);
        await figure("A", 1, 6);
        expect(sent("strokes"), "CONTROL: the first is on its way, and the second behind it").toHaveLength(1);
        await arrives();
        expect([club.held.m1.sides.A[0], club.held.m2.sides.A[0]], "CONTROL: both are in").toEqual([5, 6]);
        expect(times(OFF), "1k: one of the two is not said").toBe(2);
        expect(times(`Ann Zz v Ben Yy: ${OFF}`), "1k: whose the other is").toBe(1);
        expect(phone.text()).not.toMatch(SAYS_SAVED);
        await figure("A", 2, 6);
        saysItIsOff("1k: the open one's stays, and it alone");
        expect(phone.text(), "1k: the one she has left is still said").not.toContain(`Ann Zz v Ben Yy: ${OFF}`);
      });

      it("1k, with a figure typed on the open one between the two answers: the other was said a moment ago, over a save still out, so it still is", async () => {
        await open("gross-cards", showsTheResult(), catAndDee({ holes: TWO_AND_ONE, resultOnly: NO_NINES }));
        otherDeskClears();
        otherDeskClears("m2");
        club.hold = "strokes";
        await figure("A", 1, 5);
        quick(/Cat Xx v Dee Ww/);
        await figure("A", 1, 6);
        club.arrive();
        await wait();
        expect([club.held.m1.sides.A[0], club.held.m2.sides.A[0]], "CONTROL: one answer is in, and one is out").toEqual([5, n]);
        expect(times(`Ann Zz v Ben Yy: ${OFF}`), "it is said as soon as it is known, though a save is out").toBe(1);
        await figure("A", 2, 6);
        await arrives();
        expect(club.held.m2.sides.A, "CONTROL: both of hers are in").toEqual([6, 6, n, n]);
        expect(times(`Ann Zz v Ben Yy: ${OFF}`), "the result of the match she left went, and nobody was told").toBe(1);
        expect(times(OFF)).toBe(2);
      });

      // Golf's note 3 on the build. A concession is a result with no hole on it, and "enter the result again" would take it off.
      const drawnForAnOrganizer = async (over: Partial<EntryMatch> = {}) => {
        phone.show(<ScoreEntryClient pars={[4, 4, 4, 4]} strokeIndex={[1, 2, 3, 4]} matches={[theMatch("m1", { aStrokes: [5, n, n, n], ...over })]} venues={TWO_COURSES} format="Match Play" isStaff isAdmin scoreInput="gross-cards" />);
        await wait();
      };
      const takesItBack = async () => {
        await press(/Undo concession/);
        await press(/Undo it/);
        await drawnForAnOrganizer();
      };
      it("somebody concedes, recorded here: Saved, and nothing asks for a result, then or once it is taken back", async () => {
        await firstFigure();
        await drawnForAnOrganizer();
        saysItIsOff("CONTROL: the page drawn again where it stands");
        await press(/Ann concedes/);
        await press(/Record it/);
        saysSaved("the match is conceded, and she is told to enter a result");
        await drawnForAnOrganizer({ forfeitedBy: "m1a" });
        saysSaved("the page drawn again with the concession on it says so");
        await takesItBack();
        saysSaved("she was told once, and taking the concession back told her again");
      });

      // No answer said it: a change of course does not carry the match, and draws the page again.
      it.each<[string, Partial<EntryMatch>]>([
        ["a concession", { forfeitedBy: "m1b" }],
        ["a side that did not come", { forfeitedBy: "m1b", absentSide: "m1b" }],
        ["neither side there", { absentSide: BOTH_ABSENT }],
      ])("a change of course draws the match again with %s recorded elsewhere: nothing asks for a result beside it", async (_what, settled) => {
        await firstFigure();
        await choose("c2");
        expect(sent("venue"), "CONTROL: the course was changed").toHaveLength(1);
        saysItIsOff("CONTROL: the answer to that says nothing of the match");
        await drawnAgain("gross-cards", theMatch("m1", { aStrokes: [5, n, n, n], ...settled }));
        saysSaved("the match is settled, and she is told to enter a result");
      });

      it("the same, and the concession taken back here: it is not said again", async () => {
        await firstFigure();
        await drawnForAnOrganizer({ forfeitedBy: "m1a" });
        saysSaved("CONTROL: the match is conceded as it is drawn");
        await takesItBack();
        saysSaved("the card is blank in front of her, and she was told once");
      });

      it.each(["after", "before"])("somebody concedes at another desk %s her first figure: her figures are in, and nothing asks for a result", async (when) => {
        if (when === "after") await firstFigure();
        else {
          await open("gross-cards", showsTheResult());
          otherDeskClears();
        }
        club.held.m1.forfeitedBy = "m1b";
        await figure("A", 2, 6);
        expect(club.held.m1, "CONTROL: the figure is in, and no hole is made").toMatchObject({ holes: BLANK, sides: { A: [when === "after" ? 5 : n, 6, n, n] } });
        saysSaved("the match is conceded, and she is told to enter a result");
      });
    });

    /** WHAT THE LASTING NOTE SAYS OF THE HOLE (the same rulings, ruling 2). Tapped again it goes in: that is a person, and she was told. */
    describe("a hole tapped over it", () => {
      const NOTE = "It was not entered, because the result it was tapped over has been taken off the match. Tap it again only if this match is being scored hole by hole.";
      const MISSING = "Tap again anything that is missing.";
      const NOTHING = { holes: BLANK, mark: "" };
      const firstTap = async () => {
        await opensOnTheResult();
        otherDeskClears();
        await press(ann(3));
        staysCleared("refused");
      };

      it("2a, 2b, 2c: the first tap is refused and says why, the second goes in, and the third takes it off", async () => {
        await firstTap();
        expect(phone.text(), "2a: the note").toContain(`Ann Zz v Ben Yy: this screen had hole 3: Ann Zz. ${NOTE}`);
        expect(phone.text(), "2a: nothing of hers is missing").not.toContain(MISSING);
        await press(ann(3));
        expect(club.held.m1, "2b: the hole, and no result with it").toMatchObject({ holes: [n, n, "A", n], mark: "" });
        expect(club.held.m1.under, "2b: nothing is kept under it").toBeUndefined();
        expect(onScreen(), "2b").toEqual([n, n, "A", n]);
        expect([times(OFF), times("this screen had")], "2b: both notes go").toEqual([0, 0]);
        expect(phone.text()).toMatch(SAYS_SAVED);
        await press(ann(3));
        expect(club.held.m1, "2c: blank").toMatchObject(NOTHING);
        expect(club.held.m1.under, "2c: nothing is kept under it").toBeUndefined();
        expect([times(OFF), times("this screen had")], "2c: she took it off herself").toEqual([0, 0]);
        expect(sent("result"), "the cleared result went").toEqual([]);
      });

      it("2a, with a hole before it that had no signal: both are named, and asked for as two", async () => {
        await opensOnTheResult();
        otherDeskClears();
        says("nosignal");
        await press(ben(1));
        await press(ann(3));
        staysCleared("refused");
        expect(phone.text()).toContain(
          "Ann Zz v Ben Yy: this screen had hole 1: Ben Yy, hole 3: Ann Zz. They were not entered, because the result they were tapped over has been taken off the match. Tap them again only if this match is being scored hole by hole.",
        );
      });

      it("2e: the page opened again after it: a blank card, and no note", async () => {
        await firstTap();
        await open("hole-results", theMatch("m1"));
        expect(onScreen()).toEqual(BLANK);
        expect([times(OFF), times("this screen had")]).toEqual([0, 0]);
      });

      it.each([
        ["a blank card", {}],
        ["the result", { holes: TWO_AND_ONE, resultOnly: NO_NINES }],
      ])("2g CONTROL: a phone changed the holes, and the desk showed %s: the note keeps its words", async (_what, shown: Partial<EntryMatch>) => {
        await open("hole-results", theMatch("m1", shown));
        Object.assign(club.held.m1, { holes: [n, "B", n, n], mark: "" });
        await press(ann(3));
        expect(onScreen(), "the club's card").toEqual([n, "B", n, n]);
        expect(phone.text()).toContain(`Ann Zz v Ben Yy: this screen had hole 3: Ann Zz. The match has been changed since, so the club’s card is shown. ${MISSING}`);
        expect([times(OFF), times(NOTE)], "nobody cleared it").toEqual([0, 0]);
      });

      it("2h CONTROL: the course was changed: the note keeps those words", async () => {
        await open("hole-results", theMatch("m1", { holes: ["A", n, n, n], aStrokes: [5, n, n, n], bStrokes: [6, n, n, n] }));
        says("nosignal");
        await press(ann(2));
        club.rework = ["A", "B", n, n];
        await choose("c2");
        expect(phone.text()).toContain(
          `Ann Zz v Ben Yy: this screen had hole 2: Ann Zz. The course for this match was changed, so its result was worked out again from the two cards. ${MISSING}`,
        );
        expect(times(NOTE)).toBe(0);
      });

      it("2i: the desk that cleared it, once the other has tapped the hole: refused, and the hole is shown", async () => {
        await opensOnTheResult();
        await press("Clear");
        expect(club.held.m1, "CONTROL: cleared").toMatchObject(NOTHING);
        Object.assign(club.held.m1, { holes: [n, n, "A", n], mark: "" });
        await press(ben(1));
        expect(club.held.m1.holes, "the hole").toEqual([n, n, "A", n]);
        expect(onScreen()).toEqual([n, n, "A", n]);
        expect(phone.text()).toContain("This match was changed elsewhere");
        expect(times(OFF), "she cleared it herself").toBe(0);
      });
    });
  });

  // A new result typed over a blank match is not one the club held: nothing has been cleared, and it is that person's press.
  it("a new result with no signal, then Save them now: it is saved, as a press each time", async () => {
    await open("match-result", theMatch("m1"));
    says("nosignal");
    await apply();
    await press(SAVE);
    expect(sent("result").map((a) => a[7]), "a result somebody typed was sent as if nobody had").toEqual([false, false]);
    heldAsResult("m1", TWO_AND_ONE);
    expect(phone.text()).toMatch(SAYS_SAVED);
  });

  it("a new result with no signal, a hole tapped over it and off again with the signal back, then Save them now: it is saved", async () => {
    await open("match-result", theMatch("m1"));
    says("nosignal", "nosignal");
    await apply();
    await enterBy(/Hole-by-hole result/);
    await press(ben(1));
    await press(ben(1));
    expect(thereIs(SAVE), "CONTROL: the result is still waiting").toBe(true);
    await press(SAVE);
    expect(sent("result").map((a) => a[7]), "a result somebody typed was sent as if nobody had").toEqual([false, false]);
    heldAsResult("m1", TWO_AND_ONE);
    expect(thereIs(SAVE)).toBe(false);
  });

  it.each(["the club holds", "is still waiting"])("another result refused over one that %s: the words ask for the new one, and it goes", async (which) => {
    const waiting = which === "is still waiting";
    await open("match-result", theMatch("m1", waiting ? {} : { holes: TWO_AND_ONE, resultOnly: NO_NINES }));
    if (waiting) {
      says("nosignal");
      await apply();
    }
    says("refused");
    await apply("1 UP");
    expect(phone.text()).toContain("then come back here and press Apply result again.");
    expect(phone.text(), "the one it went over is on the screen").toContain("2&1");
    expect(thereIs(SAVE)).toBe(waiting);
    await press(/Apply result/);
    heldAsResult("m1", ONE_UP);
    expect(thereIs(SAVE)).toBe(false);
  });

  it.each(["nosignal", "lost"] as const)("one not answered yet (%s), with a hole tapped over it and taken off again: it is still there, and goes as a result", async (how) => {
    await open("match-result", theMatch("m1"));
    says(how, "nosignal", "nosignal");
    await apply();
    await enterBy(/Hole-by-hole result/);
    await press(ben(1));
    expect(onScreen(), "CONTROL: the hole is tapped").toEqual(["B", n, n, n]);
    await press(ben(1));
    expect(phone.text()).toContain("Ann Zz v Ben Yy (the final result)");
    await press(SAVE);
    heldAsResult("m1", TWO_AND_ONE);
    expect(onScreen()).toEqual([n, n, n, n]);
    expect(thereIs(SAVE)).toBe(false);
  });

  it.each(["nosignal", "lost"] as const)("one not answered yet (%s), with a stroke typed over it and taken off again: it is still there, and goes as a result", async (how) => {
    await open("match-result", theMatch("m1"));
    says(how, "nosignal");
    await apply();
    await enterBy(/Full scorecard/);
    await stroke(5);
    expect(phone.text(), "CONTROL: the stroke is over it").not.toContain("2&1");
    await stroke(n);
    expect(phone.text()).toContain("2&1");
    if (thereIs(SAVE)) await press(SAVE);
    heldAsResult("m1", TWO_AND_ONE);
    expect(club.held.m1.sides.A).toEqual([n, n, n, n]);
    expect(thereIs(SAVE)).toBe(false);
  });

  // By hand: 2&1 to Ann is written out halved, Ann, Ann. So a 2nd hole to Ann is on that card already, though nobody played it.
  it.each([["Ann Zz", ann(2)], ["Ben Yy", ben(2)]])("a hole tapped over one the club holds (the 2nd to %s) and not saved, then the page opened again: the result is shown, and the hole is said", async (who, hole) => {
    const held = theMatch("m1", { holes: TWO_AND_ONE, resultOnly: NO_NINES });
    await open("hole-results", held);
    says("nosignal");
    await press(hole);
    expect(thereIs(SAVE), "CONTROL: the hole is waiting").toBe(true);
    await open("hole-results", held);
    expect(phone.text()).toContain(`Ann Zz v Ben Yy: this device had scores not saved (hole 2: ${who}). The club holds a final result for this match, so that is shown. Tap again anything that is missing.`);
    expect(onScreen()).toEqual([n, n, n, n]);
    expect([thereIs(SAVE), namesIt()]).toEqual([false, false]);
    heldAsResult("m1", TWO_AND_ONE);
  });

  // The stroke was there when the result was applied over it, so it goes as one the match shown stands over: the club leaves its match.
  it("taken while a stroke was still waiting: one press sends the stroke, and the result stands over it", async () => {
    phone.kept.set(typedKey("match", "m1:A"), JSON.stringify({ cells: [5, n, n, n], read: [n, n, n, n] }));
    await open("match-result", theMatch("m1"));
    await apply();
    heldAsResult("m1", TWO_AND_ONE);
    expect(sent("strokes"), "CONTROL: the stroke has not gone").toEqual([]);
    await press(SAVE);
    expect(club.held.m1.sides.A).toEqual([5, n, n, n]);
    expect([club.stands, sent("result").length], "the result is not sent a second time").toEqual([[true], 1]);
    heldAsResult("m1", TWO_AND_ONE);
    expect(phone.text()).toContain("2&1");
    expect(thereIs(SAVE)).toBe(false);
  });

  // QA, 20 Dec 2026: the cards first, and the result only where every card got there.
  it.each(["nosignal", "lost"] as const)("both waiting, and the stroke lost (%s) on the press that sends them: the result is not sent, both still wait, and the next press sends both", async (how) => {
    phone.kept.set(typedKey("match", "m1:A"), JSON.stringify({ cells: [5, n, n, n], read: [n, n, n, n] }));
    await open("match-result", theMatch("m1"));
    says("nosignal");
    await apply();
    const bothWait = () => {
      expect(phone.text()).toContain("Ann Zz (1 hole)");
      expect(phone.text()).toContain("Ann Zz v Ben Yy (the final result)");
      expect(thereIs(SAVE)).toBe(true);
    };
    bothWait();
    expect([sent("strokes").length, sent("result").length], "CONTROL: only Apply result has gone").toEqual([0, 1]);
    says(how);
    await press(SAVE);
    expect([sent("strokes").length, sent("result").length], "the result went though its card was lost").toEqual([1, 1]);
    bothWait();
    await press(SAVE);
    expect(club.held.m1.sides.A).toEqual([5, n, n, n]);
    heldAsResult("m1", TWO_AND_ONE);
    expect(thereIs(SAVE)).toBe(false);
  });

  // It went with the stroke, and nobody was told. Another phone's 7 is not a score the result was entered over, so it is theirs that stands.
  it("waiting beside a stroke when the page is opened again, and the stroke refused for another phone's: the result is said by name, and can be entered over it", async () => {
    phone.kept.set(typedKey("match", "m1:A"), JSON.stringify({ cells: [5, n, n, n], read: [n, n, n, n] }));
    await open("match-result", theMatch("m1"));
    says("nosignal");
    await apply();
    await open("match-result", theMatch("m1"));
    expect(phone.text(), "CONTROL: it came back").toContain("Ann Zz v Ben Yy (the final result)");
    club.held.m1.sides.A = [7, n, n, n];
    await press(SAVE);
    expect(club.held.m1.sides.A, "CONTROL: the stroke was refused").toEqual([7, n, n, n]);
    expect(sent("holes"), "a result was sent as holes").toEqual([]);
    expect(phone.text()).toContain("Ann Zz v Ben Yy: the final result that was on this screen (Ann Zz won 2&1) has been taken off it.");
    expect(phone.text()).toContain("Enter the result again if it still stands.");
    expect(thereIs(SAVE)).toBe(false);
    await apply();
    heldAsResult("m1", TWO_AND_ONE);
    expect(club.held.m1.sides.A).toEqual([7, n, n, n]);
  });

  it.each(["hole", "stroke"])("a %s the club took in its place, and then taken off: the club puts the result back, and nobody sent it", async (what) => {
    await open(what === "hole" ? "hole-results" : "gross-cards", theMatch("m1", { holes: TWO_AND_ONE, resultOnly: NO_NINES }));
    const putOn = () => (what === "hole" ? press(ben(1)) : stroke(5));
    const takeOff = () => (what === "hole" ? press(ben(1)) : stroke(n));
    await putOn();
    expect(phone.text(), "CONTROL: taken").not.toContain("2&1");
    expect(club.held.m1, "CONTROL: it is the club's now").toMatchObject(what === "hole" ? { holes: ["B", n, n, n] } : { holes: [n, n, n, n], sides: { A: [5, n, n, n] } });
    await takeOff();
    expect(sent("result")).toEqual([]);
    heldAsResult("m1", TWO_AND_ONE);
    expect(phone.text()).toContain("2&1");
    expect(phone.text()).toMatch(SAYS_SAVED);
    expect(phone.text(), "CONTROL: it was on this screen before, so nothing came from elsewhere").not.toContain("entered this match first");
    expect(thereIs(SAVE)).toBe(false);
  });

  // QA, 20 Dec 2026. By hand: Ben wins three holes of five, so he is 3 up with 2 to play.
  it.each(["hole", "stroke"])("a %s taken off after another phone entered 3&2 and the desk signed it off: 3&2 is shown, and is said to have been entered elsewhere", async (what) => {
    const five = [n, n, n, n, n];
    const THREE_AND_TWO: HoleResult[] = ["B", "B", "B", n, n];
    await open(what === "hole" ? "hole-results" : "gross-cards", theMatch("m1", { holes: five, aStrokes: five, bStrokes: five, pars: [4, 4, 4, 4, 4], strokeIndex: [1, 2, 3, 4, 5] }));
    const toggle = (v: number | null) => (what === "hole" ? press(ann(1)) : stroke(v));
    await toggle(5);
    expect(phone.text(), "CONTROL: it was saved").toMatch(SAYS_SAVED);
    const theirs = { holes: THREE_AND_TWO, mark: resultOnlyColumn(THREE_AND_TWO, NO_NINES), status: "confirmed" };
    Object.assign(club.held.m1, theirs);
    expect(phone.text(), "CONTROL: 3&2 is not on this screen yet").not.toContain("3 played · 2 to play");
    await toggle(n);
    expect(club.held.m1, "the result and its sign-off").toMatchObject(theirs);
    expect(phone.text()).toContain("3 played · 2 to play");
    expect(phone.text(), "a result nobody here had seen came with a bare Saved").toContain("Ann Zz v Ben Yy: somebody else entered this match first, and what they entered is shown now. If it is wrong, correct it here.");
    expect(phone.text()).not.toMatch(SAYS_SAVED);
    expect(thereIs(SAVE)).toBe(false);
  });

  it.each(["hole", "stroke"])("the same with the page opened again in between: the %s taken off there brings it back", async (what) => {
    const by = what === "hole" ? "hole-results" : "gross-cards";
    await open(by, theMatch("m1", { holes: TWO_AND_ONE, resultOnly: NO_NINES }));
    const toggle = (v: number | null) => (what === "hole" ? press(ben(1)) : stroke(v));
    await toggle(5);
    const { holes, sides } = club.held.m1;
    await open(by, theMatch("m1", { holes, aStrokes: sides.A, bStrokes: sides.B }));
    expect(phone.text(), "CONTROL: the result is not shown").not.toContain("2&1");
    await toggle(n);
    expect(sent("result")).toEqual([]);
    heldAsResult("m1", TWO_AND_ONE);
    expect(phone.text()).toContain("2&1");
  });

  it("a stroke over one that landed with its answer lost, and another typed over that: the club has the last, and the result is gone", async () => {
    await open("gross-cards", theMatch("m1", { holes: TWO_AND_ONE, resultOnly: NO_NINES }));
    expect(phone.text(), "CONTROL").toContain("2&1");
    says("lost");
    await stroke(5);
    expect(club.held.m1, "CONTROL: the club took the first, and worked the match out from it").toMatchObject({ holes: [n, n, n, n], sides: { A: [5, n, n, n] } });
    await stroke(6);
    // Refused for this desk's own 5, which nobody else entered: it goes again at the same press, and nobody is asked.
    expect(sent("strokes"), "CONTROL: the second was refused once").toHaveLength(3);
    expect(club.held.m1.sides.A).toEqual([6, n, n, n]);
    expect(phone.text()).not.toContain("2&1");
    expect(phone.text()).not.toMatch(/changed elsewhere/i);
    expect(phone.text()).toMatch(SAYS_SAVED);
    expect(thereIs(SAVE)).toBe(false);
  });

  it("a phone writes another number between that refusal and the second send: the phone's stays at the club, and the desk is told", async () => {
    await open("gross-cards", theMatch("m1"));
    says("lost");
    await stroke(5);
    expect(club.held.m1.sides.A, "CONTROL: the desk's 5 landed").toEqual([5, n, n, n]);
    club.hold = "strokes";
    await stroke(4);
    expect(sent("strokes"), "CONTROL: the 4 is on its way").toHaveLength(2);
    // Refused for the desk's own 5, and at once on its way again: held there too.
    club.arrive();
    await wait();
    expect(sent("strokes"), "CONTROL: the second send is out").toHaveLength(3);
    expect(club.held.m1.sides.A, "CONTROL: the first wrote nothing").toEqual([5, n, n, n]);
    onAPhone({ A: [7, n, n, n] });
    await arrives();
    expect(club.held.m1.sides.A).toEqual([7, n, n, n]);
    expect(sent("strokes"), "there is no third").toHaveLength(3);
    expect(phone.text()).toContain("hole 1 is now 7, you have 4");
    expect(phone.text()).not.toMatch(SAYS_SAVED);
    expect(thereIs(SAVE), "the 7 is on the screen, so nothing waits").toBe(false);
  });

  describe("strokes, and Clear with its answer lost", () => {
    const strokes = () => theMatch("m1", { holes: ["A", n, n, n], aStrokes: [5, n, n, n], bStrokes: [6, n, n, n] });
    /** The button sends what is waiting, and the club ends with the two cards on the screen. */
    const ends = async (a: number) => {
      expect(thereIs(SAVE), "something is waiting, and it is said").toBe(true);
      await press(SAVE);
      expect(club.held.m1).toMatchObject({ holes: ["A", n, n, n], sides: { A: [a, n, n, n], B: [6, n, n, n] } });
      expect(thereIs(SAVE)).toBe(false);
    };

    // It read as the club's own stroke, said Saved, and the club had none.
    it.each(["lost", "nosignal"] as const)("(%s) a stroke taken off before it and typed again after it goes to the club", async (how) => {
      await open("gross-cards", strokes());
      says("refused", how);
      await stroke(n);
      await press("Clear");
      expect(club.held.m1.sides.A, "CONTROL: whether it landed").toEqual(how === "lost" ? [n, n, n, n] : [5, n, n, n]);
      await stroke(5);
      expect(club.held.m1.sides.A).toEqual([5, n, n, n]);
      expect(phone.text(), "Ben's may have gone with it").toContain("Ben Yy (1 hole)");
      await ends(5);
    });

    it("the same with no signal for the stroke typed again: it is said to be waiting", async () => {
      await open("gross-cards", strokes());
      says("refused", "lost", "nosignal");
      await stroke(n);
      await press("Clear");
      await stroke(5);
      expect(phone.text()).toContain("Ann Zz (1 hole), Ben Yy (1 hole)");
      await ends(5);
    });

    // The stroke went over the result, and the Clear was to take both off. So the result does not come back with the stroke off.
    it.each(["lost", "nosignal"] as const)("(%s) a Final result under a stroke not saved, the stroke taken off after it: opened again, the result is there only if the club has it", async (how) => {
      await open("gross-cards", theMatch("m1", { holes: TWO_AND_ONE, resultOnly: NO_NINES }));
      says("nosignal", how, "nosignal");
      await stroke(5);
      expect(phone.text(), "CONTROL: the stroke is over it").not.toContain("2&1");
      await press("Clear");
      await stroke(n);
      expect(phone.text(), "nor is it put back on the screen").not.toContain("2&1");
      expect(thereIs(SAVE), "CONTROL: the stroke taken off had no signal, so it waits").toBe(true);
      const { holes, mark } = club.held.m1;
      if (how === "lost") expect(club.held.m1, "CONTROL: the Clear landed").toMatchObject({ holes: [n, n, n, n], mark: "" });
      else heldAsResult("m1", TWO_AND_ONE);
      await open("gross-cards", theMatch("m1", { holes, ...(mark ? { resultOnly: NO_NINES } : {}) }));
      expect(phone.text().includes("2&1")).toBe(how === "nosignal");
      expect(phone.text()).not.toContain("this device had");
      // The 5 was sent and never answered, so it may still land: the hole taken off waits, and is all that Save sends.
      expect(thereIs(SAVE), "the 5 may still land").toBe(true);
      await press(SAVE);
      expect(sent("strokes").at(-1)).toEqual(["m1", "A", [n, n, n, n]]);
      expect(thereIs(SAVE), "nothing is waiting to put it back").toBe(false);
      expect(phone.text()).not.toContain("Not saved yet");
      expect(sent("result"), "nobody entered a result here").toEqual([]);
      expect(club.held.m1.holes).toEqual(holes);
      expect(phone.text().includes("2&1"), "and Save neither brings the result back nor takes it off").toBe(how === "nosignal");
    });

    it("another stroke typed over it after: it is not refused for the Clear, and goes", async () => {
      await open("gross-cards", strokes());
      says("lost");
      await press("Clear");
      await stroke(4);
      expect(club.held.m1.sides.A).toEqual([4, n, n, n]);
      expect(phone.text()).not.toMatch(/changed elsewhere/i);
      await ends(4);
    });
  });

  describe("something put over it and not saved, and Clear with its answer lost", () => {
    const blank: HoleResult[] = [n, n, n, n];
    type Over = "stroke" | "hole";
    const opened = (over: Over) => open(over === "stroke" ? "gross-cards" : "hole-results", theMatch("m1", { holes: TWO_AND_ONE, resultOnly: NO_NINES }));
    const putOn = (over: Over) => (over === "stroke" ? stroke(5) : press(ben(1)));
    const takeOff = (over: Over) => (over === "stroke" ? stroke(n) : press(ben(1)));
    const rows = (["stroke", "hole"] as const).flatMap((over) => [
      { over, when: "before", how: "nosignal" as How },
      { over, when: "before", how: "refused" as How },
      { over, when: "before", how: "lost" as How },
      { over, when: "after", how: "nosignal" as How },
    ]);

    // The last press was Clear, then a score taken off. Nobody entered a result after it, so none goes to the club.
    it.each(rows)("a $over put over it $when the Clear ($how), and then taken off: the match stays cleared", async ({ over, when, how }) => {
      await opened(over);
      const answers: How[] = when === "before" ? [how, "lost"] : ["lost", how];
      says(...answers);
      if (when === "before") await putOn(over);
      await press("Clear");
      if (when === "after") await putOn(over);
      expect(club.held.m1, "CONTROL: the Clear landed, and nothing since").toMatchObject({ holes: blank, mark: "" });
      expect(phone.text(), "CONTROL: the score is over the result").not.toContain("2&1");
      expect(sent("result"), "CONTROL: nobody entered a result here").toEqual([]);
      await takeOff(over);
      const says2and1 = phone.text().includes("2&1");
      expect({ resultsSent: sent("result").length, club: club.held.m1.holes }, `the screen then says: ${phone.text()}`).toEqual({ resultsSent: 0, club: blank });
      if (says2and1) expect(thereIs(SAVE), "a result the club does not hold is shown with nothing said to be waiting").toBe(true);
    });

    it.each(["stroke", "hole"] as const)("CONTROL: the same with the Clear answered, a %s put on and taken off: it stays cleared", async (over) => {
      await opened(over);
      says("nosignal");
      await putOn(over);
      await press("Clear");
      await putOn(over);
      await takeOff(over);
      expect(sent("result")).toEqual([]);
      expect(club.held.m1.holes).toEqual(blank);
      expect(phone.text()).not.toContain("2&1");
    });

    const EACH = ["stroke", "hole"] as const;
    const TAPPED: HoleResult[] = ["A", "B", n, n];
    /** Nobody entered it again: not at the club, not on the screen, nothing waiting. */
    const staysCleared = () => {
      expect(sent("result"), "a result nobody entered went to the club").toEqual([]);
      expect(club.held.m1.holes).toEqual(blank);
      expect(phone.text()).not.toContain("2&1");
      expect(thereIs(SAVE)).toBe(false);
    };
    /** The Clear that never got there cleared nothing: the club has the result, the screen shows it, and nobody sent one. */
    const stillThere = () => {
      expect(sent("result")).toEqual([]);
      heldAsResult("m1", TWO_AND_ONE);
      expect(phone.text()).toContain("2&1");
      expect(thereIs(SAVE)).toBe(false);
    };
    /** Put on and taken off before the first of the two is answered. */
    const onAndOff = async (over: Over) => {
      for (const v of [5, n]) {
        if (over === "stroke") typeIn("A", 0, v);
        else quick(ben(1));
      }
      await wait();
    };
    const cardB = async (v: number | null) => {
      typeIn("B", 0, v);
      await wait();
    };

    it.each(EACH)("with the signal good after the Clear, a %s put on and taken off before its answer: it stays cleared", async (over) => {
      await opened(over);
      says("lost");
      await press("Clear");
      expect(club.held.m1, "CONTROL: the Clear landed").toMatchObject({ holes: blank, mark: "" });
      await onAndOff(over);
      staysCleared();
    });

    it.each(["before", "after"])("the stroke is on the other player's card, put on %s the Clear: it stays cleared", async (when) => {
      await opened("stroke");
      says(...(when === "before" ? (["nosignal", "lost"] as const) : (["lost", "nosignal"] as const)));
      if (when === "before") await cardB(6);
      await press("Clear");
      if (when === "after") await cardB(6);
      expect(phone.text(), "CONTROL: the stroke is over the result").not.toContain("2&1");
      await cardB(n);
      staysCleared();
    });

    it.each(["before", "after"])("a match entered hole by hole, with a stroke typed over it %s the Clear and taken off: it stays cleared", async (when) => {
      await open("gross-cards", theMatch("m1", { holes: TAPPED }));
      says(...(when === "before" ? (["nosignal", "lost"] as const) : (["lost", "nosignal"] as const)));
      if (when === "before") await stroke(5);
      await press("Clear");
      if (when === "after") await stroke(5);
      expect(club.held.m1.holes, "CONTROL: the Clear landed").toEqual(blank);
      await stroke(n);
      expect(sent("holes"), "holes nobody tapped went to the club").toEqual([]);
      expect(club.held.m1.holes).toEqual(blank);
      await enterBy(/Hole-by-hole result/);
      expect(onScreen()).toEqual(blank);
      expect(thereIs(SAVE)).toBe(false);
    });

    // Whether the Clear got there nobody knows, so the blank card waits and is said; pressed, the answer says what the club holds.
    // Only Clear takes a result off, so one that never got there has cleared nothing, and the result is on the screen again.
    it.each(EACH.flatMap((over) => (["lost", "nosignal"] as const).map((how) => ({ over, how }))))("no signal after the Clear ($how), a $over put on and taken off in one go, then Save them now: the screen shows what the club holds", async ({ over, how }) => {
      await opened(over);
      says(how);
      await press("Clear");
      says("nosignal", "nosignal");
      await onAndOff(over);
      expect(phone.text()).not.toContain("2&1");
      expect(thereIs(SAVE), "something is waiting, and it is said").toBe(true);
      expect(phone.text()).not.toContain("shows what the club holds, and nothing on it is waiting");
      await press(SAVE);
      if (how === "lost") return staysCleared();
      stillThere();
    });

    it.each(EACH)("the Clear never got there, a %s put on before it and taken off after: the answer brings the result the club has still, and nobody sent it", async (over) => {
      await opened(over);
      says("nosignal", "nosignal");
      await putOn(over);
      await press("Clear");
      expect(club.held.m1.holes, "CONTROL: the club has the result still").toEqual(TWO_AND_ONE);
      await takeOff(over);
      stillThere();
      await press("Clear");
      staysCleared();
    });

    it.each(EACH)("CONTROL: the Clear is refused, and the %s over the result taken off: the result stands", async (over) => {
      await opened(over);
      says("nosignal", "refused");
      await putOn(over);
      await press("Clear");
      await takeOff(over);
      heldAsResult("m1", TWO_AND_ONE);
      expect(phone.text()).toContain("2&1");
      expect(thereIs(SAVE)).toBe(false);
    });

    // With no Clear at all, the rows "a hole tapped over one" and "a stroke typed over one" above hold the same.
    it.each(["ok", "nosignal"] as const)("CONTROL: the result applied again after the Clear (%s) goes, and a stroke put over it and taken off leaves it", async (how) => {
      await opened("stroke");
      says("lost");
      await press("Clear");
      await enterBy(/Final result only/);
      says(how);
      await apply();
      if (how === "ok") heldAsResult("m1", TWO_AND_ONE);
      else expect(club.held.m1.holes, "CONTROL: not there yet").toEqual(blank);
      await enterBy(/Full scorecard/);
      says("nosignal");
      await stroke(5);
      expect(phone.text(), "CONTROL: the stroke is over it").not.toContain("2&1");
      await stroke(n);
      // Not there yet, it waits: it goes when the button is pressed, and not by itself.
      expect([phone.text().includes("2&1"), thereIs(SAVE)]).toEqual([true, how === "nosignal"]);
      if (how === "nosignal") await press(SAVE);
      heldAsResult("m1", TWO_AND_ONE);
      expect(phone.text()).toContain("2&1");
      expect(thereIs(SAVE)).toBe(false);
    });

    // Named as waiting, and pressed for: from then on it is an entry like any other.
    it.each(["nosignal", "lost"] as const)("CONTROL: Save them now pressed after the Clear (%s), then a stroke put on and taken off: the result they asked for stands", async (how) => {
      await opened("stroke");
      says("lost", how);
      await press("Clear");
      expect(phone.text(), "CONTROL: it is named").toContain("Ann Zz v Ben Yy (the final result)");
      await press(SAVE);
      expect(sent("result"), "CONTROL: it was sent").toHaveLength(1);
      says("nosignal");
      await stroke(5);
      await stroke(n);
      expect([phone.text().includes("2&1"), thereIs(SAVE)]).toEqual([true, how === "nosignal"]);
      if (how === "nosignal") await press(SAVE);
      heldAsResult("m1", TWO_AND_ONE);
      expect(phone.text()).toContain("2&1");
      expect(thereIs(SAVE)).toBe(false);
    });

    const ONE_UP_THERE = () => Object.assign(club.held.m1, { holes: ONE_UP, mark: resultOnlyColumn(ONE_UP, NO_NINES) });
    const CARDS_THERE = () => onAPhone({ A: [7, 7, 7, 7], B: [5, 5, 5, 5] });
    it.each(EACH.flatMap((over) => [{ over, what: "strokes", enter: CARDS_THERE }, { over, what: "a result", enter: ONE_UP_THERE }]))(
      "another phone enters $what after the Clear, and the $over is taken off here: theirs stands",
      async ({ over, enter }) => {
        await opened(over);
        says("nosignal", "lost");
        await putOn(over);
        await press("Clear");
        enter();
        const theirs = structuredClone(club.held.m1);
        expect(theirs.holes, "CONTROL: they entered it").not.toEqual(blank);
        await takeOff(over);
        // Pressed for as long as it is there.
        if (thereIs(SAVE)) await press(SAVE);
        expect(club.held.m1).toEqual(theirs);
        expect(sent("result")).toEqual([]);
      },
    );
  });

  describe("with more than one thing on its way, and the players' phones at the club", () => {
    const BLANK: HoleResult[] = [n, n, n, n];
    /** By hand: 7 against 5 on every hole. */
    const ALL_BEN: HoleResult[] = ["B", "B", "B", "B"];
    const SEVENS = [7, 7, 7, 7];
    const FIVES = [5, 5, 5, 5];
    const OFF = "Ann Zz v Ben Yy: the final result that was on this screen (Ann Zz won 2&1) has been taken off it.";
    const LATE = "Ann Zz v Ben Yy was being changed when that score came, so it was not entered. Enter it again.";
    const says2and1 = () => phone.text().includes("2&1");

    // The refusal brought Ann's card, and the match it made was then sent as one this desk had started from: the result went over both phones' match.
    it.each([
      { result: "waiting", bens: "was" }, { result: "waiting", bens: "was not" }, { result: "taken", bens: "was" }, { result: "taken", bens: "was not" },
    ])("a stroke refused under a result $result, for cards the phones saved ($bens shown Ben's here): the match they make stays", async ({ result, bens }) => {
      await open("gross-cards", theMatch("m1", bens === "was" ? { bStrokes: FIVES } : {}));
      says("nosignal");
      await stroke(5);
      await enterBy(/Final result only/);
      if (result === "waiting") says("nosignal");
      await apply();
      // Over a finished result the phones' cards are refused, so another desk cleared it first.
      if (result === "taken") Object.assign(club.held.m1, { holes: BLANK, mark: "", under: undefined });
      onAPhone({ A: SEVENS, B: FIVES });
      const theirs = structuredClone(club.held.m1);
      expect(theirs.holes, "CONTROL: the phones' match").toEqual(ALL_BEN);
      await press(SAVE);
      expect(sent("strokes"), "CONTROL: the stroke went again").toHaveLength(2);
      expect(phone.text(), "CONTROL: and was refused").toContain("hole 1 is now 7, you have 5");
      // Pressed for as long as it is there.
      if (thereIs(SAVE)) await press(SAVE);
      expect(club.held.m1).toEqual(theirs);
      expect(says2and1(), "the result is on the screen, or said").toBe(true);
      if (bens === "was") expect(phone.text()).toContain(`${OFF} The match has been changed since, so the club’s card is shown.`);
      expect(phone.text()).not.toMatch(SAYS_SAVED);
    });

    it("the same with a hole tapped and not saved: the phones' match is shown, and the hole is said", async () => {
      await open("gross-cards", theMatch("m1", { bStrokes: FIVES }));
      says("nosignal");
      await stroke(5);
      await enterBy(/Hole-by-hole result/);
      says("nosignal");
      await press(ann(2));
      onAPhone({ A: SEVENS });
      await press(SAVE);
      expect(club.held.m1.holes).toEqual(ALL_BEN);
      expect(onScreen()).toEqual(ALL_BEN);
      expect(phone.text()).toContain("hole 2: Ann Zz");
      expect(phone.text()).toContain("Tap again anything that is missing.");
      expect(phone.text()).not.toMatch(SAYS_SAVED);
    });

    it("a stroke typed while another hole's was being refused: both are said, with what the club has", async () => {
      await open("gross-cards", theMatch("m1"));
      onAPhone({ A: [7, 4, n, n] });
      club.hold = "strokes";
      typeIn("A", 0, 5);
      await wait();
      typeIn("A", 1, 6);
      await wait();
      expect(sent("strokes"), "CONTROL: the first is on its way, and the second behind it").toHaveLength(1);
      await arrives();
      expect(club.held.m1.sides.A).toEqual([7, 4, n, n]);
      expect(phone.text()).toContain("hole 1 is now 7, you have 5");
      expect(phone.text()).toContain("hole 2 is now 4, you have 6");
      expect(thereIs(SAVE)).toBe(false);
    });

    /** At most one save waits for each side (26 Dec 2026): what the match becomes while it waits. */
    it("a change of course chosen while one stroke is out and two more wait: it goes after them all, and a stroke typed after it does not go before it", async () => {
      await open("gross-cards", theMatch("m1"));
      club.hold = "strokes";
      for (const [hole, v] of [[0, 5], [1, 6], [2, 7]] as const) {
        typeIn("A", hole, v);
        await wait();
      }
      await choose("c2");
      typeIn("A", 3, 4);
      await wait();
      expect(phone.text(), "CONTROL: the match is being changed, so it takes no score").toContain(LATE);
      expect(club.calls.map((c) => c.name), "CONTROL: only the first has left").toEqual(["strokes"]);
      await arrives();
      expect(club.calls.map((c) => c.name)).toEqual(["strokes", "strokes", "venue"]);
      expect([sent("strokes").at(-1), club.held.m1.sides.A], "the one that waited had both").toEqual([["m1", "A", [5, 6, 7, n]], [5, 6, 7, n]]);
      typeIn("A", 3, 4);
      await wait();
      expect(club.held.m1.sides.A).toEqual([5, 6, 7, 4]);
      expect(sent("strokes")).toHaveLength(3);
      expect(phone.text()).toMatch(SAYS_SAVED);
    });

    it("the match drawn again as another pair while one stroke is out and two more wait: none of them goes on the new pair's card, and all three are said", async () => {
      await open("gross-cards", theMatch("m1"));
      club.hold = "strokes";
      for (const [hole, v] of [[0, 4], [1, 5], [2, 3]] as const) {
        typeIn("A", hole, v);
        await wait();
      }
      club.pair = JSON.stringify(["m1c", "m1d"]);
      await drawnAgain("gross-cards", theMatch("m1", { aId: "m1c", bId: "m1d", aName: "Cat Xx", bName: "Dee Ww", drawnAgain: true }));
      await arrives();
      expect(club.seen, "the one that was out and the one that waited, each for the pair they were typed for").toEqual([["m1a", "m1b"], ["m1a", "m1b"]]);
      expect(club.held.m1.sides, "nothing of them is at the club").toEqual({ A: BLANK, B: BLANK });
      expect(phone.text()).toContain("for Ann Zz v Ben Yy was not put back");
      expect(phone.text()).toContain("hole 1: 4, hole 2: 5, hole 3: 3");
      expect(phone.text()).not.toMatch(SAYS_SAVED);
      await press("Got it");
      expect(drawn.now!.cards.A, "the new pair's card is blank").toEqual(BLANK);
      typeIn("A", 0, 6);
      await wait();
      expect(club.seen.slice(2)).toEqual([["m1c", "m1d"]]);
      expect(club.held.m1.sides).toEqual({ A: [6, n, n, n], B: BLANK });
      expect(phone.text()).toMatch(SAYS_SAVED);
    });

    // The answer wiped it, and said Saved.
    it.each([
      { what: "a hole", by: "Clear" }, { what: "a stroke", by: "Clear" }, { what: "a stroke", by: "a change of course" },
    ])("$what entered before $by is answered: it is not taken, that is said, and it can be entered after", async ({ what, by }) => {
      const strokes = what === "a stroke";
      await open(strokes ? "gross-cards" : "hole-results", theMatch("m1", strokes ? { holes: ["A", n, n, n], aStrokes: [4, n, n, n], bStrokes: [5, n, n, n] } : { holes: ["A", n, n, n] }));
      const enter = () => (strokes ? stroke(6) : press(ben(3)));
      club.hold = by === "Clear" ? "clear" : "venue";
      if (by === "Clear") await press("Clear");
      else await choose("c2");
      expect(club.calls.map((c) => c.name), "CONTROL: on its way").toEqual([club.hold]);
      expect([phone.button("Clear").props.disabled, drawn.list!.disabled], "neither can be pressed twice").toEqual([true, true]);
      await enter();
      expect(phone.text()).toContain(LATE);
      await arrives();
      expect(club.calls, "nothing else was sent").toHaveLength(1);
      expect(club.held.m1.holes, "CONTROL: answered").toEqual(by === "Clear" ? BLANK : ["A", n, n, n]);
      expect(club.held.m1.sides.A).toEqual(by === "Clear" || !strokes ? BLANK : [4, n, n, n]);
      await enter();
      expect(phone.text()).not.toContain(LATE);
      if (strokes) expect(club.held.m1.sides.A).toEqual([6, n, n, n]);
      else expect(club.held.m1.holes).toEqual([n, n, "B", n]);
      expect(phone.text()).toMatch(SAYS_SAVED);
    });

    it.each([["Clear", "refused"], ["Clear", "nosignal"], ["a change of course", "refused"], ["a change of course", "nosignal"], ["a change of course", "ok"]] as const)(
      "%s answered %s, with a result waiting: the result still waits, and goes",
      async (by, how) => {
        await open("match-result", theMatch("m1"));
        says("nosignal", how);
        await apply();
        if (by === "Clear") await press("Clear");
        else await choose("c2");
        expect(says2and1()).toBe(true);
        expect(phone.text()).not.toMatch(SAYS_SAVED);
        if (by !== "Clear" && how !== "ok") expect(phone.text()).toMatch(/choose it again/i);
        await press(SAVE);
        heldAsResult("m1", TWO_AND_ONE);
        expect(thereIs(SAVE)).toBe(false);
      },
    );

    it("a change of course that made another match of the cards, with a result waiting: the result is taken off by name, and can be entered over it", async () => {
      await open("match-result", theMatch("m1", { holes: ["A", n, n, n], aStrokes: [5, n, n, n], bStrokes: [6, n, n, n] }));
      says("nosignal");
      await apply();
      club.rework = ["B", n, n, n];
      await choose("c2");
      expect(phone.text()).toContain(`${OFF} The course for this match was changed, so its result was worked out again from the two cards. Enter the result again if it still stands.`);
      expect(thereIs(SAVE)).toBe(false);
      await apply();
      heldAsResult("m1", TWO_AND_ONE);
      expect(phone.text()).not.toContain(OFF);
    });

    it("a change of course that made another match, with a stroke waiting over a waiting result: the result is said, and the stroke goes", async () => {
      await open("match-result", theMatch("m1", { holes: ["A", n, n, n], aStrokes: [4, n, n, n], bStrokes: [5, 7, n, n] }));
      says("nosignal", "nosignal");
      await apply();
      await enterBy(/Full scorecard/);
      typeIn("A", 1, 6);
      await wait();
      club.rework = ["B", n, n, n];
      await choose("c2");
      expect(phone.text()).toContain(OFF);
      await press(SAVE);
      expect(club.held.m1, "CONTROL: worked again by the club from the stroke").toMatchObject({ holes: ["A", "A", n, n], sides: { A: [4, 6, n, n] } });
      await enterBy(/Hole-by-hole result/);
      expect(onScreen(), "the screen has the stroke's hole too").toEqual(["A", "A", n, n]);
      expect(thereIs(SAVE)).toBe(false);
    });

    it("both players' strokes refused, one after the other: both are said", async () => {
      await open("gross-cards", theMatch("m1"));
      says("refused", "refused");
      typeIn("A", 0, 5);
      typeIn("B", 0, 6);
      await wait();
      expect(phone.text()).toContain("Ann Zz, Ben Yy: Another event is open");
      await press(SAVE);
      expect(club.held.m1.sides).toEqual({ A: [5, n, n, n], B: [6, n, n, n] });
    });

    it("two matches' results refused, one after the other: each is said, with what to press", async () => {
      await open("match-result", theMatch("m1"), theMatch("m2", { aName: "Cat Xx", bName: "Dee Ww", label: "Match 2" }));
      says("refused", "refused");
      quickApply();
      quick(/Cat Xx v Dee Ww/);
      quickApply();
      await wait();
      expect(sent("result").map((a) => a[0]), "CONTROL").toEqual(["m1", "m2"]);
      expect(phone.text()).toContain("enter the result of Ann Zz v Ben Yy again");
      expect(phone.text()).toContain("Cat Xx v Dee Ww: Another event is open");
      expect(phone.text()).toContain("press Apply result again");
    });

    it("one match saved while another still waits: the screen does not say Saved", async () => {
      phone.kept.set(typedKey("match", "m2:holes"), JSON.stringify({ cells: ["B", n, n, n], read: [n, n, n, n] }));
      await open("hole-results", theMatch("m1"), theMatch("m2", { aName: "Cat Xx", bName: "Dee Ww", label: "Match 2" }));
      await press(ann(1));
      expect(club.held.m1.holes, "CONTROL").toEqual(["A", n, n, n]);
      expect(phone.text()).toContain("Something on this screen is still not saved.");
      expect(phone.text()).not.toMatch(SAYS_SAVED);
    });

    it("a hole tapped over a result still on its way, and the result refused: the hole stays, and is the club's", async () => {
      await open("match-result", theMatch("m1"));
      says("refused", "ok");
      quickApply();
      quickBy(/Hole-by-hole result/);
      quick(ben(1));
      await wait();
      expect(onScreen()).toEqual(["B", n, n, n]);
      expect(club.held.m1).toMatchObject({ holes: ["B", n, n, n], mark: "" });
      expect(thereIs(SAVE)).toBe(false);
    });

    it("a stroke typed over a result still on its way, and the result refused: the one before it does not come back over the stroke", async () => {
      await open("match-result", theMatch("m1", { holes: TWO_AND_ONE, resultOnly: NO_NINES, bStrokes: [6, n, n, n] }));
      says("refused", "nosignal");
      quickApply("1 UP");
      quickBy(/Full scorecard/);
      typeIn("A", 0, 5);
      await wait();
      expect(sent("strokes"), "CONTROL: both have been answered").toHaveLength(1);
      expect(says2and1()).toBe(false);
      await press(SAVE);
      expect(club.held.m1).toMatchObject({ holes: ["A", n, n, n], sides: { A: [5, n, n, n] } });
      expect(says2and1()).toBe(false);
    });

    // The result's own answer came after the hole that went over it, and was taken for the hole's.
    it("a hole tapped over a result still on its way, the result taken and the hole not: the hole taken off again leaves the result", async () => {
      await open("match-result", theMatch("m1"));
      says("ok", "nosignal");
      quickApply();
      quickBy(/Hole-by-hole result/);
      quick(ben(1));
      await wait();
      expect(onScreen(), "CONTROL: the hole is over it").toEqual(["B", n, n, n]);
      heldAsResult("m1", TWO_AND_ONE);
      await press(ben(1));
      heldAsResult("m1", TWO_AND_ONE);
      expect(onScreen()).toEqual(BLANK);
      expect(thereIs(SAVE)).toBe(false);
    });

    // A hole the club takes ends the match under it by itself, so only a tap that did not arrive asks whether Clear did.
    it.each(["ok", "nosignal"] as const)("a result cleared with a hole waiting over it: that hole tapped on (%s) and off again does not bring it back", async (tapped) => {
      await open("hole-results", theMatch("m1", { holes: TWO_AND_ONE, resultOnly: NO_NINES }));
      says("nosignal");
      await press(ben(1));
      await press("Clear");
      expect(club.held.m1.holes, "CONTROL: cleared").toEqual(BLANK);
      says(tapped);
      await press(ben(1));
      await press(ben(1));
      expect(sent("result")).toEqual([]);
      expect(club.held.m1).toMatchObject({ holes: BLANK, mark: "" });
      expect(says2and1()).toBe(false);
    });

    // They went after it until 26 Dec 2026. The "four" may have been for either hole, and nobody can know (Golf): said again, it is safe.
    it("a stroke typed while the mic was listening stops it: it is on the card, and nothing read out goes in", async () => {
      const mic: { onresult?: (e: { results: { transcript: string }[][] }) => void; start: () => void; stop: () => void } = { start: () => {}, stop: () => {} };
      vi.stubGlobal("SpeechRecognition", function listens() {
        return mic;
      });
      await open("gross-cards", theMatch("m1"));
      await press(/^\s*Full card$/);
      phone.press(phone.find("Ann's mic", (x) => x.nodeName === "BUTTON" && String(x.props.title ?? "").startsWith("Dictate Ann")));
      await stroke(5);
      act(() => mic.onresult!({ results: [[{ transcript: "four" }]] }));
      await wait();
      expect(club.held.m1.sides.A).toEqual([5, n, n, n]);
      expect(phone.text()).toContain("You put a score in by hand, so the microphone stopped. Nothing you said was put in.");
    });
  });
});

/**
 * A MATCH ANOTHER DESK CONFIRMED AFTER THIS PAGE WAS DRAWN (Golf Product Lead, 27 Dec 2026, and the section of 28 Dec).
 *
 * The club above asks first, as the door does: nothing is written, and its answer has the lines of the box. What is asked of
 * the SCREEN here: the question is put to the person and never answered for them; two of them are shown one after the other,
 * the first pressed first, and each answer moves its own match only; after "Keep the confirmed result" no not-saved line is
 * left; and a desk that confirmed the match itself has seen the confirmation, and is not asked.
 *
 * By hand, over four holes: Ann wins the 1st, 2nd and 3rd, which is three up with one to play, so the match is over on the
 * 3rd and the 4th is not played. The 1st given to Ben instead leaves Ann one up after three.
 */
describe("a match another desk confirmed after this page was drawn", () => {
  const WON: HoleResult[] = ["A", "A", "A", n];
  const FIRST_TO_BEN: HoleResult[] = ["B", "A", "A", n];
  const catAndDee = { aName: "Cat Xx", bName: "Dee Ww", label: "Match 2" };
  const KEEP = "Keep the confirmed result";
  const CHANGE = "Change it";
  const ASKED = "This match was confirmed by Eve Uu after you opened it. Nothing was saved.";
  const otherDeskConfirms = (id: string) => {
    club.confirmedBy[id] = "Eve Uu";
    club.held[id].status = "confirmed";
  };
  /** The questions on the screen, each as its text. */
  const boxes = () => phone.box.all().filter((x) => x.nodeType === 1 && x.props.role === "alertdialog").map((x) => x.textContent);
  const holesSent = () => sent("holes").map((a) => a[0]);

  it("Keep the confirmed result: the club's card is on the screen, and no not-saved line is left", async () => {
    await open("hole-results", theMatch("m1", { holes: WON }));
    otherDeskConfirms("m1");
    await press(ben(1));
    expect(boxes(), "the desk was not asked").toHaveLength(1);
    expect(boxes()[0]).toContain("Ann Zz v Ben Yy");
    expect(boxes()[0]).toContain(ASKED);
    expect(boxes()[0]).toContain("Hole 1. Confirmed: Ann Zz won. Entered here: Ben Yy won.");
    expect(club.held.m1.holes, "CONTROL: nothing was written").toEqual(WON);
    await press(KEEP);
    expect(boxes(), "the box stays after its answer").toEqual([]);
    expect([club.held.m1.holes, club.confirmedBy.m1], "keeping it changed the club's match").toEqual([WON, "Eve Uu"]);
    expect(holesSent(), "something was sent again after Keep").toEqual(["m1"]);
    expect(onScreen(), "the club's card is not what the screen shows").toEqual(WON);
    // The person was asked and answered: a not-saved line after that reads as a fault still to be dealt with.
    expect(phone.text(), "a not-saved line is left after Keep").not.toContain("Nothing was saved");
    expect(phone.text(), "the screen still reads as saving").not.toContain("Saving");
    expect(phone.text(), "the screen says Saved, and nothing was").not.toMatch(SAYS_SAVED);
    expect([thereIs(SAVE), namesIt()], "something is said to be waiting").toEqual([false, false]);
  });

  it("two matches asked about at once: one box after the other in the order pressed, and each answer moves its own match only", async () => {
    await open("hole-results", theMatch("m1", { holes: WON }), theMatch("m2", { ...catAndDee, holes: WON }));
    otherDeskConfirms("m1");
    otherDeskConfirms("m2");
    await press(ben(1));
    expect(boxes(), "CONTROL: asked about the first").toHaveLength(1);
    quick(/Cat Xx v Dee Ww/);
    await press("Hole 1 to Dee Ww");
    // The second question has come, and waits behind the first: nobody has answered either.
    expect(holesSent(), "CONTROL: both saves reached the club, and neither was sent again").toEqual(["m1", "m2"]);
    expect(boxes(), "two boxes at once, or none").toHaveLength(1);
    expect(boxes()[0], "the first pressed is not the first asked").toContain("Ann Zz v Ben Yy");
    expect(boxes()[0]).not.toContain("Cat Xx v Dee Ww");
    expect([club.held.m1.holes, club.held.m2.holes, club.confirmedBy], "a question was answered for the person").toEqual([WON, WON, { m1: "Eve Uu", m2: "Eve Uu" }]);
    await press(CHANGE);
    // Her yes was for Ann v Ben: its hole is in and its confirmation is off. Cat v Dee is as it was, and is asked about now.
    expect([club.held.m1.holes, club.confirmedBy.m1]).toEqual([FIRST_TO_BEN, undefined]);
    expect([club.held.m2.holes, club.confirmedBy.m2], "the yes for one match moved the other").toEqual([WON, "Eve Uu"]);
    expect(holesSent()).toEqual(["m1", "m2", "m1"]);
    expect(boxes(), "the second question did not open when the first was answered").toHaveLength(1);
    expect(boxes()[0]).toContain("Cat Xx v Dee Ww");
    await press(KEEP);
    expect(boxes()).toEqual([]);
    expect([club.held.m1.holes, club.held.m2.holes, club.confirmedBy], "the no for one match moved the other").toEqual([FIRST_TO_BEN, WON, { m2: "Eve Uu" }]);
    expect(holesSent(), "something was sent after Keep").toEqual(["m1", "m2", "m1"]);
    expect(phone.text()).not.toContain("Nothing was saved");
  });

  it("the desk that confirmed it itself has seen the confirmation: its next hole is not asked about, and goes in", async () => {
    await open("hole-results", theMatch("m1", { holes: WON }));
    await press(/Confirm result/);
    expect(club.confirmedBy.m1, "CONTROL: this desk confirmed it").toBe("Dan Vv");
    await press(ben(1));
    expect(boxes(), "a desk was asked about its own confirmation").toEqual([]);
    expect([club.held.m1.holes, club.confirmedBy.m1], "the hole did not go in, or the confirmation is still on").toEqual([FIRST_TO_BEN, undefined]);
    expect(holesSent()).toEqual(["m1"]);
  });
});
