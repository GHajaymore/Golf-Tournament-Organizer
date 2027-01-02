import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TeeSheet } from "@/lib/domain/tee-sheet";
import type { Player } from "@/lib/domain/types";
import { NEW_ACT_MS } from "@/components/room/useJustChanged";
import { act, pressable, type Pressable } from "./pressable";
import { ALL_WELL, theClubAnswers } from "./the-press-check";

/**
 * GROUPS MADE BY HAND, pressed as the secretary presses them (1 Jan 2027), in the real room with its real Dock. Eight players, two
 * groups at 8:00 and 8:10. What a press may do is counted here from the names, never from the rules' own file.
 *
 * The server is a stand-in: each save is held until the row answers it, and the page read again is the stored sheet handed back.
 */
const save = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh, push: vi.fn() }), useSearchParams: () => new URLSearchParams(""), usePathname: () => "/foursomes" }));
vi.mock("@/app/actions/tee-sheet", () => ({ saveTeeSheet: save, setTeeSheetPublished: vi.fn(), moveInTeeSheet: vi.fn() }));
vi.mock("@/components/next/NowPress", () => ({ usePublishPress: () => ({ press: () => {}, box: null }) }));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out

const { TeeTimesRoom } = await import("@/components/teetimes/TeeTimesRoom");
const { GroupsByHand } = await import("@/components/teetimes/GroupsByHand");
const { FoursomeMaker } = await import("@/components/FoursomeMaker");

const NAMES = ["Ann", "Bo", "Cy", "Di", "Ed", "Flo", "Gil", "Hal", "Ivy"];
const field = (n = 8) => NAMES.slice(0, n).map((l, i) => ({ id: l[0], name: `zz ${l}`, handicap: i, seed: i + 1 })) as unknown as Player[];
const STAMP = "2027-01-01T08:00:00.000Z";
const NEXT = "2027-01-01T08:01:00.000Z";
const THEIRS = "2027-01-01T08:02:00.000Z";
const CHANGED = "The sheet changed while you were choosing. Look again and choose.";
/** "ABCD" is a group of those four. */
const sheet = (groups: string[], savedAt = STAMP, byHand: string[] = []): TeeSheet => ({
  savedAt,
  startType: "tee",
  groups: groups.map((ids, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: `8:${i}0 AM`, playerIds: ids.split("") })),
  byHand,
});
const told = vi.fn();
const waits = vi.fn();
const room = (stored: TeeSheet, n = 8, locks: Record<number, string> = {}) => (
  <TeeTimesRoom round="Round 1" state="Not shown" next={{ line: null, press: null }}>
    <GroupsByHand stageId="s1" stored={stored} players={field(n)} requests={[["B", "F"]]} holes={18} locks={locks} firstHole={1} publishes="Publish zz" done={() => ({ press: { label: "Publish zz", onPress: () => {} } })} told={told} waits={waits} />
  </TeeTimesRoom>
);

