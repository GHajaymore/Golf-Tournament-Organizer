import { beforeEach, describe, expect, it, vi } from "vitest";
import { dealSeed, seedFrom, seededRandom } from "@/lib/domain/seeded-random";
import type { TeeSheetGroup } from "@/lib/domain/tee-sheet";
import { act, pressable } from "./pressable";

/**
 * THE DRAW SAVED IS THE DRAW THAT STAYS ON THE SCREEN (14 Dec 2026).
 *
 * A sheet was saved, the page read itself again, and the screen showed a different draw under "Saved as a draft — the draw below
 * is new and not saved". Pressing Save again stored that one. The shuffle's numbers were kept from one drawing of the screen to the
 * next, so the same people in a new list were dealt afresh. Here the real screen is drawn, saved and handed the same people again.
 */
const save = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), useSearchParams: () => new URLSearchParams("") }));
vi.mock("@/app/actions/tee-sheet", () => ({ saveTeeSheet: save, setTeeSheetPublished: vi.fn(), moveInTeeSheet: vi.fn() }));

const { FoursomeMaker } = await import("@/components/FoursomeMaker");

const LETTERS = "ABCDEFGHIJKL".split("");
/** The same twelve people in a list made new, as a page read again hands them over. */
const field = () => LETTERS.map((l, i) => ({ id: l, name: `zz Player ${l}`, handicap: i, seed: i + 1 }));
const draw = (more: object = {}) => <FoursomeMaker players={field()} stageId="s1" savedGroups={[]} {...more} />;
type Screen = Awaited<ReturnType<typeof pressable>>;
const order = (screen: Screen) => [...screen.text().matchAll(/zz Player ([A-L])/g)].map((m) => m[1]);
/** Who plays with whom on the screen: twelve in fours, as three fours, whatever order they stand in. */
const fours = (screen: Screen) => [0, 4, 8].map((at) => order(screen).slice(at, at + 4).sort().join("")).sort();

beforeEach(() => {
  save.mockReset();
  save.mockResolvedValue({ ok: true });
});

describe("the tee sheet's shuffle", () => {
  it("is the same draw when the page is read again, with nothing pressed", async () => {
    const screen = await pressable(draw());
    const first = order(screen);
    expect([...first].sort(), "everybody is drawn once").toEqual(LETTERS);
    screen.show(draw());
    expect(order(screen)).toEqual(first);
    screen.show(draw());
    expect(order(screen)).toEqual(first);
    screen.close();
  });

  it("is still the draw that was saved once the saved sheet comes back, and the screen does not call it new", async () => {
    const screen = await pressable(draw());
    const before = order(screen);
    screen.press(screen.button(/Save sheet/));
    await act(async () => {});
    expect(save).toHaveBeenCalledTimes(1);
    const sent = (save.mock.calls[0][1] as { groups: TeeSheetGroup[] }).groups;
    expect(sent.flatMap((g) => g.playerIds), "what was saved is what was on the screen").toEqual(before);
    screen.show(draw({ savedGroups: sent, savedStart: "tee", savedAt: "2026-12-14T12:00:00.000Z" }));
    expect(order(screen)).toEqual(before);
    expect(screen.text()).toContain("Saved as a draft");
    expect(screen.text()).not.toContain("is new and not saved");
    screen.close();
  });

  it("calls the draw new once somebody was moved on the saved sheet", async () => {
    const screen = await pressable(draw());
    screen.press(screen.button(/Save sheet/));
    await act(async () => {});
    const sent = (save.mock.calls[0][1] as { groups: TeeSheetGroup[] }).groups;
    screen.show(draw({ savedGroups: sent, savedStart: "tee", savedAt: "2026-12-14T12:00:00.000Z" }));
    expect(screen.text(), "CONTROL: before the move it is the saved one").not.toContain("is new and not saved");
    const [a, b, ...rest] = sent;
    const moved = [{ ...a, playerIds: [b.playerIds[0], ...a.playerIds.slice(1)] }, { ...b, playerIds: [a.playerIds[0], ...b.playerIds.slice(1)] }, ...rest];
    screen.show(draw({ savedGroups: moved, savedStart: "tee", savedAt: "2026-12-14T12:05:00.000Z" }));
    expect(screen.text()).toContain("is new and not saved");
    screen.close();
  });

  it("CONTROL: Reshuffle deals another draw, and that one stays too", async () => {
    const screen = await pressable(draw());
    const first = order(screen);
    screen.press(screen.button(/Reshuffle/));
    const second = order(screen);
    expect(second).not.toEqual(first);
    screen.show(draw());
    expect(order(screen)).toEqual(second);
    screen.close();
  });
});

