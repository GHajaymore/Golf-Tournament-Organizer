import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrokePlayEntry } from "@/components/StrokePlayEntry";
import { TeamEntryClient } from "@/components/TeamEntryClient";
import { cardConflictWords, clearedByTheClubWords } from "@/lib/domain/card-write";
import { act, pressable } from "./pressable";
import { readSource } from "./source";

/**
 * THE DESK SAVES A CARD THE CLUB HAS CLEARED SINCE (golf ruling, 25 Dec 2026: "the same sentence reaches the desk").
 *
 * One desk clears the round while another still has it open, with scores typed for zz-Bea. The door answers with the player's own
 * sentence ("The club cleared your card for this round."), and Score entry showed it to the secretary under her name: it is not the
 * secretary's card, and nobody there played those holes. RULED, whole, below. A player who opens Score entry for their own card still
 * reads the player's sentence, and a hole changed at the other desk is said as it always was.
 *
 * The real screens, through both ways a card is sent: one at a time (Save), and all together (a casual round, which saves itself).
 */
type Answer = { ok: false; error: string; clearedByTheClub?: true; disputed: number[] };
type Pad = { onSet: (id: string, hole: number, v: number | null) => void };
const drawn = vi.hoisted(() => ({ now: null as null | Pad }));
const club = vi.hoisted(() => ({ says: null as null | Answer, holds: [] as (number | null)[], sends: 0 }));
vi.mock("@/components/HoleByHoleCard", () => ({
  HoleByHoleCard: (props: Pad) => {
    drawn.now = props;
    return null;
  },
}));
vi.mock("@/app/actions/tournament", () => {
  const side = () => {
    club.sends += 1;
    return { ...club.says!, theirs: club.holds };
  };
  const stroke = () => {
    club.sends += 1;
    const { error, ...rest } = club.says!;
    return { ...rest, conflict: { strokes: club.holds, pickUps: club.holds.map((v) => (v === null ? null : false)), revision: "zz", words: error } };
  };
  return {
    saveScorecard: async () => stroke(),
    saveScorecards: async (_round: string, cards: { playerId: string }[]) =>
      cards.map(({ playerId }) => {
        const { conflict, ...rest } = stroke();
        return { ...rest, playerId, error: conflict.words, theirs: conflict.strokes, pickUps: conflict.pickUps };
      }),
    saveTeamScorecard: async () => side(),
    saveTeamScorecards: async (cards: unknown[]) => cards.map(side),
    readScorecardPhoto: vi.fn(),
    approveScorecard: vi.fn(),
  };
});
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => <a>{p.children}</a> }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
}));

const n = null;
const TWO = "The card was cleared for this round after this page read it. The scores entered here for holes 1 and 2 are not on it. Keep them only if they belong to the round being played now.";
const ONE = "The card was cleared for this round after this page read it. The score entered here for hole 1 is not on it. Keep it only if it belongs to the round being played now.";
/** What the door says of holes the club cleared, by number, over a card that is blank now. */
const cleared = (...holes: number[]): Answer => ({ ok: false, error: clearedByTheClubWords(holes.map((hole) => ({ index: hole - 1, mine: 5 + hole, now: n }))), clearedByTheClub: true, disputed: holes });