let on: Awaited<ReturnType<typeof pressable>>;
let answer: (a: unknown) => void;
/** Every save held: React ends no press until every save begun beside it is answered, an earlier row's too. */
let held: ((a: unknown) => void)[] = [];
const scrolled = vi.fn();
let stands: number[] = [];
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(1)));
const draw = async (page: Parameters<typeof pressable>[0]) => {
  on = await pressable(page);
  Object.assign(Object.getPrototypeOf(on.box), { getBoundingClientRect: () => ({ top: stands.shift() ?? 0 }) });
  await settle();
};
const again = async (page: Parameters<typeof pressable>[0]) => {
  on.show(page);
  await settle();
};
const there = (is: (n: Pressable) => boolean) => on.box.all().filter((n) => n.nodeType === 1 && is(n));
const dock = () => on.find("the Dock", (n) => n.hasAttribute("data-dock"));
const foot = (label: string) => {
  const hits = dock().all().filter((n) => n.nodeName === "BUTTON" && n.textContent.trim() === label);
  if (hits.length !== 1) throw new Error(`${hits.length} of "${label}" in the foot: ${dock().textContent}`);
  return hits[0];
};
/** A tap as it falls, whether or not the press takes one yet. */
const tap = (n: Pressable) => on.fire(n, "onClick");
const press = async (n: Pressable) => {
  on.press(n);
  await settle();
};
const tick = (...names: string[]) => {
  for (const name of names) {
    const label = on.find(`the line of ${name}`, (n) => n.nodeName === "LABEL" && n.textContent.startsWith(`zz ${name}`));
    on.fire(label.all().filter((n) => n.nodeName === "INPUT")[0], "onChange", { target: { checked: true } });
  }
};
/** Past the second the Dock holds a press that is a new act: what is off after it is off for its own reason. */
const pastTheHold = () => act(async () => void (await vi.advanceTimersByTimeAsync(NEW_ACT_MS + 50)));
/** The press that puts the ticked names in, pressed once: ticking them took longer than that. */
const put = async (label: string) => {
  await pastTheHold();
  tap(foot(label));
  await settle();
};
const ticked = () => there((n) => n.nodeName === "INPUT" && n.props.type === "checkbox" && n.props.checked === true).length;
const offered = () => there((n) => n.nodeName === "LABEL").map((n) => NAMES.find((name) => n.textContent.startsWith(`zz ${name}`)));
const inGroup = (i: number) => on.find(`group ${i}`, (n) => n.getAttribute("id") === `group-${i}`);
const inside = (i: number) => inGroup(i).all().filter((n) => n.nodeName === "DIV" && (n.getAttribute("class") ?? "").includes("t-person")).map((n) => /zz (\w)/.exec(n.textContent)![1]).join("");
const sent = (call: number) => {
  const [stageId, s, publish, over, unshown] = save.mock.calls[call] as [string, TeeSheet, boolean, string, boolean];
  return { stageId, groups: s.groups.map((g) => g.playerIds.join("")), times: s.groups.map((g) => g.time), byHand: [...s.byHand].sort().join(""), publish, over, unshown };
};
const choose = async (name: string, value: string) => {
  on.fire(on.find(`Move ${name}`, (n) => n.nodeName === "SELECT" && n.getAttribute("aria-label") === `Move zz ${name} to`), "onChange", { target: { value } });
  await settle();
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("scrollBy", scrolled);
  // A door drawn by `next/link` reads it.
  vi.stubGlobal("self", globalThis);
  scrolled.mockClear();
  refresh.mockClear();
  told.mockClear();
  waits.mockClear();
  stands = [];
  theClubAnswers(ALL_WELL);
  save.mockReset();
  held = [];
  save.mockImplementation(() => new Promise((done) => held.push((answer = done))));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  await act(async () => held.forEach((done) => done({ ok: true })));
  on.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("putting players in", () => {
  it("four ticks and one press: those four and no others, over the sheet she was reading, players not shown it; the next group opens", async () => {
    await draw(room(sheet(["", ""])));
    expect(dock().textContent).toContain("place 8 players on the tee sheet.");
    await press(foot("Add players to 8:00 AM"));
    await pastTheHold();
    expect(foot("Tick players for 8:00 AM").props["aria-disabled"], "nobody is ticked").toBe(true);
    tick("Cy", "Ann", "Bo", "Hal");
    expect(dock().textContent).toContain("8:00 AM has 4 of 4. 8 still to place.");
    await put("Put 4 players in 8:00 AM");
    expect(save).toHaveBeenCalledTimes(1);
    expect(sent(0)).toEqual({ stageId: "s1", groups: ["CABH", ""], times: ["8:00 AM", "8:10 AM"], byHand: "ABCH", publish: false, over: STAMP, unshown: true });
    expect(inside(1)).toBe("CABH");
    expect(offered().sort(), "somebody with a group is still offered").toEqual(["Di", "Ed", "Flo", "Gil"]);
    expect(ticked()).toBe(0);
    // The second tap of a double tap falls on the next group's press, and puts nobody in it.
    tap(foot("Tick players for 8:10 AM"));
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
    expect(inside(2)).toBe("");
  });

  it("the next list opens where the last one stood, however much taller the group above it grew", async () => {
    await draw(room(sheet(["", ""])));
    await press(foot("Add players to 8:00 AM"));
    tick("Ann");
    stands = [300, 420];
    await put("Put 1 player in 8:00 AM");
    expect(scrolled.mock.calls).toEqual([[0, 120]]);
  });

  it("a fifth tick is refused in words, and the four stay ticked", async () => {
    await draw(room(sheet(["A", ""])));
    await press(on.button("Add players to Group 1"));
    tick("Bo", "Cy", "Di", "Ed");
    expect(ticked()).toBe(3);
    expect(dock().textContent).toContain("8:00 AM is full. Untick somebody to change who goes.");
  });

  it("who asked to play together is said beside the name, and a tick moves no name in the list", async () => {
    await draw(room(sheet(["", ""])));
    await press(foot("Add players to 8:00 AM"));
    const before = offered();
    expect(on.text()).toContain("Asked to play with zz Flo");
    tick("Bo");
    expect(offered()).toEqual(before);
    expect(ticked(), "the one she asked for was ticked for her").toBe(1);
  });

  it("a tick made from a search leaves the list as she searched it, so a second tap is on the same name", async () => {
    await draw(room(sheet(["", ""])));
    await press(foot("Add players to 8:00 AM"));
    on.fire(on.find("the search", (n) => n.nodeName === "INPUT" && n.props.type === "search"), "onChange", { target: { value: "gil" } });
    tick("Gil");
    expect(offered()).toEqual(["Gil"]);
  });

  it("nine for two groups of four: with both full the one press is another group, ten minutes on", async () => {
    await draw(room(sheet(["ABCD", "EFGH"]), 9));
    await press(foot("Add a group at 8:20 AM"));
    expect(sent(0)).toMatchObject({ groups: ["ABCD", "EFGH", ""], times: ["8:00 AM", "8:10 AM", "8:20 AM"] });
    expect(foot("Add players to 8:20 AM")).toBeTruthy();
  });

  it("the last one in: Publish is there and takes nothing until the sheet is stored", async () => {
    await draw(room(sheet(["ABCD", "EFG"])));
    await press(foot("Add players to 8:10 AM"));
    tick("Hal");
    await put("Put 1 player in 8:10 AM");
    await pastTheHold();
    expect(foot("Publish zz").props["aria-disabled"], "a sheet not stored yet could be published").toBe(true);
    await act(async () => answer({ ok: true }));
    await again(room(sheet(["ABCD", "EFGH"], NEXT, ["H"])));
    await act(async () => void (await vi.advanceTimersByTimeAsync(1100)));
    expect(foot("Publish zz").props["aria-disabled"]).toBeUndefined();
    expect(on.text()).not.toContain("Saving…");
  });
});

describe("changing who is where", () => {
  it("one choice: two change places, each time stays with its group, and both are marked as put there by hand", async () => {
    await draw(room(sheet(["ABCD", "EFGH"])));
    await press(on.button("Change Group 1"));
    await choose("Ann", "s:F");
    expect(sent(0)).toMatchObject({ groups: ["FBCD", "EAGH"], times: ["8:00 AM", "8:10 AM"], byHand: "AF" });
  });

  it("a group with room is chosen as it is; a full one offers its players; one that has begun offers nothing and says why", async () => {
    await draw(room(sheet(["ABCD", "EF", "GH", ""]), 8, { 2: "Group 3 teed off at 8:20." }));
    await press(on.button("Change Group 2"));
    const list = on.find("Move Ed", (n) => n.nodeName === "SELECT" && n.getAttribute("aria-label") === "Move zz Ed to");
    const choices = list.all().filter((n) => n.nodeName === "OPTION").map((n) => [n.props.value, n.props.disabled === true]);
    expect(choices).toEqual([["", false], ["g:3", false], ["s:A", false], ["s:B", false], ["s:C", false], ["s:D", false], ["x:2", true]]);
    expect(there((n) => n.getAttribute("aria-label") === "Change Group 3"), "a group that has begun can be changed").toEqual([]);
  });

  it("Take out: the player waits again, and nobody else moves", async () => {
    await draw(room(sheet(["ABCD", "EFGH"], STAMP, ["A", "B"])));
    await press(on.button("Change Group 1"));
    await press(on.button("Take out zz Ann"));
    expect(sent(0)).toMatchObject({ groups: ["BCD", "EFGH"], byHand: "B" });
    expect(dock().textContent).toContain("place 1 player on the tee sheet.");
  });

  it("two taps on Take out take out one: the next name has moved up under the finger", async () => {
    await draw(room(sheet(["ABCD", "EFGH"])));
    await press(on.button("Change Group 1"));
    await press(on.button("Take out zz Ann"));
    tap(on.button("Take out zz Bo"));
    await settle();
    expect(inside(1)).toBe("BCD");
    await act(async () => void (await vi.advanceTimersByTimeAsync(NEW_ACT_MS + 50)));
    await press(on.button("Take out zz Bo"));
    expect(inside(1), "CONTROL: a second later it is taken").toBe("CD");
  });
});

describe("the saves", () => {
  const putAnn = async () => {
    await press(foot("Add players to 8:00 AM"));
    tick("Ann");
    await put("Put 1 player in 8:00 AM");
  };

  it("one at a time: what is pressed while one is out goes with the next, over the sheet the first one stored", async () => {
    await draw(room(sheet(["", ""])));
    await putAnn();
    tick("Bo");
    await put("Put 1 player in 8:10 AM");
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => answer({ ok: true }));
    await again(room(sheet(["A", ""], NEXT, ["A"])));
    expect(save).toHaveBeenCalledTimes(2);
    expect(sent(1)).toMatchObject({ groups: ["A", "B"], over: NEXT });
  });

  it("no answer: it says so, she keeps what she made, and Try again sends that same sheet over the same one", async () => {
    await draw(room(sheet(["", ""])));
    save.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await putAnn();
    // The sentence and the end of "Saving…" come a few turns apart, and how many is the machine's business: waited for, up to 300.
    for (let i = 0; i < 300 && !on.text().includes("Not saved"); i++) await settle();
    expect(on.text()).toContain("Not saved");
    expect(inside(1)).toBe("A");
    await press(foot("Try again"));
    expect(sent(1)).toEqual(sent(0));
    await act(async () => answer({ ok: true }));
    await again(room(sheet(["A", ""], NEXT, ["A"])));
    expect(on.text()).not.toContain("Not saved");
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("another desk saved first: refused, theirs is what stands on the screen, and nothing of hers is sent over it", async () => {
    await draw(room(sheet(["", ""])));
    await putAnn();
    await act(async () => answer({ ok: false, error: CHANGED }));
    expect(refresh).toHaveBeenCalled();
    await again(room(sheet(["EFGH", ""], THEIRS, ["E"])));
    expect([inside(1), inside(2)]).toEqual(["EFGH", ""]);
    expect(dock().textContent).toContain(CHANGED);
    expect(save).toHaveBeenCalledTimes(1);
    expect(told, "the screen is not told, and these groups go where the other desk published").toHaveBeenLastCalledWith(CHANGED);
  });

  it("a group she added is refused while she adds players to it: the list closes, and the screen stands", async () => {
    await draw(room(sheet(["ABCD", "EFGH"]), 9));
    await press(foot("Add a group at 8:20 AM"));
    await put("Add players to 8:20 AM");
    expect(offered(), "CONTROL: the list is open").toEqual(["Ivy"]);
    await act(async () => answer({ ok: false, error: CHANGED }));
    await settle();
    expect(offered()).toEqual([]);
    expect(inside(2)).toBe("EFGH");
  });

  it("with everybody in a group, a refusal goes with her next press, and the sheet can be published", async () => {
    await draw(room(sheet(["ABCD", "EFGH"])));
    await press(on.button("Change Group 1"));
    await choose("Ann", "s:F");
    await act(async () => answer({ ok: false, error: CHANGED }));
    await again(room(sheet(["ABCD", "EFGH"], THEIRS)));
    await act(async () => void (await vi.advanceTimersByTimeAsync(NEW_ACT_MS + 50)));
    expect(foot("Publish zz").props["aria-disabled"], "CONTROL: it is read first").toBe(true);
    await press(on.button("Change Group 1"));
    await act(async () => void (await vi.advanceTimersByTimeAsync(NEW_ACT_MS + 50)));
    expect(foot("Publish zz").props["aria-disabled"]).toBeUndefined();
  });

  it("another desk's sheet arrives while her list is open: nothing moves under her finger until Done", async () => {
    await draw(room(sheet(["", ""])));
    await press(foot("Add players to 8:00 AM"));
    await again(room(sheet(["EFGH", ""], THEIRS, ["E"])));
    expect(inside(1)).toBe("");
    expect(offered()).toHaveLength(8);
    expect(dock().textContent).toContain("Somebody else changed this sheet. Press Done to see it.");
    await press(foot("Done"));
    expect(inside(1)).toBe("EFGH");
  });
});

describe("By hand, where it is offered", () => {
  const maker = (more: object = {}) => <FoursomeMaker players={field()} stageId="s1" savedGroups={[]} eventPublished canMove moveMode="players" {...more} />;
  const inRoom = (more: object = {}) => (
    <TeeTimesRoom round="Round 1" state="Not drawn" next={{ line: null, press: null }}>
      {maker(more)}
    </TeeTimesRoom>
  );
  const byHand = () => there((n) => n.nodeName === "BUTTON" && n.textContent.trim() === "By hand");

  it("the room: one press makes the empty groups, with their times and nobody in them, and players are not shown them", async () => {
    await draw(inRoom());
    await press(byHand()[0]);
    await press(foot("Make empty groups"));
    expect(sent(0)).toMatchObject({ groups: ["", ""], times: ["8:00 AM", "8:10 AM"], publish: false });
  });

  it("over a drawn sheet it is asked first: two groups emptied and eight waiting again; Keep the sheet writes nothing, and only Make empty groups sends the empty sheet", async () => {
    const redraw = () => there((n) => n.nodeName === "BUTTON" && n.textContent.includes("Re-draw this sheet"));
    await draw(inRoom({ savedGroups: sheet(["ABCD", "EFGH"]).groups, savedStart: "tee", savedAt: STAMP }));
    await press(redraw()[0]);
    await press(byHand()[0]);
    expect(dock().textContent).toContain("By hand empties 2 groups, and 8 players go back to waiting for a group. Empty them?");
    await pastTheHold();
    await press(foot("Keep the sheet"));
    expect(save, "the press that keeps the sheet wrote something").not.toHaveBeenCalled();
    expect(redraw(), "the draw is shut again over the sheet she kept").toHaveLength(1);
    // CONTROL: the other press is the one that empties them, as a draft over the sheet she was reading.
    await press(redraw()[0]);
    await pastTheHold();
    await press(foot("Make empty groups"));
    expect(save).toHaveBeenCalledTimes(1);
    expect(sent(0)).toMatchObject({ publish: false, over: STAMP, unshown: true });
    expect(sent(0).groups.join(""), "a group was sent with somebody in it").toBe("");
  });

  it("a drawn sheet with one late entry put in by hand keeps its own changes; one begun by hand is made by hand to the end", async () => {
    const drawn = sheet(["ABCD", "EFGH"]);
    const made = () => there((n) => (n.getAttribute("class") ?? "").includes("t-hand")).length;
    await draw(inRoom({ savedGroups: drawn.groups, savedStart: "tee", savedAt: STAMP, savedByHand: ["H"] }));
    expect(made()).toBe(0);
    on.close();
    await draw(inRoom({ savedGroups: drawn.groups, savedStart: "tee", savedAt: STAMP, savedByHand: [..."ABCDEFGH"] }));
    expect(made()).toBe(1);
  });

  it("the last of a drawn sheet put in by hand: the sheet's own groups take the board's place, and their presses wait a second", async () => {
    const all = { savedStart: "tee", savedByHand: ["H"] } as const;
    await draw(inRoom({ ...all, savedGroups: sheet(["ABCD", "EFG"]).groups, savedAt: STAMP }));
    expect(there((n) => (n.getAttribute("class") ?? "").includes("t-hand")), "control: somebody waits, so the groups are made by hand").toHaveLength(1);
    await again(inRoom({ ...all, savedGroups: sheet(["ABCD", "EFGH"]).groups, savedAt: new Date(Date.parse(STAMP) + 60_000).toISOString() }));
    expect(there((n) => (n.getAttribute("class") ?? "").includes("t-hand"))).toHaveLength(0);
    await press(there((n) => n.nodeName === "BUTTON" && n.getAttribute("aria-label") === "Change Group 1")[0]);
    const later = () => on.find("Group 1 later", (n) => n.nodeName === "BUTTON" && n.getAttribute("aria-label") === "Move Group 1 later");
    expect(later().getAttribute("aria-disabled")).toBe("true");
    await act(async () => void (await vi.advanceTimersByTimeAsync(NEW_ACT_MS + 50)));
    expect(later().getAttribute("aria-disabled")).toBe(null);
  });

  it("not on today's screen, not for a round of sides, and not once players have the sheet", async () => {
    await draw(maker());
    expect(byHand()).toEqual([]);
    on.close();
    await draw(inRoom({ moveMode: "sides" }));
    expect(byHand()).toEqual([]);
    on.close();
    const had = sheet(["ABCD", "EFGH"]);
    await draw(inRoom({ savedGroups: had.groups, savedStart: "tee", savedAt: STAMP, published: true }));
    expect(byHand()).toEqual([]);
  });
});