describe("Round 2's random draw is not Round 1's again (F-TEESHEET-3)", () => {
  it("puts the same twelve in other groups, and each round's draw is its own however often the page is read", async () => {
    const one = await pressable(draw());
    const first = fours(one);
    expect(first.join("").split("").sort(), "CONTROL: three fours, everybody once").toEqual(LETTERS);
    one.close();
    const two = await pressable(draw({ stageId: "s2" }));
    const second = fours(two);
    expect(second.join("").split("").sort()).toEqual(LETTERS);
    expect(second, "Round 2 was dealt Round 1's groups").not.toEqual(first);
    two.show(draw({ stageId: "s2" }));
    expect(fours(two)).toEqual(second);
    two.close();
  });

  it("is the other round's draw when the round is changed on the open screen, and Round 1's own again on the way back", async () => {
    // The same lists each time, so the round is the ONLY thing that changed: a new list would have the groups worked out again by itself.
    const same = { players: field(), standings: [], sides: [], requests: [] };
    const screen = await pressable(draw(same));
    const first = order(screen);
    screen.show(draw({ ...same, stageId: "s2" }));
    const second = order(screen);
    expect(second, "the round changed and the groups did not").not.toEqual(first);
    screen.show(draw(same));
    expect(order(screen)).toEqual(first);
    screen.close();
  });
});

describe("the numbers a shuffle is dealt from", () => {
  it("come from the published 32-bit FNV-1a, whose known answers are these", () => {
    expect(seedFrom("")).toBe(0x811c9dc5);
    expect(seedFrom("a")).toBe(0xe40c292c);
    expect(seedFrom("foobar")).toBe(0xbf9cf968);
  });

  it("are told apart by the round and by the deal, and are the same for the same two", () => {
    expect(dealSeed("s1", 1)).toBe(dealSeed("s1", 1));
    expect(new Set([dealSeed("s1", 1), dealSeed("s1", 2), dealSeed("s2", 1), dealSeed("s2", 2)]).size).toBe(4);
  });

  it("are the same for the same seed, different for another, and between nought and one", () => {
    const of = (seed: number) => { const next = seededRandom(seed); return [next(), next(), next(), next()]; };
    expect(of(1)).toEqual(of(1));
    expect(of(2)).not.toEqual(of(1));
    expect(new Set(of(1)).size, "each call moves on").toBe(4);
    for (const n of [...of(1), ...of(7), ...of(0)]) expect(n >= 0 && n <= 1).toBe(true);
  });
});

describe("a group of one, while a move is not saved (29 Dec 2026)", () => {
  it("RED: is said once, over the groups, and not again in the box of unsaved moves", async () => {
    const groups = ["ABCD", "EFGH", "IJK", "L"].map((ids, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: `8:${i}0 AM`, playerIds: ids.split("") }));
    const screen = await pressable(draw({ savedGroups: groups, savedStart: "tee", savedAt: "2026-12-14T12:00:00.000Z", canMove: true }));
    screen.press(screen.button("Move Group 1 later"));
    const box = screen.find("the moves", (n) => n.props["aria-label"] === "Move players and groups").textContent;
    expect(box, "CONTROL: the move waits to be saved, and a short group is said there").toContain("1 change not saved yet.");
    expect(box).toContain("Group 3 goes out as a threesome.");
    expect(box).not.toContain("one player");
    expect(screen.text().match(/Group \d goes out with one player\./g)).toEqual(["Group 4 goes out with one player."]);
    screen.close();
  });
});
