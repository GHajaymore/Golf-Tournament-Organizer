import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScoreEntryClient, type EntryMatch } from "@/components/ScoreEntryClient";
import { typedKey } from "@/lib/domain/kept-typing";
import { marginToHoles } from "@/lib/domain/match";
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
const club = vi.hoisted(() => ({
  next: [] as string[],
  calls: [] as { name: string; args: unknown[] }[],
  held: {} as Record<string, { holes: ("A" | "B" | "H" | null)[]; mark: string; sides: Record<string, (number | null)[]> }>,
}));
const drawn = vi.hoisted(() => ({ now: null as null | { onSet: (id: string, hole: number, v: number | null) => void } }));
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
  const { writeWhatChanged } = await import("@/lib/domain/card-write");
  const match = await import("@/lib/domain/match");
  const marks = await import("@/lib/domain/result-only");
  /** One save at the club: what it wrote is the club's even where the answer never comes back. */
  const at = async (name: string, args: unknown[], write: () => unknown): Promise<unknown> => {
    club.calls.push({ name, args });
    const how = club.next.shift() ?? "ok";
    if (how === "refused") throw Object.assign(new Error("An error occurred in the Server Components render."), { digest: OTHER_EVENT_DIGEST });
    if (how === "nosignal") throw new TypeError("Failed to fetch");
    const said = write();
    if (how === "lost") throw new TypeError("Failed to fetch");
    return said;
  };
  const unused = async () => ({ ok: true });
  return {
    saveMatchHoles: (id: string, sent: HoleResult[], from: HoleResult[][]) =>
      at("holes", [id, sent, from], () => {
        const m = club.held[id];
        if (overwritesUnseenFromAll(from.map(cardRevision), cardRevision(m.holes), cardRevision(sent))) return { ok: false, error: MATCH_CHANGED_ELSEWHERE };
        m.holes = sent;
        return { ok: true };
      }),
    applyMatchResult: (id: string, winner: "A" | "B" | "H", margin: string, nines: ResultOnly | null, from: HoleResult[][]) =>
      at("result", [id, winner, margin, nines, from], () => {
        const m = club.held[id];
        const card = match.marginToHoles(winner, margin, m.holes.length);
        const writing = { holes: card, resultOnly: marks.resultOnlyColumn(card, nines ?? marks.NO_NINES) };
        const over = resultOver({ row: { holes: JSON.stringify(m.holes), resultOnly: m.mark }, total: m.holes.length, writing, startedFrom: from });
        if (over === "already") return { ok: true };
        if (over !== "write") return refusedOver(over);
        Object.assign(m, { holes: card, mark: writing.resultOnly });
        return { ok: true };
      }),
    saveMatchScorecard: (id: string, slot: string, sent: (number | null)[], read: (number | null)[]) =>
      at("strokes", [id, slot, sent], () => {
        const m = club.held[id];
        const wrote = writeWhatChanged<number | null>({ read, sent, stored: m.sides[slot] });
        if (!wrote.ok) return { ok: false, error: "This card was changed elsewhere.", theirs: m.sides[slot] };
        m.sides[slot] = wrote.card;
        m.holes = match.deriveNetHoles(m.sides.A, m.sides.B, 0, 0, [1, 2, 3, 4]);
        return { ok: true };
      }),
    clearMatch: (id: string) =>
      at("clear", [id], () => {
        Object.assign(club.held[id], { holes: [null, null, null, null], mark: "" });
        return { ok: true };
      }),
    confirmMatch: unused, confirmMatches: unused, disputeMatch: unused, forfeitMatch: unused, reopenMatch: unused,
  };
});
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => <a>{p.children}</a> }));
vi.mock("@/app/actions/courses", () => ({ setMatchCourse: async () => ({ ok: true }) }));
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
let phone: Awaited<ReturnType<typeof pressable>>;
const wait = (ms = 10) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const says = (...how: How[]) => club.next.push(...how);
const press = async (name: string | RegExp) => {
  phone.press(phone.button(name));
  await wait();
};
/** A press with its answer still out, so the next one is made before it comes. */
const quick = (name: string) => phone.press(phone.button(name));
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
  phone.show(<ScoreEntryClient pars={[4, 4, 4, 4]} strokeIndex={[1, 2, 3, 4]} matches={matches} format="Match Play" isStaff scoreInput={kept} />);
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

beforeEach(async () => {
  vi.useFakeTimers();
  Object.assign(club, { next: [], calls: [], held: {} });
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
  const apply = async (typed = "2&1") => {
    phone.fire(margin(), "onChange", { target: { value: typed } });
    await press(/Apply result/);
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
  const enterBy = async (mode: RegExp) => {
    if (phone.box.all().some((x) => x.nodeName === "BUTTON" && /Enter it a different way/.test(x.textContent))) await press(/Enter it a different way/);
    await press(mode);
  };
  const stroke = async (v: number | null) => {
    act(() => drawn.now!.onSet("A", 0, v));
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

  it("a stroke over one that landed with its answer lost, and another refused: the result is gone at the club, and off the screen", async () => {
    await open("gross-cards", theMatch("m1", { holes: TWO_AND_ONE, resultOnly: NO_NINES }));
    expect(phone.text(), "CONTROL").toContain("2&1");
    says("lost");
    await stroke(5);
    await stroke(6);
    expect(club.held.m1, "CONTROL: the club kept the first, and worked the match out from it").toMatchObject({ holes: [n, n, n, n], sides: { A: [5, n, n, n] } });
    expect(phone.text()).not.toContain("2&1");
    expect(thereIs(SAVE)).toBe(false);
  });
});
