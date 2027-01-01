import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FlightCard } from "@/components/FlightBoard";
import { act, pressable, type Pressable } from "./pressable";
import { ALL_WELL, theClubAnswers } from "./the-press-check";

/**
 * THE FLIGHTS ROOM, pressed as the secretary presses it (page 81, 1 Jan 2027). The club is "zz Heath"; its players are invented.
 * What a press may do is counted here from the names on the screen, never from the board's own lists.
 *
 * The server is a stand-in: each action answers what the row tells it to, and the page read again is the flights handed back.
 */
const move = vi.hoisted(() => vi.fn());
const rename = vi.hoisted(() => vi.fn());
const confirm = vi.hoisted(() => vi.fn());
const regen = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => {}, push: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/grouping" }));
vi.mock("@/app/actions/tournament", () => ({ movePlayerToGroup: move, renameGroup: rename, setFlightsConfirmed: confirm, regenGroups: regen }));
vi.mock("@/app/actions/attendance", () => ({ setFlightCaptain: vi.fn() }));
vi.mock("@/app/actions/courses", () => ({ setFlightTee: vi.fn() }));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out

const { FlightBoard } = await import("@/components/FlightBoard");
const { MessagesDock } = await import("@/components/messages-dock");

const NAMES: Record<string, string> = { A: "Ann", B: "Bo", C: "Cy", D: "Di", E: "Ed", F: "Flo" };
/** "ABC" is a flight of those three, in the order the page hands them. */
const flight = (id: string, name: string, ids: string): FlightCard => ({
  id,
  label: `Flight ${name}`,
  name,
  avg: 0,
  players: ids.split("").filter(Boolean).map((l, i) => ({ id: l, name: `zz ${NAMES[l]}`, handicap: i, handicapSource: "manual" })),
});
const two = (a: string, b: string) => [flight("g1", "A", a), flight("g2", "B", b)];

let on: Awaited<ReturnType<typeof pressable>>;
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(1)));
const draw = async (page: Parameters<typeof pressable>[0]) => {
  on = await pressable(page);
  await settle();
};
const again = async (page: Parameters<typeof pressable>[0]) => {
  on.show(page);
  await settle();
};
const press = async (n: Pressable) => {
  on.press(n);
  await settle();
};
const classed = (n: Pressable, name: string) => (n.getAttribute("class") ?? "").split(" ").includes(name);
const block = (label: string) => on.find(label, (n) => classed(n, "t-group") && n.textContent.startsWith(label));
/** The lines of a flight, top to bottom, each as it reads. */
const lines = (label: string) => block(label).all().filter((n) => n.nodeType === 1 && classed(n, "t-person"));
const names = (label: string) => lines(label).map((n) => n.children[0].textContent.replace("zz ", ""));
/** Every "move to" on the screen, top to bottom: the first is the spot a thumb is on. */
const moves = () => on.box.all().filter((n) => n.nodeType === 1 && n.nodeName === "SELECT" && (n.getAttribute("aria-label") ?? "").startsWith("Move "));
const choose = async (select: Pressable, to: string) => {
  on.fire(select, "onChange", { target: { value: to } });
  await settle();
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  theClubAnswers(ALL_WELL);
  for (const action of [move, rename, confirm, regen]) {
    action.mockReset();
    action.mockResolvedValue({ ok: true });
  }
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  on.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a moved player keeps his line until his flight is closed (section 6, item 1)", () => {
  /** The board alone, with a room round it that takes what it hands up. */
  const DOCK = { hand: () => {}, archived: false };
  const board = (cards: FlightCard[]) => (
    <MessagesDock.Provider value={DOCK}>
      <FlightBoard teesDoor={null} cards={cards} locked={false} canEdit confirmed={false} />
    </MessagesDock.Provider>
  );

  it("row 1: the first player is moved and the same spot pressed again: only he moved, and nobody rose under the thumb", async () => {
    await draw(board(two("ABC", "D")));
    expect(moves(), "no move is offered on a shut flight").toHaveLength(0);
    await press(on.button("Change Flight A"));
    expect(names("Flight A")).toEqual(["Ann", "Bo", "Cy"]);
    await choose(moves()[0], "g2");
    expect(move.mock.calls).toEqual([["A", "g2", false]]);
    // The page is read again: the club holds Ann in Flight B.
    await again(board(two("BC", "DA")));
    expect(names("Flight A"), "her line stands where it stood").toEqual(["Ann", "Bo", "Cy"]);
    expect(lines("Flight A")[0].textContent).toContain("In Flight B");
    expect(moves()[0].getAttribute("aria-label")).toBe("Move zz Ann to another flight");
    expect(block("Flight A").textContent, "only the numbers change at once").toContain("2 players");
    expect(block("Flight B").textContent).toContain("2 players");
    expect(names("Flight B"), "she joins that list when Flight A is closed").toEqual(["Di"]);
    // The second tap of a double tap, on the same spot.
    await choose(moves()[0], "g2");
    expect(move.mock.calls.map((c) => c[0]), "Bo was never sent anywhere").toEqual(["A", "A"]);
    await press(on.button("Change Flight A"));
    expect(names("Flight A")).toEqual(["Bo", "Cy"]);
    expect(names("Flight B")).toEqual(["Di", "Ann"]);
  });

  it("row 2: moved, then sent back in the same line", async () => {
    await draw(board(two("ABC", "D")));
    await press(on.button("Change Flight A"));
    await choose(moves()[1], "g2");
    await again(board(two("AC", "DB")));
    expect(lines("Flight A")[1].textContent).toContain("In Flight B");
    expect(moves()[1].props.value, "the box says where he is now").toBe("g2");
    await choose(moves()[1], "g1");
    expect(move.mock.calls).toEqual([["B", "g2", false], ["B", "g1", false]]);
    await again(board(two("ABC", "D")));
    expect(names("Flight A")).toEqual(["Ann", "Bo", "Cy"]);
    expect(lines("Flight A")[1].textContent).not.toContain("In Flight");
    expect(names("Flight B")).toEqual(["Di"]);
  });

  it("CONTROL: today's screen, with no room round it, draws no Change and moves from the shut list as it always did", async () => {
    await draw(<FlightBoard teesDoor={null} cards={two("ABC", "D")} locked={false} canEdit confirmed={false} />);
    expect(on.box.all().filter((n) => n.nodeName === "BUTTON" && n.textContent === "Change")).toHaveLength(0);
    expect(moves()).toHaveLength(4);
    expect(on.button(/Confirm flights$/).textContent).toContain("Confirm flights");
  });
});