let phone: Awaited<ReturnType<typeof pressable>>;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const four = { pars: [4, 4, 4, 4], strokeIndex: [1, 2, 3, 4], holes: 4 };
type Screen = { what: string; key: string; save: RegExp; draw: (o: { isStaff: boolean; casual: boolean }) => ReactElement };
const SCREENS: Screen[] = [
  {
    what: "a stroke card",
    key: "bea",
    save: /Save scorecard/,
    draw: ({ isStaff, casual }) => (
      <StrokePlayEntry {...four} casual={casual} isStaff={isStaff} yards={[]} stageId="r1" players={[{ id: "bea", name: "zz-Bea", handicap: 0 }] as never} cardsByPlayer={{ bea: [n, n, n, n] }} />
    ),
  },
  {
    what: "a side's card",
    key: "ta::bea",
    save: /Save scores/,
    draw: ({ isStaff, casual }) => (
      <TeamEntryClient {...four} casual={casual} isStaff={isStaff} stageId="r1" round="Four-Ball" note=""
        teams={[{ teamId: "ta", teamName: "zz-Reds", matchId: "", opponentName: "", playingHandicap: 0, grossTotal: 0, netTotal: 0, played: 0, cards: [{ playerId: "bea", playerName: "zz-Bea", handicap: 0, strokes: [n, n, n, n] }] }] as never}
      />
    ),
  },
];

beforeEach(async () => {
  vi.useFakeTimers();
  phone = await pressable(<i />);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  Object.assign(club, { says: null, holds: [n, n, n, n], sends: 0 });
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe.each(SCREENS)("$what the club cleared after this page read it", ({ key, save, draw }) => {
  /** The page open, a 6 and a 7 typed for zz-Bea, and saved. */
  const saves = async (o: { isStaff: boolean; casual?: boolean }, says: Answer, holds = club.holds) => {
    Object.assign(club, { says, holds });
    phone.show(draw({ isStaff: o.isStaff, casual: !!o.casual }));
    await wait(10);
    act(() => drawn.now!.onSet(key, 0, 6));
    act(() => drawn.now!.onSet(key, 1, 7));
    await wait(10);
    if (!o.casual) phone.press(phone.button(save));
    await wait(2_000);
    expect(club.sends, "CONTROL: the card went to the club").toBeGreaterThan(0);
  };

  it("staff read whose fault it is and what to keep, with the name before it, and never \"your card\"", async () => {
    await saves({ isStaff: true }, cleared(1, 2));
    expect(phone.text()).toContain(`zz-Bea: ${TWO}`);
    expect(phone.text()).not.toMatch(/your card|Your scores|Enter them again/);
  });

  it("one hole: said as one", async () => {
    await saves({ isStaff: true }, cleared(1));
    expect(phone.text()).toContain(`zz-Bea: ${ONE}`);
    expect(phone.text()).not.toMatch(/your card|Your 6/);
  });

  it("sent with every other card of the screen: the same sentence", async () => {
    await saves({ isStaff: true, casual: true }, cleared(1, 2));
    expect(phone.text()).toContain(TWO);
    expect(phone.text()).not.toMatch(/your card|Your scores/);
  });

  it("CONTROL: a player on Score entry, at their own card, still reads the player's sentence, sent either way", async () => {
    for (const casual of [false, true]) {
      phone.show(<i />);
      await saves({ isStaff: false, casual }, cleared(1, 2));
      expect(phone.text()).toContain("The club cleared your card for this round. Your scores on holes 1 and 2 are not on it.");
      expect(phone.text()).not.toContain("after this page read it");
    }
  });

  it("CONTROL: a hole changed at the other desk keeps its words", async () => {
    const words = cardConflictWords([{ index: 0, read: null, theirs: 4, mine: 6 }]);
    await saves({ isStaff: true }, { ok: false, error: words, disputed: [1] }, [4, n, n, n]);
    expect(phone.text()).toContain(words);
    expect(phone.text()).not.toContain("cleared for this round");
  });
});

describe("who the screen says it is for", () => {
  it("the page hands both screens whether staff are at them", () => {
    const tag = (src: string, name: string): string => src.split(new RegExp(`<${name}\\s`))[1]?.split("/>")[0] ?? "";
    expect(tag(readSource("src", "components", "EntryModes.tsx"), "StrokePlayEntry")).toMatch(/\bisStaff=\{isStaff\}/);
    expect(tag(readSource("src", "app", "(app)", "entry", "page.tsx"), "TeamEntryClient")).toMatch(/\bisStaff=\{isStaff\}/);
  });
});
