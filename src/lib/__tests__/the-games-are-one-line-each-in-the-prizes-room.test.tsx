import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";

/**
 * IN THE PRIZES & SIDE GAMES ROOM EACH SKINS POT, AND THE SIDE GAMES TOGETHER, ARE ONE LINE (1 Jan 2027): shut as the page opens, but for
 * one somebody asked to join. After that only a press opens or shuts one, and what was typed inside is there when it is opened again.
 * On every other screen the same cards have no line over them. The taps and the heights are `e2e/prizes-room.spec.ts`.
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
import { pressable } from "./pressable";

const NAME: Record<string, string> = { a: "zz Heath", b: "zz Ling", c: "zz Furze" };
const FIELD = Object.entries(NAME).map(([id, name]) => ({ id, name, playing: true }));
const skins = (over: Partial<SkinsView> = {}, askedLast = true, round = "s1") => (
  <SkinsPotClient
    rounds={[]}
    activeStageId={round}
    askedLast={askedLast}
    view={{ buyInCents: 500, stakeNote: "", net: true, scope: "full", roundHoles: 18, entrantIds: ["c"], pendingIds: [], field: FIELD, result: null, inDispute: false, transfers: [], nameById: NAME, holes: [], ...over }}
  />
);
const game = (kind: string, over: Partial<SideGameView> = {}): SideGameView => ({ id: kind, kind, buyInCents: 500, stakeNote: "", entrantIds: [], entryMode: "opt-in", excluded: [], pending: [], ...over });
const contest = (over: Partial<ContestView> = {}): ContestView => ({
  id: "k1", kind: "closest-pin", name: "Nearest the pin", hole: 7, buyInCents: 500, entrantIds: [], winnerIds: [], potCents: 0, state: "open", eventWide: false, pending: [], entryMode: "opt-in", excluded: [], ...over,
});
const games = (sideGames: SideGameView[], contests: ContestView[], askedLast = true) => (
  <ContestsClient roundLabel="Round 1" stageId="s1" contests={contests} sideGames={sideGames} field={FIELD} askedLast={askedLast} />
);
const ling = [{ playerId: "b", name: NAME.b }];

let on: Awaited<ReturnType<typeof pressable>>;
const line = () => on.find("the line", (n) => n.nodeName === "BUTTON" && n.parentNode?.hasAttribute("data-section") === true);
const open = () => line().getAttribute("aria-expanded") === "true";
const draw = async (page: Parameters<typeof pressable>[0]) => void (on = await pressable(page));

beforeEach(() => void vi.stubGlobal("scrollBy", () => {}));
afterEach(() => {
  on?.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the line of a skins pot", () => {
  it.each<[string, Partial<SkinsView>, string]>([
    ["money", { entrantIds: ["a", "b", "c"] }, "Skins, net, All 18$5.00 each, 3 in"],
    ["the front nine, gross", { net: false, scope: "front" }, "Skins, gross, Front 9$5.00 each, 1 in"],
    ["a round of nine holes", { roundHoles: 9 }, "Skins, net$5.00 each, 1 in"],
    ["something that is not money", { buyInCents: 0, stakeNote: "a pint" }, "Skins, net, All 18For a pint, 1 in"],
    ["nothing set yet", { buyInCents: 0, entrantIds: [] }, "Skins, net, All 18No buy-in yet, 0 in"],
    ["two who asked", { pendingIds: ["a", "b"] }, "Skins, net, All 182 asked to join"],
  ])("%s", async (_what, view, says) => {
    await draw(skins(view));
    expect(line().textContent).toBe(says);
    expect(open()).toBe((view.pendingIds ?? []).length > 0);
  });
});

describe("the line of the side games", () => {
  it.each<[string, SideGameView[], ContestView[], string]>([
    ["nothing on, and a game with no stake is not one", [game("birdies", { buyInCents: 0 })], [], "Side gamesNone on"],
    ["a pot for money, one for a pint, and a contest", [game("birdies"), game("low-net", { buyInCents: 0, stakeNote: "a pint" })], [contest()], "Side games3 on"],
    ["one asked into a pot, one into a contest", [game("birdies", { pending: ling })], [contest({ pending: ling })], "Side games2 asked to join"],
    ["a match bet, which nobody asks into", [game("nassau", { pending: ling })], [], "Side games1 on"],
  ])("%s", async (_what, sideGames, contests, says) => {
    await draw(games(sideGames, contests));
    expect(line().textContent).toBe(says);
    expect(open()).toBe(says.includes("asked"));
  });
});

describe("only a press opens or shuts it", () => {
  it("open because two asked: with both in it stays open; pressed shut, somebody new asking does not open it", async () => {
    await draw(skins({ pendingIds: ["a", "b"] }));
    on.show(skins({ entrantIds: ["a", "b", "c"] }));
    expect(line().textContent).toContain("3 in");
    expect(open(), "it shut by itself").toBe(true);
    on.press(line());
    expect(open()).toBe(false);
    on.show(skins({ pendingIds: ["a"] }));
    expect(line().textContent).toContain("1 asked to join");
    expect(open(), "it opened by itself").toBe(false);
  });

  it("another round is another arrival", async () => {
    await draw(skins());
    expect(open()).toBe(false);
    on.show(skins({ pendingIds: ["a"] }, true, "s2"));
    expect(open()).toBe(true);
  });

  it("what was typed is there when it is opened again", async () => {
    await draw(skins());
    const box = () => on.find("the buy-in", (n) => n.nodeName === "INPUT" && n.props.inputMode === "decimal");
    on.press(line());
    on.fire(box(), "onInput", { target: box() });
    on.fire(box(), "onChange", { target: { value: "7.50" } });
    on.press(line());
    on.press(line());
    expect(box().value).toBe("7.50");
  });

  it("it is shut in the page the server sends, so nothing folds away after it is drawn", () => {
    expect(renderToString(skins())).toContain('aria-expanded="false"');
    expect(renderToString(skins({ pendingIds: ["a"] }))).toContain('aria-expanded="true"');
  });
});

it("on the other screens the cards have no line over them", () => {
  for (const page of [skins({ pendingIds: ["a"] }, false), games([game("birdies")], [contest()], false)]) expect(renderToString(page)).not.toContain("data-section");
});
