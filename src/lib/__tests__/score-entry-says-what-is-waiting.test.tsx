import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScoreEntryClient, type EntryMatch } from "@/components/ScoreEntryClient";
import { typedKey } from "@/lib/domain/kept-typing";
import { deriveNetHoles, marginToHoles } from "@/lib/domain/match";
import { NO_NINES, resultOnlyColumn, type ResultOnly } from "@/lib/domain/result-only";
import type { HoleResult } from "@/lib/domain/types";
import { act, pressable } from "./pressable";

/**
 * EVERY STATE SCORE ENTRY CAN BE IN AFTER A SAVE THAT FAILED (19 Dec 2026, the testers' gate on the true-reason change).
 *
 * The screen said "press Save them now" with no such button on it, once a second tap had taken the hole off or a later tap had
 * taken the whole card. And a Final result sent again by that button went as the holes it is written out in: the club then held a
 * card nobody had played, and a Nassau was paid on it.
 *
 * The real screen against a club that keeps its own record, by the server's own rules (`overwritesUnseenFromAll`, `resultOver`).
 * Each save is taken, refused on purpose (not stored), sent with no signal (not stored), or LOST (stored, and the screen hears a
 * failure). Two things are asked in every row: a button the words name is on the screen, and where nothing is said to be waiting
 * the screen shows exactly what the club holds.
 */
