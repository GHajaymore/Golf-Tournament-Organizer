import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReopenMatchResult } from "@/components/ConfirmMatchResult";
import { ScoreEntryClient, type EntryMatch } from "@/components/ScoreEntryClient";
import { StrokePlayEntry } from "@/components/StrokePlayEntry";
import { TeamEntryClient } from "@/components/TeamEntryClient";
import { MatchKeeper } from "@/components/MatchKeeper";
import { doing, NOT_IN_OPEN_EVENT_WORDS, ScoreRefused, SIGNED_OUT_DIGEST, SIGNED_OUT_WORDS } from "@/lib/domain/score-refusal";
import { OTHER_EVENT_DIGEST, OTHER_EVENT_WORDS } from "@/lib/domain/shown-event";
import type { HoleResult } from "@/lib/domain/types";
import { act, pressable } from "./pressable";

/**
 * A REFUSED SCORE SAYS THE TRUE REASON, AND NEVER "SAVED" (19 Dec 2026).
 *
 * A scorer had a match open in one tab and opened another tournament in a second. The next hole tapped in the first was stored in
 * neither, and the screen said "Not saved. Check your connection." The club's reason was thrown, and a production build sends the
 * browser only a stand-in for a thrown sentence and the error's digest. So the club here throws exactly that: the stand-in, with the
 * digest the server would have sent. The real screens, pressed as a person presses them.
 *
 * AND WHAT IT SAYS TO DO IS RIGHT. A tapped match hole is a switch, still pressed after a refusal: told to "press it again", a scorer took
 * the hole off, the card went in without it and the screen said Saved. So the words are followed here, and the card the club got is read.
 */
const throws = vi.hoisted(() => ({ what: null as unknown, calls: 0, sent: [] as unknown[][], answer: null as null | { ok: boolean; error: string } }));
const drawn = vi.hoisted(() => ({ now: null as null | { cards: Record<string, (number | null)[]>; onSet: (id: string, hole: number, v: number | null) => void } }));
vi.mock("@/components/HoleByHoleCard", () => ({
  HoleByHoleCard: (props: NonNullable<typeof drawn.now>) => {
    drawn.now = props;
    return null;
  },
}));
vi.mock("@/app/actions/tournament", () => {
  const refuse = async (...args: unknown[]) => {
    throws.calls += 1;
    throws.sent.push(args);
    if (throws.what) throw throws.what;
    return throws.answer ?? { ok: true };
  };
  return {
    saveMatchHoles: refuse, saveMatchScorecard: refuse, saveScorecard: refuse, saveScorecards: refuse, saveTeamScorecard: refuse, saveTeamScorecards: refuse,
    reopenMatch: refuse, applyMatchResult: refuse, clearMatch: refuse, confirmMatch: refuse, confirmMatches: refuse, disputeMatch: refuse, forfeitMatch: refuse,
    readScorecardPhoto: vi.fn(), approveScorecard: vi.fn(),
  };
});
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => <a>{p.children}</a> }));
vi.mock("@/app/actions/courses", () => ({
  setMatchCourse: async () => {
    throws.calls += 1;
    if (throws.what) throw throws.what;
    return { ok: true };
  },
}));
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
  Object.assign(throws, { what: null, calls: 0, sent: [], answer: null });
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
    expect(phone.text()).toContain(doing(words, "press Save them now"));
    expect(phone.text(), "the hole is still pressed: a second press takes it off").not.toMatch(/press it again/i);
    expect(phone.text()).not.toMatch(/connection|signal/i);
    expect(phone.text()).not.toMatch(/\bSaved\b/);
    expect(phone.button(HOLE).getAttribute("aria-pressed")).toBe("true");
  });

  it("what it says to do, done: the button it names sends the hole, and the hole is still won", async () => {
    await open(screen);
    throws.what = blanked(OTHER_EVENT_DIGEST);
    await press(HOLE);
    expect(phone.text()).toContain("then come back here and press Save them now.");
    throws.what = null; // the event opened again in the other tab
    await press("Save them now");
    expect(throws.sent.map((a) => a[1])).toEqual([[n, n, "A", n], [n, n, "A", n]]);
    expect(phone.button(HOLE).getAttribute("aria-pressed")).toBe("true");
    expect(phone.text()).toMatch(/\bSaved\b/);
    expect(phone.text()).not.toContain("Not saved yet");
  });

  it("CONTROL: the hole pressed again instead goes to the club as blank, and the screen says Saved", async () => {
    await open(screen);
    throws.what = blanked(OTHER_EVENT_DIGEST);
    await press(HOLE);
    throws.what = null;
    await press(HOLE);
    expect(throws.sent.at(-1)?.[1]).toEqual([n, n, n, n]);
    expect(phone.text()).toMatch(/\bSaved\b/);
  });

  it("a refusal answered in words, not thrown, names the button too", async () => {
    await open(screen);
    throws.answer = { ok: false, error: OTHER_EVENT_WORDS };
    await press(HOLE);
    expect(phone.text()).toContain("then come back here and press Save them now.");
    expect(phone.text()).not.toMatch(/press it again/i);
  });

  it("a fault is not guessed at: not saved, and no reason is made up", async () => {
    await open(screen);
    throws.what = blanked("2837465918");
    await press(HOLE);
    expect(phone.text()).toContain("Not saved, and the app cannot tell why. Press Save them now.");
    expect(phone.text()).not.toMatch(/connection|digest|2837465918|Server Components/i);
  });

  it("no signal is still called no signal", async () => {
    await open(screen);
    throws.what = new TypeError("Failed to fetch");
    await press(HOLE);
    expect(phone.text()).toContain("not saved, because there is no signal. Press Save them now when the signal is back.");
    expect(phone.text()).not.toMatch(/another event/i);
  });

  it("CONTROL: the same press taken by the club says Saved, so the test above could have seen it", async () => {
    await open(screen);
    await press(HOLE);
    expect(phone.text()).toMatch(/\bSaved\b/);
  });
});

