import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReopenMatchResult } from "@/components/ConfirmMatchResult";
import { ScoreEntryClient, type EntryMatch } from "@/components/ScoreEntryClient";
import { StrokePlayEntry } from "@/components/StrokePlayEntry";
import { TeamEntryClient } from "@/components/TeamEntryClient";
import { NOT_IN_OPEN_EVENT_WORDS, ScoreRefused, SIGNED_OUT_DIGEST, SIGNED_OUT_WORDS } from "@/lib/domain/score-refusal";
import { OTHER_EVENT_DIGEST, OTHER_EVENT_WORDS } from "@/lib/domain/shown-event";
import { act, pressable } from "./pressable";

/**
 * A REFUSED SCORE SAYS THE TRUE REASON, AND NEVER "SAVED" (19 Dec 2026).
 *
 * A scorer had a match open in one tab and opened another tournament in a second. The next hole tapped in the first was stored in
 * neither, and the screen said "Not saved. Check your connection." The club's reason was thrown, and a production build sends the
 * browser only a stand-in for a thrown sentence and the error's digest. So the club here throws exactly that: the stand-in, with the
 * digest the server would have sent. The real screens, pressed as a person presses them.
 */
const throws = vi.hoisted(() => ({ what: null as unknown, calls: 0 }));
const drawn = vi.hoisted(() => ({ now: null as null | { cards: Record<string, (number | null)[]>; onSet: (id: string, hole: number, v: number | null) => void } }));
vi.mock("@/components/HoleByHoleCard", () => ({
  HoleByHoleCard: (props: NonNullable<typeof drawn.now>) => {
    drawn.now = props;
    return null;
  },
}));
vi.mock("@/app/actions/tournament", () => {
  const refuse = async () => {
    throws.calls += 1;
    if (throws.what) throw throws.what;
    return { ok: true };
  };
  return {
    saveMatchHoles: refuse, saveMatchScorecard: refuse, saveScorecard: refuse, saveScorecards: refuse, saveTeamScorecard: refuse, saveTeamScorecards: refuse,
    reopenMatch: refuse, applyMatchResult: refuse, clearMatch: refuse, confirmMatch: refuse, confirmMatches: refuse, disputeMatch: refuse, forfeitMatch: refuse,
    readScorecardPhoto: vi.fn(), approveScorecard: vi.fn(),
  };
});
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => <a>{p.children}</a> }));
vi.mock("@/app/actions/courses", () => ({ setMatchCourse: vi.fn() }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
}));

/** What a production build hands the browser for anything the server threw. */
const blanked = (digest: string) =>
  Object.assign(new Error("An error occurred in the Server Components render. The specific message is omitted in production builds."), { digest });

let phone: Awaited<ReturnType<typeof pressable>>;
const n = null;
const wait = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const press = async (name: string | RegExp) => {
  phone.press(phone.button(name));
  await wait(10);
};
const open = async (e: ReactElement) => {
  phone.show(e);
  await wait(10);
};

