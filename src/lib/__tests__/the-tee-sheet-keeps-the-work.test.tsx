import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NEW_ACT_MS } from "@/components/room/useJustChanged";
import { MessagesDock, type DockWork } from "@/components/messages-dock";
import type { TeeSheetGroup } from "@/lib/domain/tee-sheet";
import { act, pressable } from "./pressable";

/**
 * THE TEE SHEET KEEPS WHAT SHE IS DOING (1 Jan 2027, read before its tests): a press with no signal is said where it was made and the
 * draw stays; a save says whether players could see the sheet it was drawn over, so it never hides one another desk has just published;
 * and a second tap never answers a press that has only just come. The server's half: `a-draft-never-hides-a-published-sheet.audit.test.ts`.
 */
const server = vi.hoisted(() => ({ save: vi.fn(), move: vi.fn(), show: vi.fn() }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/foursomes",
}));
vi.mock("@/app/actions/tee-sheet", () => ({ saveTeeSheet: server.save, setTeeSheetPublished: server.show, moveInTeeSheet: server.move }));

const { FoursomeMaker } = await import("@/components/FoursomeMaker");

const LETTERS = "ABCDEFGH".split("");
const field = LETTERS.map((l, i) => ({ id: l, name: `zz Player ${l}`, handicap: i, seed: i + 1 }));
const groups: TeeSheetGroup[] = ["ABCD", "EFGH"].map((ids, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: `8:${i}0 AM`, playerIds: ids.split("") }));
const STORED = { savedGroups: groups, savedStart: "tee", savedAt: "2027-01-01T07:00:00.000Z" };
const maker = (more: object = {}) => <FoursomeMaker players={field} stageId="s1" savedGroups={[]} isRound1={false} eventPublished {...more} />;

type Screen = Awaited<ReturnType<typeof pressable>>;
const order = (s: Screen) => [...s.text().matchAll(/zz Player ([A-H])/g)].map((m) => m[1]).join("");
const settle = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

let screen: Screen;
beforeEach(() => {
  vi.useFakeTimers();
  for (const f of [server.save, server.move, server.show]) f.mockReset().mockResolvedValue({ ok: true });
});
afterEach(() => {
  screen.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("today's screen", () => {
  it("no signal at Save sheet: the draw stays on the screen, the reason is said, and the same press can be made again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("navigator", { onLine: false, userAgent: "" });
    server.save.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    screen = await pressable(maker(STORED));
    screen.press(screen.button(/Re-draw this sheet/));
    screen.press(screen.button(/Reshuffle/));
    const mine = order(screen);
    screen.press(screen.button(/Save sheet/));
    await settle();
    expect(screen.text()).toContain("no signal");
    expect(order(screen), "her draw went with the signal").toBe(mine);
    screen.press(screen.button(/Save sheet/));
    await settle();
    expect(server.save).toHaveBeenCalledTimes(2);
  });

  it("a draft says whether players could see the sheet she was reading, so the club can refuse one that would now hide it", async () => {
    for (const published of [false, true]) {
      server.save.mockClear();
      screen = await pressable(maker({ ...STORED, published }));
      screen.press(screen.button(/Re-draw this sheet/));
      screen.press(screen.button(/Save sheet/));
      await settle();
      expect(server.save.mock.calls[0]?.slice(2), `published: ${published}`).toEqual([false, STORED.savedAt, !published]);
      if (!published) screen.close();
    }
  });
});

describe("in the room", () => {
  let work: DockWork = {};
  const dock = { hand: (w: DockWork) => void (work = w), archived: false, round: "Round 1", publish: null };
  const room = (more: object = {}) => <MessagesDock.Provider value={dock}>{maker(more)}</MessagesDock.Provider>;
  const second = () => work.second as ReactElement<{ onClick: () => void; children: string }>;

  it("two taps on Cancel save no draw", async () => {
    screen = await pressable(room());
    act(() => work.press!.onPress!({} as never));
    expect(second().props.children, "CONTROL: she was asked").toBe("Cancel");
    act(() => second().props.onClick());
    expect(second().props.children, "CONTROL: what stands there now").toBe("Save sheet");
    act(() => second().props.onClick());
    expect(server.save, "the second tap saved the draw").not.toHaveBeenCalled();
    await settle(NEW_ACT_MS + 50);
    await act(async () => second().props.onClick());
    expect(server.save).toHaveBeenCalledTimes(1);
  });

  it("two taps on a group's arrow move it once, and its changes stay open with it", async () => {
    screen = await pressable(room({ ...STORED, canMove: true }));
    Object.assign(screen.box.ownerDocument, { getElementById: () => null });
    const tap = (name: string) => screen.fire(screen.find(name, (n) => n.getAttribute("aria-label") === name), "onClick");
    tap("Change Group 1");
    tap("Move Group 1 later");
    expect(work.line?.says).toContain("1 change not saved yet.");
    expect(screen.find("the open group", (n) => n.getAttribute("aria-expanded") === "true").getAttribute("aria-label")).toBe("Change Group 2");
    tap("Move Group 2 earlier");
    expect(work.line?.says, "the second tap moved it back").toContain("1 change not saved yet.");
    await settle(NEW_ACT_MS + 50);
    tap("Move Group 2 earlier");
    expect(work.line?.says).toContain("2 changes not saved yet.");
  });
});
