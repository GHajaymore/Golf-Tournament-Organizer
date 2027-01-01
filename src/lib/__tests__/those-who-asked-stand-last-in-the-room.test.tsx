import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * IN THE PRIZES & SIDE GAMES ROOM THOSE WHO ASKED TO JOIN STAND LAST IN THEIR CARD (1 Jan 2027), so a new one joining them moves nothing
 * under a finger; and what a tick adds above them (the names who are in, the pot's money) is scrolled past. The list itself is held by
 * `those-ticked-in-keep-their-place.test.tsx`, and the taps by `e2e/prizes-two-taps.spec.ts`. The real cards, in each of the three.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/prizes" }));
vi.mock("@/app/actions/bet-name", () => ({ renameBet: vi.fn() }));
vi.mock("@/app/actions/contests", () => ({ confirmContestEntry: vi.fn(), addContest: vi.fn(), setContestEntrants: vi.fn(), setContestWinners: vi.fn(), removeContest: vi.fn(), setContestSponsor: vi.fn() }));
vi.mock("@/app/actions/money-setup", () => ({ setPotEntryMode: vi.fn(), setPotExcluded: vi.fn() }));
vi.mock("@/app/actions/side-games", () => ({ confirmSideGameEntry: vi.fn(), saveSideGame: vi.fn(), setSideGameEntrants: vi.fn(), removeSideGame: vi.fn() }));
vi.mock("@/app/actions/skins", () => ({ confirmSkinsEntry: vi.fn(), saveSkinsPot: vi.fn(), setSkinsEntrants: vi.fn(), removeSkinsPot: vi.fn() }));

const { ContestsClient } = await import("@/components/ContestsClient");
const { SkinsPotClient } = await import("@/components/SkinsPotClient");
import type { ContestView, SideGameView } from "@/components/ContestsClient";
import type { SkinsView } from "@/components/SkinsPotClient";
import { pressable, type Pressable } from "./pressable";
import { ALL_WELL, theClubAnswers } from "./the-press-check";

const NAME: Record<string, string> = { a: "zz Heath", b: "zz Ling", c: "zz Furze" };
const FIELD = Object.entries(NAME).map(([id, name]) => ({ id, name, playing: true }));
const people = (ids: string) => ids.split("").map((playerId) => ({ playerId, name: NAME[playerId] }));
/** Who asked, and who is in, each as letters. */
type Card = (asked: string, inPot: string, askedLast?: boolean) => Parameters<typeof pressable>[0];

const games = (over: { contests?: ContestView[]; sideGames?: SideGameView[]; askedLast?: boolean }) => (
  <ContestsClient roundLabel="Round 1" stageId="s1" headToHead={false} contests={[]} sideGames={[]} field={FIELD} {...over} />
);
const CARDS: [what: string, Card][] = [
  ["a skins pot", (asked, inPot, askedLast) => {
    const view: SkinsView = {
      buyInCents: 500, stakeNote: "", net: true, scope: "full", roundHoles: 18, entrantIds: inPot.split(""), pendingIds: asked.split(""), field: FIELD,
      result: null, inDispute: false, transfers: [], nameById: NAME, holes: [],
    };
    return <SkinsPotClient rounds={[{ stageId: "s1", label: "Round 1" }]} activeStageId="s1" view={view} askedLast={askedLast} />;
  }],
  ["a contest", (asked, inPot, askedLast) => games({ askedLast, contests: [{
    id: "k1", kind: "closest-pin", name: "Nearest the pin", hole: 7, buyInCents: 500, entrantIds: inPot.split(""), winnerIds: [], potCents: 0,
    state: "open", eventWide: false, pending: people(asked), entryMode: "opt-in", excluded: [],
  }] })],
  ["a pot the cards settle", (asked, inPot, askedLast) => games({ askedLast, sideGames: [{
    id: "g1", kind: "birdies", buyInCents: 500, stakeNote: "", entrantIds: inPot.split(""), entryMode: "opt-in", excluded: [], pending: people(asked),
  }] })],
];

let on: Awaited<ReturnType<typeof pressable>>;
/** The list of those who asked, found by its heading. */
const block = () => on.find("the heading of those who asked", (n) => n.nodeName === "SPAN" && /^Asked to join/.test(n.textContent)).parentNode!;

beforeEach(() => theClubAnswers(ALL_WELL));
afterEach(() => {
  on.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe.each(CARDS)("%s", (_what, card) => {
  it("in the room they stand last in their card, and on the other screens where they always stood", async () => {
    on = await pressable(card("ab", "c", true));
    const held = block().parentNode!;
    expect(held.children, "the list shares its place with something").toEqual([block()]);
    expect(held.parentNode!.children.at(-1), "something stands under those who asked").toBe(held);
    const last = on.box.all().indexOf(block());
    on.show(card("ab", "c"));
    expect(on.box.all().indexOf(block())).toBeLessThan(last);
  });

  it("what grew above the list as a name went in is scrolled past, and a page that changed nothing in it is left alone", async () => {
    on = await pressable(card("ab", "", true));
    const scrolled = vi.fn();
    vi.stubGlobal("scrollBy", scrolled);
    let top = 300;
    vi.spyOn(Object.getPrototypeOf(on.box) as Pressable, "getBoundingClientRect").mockImplementation(() => ({ top: (top += 20) }));
    on.show(card("abc", "", true));
    expect(scrolled).not.toHaveBeenCalled();
    on.show(card("bc", "a", true));
    expect(scrolled.mock.calls).toEqual([[0, 20]]);
  });
});