beforeEach(async () => {
  vi.useFakeTimers();
  phone = await pressable(<i />);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  Object.assign(throws, { what: null, calls: 0 });
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const four = { pars: [4, 4, 4, 4], strokeIndex: [1, 2, 3, 4], holes: 4 };

describe("the desk's match card, a hole tapped", () => {
  const match: EntryMatch = {
    id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Yy", aHandicap: 0, bHandicap: 0, groupName: "", round: 1, label: "Match 1",
    holes: [n, n, n, n], status: "pending", aStrokes: [n, n, n, n], bStrokes: [n, n, n, n],
  };
  const { holes: _holes, ...card } = four;
  const screen = <ScoreEntryClient {...card} matches={[match]} format="Match Play" isStaff scoreInput="hole-results" />;
  const HOLE = "Hole 3 to Ann Zz";

  it.each([
    ["another tournament open in a second tab", blanked(OTHER_EVENT_DIGEST), OTHER_EVENT_WORDS],
    ["the match deleted or drawn again", blanked(new ScoreRefused(NOT_IN_OPEN_EVENT_WORDS.match).digest), NOT_IN_OPEN_EVENT_WORDS.match],
    ["signed out in a second tab", blanked(SIGNED_OUT_DIGEST), SIGNED_OUT_WORDS],
  ])("%s: said, never as the connection, never Saved, and the hole stays on the screen", async (_why, thrown, words) => {
    await open(screen);
    throws.what = thrown;
    await press(HOLE);
    expect(throws.calls, "CONTROL: the press was sent").toBe(1);
    expect(phone.text()).toContain(words);
    expect(phone.text()).not.toMatch(/connection|signal/i);
    expect(phone.text()).not.toMatch(/\bSaved\b/);
    expect(phone.button(HOLE).getAttribute("aria-pressed")).toBe("true");
  });

  it("a fault is not guessed at: not saved, and no reason is made up", async () => {
    await open(screen);
    throws.what = blanked("2837465918");
    await press(HOLE);
    expect(phone.text()).toContain("Not saved, and the app cannot tell why.");
    expect(phone.text()).not.toMatch(/connection|digest|2837465918|Server Components/i);
  });

  it("no signal is still called no signal", async () => {
    await open(screen);
    throws.what = new TypeError("Failed to fetch");
    await press(HOLE);
    expect(phone.text()).toMatch(/signal/i);
    expect(phone.text()).not.toContain(OTHER_EVENT_WORDS);
  });

  it("CONTROL: the same press taken by the club says Saved, so the test above could have seen it", async () => {
    await open(screen);
    await press(HOLE);
    expect(phone.text()).toMatch(/\bSaved\b/);
  });
});

describe("the other ways staff put a score in", () => {
  it("two sides' cards in one save: the reason once, for both, and both cards keep what was typed", async () => {
    const side = (id: string, who: string) => ({
      teamId: id, teamName: `Side ${who}`, matchId: "m1", playingHandicap: 0, grossTotal: 0, netTotal: 0, played: 0,
      cards: [{ playerId: who, playerName: `${who} Zz`, handicap: 0, strokes: [n, n, n, n], pickedUp: [false, false, false, false] }],
    });
    await open(<TeamEntryClient {...four} stageId="r1" round="Four-Ball" note="" pickUp teams={[side("t1", "Ann"), side("t2", "Bea")] as never} />);
    throws.what = blanked(OTHER_EVENT_DIGEST);
    const keys = Object.keys(drawn.now!.cards);
    for (const key of keys) act(() => drawn.now!.onSet(key, 0, 5));
    await press(/Save scores/);
    expect(throws.calls, "CONTROL: the press was sent").toBeGreaterThan(0);
    expect(phone.text()).toContain(OTHER_EVENT_WORDS);
    expect(phone.text().split(OTHER_EVENT_WORDS).length - 1, "one reason, read once").toBe(1);
    for (const key of keys) expect(drawn.now!.cards[key][0]).toBe(5);
  });

  it("a stroke card on a round that has been locked: the lock is said, and the card goes back to what the record holds", async () => {
    const locked = "Locked because this tournament is completed. Nothing was saved.";
    await open(
      <StrokePlayEntry {...four} yards={[]} stageId="r1" players={[{ id: "ann", name: "Ann Zz", handicap: 0 }] as never} cardsByPlayer={{ ann: [6, n, n, n] }} />,
    );
    throws.what = blanked(new ScoreRefused(locked).digest);
    act(() => drawn.now!.onSet("ann", 1, 4));
    await press(/Save scorecard/);
    expect(phone.text()).toContain(locked);
    expect(drawn.now!.cards.ann).toEqual([6, n, n, n]);
  });

  it("Reopen on a signed-off match: the true reason, or its own plain sentence for a fault", async () => {
    await open(<ReopenMatchResult matchId="m1" result="Ann Zz won 2 & 1" />);
    throws.what = blanked(OTHER_EVENT_DIGEST);
    await press(/Reopen/);
    expect(phone.text()).toContain(OTHER_EVENT_WORDS);
    throws.what = blanked("991");
    await press(/Reopen/);
    expect(phone.text()).toContain("That result could not be reopened.");
  });
});
