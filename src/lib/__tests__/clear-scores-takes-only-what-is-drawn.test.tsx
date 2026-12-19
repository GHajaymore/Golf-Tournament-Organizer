import { cloneElement, type ComponentType, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@/components/ClearScores";
import { EntryModes } from "@/components/EntryModes";
import { TeamClearScores } from "@/components/TeamClearScores";
import { TeamEntryClient } from "@/components/TeamEntryClient";
import { writeWhatChanged } from "@/lib/domain/card-write";
import { act, pressable } from "./pressable";

/**
 * CLEAR SCORES TAKES ONLY WHAT IS DRAWN BESIDE IT (19 Dec 2026, review finding B1).
 *
 * The page hands the Clear panel a mark for each score, and the cards their scores. A redraw of an open page (a refused clear, or the
 * organizer's own save) brought the panel new marks, while each card kept the scores it was opened with. So the next Clear named, and
 * took, a score entered on another phone that nobody at this screen had seen.
 *
 * The real screens, each with its own cards beside its own panel, over a club that holds the scores and takes none it was not named.
 * `redrawn` is what Next does after a save or a refusal: the same screen, handed what the club holds now. `opened` is a page load.
 */
type Cell = string | number | null;
const club = vi.hoisted(() => ({
  held: {} as Record<string, (string | number | null)[]>,
  /** One mark a score, as the page would make them: here the score itself, so a mark cannot stand for another. */
  marks: () => Object.entries(club.held).filter(([, card]) => card.some((c) => c !== null)).map(([id, card]) => `${id} ${JSON.stringify(card)}`),
  /** Whose card each of the club's rows is, on a round of players' cards. */
  rowOf: { ann: "one", ben: "two" } as Record<string, string>,
  clears: 0,
  went: [] as string[],
}));
const pad = vi.hoisted(() => ({ now: null as null | { cards: Record<string, (number | null)[]>; onSet: (id: string, hole: number, v: number | null) => void } }));

/** A card kept as the club keeps one: only the holes changed here, and none of them where the club's has changed since it was read. */
function keep(row: string, sent: (number | null)[], read: (number | null)[]) {
  const stored = club.held[row] as (number | null)[];
  const write = writeWhatChanged<number | null>({ read, sent, stored });
  if (write.ok) club.held[row] = write.card;
  return { ok: write.ok, card: write.ok ? write.card : stored };
}

vi.mock("@/app/actions/tournament", () => ({
  clearRoundScores: async (_round: string, _who: string[], shown: string[]) => {
    club.clears += 1;
    if (club.marks().some((mark) => !shown.includes(mark))) return { ok: false, cleared: 0, changed: true, error: "zz: the club holds a score this press did not name." };
    const cleared = club.marks().length;
    club.held = Object.fromEntries(Object.entries(club.held).map(([id, card]) => [id, card.map(() => null)]));
    return { ok: true, cleared };
  },
  saveMatchHoles: async (id: string, holes: Cell[]) => ((club.held[id] = holes), { ok: true }),
  saveScorecard: async (_round: string, id: string, sent: (number | null)[], _revision: undefined, read: (number | null)[]) => {
    const { ok, card } = keep(club.rowOf[id], sent, read);
    const pickUps = card.map((c) => (c === null ? null : false));
    return ok ? { ok, stored: card, storedPickUps: pickUps } : { ok, conflict: { strokes: card, pickUps, revision: "", words: "zz: changed elsewhere." } };
  },
  saveTeamScorecard: async (team: string, _who: string, _match: string, sent: (number | null)[], _picks: undefined, read: (number | null)[]) => {
    const { ok, card } = keep(team, sent, read);
    return ok ? { ok, stored: card } : { ok, error: "zz: changed elsewhere.", theirs: card };
  },
  saveScorecards: vi.fn(), saveTeamScorecards: vi.fn(), saveMatchScorecard: vi.fn(), applyMatchResult: vi.fn(), clearMatch: vi.fn(), confirmMatch: vi.fn(),
  confirmMatches: vi.fn(), disputeMatch: vi.fn(), forfeitMatch: vi.fn(), reopenMatch: vi.fn(), readScorecardPhoto: vi.fn(), approveScorecard: vi.fn(),
  openCorrection: vi.fn(), endCorrection: vi.fn(),
}));
vi.mock("@/app/actions/courses", () => ({ setMatchCourse: vi.fn() }));
vi.mock("@/components/HoleByHoleCard", () => ({
  HoleByHoleCard: (props: NonNullable<typeof pad.now>) => {
    pad.now = props;
    return null;
  },
}));
// Nothing here is about these, and each wants a page of its own.
vi.mock("@/components/RoundVenue", () => ({ RoundVenue: () => null }));
vi.mock("@/components/RoundApproval", () => ({ RoundApproval: () => null }));
vi.mock("@/components/VoiceAsk", () => ({ VoiceAsk: () => null }));
vi.mock("@/components/KnockoutTies", () => ({ KnockoutTies: () => null }));
vi.mock("@/components/CardPhotoReader", () => ({ CardPhotoReader: () => null }));
vi.mock("@/components/CoursePicker", () => ({ CoursePicker: () => null }));
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => <a>{p.children}</a> }));
// The panel comes in its own file, on a press: here as there, once its file has come.
vi.mock("next/dynamic", async () => {
  const { lazy, Suspense } = await import("react");
  return {
    default: (load: () => Promise<ComponentType<Record<string, unknown>>>) => {
      const Part = lazy(async () => ({ default: await load() }));
      return (props: Record<string, unknown>) => (
        <Suspense fallback={null}>
          <Part {...props} />
        </Suspense>
      );
    },
  };
});
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
}));

