import { afterEach, describe, expect, it, vi } from "vitest";

/** What the club answers the next press, and every press the screen sent: the game's id and whether it asks to be in. */
const club = vi.hoisted(() => ({ answer: { ok: true } as { ok: boolean; error?: string }, sent: [] as [string, boolean][] }));
const door = vi.hoisted(() => async (id: string, join: boolean) => {
  club.sent.push([id, join]);
  return club.answer;
});
vi.mock("@/app/actions/expenses", () => {
  const done = async () => ({ ok: true });
  return { addExpense: done, updateExpense: done, removeExpense: done, recordSettlement: done, removeSettlement: done };
});
vi.mock("@/app/actions/contests", () => ({ requestContestEntry: door }));
vi.mock("@/app/actions/side-games", () => ({ requestSideGameEntry: door }));
vi.mock("@/app/actions/skins", () => ({ requestSkinsEntry: async () => ({ ok: true }) }));

import { MoneyClient } from "@/components/MoneyClient";
import type { MoneyView } from "@/lib/services/expenses";
import { act, pressable, type Pressable } from "./pressable";

/**
 * A REFUSED PRESS ON A GAME IS SAID BESIDE THAT GAME (golf ruling, 30 Dec 2026: once a game has started only the organizer changes
 * who is in it, and the player is told so at the press).
 *
 * On a player's Money screen each game has its own line and its own "I'm in". The refusal is an alert inside the line that was
 * pressed and in no other, and a later press that is taken clears it. The real component, pressed (`pressable`); a game's LINE is
 * the largest part of the screen that holds its button and names no other game, however the line is laid out.
 */
const STARTED = "This game has started, so only the organizer can change who is in it. Ask them.";
const contest = (id: string, name: string): MoneyView["contests"][number] => ({
  id, name, kind: "closest-pin", hole: 0, buyInCents: 500, potCents: 3500, entrants: 7, winners: [],
  decided: false, state: "open", yourCents: 0, youIn: false, youConfirmed: false,
});
const pot = (id: string, label: string): MoneyView["sideGames"][number] => ({
  id, label, kind: "birdies", help: "", buyInCents: 500, potCents: 3500, entrants: 7, youIn: false, youConfirmed: false,
});
const GAMES = { c1: "zz pin on the 4th", c2: "zz pin on the 12th", g1: "zz birdie pot", g2: "zz eagle pot" };
type Game = keyof typeof GAMES;
const VIEW: MoneyView = {
  playerId: "p0", netCents: 0, expensesCents: 0, gamesCents: 0, paidInCents: 0, settledCents: 0,
  expenses: [], settlements: [], standing: [], transfers: [], field: [{ id: "p0", name: "Ffion Arkwright-Delacroix" }], rounds: [],
  contests: [contest("c1", GAMES.c1), contest("c2", GAMES.c2)],
  waitingContests: [], gamesWait: false, netSkinsWait: [],
  sideGames: [pot("g1", GAMES.g1), pot("g2", GAMES.g2)],
  gameLines: [], used: true, canAddExpense: true, runsIt: false,
};

let screen: Awaited<ReturnType<typeof pressable>> | null = null;
afterEach(() => {
  screen?.close();
  screen = null;
  club.sent.length = 0;
  club.answer = { ok: true };
});

const settled = () => act(async () => void (await new Promise<void>((r) => setTimeout(r, 0))));
const names = (n: Pressable) => Object.values(GAMES).filter((name) => n.textContent.includes(name));
const elements = (n: Pressable) => n.all().filter((x) => x.nodeType === 1);

/** A game's line, found from its own "I'm in". */
function lineOf(s: NonNullable<typeof screen>, game: Game): { line: Pressable; button: Pressable } {
  const found = elements(s.box)
    .filter((n) => n.nodeName === "BUTTON" && n.textContent === "I'm in")
    .map((button) => {
      let line = button;
      while (line.parentNode && names(line.parentNode).length <= 1) line = line.parentNode;
      return { line, button };
    })
    .filter(({ line }) => names(line)[0] === GAMES[game]);
  expect(found, `STAGING: ${GAMES[game]} has no line of its own with one "I'm in"`).toHaveLength(1);
  return found[0];
}
const alertsIn = (n: Pressable) => elements(n).filter((x) => x.getAttribute("role") === "alert" && x.textContent !== "").map((x) => x.textContent);
/** What each game's line says is refused, and every alert there is anywhere. */
const refusals = (s: NonNullable<typeof screen>) => ({
  ...Object.fromEntries((Object.keys(GAMES) as Game[]).map((g) => [g, alertsIn(lineOf(s, g).line)])),
  anywhere: alertsIn(s.box),
});
const NONE = { c1: [], c2: [], g1: [], g2: [], anywhere: [] };

describe("Money: a refused press on a game is said beside it", () => {
  it.each([
    ["a contest", "c1"],
    ["a side game", "g1"],
  ] as const)("%s: the refusal is an alert in that game's own line, and a later press that is taken clears it", async (_what, game) => {
    const s = await pressable(<MoneyClient view={VIEW} roundWaits={false} />);
    screen = s;
    expect(refusals(s), "STAGING: a refusal before any press").toEqual(NONE);

    club.answer = { ok: false, error: STARTED };
    s.press(lineOf(s, game).button);
    await settled();
    expect(club.sent, "STAGING: the press was not sent").toEqual([[game, true]]);
    expect(refusals(s), "the press was refused, and the line it was pressed on does not say so").toEqual({ ...NONE, [game]: [STARTED], anywhere: [STARTED] });

    club.answer = { ok: true };
    s.press(lineOf(s, game).button);
    await settled();
    expect(club.sent, "STAGING: the second press was not sent").toHaveLength(2);
    expect(refusals(s), "the press was taken, and the old refusal is still there").toEqual(NONE);
  });
});
