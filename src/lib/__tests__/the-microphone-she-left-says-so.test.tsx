import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScoreEntryClient, type EntryMatch } from "@/components/ScoreEntryClient";
import { StrokePlayEntry } from "@/components/StrokePlayEntry";
import { act, pressable } from "./pressable";

/**
 * A MICROPHONE LEFT BEHIND STOPS, AND SAYS SO WHERE SHE IS NOW (26 Dec 2026). At a desk, the one-hole card and the full card are two
 * views of one card, and each has a microphone. She presses the one beside the hole, and changes the view, or leaves the page, before
 * the words come. Nothing she said goes in, and the view she went to tells her: an empty hole she thinks she filled is found at the
 * end of the round, or not at all.
 *
 * Score entry's two cards with the real one-hole pad. Only the recogniser and the club are stood in for. A player's own card is in
 * `said-for-one-hole-while-the-card-moves`; the full cards' own microphones are `a-spoken-score-goes-to-its-own-hole`.
 */
const heard = vi.hoisted(() => ({ say: null as null | ((words: string) => void), stops: 0 }));
vi.mock("@/lib/dictation", () => ({
  startDictation: (on: { onTranscript: (words: string) => void; onEnd: () => void }) => {
    heard.say = (words) => {
      on.onTranscript(words);
      on.onEnd();
    };
    return { stop: () => void (heard.stops += 1) };
  },
}));
const club = vi.hoisted(() => ({ saved: [] as { side: string; card: (number | null)[] }[] }));
vi.mock("@/app/actions/tournament", () => ({
  saveMatchScorecard: async (_id: string, side: string, card: (number | null)[]) => {
    club.saved.push({ side, card: [...card] });
    return { ok: true };
  },
  saveScorecard: vi.fn(), saveScorecards: vi.fn(), saveMatchHoles: vi.fn(), applyMatchResult: vi.fn(), clearMatch: vi.fn(), confirmMatch: vi.fn(),
  confirmMatches: vi.fn(), disputeMatch: vi.fn(), forfeitMatch: vi.fn(), reopenMatch: vi.fn(), readScorecardPhoto: vi.fn(), approveScorecard: vi.fn(),
}));
vi.mock("@/app/actions/courses", () => ({ setMatchCourse: vi.fn() }));
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => <a>{p.children}</a> }));
vi.mock("@/components/ScorecardTable", () => ({ ScorecardTable: () => null, ScoreCell: () => null }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
}));

const n = null;
const four = { pars: [4, 4, 4, 4], strokeIndex: [1, 2, 3, 4] };
const blank = [n, n, n, n];
const pair: EntryMatch = {
  id: "m1", aId: "ann", bId: "ben", aName: "Ann Zz", bName: "Ben Zz", aHandicap: 0, bHandicap: 0, groupName: "", round: 1, label: "Match 1",
  holes: blank, status: "pending", aStrokes: blank, bStrokes: blank,
};
/** Ann is on the staff and plays, so the pad has a microphone at the desk. */
const MATCH = {
  name: "Score entry's strokes in a match",
  screen: <ScoreEntryClient {...four} matches={[pair]} format="Match Play" isStaff scoreInput="gross-cards" meId="ann" />,
  words: "four five",
  full: /^Dictate Ann/,
};
const STROKES = {
  name: "Score entry's stroke card",
  screen: <StrokePlayEntry {...four} holes={4} yards={[]} stageId="s1" players={[{ id: "ann", name: "Ann Zz", handicap: 0 }] as never} cardsByPlayer={{ ann: blank }} meId="ann" />,
  words: "four",
  full: /Voice entry/,
};
type Desk = typeof MATCH;
const DESKS: { on: string; d: Desk }[] = [MATCH, STROKES].map((d) => ({ on: d.name, d }));

let phone: Awaited<ReturnType<typeof pressable>>;
const wait = async (ms: number) => {
  for (let t = 0; t < ms; t += 100) await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
};
const words = () => phone.text().replace(/\s+/g, " ");
const press = async (name: RegExp) => {
  phone.press(phone.find(String(name), (x) => x.nodeName === "BUTTON" && (name.test(x.getAttribute("title") ?? "") || name.test(x.getAttribute("aria-label") ?? x.textContent))));
  await wait(100);
};
const listen = async (name: RegExp) => {
  heard.say = null;
  await press(name);
  expect(heard.say, "CONTROL: the microphone is on").not.toBeNull();
};
const say = async (sentence: string) => {
  act(() => heard.say!(sentence));
  await wait(3_000);
};
const FULL = /^\s*Full card$/;
const HOLES = /^\s*Hole by hole$/;
const PAD = /^Say (?:your score|the scores) for hole 1$/;
const SCREEN_CHANGED = "The screen changed, so the microphone stopped. Nothing you said was put in.";

beforeEach(async () => {
  vi.useFakeTimers();
  heard.say = null;
  heard.stops = 0;
  club.saved = [];
  phone = await pressable(<i />);
  // A laptop: the full card is drawn first.
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("she changes the view while the microphone beside the hole listens", () => {
  it.each(DESKS)("$on: it stops, nothing said goes in, and the full card says so", async ({ d }) => {
    phone.show(d.screen);
    await press(HOLES);
    await listen(PAD);
    await press(FULL);
    expect(heard.stops, "the browser goes on listening").toBeGreaterThan(0);
    expect(words()).toContain(SCREEN_CHANGED);
    await say(d.words);
    expect(club.saved).toEqual([]);
    await press(HOLES);
    expect(words(), "no score is on the hole").not.toContain("Heard “");
    expect(words(), "still said, for nothing has been put in since").toContain(SCREEN_CHANGED);
  });

  it.each(DESKS)("CONTROL $on: she stays, and it goes in with nothing said of a screen", async ({ d }) => {
    phone.show(d.screen);
    await press(HOLES);
    await listen(PAD);
    await say(d.words);
    expect(words()).toContain(`Heard “${d.words}” — Ann`);
    expect(words()).not.toContain(SCREEN_CHANGED);
  });

  it("CONTROL Score entry's strokes in a match: what she stayed to say is sent for both", async () => {
    phone.show(MATCH.screen);
    await press(HOLES);
    await listen(PAD);
    await say("four five");
    expect(club.saved).toEqual([{ side: "A", card: [4, n, n, n] }, { side: "B", card: [5, n, n, n] }]);
  });

  it.each(DESKS)("$on: the line goes with the next score, for then it has been read", async ({ d }) => {
    phone.show(d.screen);
    await press(HOLES);
    await listen(PAD);
    await press(FULL);
    await press(HOLES);
    expect(words(), "CONTROL: it is there").toContain(SCREEN_CHANGED);
    await listen(PAD);
    await say(d.words);
    expect(words()).toContain(`Heard “${d.words}” — Ann`);
    expect(words()).not.toContain(SCREEN_CHANGED);
  });
});

describe("she leaves the page while a full card's microphone listens", () => {
  it.each(DESKS)("$on: it stops, and nothing said is saved", async ({ d }) => {
    phone.show(d.screen);
    await listen(d.full);
    phone.show(<i />);
    expect(heard.stops, "the browser goes on listening").toBeGreaterThan(0);
    await say("five six");
    expect(club.saved).toEqual([]);
  });
});