describe("where a match was played, changed on Score entry", () => {
  const nine: EntryMatch = {
    id: "m9", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Yy", aHandicap: 0, bHandicap: 0, groupName: "", round: 1, label: "Match 1",
    holes: Array(9).fill(n), status: "pending", aStrokes: Array(9).fill(n), bStrokes: Array(9).fill(n),
  };
  const list = () => phone.find("the list of nines", (x) => x.nodeName === "SELECT" && /which nine/.test(x.textContent));
  const choose = async () => {
    await open(<ScoreEntryClient pars={Array(9).fill(4)} strokeIndex={[1, 2, 3, 4, 5, 6, 7, 8, 9]} matches={[nine]} format="Match Play" isStaff scoreInput="hole-results" />);
    phone.fire(list(), "onChange", { target: { value: "back" } });
    await wait(10);
    expect(throws.calls, "CONTROL: the choice was sent").toBe(1);
  };

  it.each([
    ["no signal", new TypeError("Failed to fetch"), "This shows what it was before. Choose it again when the signal is back."],
    ["another tournament open in a second tab", blanked(OTHER_EVENT_DIGEST), "then come back here and choose it again."],
    ["a fault", blanked("2837465918"), "Not saved, and the app cannot tell why. Choose it again."],
  ])("%s: the list goes back to what the club holds, and the words say so and never that the choice is still there", async (_why, thrown, words) => {
    throws.what = thrown;
    await choose();
    expect(list().props.value, "the choice the club refused is still shown").toBe("");
    expect(phone.text()).toContain(words);
    expect(phone.text()).not.toMatch(/still on this screen|press it again/i);
  });

  it("CONTROL: taken by the club, the choice stays and nothing is said to have gone back", async () => {
    await choose();
    expect(list().props.value).toBe("back");
    expect(phone.text()).not.toMatch(/choose it again/i);
  });
});

describe("a match kept on a player's own phone", () => {
  const club = { refuses: "", holes: [] as HoleResult[][] };
  const keep = async (_id: string, holes: HoleResult[]) => {
    if (club.refuses) return { ok: false, error: club.refuses };
    club.holes.push(holes);
    return { ok: true, holes };
  };
  const mine = (
    <MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null}
      match={{ id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Yy", aPlayers: [], bPlayers: [], aTeam: "", bTeam: "", aHandicap: 0, bHandicap: 0, holes: [n, n, n, n] }}
      holes={4} pars={[4, 4, 4, 4]} stageId="s1" saveHoles={keep} saveResult={async () => ({ ok: true })}
    />
  );

  it("refused: the words name Try saving again, the button is there, and pressing it sends the hole as it was tapped", async () => {
    Object.assign(club, { refuses: OTHER_EVENT_WORDS, holes: [] });
    await open(mine);
    await press("Hole 1 to Ann Zz");
    await wait(1_000);
    expect(phone.text()).toContain("then come back here and press Try saving again.");
    expect(phone.text()).not.toMatch(/press it again/i);
    club.refuses = "";
    await press("Try saving again");
    await wait(1_000);
    expect(club.holes).toEqual([["A", n, n, n]]);
    expect(phone.text()).not.toMatch(/not sent/i);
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

  it("Reopen on Score entry, a fault: the same sentence, not that something was not saved", async () => {
    const won: EntryMatch = {
      id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Yy", aHandicap: 0, bHandicap: 0, groupName: "", round: 1, label: "Match 1",
      holes: ["A", "A", "A", n], status: "confirmed", aStrokes: [n, n, n, n], bStrokes: [n, n, n, n],
    };
    await open(<ScoreEntryClient pars={four.pars} strokeIndex={four.strokeIndex} matches={[won]} format="Match Play" isStaff isAdmin scoreInput="hole-results" />);
    throws.what = blanked("991");
    await press(/Reopen/);
    expect(throws.calls, "CONTROL: the press was sent").toBe(1);
    expect(phone.text()).toContain("That result could not be reopened.");
    expect(phone.text()).not.toContain("cannot tell why");
  });
});
