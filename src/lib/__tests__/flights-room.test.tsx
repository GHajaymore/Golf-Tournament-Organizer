import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FlightCard } from "@/components/FlightBoard";
import { NEW_ACT_MS } from "@/components/room/useJustChanged";
import type { Player } from "@/lib/domain/types";
import { act, pressable, type Pressable } from "./pressable";
import { ALL_WELL, phoneHasNoSignal, theClubAnswers } from "./the-press-check";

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
const captain = vi.hoisted(() => vi.fn());
const tee = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => {}, push: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/grouping" }));
vi.mock("@/app/actions/tournament", () => ({ movePlayerToGroup: move, renameGroup: rename, setFlightsConfirmed: confirm, regenGroups: regen }));
vi.mock("@/app/actions/attendance", () => ({ setFlightCaptain: captain }));
vi.mock("@/app/actions/courses", () => ({ setFlightTee: tee }));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out

const { FlightBoard } = await import("@/components/FlightBoard");
const { MessagesDock } = await import("@/components/messages-dock");
const { GroupingControls } = await import("@/components/GroupingControls");
const { FlightsRoom } = await import("@/components/players/FlightsRoom");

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
  // A door drawn by `next/link` reads it.
  vi.stubGlobal("self", globalThis);
  theClubAnswers(ALL_WELL);
  for (const action of [move, rename, confirm, regen, captain, tee]) {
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

describe("the room: one card, two parts and one Dock", () => {
  const FIELD = Object.entries(NAMES).map(([id, name], i) => ({ id, name: `zz ${name}`, handicap: i * 3, seed: i + 1 })) as Player[];
  const NEXT = { line: { lead: "Next:", says: "zz publish the event." }, press: { label: "zz Go to Home", href: "/dashboard" } };
  const TEES = [{ id: "t-white", name: "White" }, { id: "t-red", name: "Red" }];
  type Over = { rule?: "manual" | "divisions" | "random"; confirmed?: boolean; locked?: boolean; pairs?: boolean; next?: typeof NEXT | null; board?: Partial<Parameters<typeof FlightBoard>[0]>; field?: Player[] };
  const room = (cards: FlightCard[], { rule = "manual", confirmed = false, locked = false, pairs = true, next = NEXT, board = {}, field = FIELD }: Over = {}) => (
    <FlightsRoom
      state={null}
      notices={[]}
      next={next}
      lock={null}
      rule={<GroupingControls players={field} currentRule={rule} currentMode="auto" currentValue={0} locked={locked || confirmed} drawsPairings={pairs} flights={cards.length} />}
      board={<FlightBoard teesDoor={null} cards={cards} locked={locked} canEdit={rule === "manual"} confirmed={confirmed} {...board} />}
    />
  );
  const dock = () => on.find("the Dock", (n) => n.hasAttribute("data-dock"));
  const foot = (label: string) => {
    const hits = dock().all().filter((n) => n.nodeName === "BUTTON" && n.textContent.trim() === label);
    if (hits.length !== 1) throw new Error(`${hits.length} of "${label}" in the foot: ${dock().textContent}`);
    return hits[0];
  };
  /** A tap as it falls, whether or not the press takes one yet. */
  const tap = async (n: Pressable) => {
    on.fire(n, "onClick");
    await settle();
  };
  /** Long enough for the Dock to take a press that has just become another act. */
  const rested = () => act(async () => void (await vi.advanceTimersByTimeAsync(NEW_ACT_MS + 50)));
  const changes = () => on.box.all().filter((n) => n.nodeName === "BUTTON" && n.textContent === "Change").map((n) => n.getAttribute("aria-label"));
  const HOW = "Change How flights are made";
  const editor = () => on.find("the open line's editor", (n) => classed(n, "r-editor"));
  const pick = (value: string) => on.fire(on.find(`the rule ${value}`, (n) => n.nodeName === "INPUT" && n.props.type === "radio" && n.props.value === value), "onChange");
  const picked = () => on.find("the rule chosen", (n) => n.nodeName === "INPUT" && n.props.type === "radio" && n.props.checked === true && typeof n.props.value === "string" && n.props.value !== "").props.value;
  const nameBox = () => on.find("the name box", (n) => n.nodeName === "INPUT" && n.getAttribute("aria-label") === "Rename Flight A");

  it("with nothing of its own waiting, the Dock holds the event's next press; a draw made by hand waits to be confirmed", async () => {
    await draw(room(two("ABC", "DEF"), { rule: "divisions" }));
    expect(dock().textContent).toContain("zz publish the event.");
    expect(dock().textContent).toContain("zz Go to Home");
    await again(room(two("ABC", "DEF")));
    expect(dock().textContent).toContain("Confirm when every player is where you want them.");
    await rested();
    await tap(foot("Confirm flights"));
    expect(confirm.mock.calls).toEqual([[true]]);
  });

  it("no flights: a round robin is told flights come first and makes them in one press; any other event keeps its next press, with Generate beside it", async () => {
    await draw(room([], { rule: "divisions" }));
    expect(dock().textContent).toContain("Players meet inside their flight, so flights come first.");
    // The page has only just been drawn: the Dock's press became the room's own a moment ago.
    await rested();
    await tap(foot("Generate flights"));
    expect(regen.mock.calls).toEqual([["divisions", "auto", 8, false, 0]]);
    on.close();
    regen.mockClear();
    await draw(room([], { rule: "divisions", pairs: false }));
    expect(dock().textContent).toContain("Flights are optional here.");
    expect(dock().textContent).toContain("zz Go to Home");
    await tap(foot("Generate flights"));
    expect(regen).toHaveBeenCalledTimes(1);
    expect(on.text()).toContain("Flights made.");
  });

  it("nobody entered: the Dock says so and leads to Entries, and no Change is offered", async () => {
    await draw(room([], { rule: "divisions", field: [] }));
    expect(dock().textContent).toMatch(/nobody is entered yet/);
    expect(changes()).toEqual([]);
    expect(regen).not.toHaveBeenCalled();
  });

  it("row 3: Generate with 6 matches drawn, and a double tap: the question is up and the 6 are still there", async () => {
    regen.mockResolvedValueOnce({ ok: false, needsConfirm: true, drawnMatches: 6, says: "zz 6 matches already drawn are removed." });
    await draw(room(two("ABC", "DEF"), { rule: "divisions" }));
    await press(on.button(HOW));
    // The line's own Save, which she has just opened, is taken at once.
    await tap(foot("Generate flights"));
    expect(regen.mock.calls).toEqual([["divisions", "auto", 8, false, 0]]);
    expect(dock().textContent).toContain("zz 6 matches already drawn are removed.");
    // The second tap falls where the question's press now stands, and removes nothing.
    await tap(foot("Remove 6 matches and make them again"));
    expect(regen).toHaveBeenCalledTimes(1);
    expect(foot("Keep the flights").textContent).toBe("Keep the flights");
    await rested();
    await tap(foot("Remove 6 matches and make them again"));
    expect(regen.mock.calls[1]).toEqual(["divisions", "auto", 8, true, 6]);
    expect(on.text()).toContain("Flights made.");
  });

  it("row 4: a draw sorted by hand is asked about before it is dealt again, and Keep the flights sends nothing", async () => {
    await draw(room(two("ABC", "DEF")));
    await press(on.button(HOW));
    await tap(foot("Generate flights"));
    expect(regen).not.toHaveBeenCalled();
    expect(dock().textContent).toContain("Players you moved go back to the order they entered.");
    await tap(foot("Make the flights again"));
    expect(regen, "the second tap of a double tap").not.toHaveBeenCalled();
    await press(foot("Keep the flights"));
    expect(regen).not.toHaveBeenCalled();
    await rested();
    await tap(foot("Generate flights"));
    await rested();
    await tap(foot("Make the flights again"));
    expect(regen.mock.calls).toEqual([["manual", "auto", 8, false, 0]]);
  });

  it("row 4, the server's own question after the room's: it is another act, so two taps on Make the flights again remove no match", async () => {
    regen.mockResolvedValueOnce({ ok: false, needsConfirm: true, drawnMatches: 2, says: "zz 2 matches already drawn are removed." });
    await draw(room(two("ABC", "DEF")));
    await press(on.button(HOW));
    await tap(foot("Generate flights"));
    await rested();
    // The first tap answers the room's question, and the club asks its own: the second falls where that one's press now stands.
    await tap(foot("Make the flights again"));
    expect(regen.mock.calls).toEqual([["manual", "auto", 8, false, 0]]);
    expect(dock().textContent).toContain("zz 2 matches already drawn are removed.");
    await tap(foot("Remove 2 matches and make them again"));
    expect(regen, "the second tap of a double tap removed the matches").toHaveBeenCalledTimes(1);
    await rested();
    await tap(foot("Remove 2 matches and make them again"));
    expect(regen.mock.calls[1]).toEqual(["manual", "auto", 8, true, 2]);
  });

  it("no Confirm while a flight is open: the foot says Press Done first, and Confirm is taken once the flight is shut", async () => {
    await draw(room(two("ABC", "DEF")));
    await rested();
    expect(dock().textContent, "CONTROL: with every flight shut it asks to be confirmed").toContain("Confirm when every player is where you want them.");
    await press(on.button("Change Flight A"));
    expect(dock().textContent).toContain("Press Done first.");
    expect(dock().textContent).not.toContain("Confirm when every player");
    await tap(foot("Confirm flights"));
    await rested();
    await tap(foot("Confirm flights"));
    expect(confirm, "confirmed over an open flight").not.toHaveBeenCalled();
    expect(moves(), "the flight stays open").toHaveLength(3);
    // Done.
    await press(on.button("Change Flight A"));
    expect(dock().textContent).not.toContain("Press Done first.");
    await tap(foot("Confirm flights"));
    expect(confirm.mock.calls).toEqual([[true]]);
  });

  it("row 5: Random names nobody before the press, and says so; another rule still shows who goes where", async () => {
    await draw(room(two("ABC", "DEF"), { rule: "divisions" }));
    await press(on.button(HOW));
    expect(editor().textContent, "CONTROL: divisions names its players").toContain("zz Ann");
    pick("random");
    expect(editor().textContent).toContain("Names are dealt when you press.");
    expect(editor().textContent).not.toContain("zz ");
    expect(editor().textContent, "only how many go in each").toMatch(/[0-9] players/);
  });

  it("row 6: a confirmed draw has no Change and no move; Edit flights brings them back", async () => {
    await draw(room(two("ABC", "DEF"), { confirmed: true }));
    expect(changes()).toEqual([]);
    expect(moves()).toHaveLength(0);
    expect(dock().textContent, "the Dock is the event's").toContain("zz Go to Home");
    await press(on.button("Edit flights"));
    expect(confirm.mock.calls).toEqual([[false]]);
    await again(room(two("ABC", "DEF")));
    expect(changes()).toEqual([HOW, "Change Flight A", "Change Flight B"]);
    await press(on.button("Change Flight A"));
    expect(moves()).toHaveLength(3);
  });

  it("row 7: a flight is renamed by Save name and by Enter; a blank name is refused in the foot and the box is kept", async () => {
    await draw(room(two("ABC", "DEF")));
    await press(on.button("Change Flight A"));
    on.fire(nameBox(), "onChange", { target: { value: "zz Low" } });
    on.fire(nameBox(), "onBlur");
    await press(on.button("Save name"));
    on.fire(nameBox(), "onChange", { target: { value: "zz Lowest" } });
    on.fire(nameBox(), "onKeyDown", { key: "Enter" });
    await settle();
    expect(rename.mock.calls).toEqual([["g1", "zz Low"], ["g1", "zz Lowest"]]);
    rename.mockResolvedValueOnce({ ok: false, error: "zz A flight needs a name." });
    on.fire(nameBox(), "onChange", { target: { value: "" } });
    await press(on.button("Save name"));
    expect(dock().textContent).toContain("zz A flight needs a name.");
    expect(nameBox().props.value).toBe("");
  });

  it("row 8: no signal on a move, and a lost answer: said in the foot, the flight stays open and nobody is shown as moved", async () => {
    await draw(room(two("ABC", "DEF")));
    await press(on.button("Change Flight A"));
    phoneHasNoSignal();
    move.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await choose(moves()[0], "g2");
    expect(dock().textContent).toMatch(/Not moved, because there is no signal/);
    expect(names("Flight A")).toEqual(["Ann", "Bo", "Cy"]);
    expect(moves()).toHaveLength(3);
    Object.assign(globalThis.navigator, { onLine: true });
    move.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await choose(moves()[0], "g2");
    await settle();
    expect(dock().textContent).toContain("We cannot tell whether the player moved. Open the page again to see.");
  });

  it("row 8: no signal on Generate: said in the foot, the line stays open and the choice stays", async () => {
    await draw(room(two("ABC", "DEF"), { rule: "divisions" }));
    await press(on.button(HOW));
    pick("random");
    phoneHasNoSignal();
    regen.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await tap(foot("Generate flights"));
    expect(dock().textContent).toMatch(/Flights not made, because there is no signal/);
    expect(picked()).toBe("random");
    expect(foot("Generate flights").textContent).toBe("Generate flights");
  });

  it("row 9: tees by flight under divisions: the organizer changes them behind Change, and an assistant reads them in the heading", async () => {
    const tees = { byFlightTees: true, tees: TEES, defaultTeeName: "White (round’s)" };
    const cards = [{ ...flight("g1", "A", "ABC"), teeId: "t-red" }, flight("g2", "B", "DEF")];
    await draw(room(cards, { rule: "divisions", board: { ...tees, canSetTees: true } }));
    expect(block("Flight A").textContent).toContain("3 players, average 0, Red");
    expect(block("Flight B").textContent).toContain("White (round’s)");
    expect(changes()).toEqual([HOW, "Change Flight A", "Change Flight B"]);
    await press(on.button("Change Flight A"));
    expect(on.find("the tees of Flight A", (n) => n.nodeName === "SELECT" && n.getAttribute("aria-label") === "Tees for Flight A").props.value).toBe("t-red");
    expect(moves(), "a drawn flight is not moved by hand").toHaveLength(0);
    on.close();
    await draw(room(cards, { rule: "divisions", board: { ...tees, canSetTees: false } }));
    expect(block("Flight A").textContent).toContain("Red");
    expect(changes(), "she is offered nothing she cannot change").toEqual([HOW]);
  });

  it("tees by flight are pressed behind Change: the set is sent with the one the box showed, and a refusal is said in the foot", async () => {
    const tees = { byFlightTees: true, tees: TEES, defaultTeeName: "White (round’s)", canSetTees: true };
    const cards = [{ ...flight("g1", "A", "ABC"), teeId: "t-red" }, flight("g2", "B", "DEF")];
    const teesOfA = () => on.find("the tees of Flight A", (n) => n.nodeName === "SELECT" && n.getAttribute("aria-label") === "Tees for Flight A");
    await draw(room(cards, { rule: "divisions", board: tees }));
    await press(on.button("Change Flight A"));
    await choose(teesOfA(), "t-white");
    expect(tee.mock.calls).toEqual([["g1", "t-white", { saw: { teeId: "t-red" } }]]);
    tee.mockResolvedValueOnce({ ok: false, error: "zz Those tees are not rated." });
    await choose(teesOfA(), "");
    expect(tee.mock.calls[1].slice(0, 2), "the round's own tees are sent as none").toEqual(["g1", null]);
    expect(dock().textContent).toContain("zz Those tees are not rated.");
  });

  it("tees the rounds rule has shut: no Change is offered for them alone; behind a Change that moves players the box is shut with the reason", async () => {
    const DOOR = "zz A round has been played from these tees.";
    const tees = { byFlightTees: true, tees: TEES, defaultTeeName: "White (round’s)", canSetTees: true, teesDoor: DOOR };
    const cards = [{ ...flight("g1", "A", "ABC"), teeId: "t-red" }, flight("g2", "B", "DEF")];
    await draw(room(cards, { rule: "divisions", board: tees }));
    expect(changes(), "a Change with nothing behind it that can be changed").toEqual([HOW]);
    expect(block("Flight A").textContent, "the heading still reads them").toContain("Red");
    on.close();
    await draw(room(cards, { board: tees }));
    await press(on.button("Change Flight A"));
    expect(on.find("the tees of Flight A", (n) => n.nodeName === "SELECT" && n.getAttribute("aria-label") === "Tees for Flight A").props.disabled).toBe(true);
    expect(block("Flight A").textContent).toContain(DOOR);
    expect(tee).not.toHaveBeenCalled();
  });

  it("a live league still names its captains: behind Change, from the flight's own players, and a refusal is said in the foot", async () => {
    const pickerOf = (role: string) => on.find(`Flight A's ${role}`, (n) => n.nodeName === "SELECT" && n.parentNode?.nodeName === "LABEL" && n.parentNode.textContent.startsWith(role));
    await draw(room(two("ABC", "DEF"), { locked: true, board: { leadership: true } }));
    expect(changes()).toEqual(["Change Flight A", "Change Flight B"]);
    expect(on.box.all().filter((n) => n.nodeName === "LABEL" && n.textContent.startsWith("Captain")), "no picker on a shut flight").toHaveLength(0);
    await press(on.button("Change Flight A"));
    expect(moves(), "nobody is moved once it is live").toHaveLength(0);
    expect(pickerOf("Captain").children.map((o) => o.textContent), "only the flight's own").toEqual(["—", "zz Ann", "zz Bo", "zz Cy"]);
    await choose(pickerOf("Captain"), "B");
    await choose(pickerOf("Vice"), "");
    expect(captain.mock.calls).toEqual([["g1", "B", "captain"], ["g1", null, "vice"]]);
    captain.mockResolvedValueOnce({ ok: false, error: "zz That player is not in this flight." });
    await choose(pickerOf("Captain"), "C");
    expect(dock().textContent).toContain("zz That player is not in this flight.");
  });

  it("row 10: live or finished, nothing is offered to change; a lapsed club's event has no Dock at all", async () => {
    await draw(room(two("ABC", "DEF"), { locked: true }));
    expect(changes()).toEqual([]);
    expect(moves()).toHaveLength(0);
    expect(dock().textContent).toContain("zz Go to Home");
    expect(names("Flight A")).toEqual(["Ann", "Bo", "Cy"]);
    on.close();
    await draw(room(two("ABC", "DEF"), { locked: true, next: null }));
    expect(on.box.all().filter((n) => n.nodeType === 1 && n.hasAttribute("data-dock"))).toHaveLength(0);
    expect(names("Flight B")).toEqual(["Di", "Ed", "Flo"]);
  });

  it("row 11: 72 players in 6 flights: one Change a flight, and only the open flight's twelve carry a move", async () => {
    const six = "ABCDEF".split("").map((l, f) => ({ id: `g${f}`, label: `Flight ${l}`, name: l, avg: 0, players: Array.from({ length: 12 }, (_, i) => ({ id: `${l}${i}`, name: `zz ${l}${i}`, handicap: i, handicapSource: "manual" })) }));
    await draw(room(six));
    expect(changes()).toHaveLength(7);
    expect(moves()).toHaveLength(0);
    await press(on.button("Change Flight C"));
    expect(moves()).toHaveLength(12);
    await press(on.button("Change Flight D"));
    expect(moves().map((n) => n.props.value), "one flight open at a time").toEqual(Array.from({ length: 12 }, () => "g3"));
  });
});