const n = null;
const ROUND = "r1";
const pars = [4, 4, 4, 4];
const strokeIndex = [1, 2, 3, 4];
let phone: Awaited<ReturnType<typeof pressable>>;
const settled = () => act(async () => void (await new Promise((done) => setTimeout(done, 20))));
const press = async (name: RegExp) => {
  phone.press(phone.button(name));
  await settled();
};
const offered = (name: RegExp) => phone.box.all().some((b) => b.nodeName === "BUTTON" && name.test(b.textContent));

const numbers = (id: string) => club.held[id] as (number | null)[];
const entryModes = (format: string) => {
  const people = ["ann", "ben", "cal", "dot"].map((id) => ({ id, name: `Zz ${id}`, handicap: 0 }));
  const match = (id: string, a: string, b: string) => ({
    id, aId: a, bId: b, aName: `Zz ${a}`, bName: `Zz ${b}`, aHandicap: 0, bHandicap: 0, groupName: "", round: 1, label: id,
    holes: club.held[id], status: "pending", aStrokes: [n, n, n, n], bStrokes: [n, n, n, n],
  });
  const matches = format === "Match Play";
  const round = {
    stageId: ROUND, label: "Round 1", format, drawsPairings: matches, netMode: false, scoreInput: matches ? "hole-results" : "", scoringBasis: "gross",
    courseId: "", teeId: "", teesDoor: null, venue: null, card: { pars, yards: [], strokeIndex },
    matches: matches ? [match("one", "ann", "ben"), match("two", "cal", "dot")] : [],
    stroke: {
      holes: 4, stageId: ROUND, cardsByPlayer: matches ? {} : Object.fromEntries(Object.entries(club.rowOf).map(([id, row]) => [id, numbers(row)])), cardStatus: {}, shotsByPlayer: {},
      teeGroups: matches ? [] : [{ name: "Zz group", time: "", playerIds: ["ann", "ben"] }],
    },
  };
  return <EntryModes rounds={[round] as never} activeIndex={0} players={people as never} isStaff isAdmin playedAtOnlyOpen={false} scoresShown={{ [ROUND]: club.marks() }} />;
};

/**
 * Score entry's three screens with a Clear scores. `one` and `two` are two matches, two players or two sides, and `one` is in front of
 * the organizer. `sees`: their screen shows `one`'s first hole scored. `scores`: they score `one`'s second hole, and it is saved.
 */
const SCREENS: Record<string, { page: () => ReactElement; late: Cell; sees: () => boolean; types?: (hole: number, v: number) => void; scores: () => Promise<void> }> = {
  "match by match": {
    page: () => entryModes("Match Play"),
    late: "A",
    sees: () => phone.button("Hole 1 to Zz ann").getAttribute("aria-pressed") === "true",
    scores: () => press(/^Hole 2 to Zz ben$/),
  },
  "each player's card": {
    page: () => entryModes("Stroke Play"),
    late: 6,
    sees: () => pad.now!.cards.ann?.[0] === 6,
    types: (hole, v) => act(() => pad.now!.onSet("ann", hole - 1, v)),
    scores: async () => {
      act(() => pad.now!.onSet("ann", 1, 5));
      await press(/Save scorecard/);
    },
  },
  "each side's card": {
    page: () => {
      const side = (teamId: string, teamName: string) => ({ teamId, teamName, matchId: "", playingHandicap: 0, grossTotal: 0, netTotal: 0, played: 0, cards: [{ playerId: "", playerName: "", handicap: 0, strokes: numbers(teamId) }] });
      return (
        <div>
          <TeamClearScores stageId={ROUND} roundLabel="Round 1" players={[{ id: "ann", name: "Zz ann" }]} scoresShown={club.marks()} locked={false}
            sideCards={2} playerCards={0} playoffs={0} committeeDecisions={0} payments={0} sides={[]} matches={[]} />
          <TeamEntryClient stageId={ROUND} round="Scramble" note="" holes={4} pars={pars} strokeIndex={strokeIndex} teams={[side("one", "Zz Oaks"), side("two", "Zz Elms")]} />
        </div>
      );
    },
    late: 6,
    sees: () => pad.now!.cards["one::"]?.[0] === 6,
    types: (hole, v) => act(() => pad.now!.onSet("one::", hole - 1, v)),
    scores: async () => {
      act(() => pad.now!.onSet("one::", 1, 5));
      await press(/Save scores/);
    },
  },
};