type How = "ok" | "refused" | "nosignal" | "lost";
const club = vi.hoisted(() => {
  const it = {
    next: [] as string[],
    calls: [] as { name: string; args: unknown[] }[],
    held: {} as Record<string, { holes: ("A" | "B" | "H" | null)[]; mark: string; sides: Record<string, (number | null)[]> }>,
    /** The save that stays on its way until `arrive`, by name. */
    hold: "",
    arrive: () => {},
    /** The match a change of course makes of the cards, where it makes another. */
    rework: null as null | ("A" | "B" | "H" | null)[],
    otherEvent: "",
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
  now: null as null | { onSet: (id: string, hole: number, v: number | null) => void },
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
  const { cardRevision, MATCH_CHANGED_ELSEWHERE, overwritesUnseenFromAll } = await import("@/lib/domain/pending-card");
  const { refusedOver, resultOver } = await import("@/lib/domain/result-over-holes");
  const { cardConflictWords, writeWhatChanged } = await import("@/lib/domain/card-write");
  const match = await import("@/lib/domain/match");
  const marks = await import("@/lib/domain/result-only");
  club.otherEvent = OTHER_EVENT_DIGEST;
  const { at } = club;
  const unused = async () => ({ ok: true });
  return {
    saveMatchHoles: (id: string, sent: HoleResult[], from: HoleResult[][]) =>
      at("holes", [id, sent, from], () => {
        const m = club.held[id];
        if (overwritesUnseenFromAll(from.map(cardRevision), cardRevision(m.holes), cardRevision(sent))) return { ok: false, error: MATCH_CHANGED_ELSEWHERE };
        m.holes = sent;
        return { ok: true };
      }),
    // Everything the screen handed over, as it handed it over: parameters given names here would follow a wrong order without a word.
    applyMatchResult: (...handed: unknown[]) =>
      at("result", handed, () => {
        const [id, winner, margin, nines, from, , unpressed] = handed as [string, "A" | "B" | "H", string, ResultOnly | null, HoleResult[][], unknown, unknown];
        const m = club.held[id];
        const card = match.marginToHoles(winner, margin, m.holes.length);
        const writing = { holes: card, resultOnly: marks.resultOnlyColumn(card, nines ?? marks.NO_NINES) };
        const over = resultOver({ row: { holes: JSON.stringify(m.holes), resultOnly: m.mark }, total: m.holes.length, writing, startedFrom: from, pressed: unpressed !== true });
        if (over === "already") return { ok: true };
        if (over !== "write") return refusedOver(over);
        Object.assign(m, { holes: card, mark: writing.resultOnly });
        return { ok: true };
      }),
    saveMatchScorecard: (id: string, slot: string, sent: (number | null)[], read: (number | null)[]) =>
      at("strokes", [id, slot, sent], () => {
        const m = club.held[id];
        const wrote = writeWhatChanged<number | null>({ read, sent, stored: m.sides[slot] });
        if (!wrote.ok) return { ok: false, error: cardConflictWords(wrote.conflicts), theirs: m.sides[slot] };
        m.sides[slot] = wrote.card;
        m.holes = match.deriveNetHoles(m.sides.A, m.sides.B, 0, 0, [1, 2, 3, 4]);
        return { ok: true };
      }),
    clearMatch: (id: string) =>
      at("clear", [id], () => {
        // The two stroke cards go with it.
        Object.assign(club.held[id], { holes: [null, null, null, null], mark: "", sides: { A: [null, null, null, null], B: [null, null, null, null] } });
        return { ok: true };
      }),
    confirmMatch: unused, confirmMatches: unused, disputeMatch: unused, forfeitMatch: unused, reopenMatch: unused,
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
  await wait();
};
/** A press with its answer still out, so the next one is made before it comes. */
const quick = (name: string | RegExp) => phone.press(phone.button(name));
const ann = (hole: number) => `Hole ${hole} to Ann Zz`;
const ben = (hole: number) => `Hole ${hole} to Ben Yy`;

const theMatch = (id: string, over: Partial<EntryMatch> = {}): EntryMatch => ({
  id, aId: `${id}a`, bId: `${id}b`, aName: "Ann Zz", bName: "Ben Yy", aHandicap: 0, bHandicap: 0, groupName: "", round: 1, label: "Match 1",
  holes: [n, n, n, n], status: "pending", aStrokes: [n, n, n, n], bStrokes: [n, n, n, n], ...over,
});
/** The page opened, on what the club holds now; what this browser kept is still in it. */
const open = async (kept: "hole-results" | "match-result" | "gross-cards", ...matches: EntryMatch[]) => {
  for (const m of matches) {
    club.held[m.id] ??= { holes: m.holes, mark: m.resultOnly ? resultOnlyColumn(m.holes, m.resultOnly) : "", sides: { A: m.aStrokes, B: m.bStrokes } };
  }
  phone.show(<i />);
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
  Object.assign(m, { holes: deriveNetHoles(m.sides.A, m.sides.B, 0, 0, [1, 2, 3, 4]), mark: "" });
};

beforeEach(async () => {
  vi.useFakeTimers();
  Object.assign(club, { next: [], calls: [], held: {}, hold: "", rework: null });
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
    expect(phone.text()).toMatch(/\bSaved\b/);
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

  // The club works a match out again from its two cards at every save of one: the blank card that takes the stroke off made no match of it at all.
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
    heldAsResult("m1", TWO_AND_ONE);
    expect(thereIs(SAVE)).toBe(false);
  });

  /** By hand: one up is the last hole won. Over four holes there is no 3&2. */
  const ONE_UP: HoleResult[] = ["H", "H", "H", "A"];
  /** Another way to enter the same match, with what is on the screen still on it. */
  const quickBy = (mode: RegExp) => {
    if (phone.box.all().some((x) => x.nodeName === "BUTTON" && /Enter it a different way/.test(x.textContent))) quick(/Enter it a different way/);
    quick(mode);
  };
  const enterBy = async (mode: RegExp) => {
    quickBy(mode);
    await wait();
  };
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
   * Clear is ended by a person who enters a result and by nothing else. "Save them now" names the result it sends, so it is a press.
   */
  describe("another desk has cleared the match", () => {
    /** The Golf Product Lead's words, copied from the ruling. */
    const TOLD = "Not saved. The result shown here has been taken off the match since. Reload to see it. If the match has been played, enter the result again.";
    const PUT_BACK = "the result the other desk cleared is on the match again, and nobody pressed it";
    const BLANK: HoleResult[] = [n, n, n, n];
    const otherDeskClears = () => void Object.assign(club.held.m1, { holes: BLANK, mark: "", sides: { A: [n, n, n, n], B: [n, n, n, n] } });
    const opensOnTheResult = () => open("hole-results", theMatch("m1", { holes: TWO_AND_ONE, resultOnly: NO_NINES }));
    /** What each save of the result said of who sent it: true where nobody had pressed it. */
    const byItself = () => sent("result").map((a) => a[6]);
    /** `tries`: how many times this desk has sent the old result back, each of them by itself. */
    const staysCleared = (tries = 1) => {
      expect(club.held.m1.holes, PUT_BACK).toEqual(BLANK);
      expect(phone.text().split(TOLD).length - 1, "the person must be told, once, that the result was taken off the match").toBe(1);
      expect(phone.text(), "the screen says Saved beside it").not.toMatch(/\bSaved\b/);
      expect([thereIs(SAVE), namesIt()], "nothing of hers is waiting, and she is asked to send the old result").toEqual([false, false]);
      expect(byItself(), "the old result went as if somebody had pressed it").toEqual(new Array(tries).fill(true));
    };

    // The tap is answered, so nothing is in doubt: this holds the mark the old result goes with, and the exact list it goes in.
    // That the screen drops a tap nobody answered (`takenOff`) is held by the rows whose tap never leaves.
    it("a hole tapped on, answered, and tapped off: the match stays blank, and she is told once", async () => {
      await opensOnTheResult();
      otherDeskClears();
      await press(ben(1));
      expect(club.held.m1.holes, "CONTROL: the club refused a hole over a match this desk had not seen").toEqual(BLANK);
      await press(ben(1));
      staysCleared();
      // The match, who won, by how much, no nines, the two cards it may have started from, the pair on the screen, and that nobody pressed it.
      expect(sent("result"), "the put-back was not handed over in the order the club reads it").toStrictEqual([["m1", "A", "2&1", n, [TWO_AND_ONE, ["B", n, n, n]], ["m1a", "m1b"], true]]);
    });

    it.each(["reaches the club", "never leaves"])("on and off before any answer, and the tap %s: the same", async (tap) => {
      await opensOnTheResult();
      otherDeskClears();
      if (tap === "never leaves") says("nosignal");
      quick(ben(1));
      quick(ben(1));
      await wait();
      staysCleared();
    });

    it("the tap never leaves, and the hole is tapped off with the signal back: the same", async () => {
      await opensOnTheResult();
      otherDeskClears();
      says("nosignal");
      await press(ben(1));
      await press(ben(1));
      staysCleared();
    });

    it.each([true, false])("the tap lands and its answer is lost, then the hole is tapped off (cleared in between: %s)", async (cleared) => {
      await opensOnTheResult();
      says("lost");
      await press(ben(1));
      expect(club.held.m1.holes, "CONTROL: the hole landed").toEqual(["B", n, n, n]);
      if (cleared) otherDeskClears();
      await press(ben(1));
      if (cleared) return staysCleared();
      heldAsResult("m1", TWO_AND_ONE);
      expect(phone.text(), "CONTROL: nobody cleared it, so it is put back and said to be").toMatch(/\bSaved\b/);
      expect(thereIs(SAVE)).toBe(false);
    });

    it("no signal for the tap or for taking it off, then Save them now: the button names the result, so it is a person's press and goes in", async () => {
      await opensOnTheResult();
      otherDeskClears();
      says("nosignal", "nosignal");
      await press(ben(1));
      await press(ben(1));
      expect(club.held.m1.holes, "CONTROL: nothing has left this desk").toEqual(BLANK);
      expect(phone.text(), "CONTROL: the button says what it sends").toContain("Ann Zz v Ben Yy (the final result)");
      await press(SAVE);
      expect(byItself()).toEqual([true, false]);
      heldAsResult("m1", TWO_AND_ONE);
      expect(thereIs(SAVE)).toBe(false);
    });

    it("the put-back never leaves, then Save them now: the same", async () => {
      await opensOnTheResult();
      says("lost", "nosignal");
      await press(ben(1));
      otherDeskClears();
      await press(ben(1));
      expect(club.held.m1.holes, "CONTROL: the put-back has not left").toEqual(BLANK);
      await press(SAVE);
      expect(byItself()).toEqual([true, false]);
      heldAsResult("m1", TWO_AND_ONE);
    });

    // Refused with another event open, the club never judged the result. It does the second time, and it is still nobody's press.
    it("both refused for another reason, then a hole tapped on and off again: the match stays blank, and she is told once", async () => {
      await opensOnTheResult();
      otherDeskClears();
      says("refused", "refused");
      await press(ben(1));
      await press(ben(1));
      expect(phone.text(), "CONTROL: the club has not said that the result was taken off").not.toContain(TOLD);
      expect([thereIs(SAVE), namesIt()]).toEqual([false, false]);
      await press(ben(1));
      await press(ben(1));
      staysCleared(2);
    });

    // A page's saves reach the club in the order they were sent, so the put-back is answered before the press behind it.
    it.each([
      { typed: "2&1", card: TWO_AND_ONE },
      { typed: "1 UP", card: ONE_UP },
    ])("the put-back is still out when she presses Apply result ($typed): her press stands, and nothing says it was taken off", async ({ typed, card }) => {
      await opensOnTheResult();
      otherDeskClears();
      await press(ben(1));
      club.hold = "result";
      await press(ben(1));
      const putBackArrives = club.arrive;
      expect(byItself(), "CONTROL: the put-back is on its way").toEqual([true]);
      await enterBy(/Final result only/);
      await apply(typed);
      const pressArrives = club.arrive;
      expect(byItself(), "her press went as if nobody had pressed it").toEqual([true, false]);
      club.hold = "";
      putBackArrives();
      await wait();
      expect(club.held.m1.holes, PUT_BACK).toEqual(BLANK);
      expect(phone.text().includes("2&1"), "the answer to the old result changed the one she has just entered").toBe(typed === "2&1");
      pressArrives();
      await wait();
      heldAsResult("m1", card);
      expect(phone.text(), "her result is saved, and she is told that it was taken off").not.toContain(TOLD);
      expect(phone.text()).toMatch(/\bSaved\b/);
      expect(thereIs(SAVE)).toBe(false);
      expect(byItself(), "something went again after her press").toEqual([true, false]);
    });

    it("a stroke typed over it and taken off again: the same as a hole", async () => {
      await opensOnTheResult();
      // With no signal for either, the desk cannot tell whether its hole is on the match: so the result is still to go.
      says("nosignal", "nosignal");
      await press(ben(1));
      await press(ben(1));
      expect(byItself(), "CONTROL: it has been tried once").toEqual([true]);
      otherDeskClears();
      await enterBy(/Full scorecard/);
      says("refused");
      await stroke(5);
      await stroke(n);
      expect(club.held.m1.holes, PUT_BACK).toEqual(BLANK);
      expect(byItself(), "the old result went as if somebody had pressed it").toEqual([true, true]);
      expect(phone.text()).toContain(TOLD);
      expect([thereIs(SAVE), namesIt()]).toEqual([false, false]);
    });

    it("told so, she enters the result again: it is a press, and it is saved", async () => {
      await open("match-result", theMatch("m1", { holes: TWO_AND_ONE, resultOnly: NO_NINES }));
      otherDeskClears();
      await enterBy(/Hole-by-hole result/);
      await press(ben(1));
      await press(ben(1));
      staysCleared();
      await enterBy(/Final result only/);
      await apply();
      expect(byItself()).toEqual([true, false]);
      expect(sent("result")[1], "the press was not handed over in the order the club reads it").toStrictEqual(["m1", "A", "2&1", n, [TWO_AND_ONE], ["m1a", "m1b"], false]);
      heldAsResult("m1", TWO_AND_ONE);
      expect(phone.text(), "the result is saved, and the sentence still says it is not").not.toContain(TOLD);
    });

    it("told so, a hole is tapped and has no signal: it waits, and the cleared result does not go with it", async () => {
      await opensOnTheResult();
      otherDeskClears();
      await press(ben(1));
      await press(ben(1));
      staysCleared();
      says("nosignal");
      await press(ann(2));
      expect(thereIs(SAVE), "CONTROL: the hole is waiting").toBe(true);
      await press(SAVE);
      expect(byItself(), "the cleared result went again").toEqual([true]);
      expect([club.held.m1.mark, club.held.m1.holes[0]], PUT_BACK).toEqual(["", n]);
    });
  });

  // A new result typed over a blank match is not one the club held: nothing has been cleared, and it is that person's press.
  it("a new result with no signal, then Save them now: it is saved", async () => {
    await open("match-result", theMatch("m1"));
    says("nosignal");
    await apply();
    await press(SAVE);
    expect(sent("result").map((a) => a[6]), "a result somebody typed was sent as if nobody had").toEqual([false, false]);
    heldAsResult("m1", TWO_AND_ONE);
    expect(phone.text()).toMatch(/\bSaved\b/);
  });

  it("a new result with no signal, and a hole tapped over it and off again with the signal back: it is saved", async () => {
    await open("match-result", theMatch("m1"));
    says("nosignal", "nosignal");
    await apply();
    await enterBy(/Hole-by-hole result/);
    await press(ben(1));
    await press(ben(1));
    expect(sent("result").map((a) => a[6]), "a result somebody typed was sent as if nobody had").toEqual([false, false]);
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

  // The club works the match out again at every save of a side's card, and would put that over the result it has just taken.
  it("taken while a stroke was still waiting: one press sends the stroke, then the result again", async () => {
    phone.kept.set(typedKey("match", "m1:A"), JSON.stringify({ cells: [5, n, n, n], read: [n, n, n, n] }));
    await open("match-result", theMatch("m1"));
    await apply();
    heldAsResult("m1", TWO_AND_ONE);
    expect(sent("strokes"), "CONTROL: the stroke has not gone").toEqual([]);
    await press(SAVE);
    expect(club.held.m1.sides.A).toEqual([5, n, n, n]);
    heldAsResult("m1", TWO_AND_ONE);
    expect(phone.text()).toContain("2&1");
    expect(thereIs(SAVE)).toBe(false);
  });

  it("waiting beside a stroke when the page is opened again, and the stroke refused: the result is not taken off the screen with it", async () => {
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
    heldAsResult("m1", TWO_AND_ONE);
    expect(phone.text()).toContain("2&1");
  });

  it.each(["hole", "stroke"])("a %s the club took in its place, and then taken off: the result does not come back by itself", async (what) => {
    await open(what === "hole" ? "hole-results" : "gross-cards", theMatch("m1", { holes: TWO_AND_ONE, resultOnly: NO_NINES }));
    const putOn = () => (what === "hole" ? press(ben(1)) : stroke(5));
    const takeOff = () => (what === "hole" ? press(ben(1)) : stroke(n));
    await putOn();
    expect(phone.text(), "CONTROL: taken").not.toContain("2&1");
    await takeOff();
    expect(sent("result")).toEqual([]);
    expect(club.held.m1.holes).toEqual([n, n, n, n]);
    expect(phone.text()).not.toContain("2&1");
    expect(thereIs(SAVE)).toBe(false);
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
    expect(phone.text()).toMatch(/\bSaved\b/);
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
    expect(phone.text()).not.toMatch(/\bSaved\b/);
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
      onAPhone({ A: SEVENS, B: FIVES });
      expect(club.held.m1.holes, "CONTROL: the phones' match").toEqual(ALL_BEN);
      await press(SAVE);
      expect(sent("strokes"), "CONTROL: the stroke went again").toHaveLength(2);
      expect(phone.text(), "CONTROL: and was refused").toContain("hole 1 is now 7, you have 5");
      // Pressed for as long as it is there.
      if (thereIs(SAVE)) await press(SAVE);
      expect(club.held.m1).toEqual({ holes: ALL_BEN, mark: "", sides: { A: SEVENS, B: FIVES } });
      expect(says2and1(), "the result is on the screen, or said").toBe(true);
      if (bens === "was") expect(phone.text()).toContain(`${OFF} The match was changed elsewhere since, so the club’s card is shown.`);
      expect(phone.text()).not.toMatch(/\bSaved\b/);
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
      expect(phone.text()).not.toMatch(/\bSaved\b/);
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
      expect(phone.text()).toMatch(/\bSaved\b/);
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
        expect(phone.text()).not.toMatch(/\bSaved\b/);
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
      expect(phone.text()).toContain(`${OFF} Where it was played was changed, so the match was worked again from the two cards. Enter the result again if it still stands.`);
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
      expect(phone.text()).not.toMatch(/\bSaved\b/);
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

    it("scores read out after a stroke typed while the mic was listening: they go after it, not over it", async () => {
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
      expect(club.held.m1.sides.A).toEqual([5, 4, n, n]);
    });
  });
});
