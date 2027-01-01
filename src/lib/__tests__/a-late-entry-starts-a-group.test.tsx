import { afterEach, describe, expect, it, vi } from "vitest";
import { act, pressable } from "./pressable";

const place = vi.hoisted(() => vi.fn());
vi.mock("@/app/actions/tee-sheet", () => ({ placeInTeeGroup: place }));
const { PlaceInGroup } = await import("@/components/PlaceInGroup");

/**
 * A LATE ENTRY WHO STARTS A GROUP, pressed (the Golf lead, 1 Jan 2027): offered beside the groups that are out, never chosen for her;
 * its time is hers to change, and a shotgun's is not asked.
 */
const ANN = { id: "ann", name: "zz Ann" };
const OUT = { index: 0, name: "Group 1", time: "8:00 AM", startHole: 1, players: 3, teedOff: true };
type Props = Parameters<typeof PlaceInGroup>[0];
let on: Awaited<ReturnType<typeof pressable>>;
const draw = async (over: Partial<Props> = {}) => {
  on = await pressable(<PlaceInGroup stageId="s1" undrawn={[ANN]} groups={[]} door={null} late={{ time: "8:30 AM", startHole: 1, asksTime: true }} {...over} />);
};
const button = () => on.find("Put in group", (n) => n.nodeName === "BUTTON" && n.textContent.trim() === "Put in group");
const choose = (value: string) => on.fire(on.find("the list", (n) => n.nodeName === "SELECT"), "onChange", { target: { value } });
const times = () => on.box.all().filter((n) => n.nodeName === "INPUT" && n.props.type === "time");
const press = async () => {
  on.press(button());
  await act(async () => {});
};
afterEach(() => {
  on.close();
  place.mockReset();
});

describe("a new group for a late entry", () => {
  it("every group full: the new group is offered with its time and hole; nothing is chosen for her", async () => {
    await draw();
    expect(on.text()).toContain("New group · 8:30 AM · hole 1");
    expect(on.text()).not.toContain("Re-draw the sheet");
    expect(button().props.disabled).toBe(true);
    expect(times()).toHaveLength(0);
  });

  it("chosen: its time stands in a box, and the press sends that time and no group; the answer is said", async () => {
    place.mockResolvedValue({ ok: true, said: "zz Ann is in Group 4, off at 8:30 AM. zz Ann is alone in this group." });
    await draw();
    choose("new");
    expect(times().map((n) => n.props.value)).toEqual(["08:30"]);
    await press();
    expect(place.mock.calls).toEqual([["s1", "ann", null, "08:30"]]);
    expect(on.text()).toContain("zz Ann is alone in this group.");
  });

  it("8:30 HAS GONE: the sentence is said, what she chose stays, and the time she types is the one sent next", async () => {
    place.mockResolvedValue({ ok: false, error: "8:30 AM has gone. Choose a later time." });
    await draw();
    choose("new");
    await press();
    expect(on.text()).toContain("zz Ann: 8:30 AM has gone. Choose a later time.");
    on.fire(times()[0], "onChange", { target: { value: "09:05" } });
    await press();
    expect(place.mock.calls.at(-1)).toEqual(["s1", "ann", null, "09:05"]);
    on.fire(times()[0], "onChange", { target: { value: "" } });
    expect(button().props.disabled, "an empty time may not be pressed").toBe(true);
  });

  it("a shotgun asks no time; a group already out is still there to choose, and is sent by its own number", async () => {
    place.mockResolvedValue({ ok: true, said: "" });
    await draw({ late: { time: "9:00 AM", startHole: 3, asksTime: false }, groups: [OUT] });
    choose("new");
    expect(times()).toHaveLength(0);
    await press();
    expect(place.mock.calls[0]).toEqual(["s1", "ann", null, ""]);
    choose("0");
    await press();
    expect(place.mock.calls[1]).toEqual(["s1", "ann", 0, ""]);
  });

  it("CONTROL: with no new group to offer, every group full still says to re-draw", async () => {
    await draw({ late: null });
    expect(on.text()).toContain("Every group is full. Re-draw the sheet to make room.");
  });
});