beforeEach(async () => {
  phone = await pressable(<i />);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal("location", { href: "https://zz.example.invalid/entry?m=one#top", assign: (to: string) => void club.went.push(to) });
  Object.assign(club, { held: { one: [n, n, n, n], two: [n, n, n, n] }, clears: 0, went: [] });
  pad.now = null;
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
});

describe.each(Object.entries(SCREENS))("%s", (_name, { page, late, sees, types, scores }) => {
  const opened = async () => {
    phone.show(<i />);
    phone.show(page());
    await settled();
  };
  const redrawn = async () => {
    phone.show(page());
    await settled();
  };
  const elsewhere = (id: "one" | "two") => void (club.held[id] = [late, n, n, n]);
  /** The whole round, with every press it takes. */
  const clear = async () => {
    const before = club.clears;
    if (offered(/Clear scores$/)) await press(/Clear scores$/);
    for (let i = 0; i < 50 && !phone.text().includes("Clear scores — Round 1"); i++) await settled();
    await press(/Clear the whole round/);
    await press(/Yes — clear every score in Round 1/);
    expect(club.clears, "the press never reached the club").toBe(before + 1);
  };

  it("CONTROL: what was on the screen when it opened is cleared", async () => {
    elsewhere("one");
    await opened();
    expect(sees()).toBe(true);
    await clear();
    expect(club.marks()).toEqual([]);
  });

  it("refused over a score entered elsewhere, and pressed again: the score stays until this screen has shown it", async () => {
    await opened();
    elsewhere("one");
    await clear();
    expect(club.held.one, "the first press").toEqual([late, n, n, n]);
    await redrawn();
    const shown = sees();
    await clear();
    expect(shown || club.held.one[0] === late, "a score never on this screen was cleared").toBe(true);
  });

  it("a hole saved here, and the page redrawn by that save: a score entered elsewhere is not cleared unseen", async () => {
    await opened();
    await scores();
    expect(club.held.one[1], "CONTROL: the hole was saved").not.toBeNull();
    elsewhere("two");
    await redrawn();
    await clear();
    expect(club.held.two, "a score never on this screen was cleared").toEqual([late, n, n, n]);
  });

  it("the way out of a refusal: the page opened again at this round shows the score, and then it can be cleared", async () => {
    await opened();
    elsewhere("one");
    await clear();
    expect(sees(), "CONTROL: not on the screen yet").toBe(false);
    await press(/Open this page again/);
    expect(club.went).toEqual([`https://zz.example.invalid/entry?m=one&round=${ROUND}`]);
    await opened();
    expect(sees()).toBe(true);
    await clear();
    expect(club.marks()).toEqual([]);
  });

  // The match screen shows the club's hole instead (`leaveChangedSince`).
  it.runIf(types)("typed here and never saved, over a hole the club has changed since: the page opened again says the club's score", async () => {
    await opened();
    types!(1, 5);
    await settled();
    elsewhere("one");
    await opened();
    expect(sees(), "CONTROL: the hole typed here is kept on the card").toBe(false);
    expect(phone.text(), "Clear would take a score this screen never said").toContain("hole 1: 6");
    // Saved: the club's score is not written over, and the person is asked.
    await scores();
    expect(club.held.one, "written over a score nobody here was asked about").toEqual([late, n, n, n]);
    // Their answer: the club holds the card as typed, and nothing is under it any more.
    await press(/^Keep mine$/);
    expect(club.held.one).toEqual([5, 5, n, n]);
    expect(phone.text(), "still said once the club has the card").not.toContain("hole 1: 6");
  });
});

it("Clear scores left open, and the knockout chosen in the list of rounds: the panel goes with its button, for no card is drawn there", async () => {
  club.held.one = [6, n, n, n];
  const screen = entryModes("Stroke Play") as ReactElement<{ rounds: object[] }>;
  phone.show(cloneElement(screen, { rounds: [...screen.props.rounds, { ...screen.props.rounds[0], stageId: "r2", label: "Round 2", bracket: true }] }));
  await settled();
  await press(/Clear scores$/);
  for (let i = 0; i < 50 && !phone.text().includes("Clear scores — Round 1"); i++) await settled();
  expect(phone.text(), "CONTROL: the panel is open").toContain("Clear scores — Round 1");
  phone.fire(phone.find("the list of rounds", (b) => b.nodeName === "SELECT"), "onChange", { target: { value: "1" } });
  await settled();
  expect(phone.text(), "CONTROL: the knockout is on the screen").toContain("Round 2 is the knockout");
  expect(phone.text(), "a clear of scores this screen does not show").not.toContain("Clear scores");
});
