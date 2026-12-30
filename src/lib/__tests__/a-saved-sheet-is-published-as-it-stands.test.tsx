import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { act, pressable } from "./pressable";

const server = vi.hoisted(() => ({ save: vi.fn(), show: vi.fn(), move: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), useSearchParams: () => new URLSearchParams("") }));
vi.mock("@/app/actions/tee-sheet", () => ({ saveTeeSheet: server.save, setTeeSheetPublished: server.show, moveInTeeSheet: server.move }));

import { FoursomeMaker } from "@/components/FoursomeMaker";
import { drawTimesFrom, sameSheet, sheetStatusLine, type TeeSheetGroup } from "@/lib/domain/tee-sheet";
import { readSource } from "./source";

/**
 * A SAVED TEE SHEET IS PUBLISHED AS IT STANDS, AND THE SCREEN SAYS WHAT IS ON IT.
 *
 * The eve of the first real tournament (2026-10-17): Round 1's sheet was saved
 * right — off the 10th from 12:45, nine minutes apart — as a draft. Publishing
 * it meant "Re-draw this sheet", which reset the draw to 8:00 and ten minutes,
 * and "Save & publish" publishes the draw ON SCREEN; the times had to be typed
 * back in by hand. Then the line under it said "Published to players — this is
 * a new draw, not the saved sheet" about the sheet just published.
 *
 * The times below are the cup's own shape, with invented players.
 */

const CUP: TeeSheetGroup[] = [
  { name: "Group 1", startHole: 10, time: "12:45 PM", playerIds: ["a", "b", "c", "d"] },
  { name: "Group 2", startHole: 10, time: "12:54 PM", playerIds: ["e", "f", "g", "h"] },
  { name: "Group 3", startHole: 10, time: "1:03 PM", playerIds: ["i", "j", "k", "l"] },
];
const field = "abcdefghijkl".split("").map((id, i) => ({ id, name: `zz Player ${id.toUpperCase()}`, handicap: i, seed: i + 1 }));

describe("a re-draw starts from the saved sheet's times", () => {
  it("12:45 PM at nine-minute intervals reads back as 12:45 and 9", () => {
    expect(drawTimesFrom(CUP)).toEqual({ firstTee: "12:45", interval: 9 });
  });

  it("reads the twelve-hour clock right at both noon and midnight, and the 24-hour clock", () => {
    expect(drawTimesFrom([{ ...CUP[0], time: "12:05 AM" }])).toEqual({ firstTee: "00:05" });
    // An afternoon hour that is NOT twelve — the case a missing PM rule would read as 1 in the morning.
    expect(drawTimesFrom([{ ...CUP[0], time: "1:03 PM" }, { ...CUP[1], time: "1:12 PM" }])).toEqual({ firstTee: "13:03", interval: 9 });
    expect(drawTimesFrom([{ ...CUP[0], time: "8:10 AM" }, { ...CUP[1], time: "8:20 AM" }])).toEqual({ firstTee: "08:10", interval: 10 });
    expect(drawTimesFrom([{ ...CUP[0], time: "13:05" }, { ...CUP[1], time: "13:13" }])).toEqual({ firstTee: "13:05", interval: 8 });
  });

  it("takes the interval from the same tee only — a split start's 1st and 10th go off together", () => {
    const split = [
      { name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: ["a"] },
      { name: "Group 2", startHole: 10, time: "8:00 AM", playerIds: ["b"] },
      { name: "Group 3", startHole: 1, time: "8:09 AM", playerIds: ["c"] },
    ];
    expect(drawTimesFrom(split)).toEqual({ firstTee: "08:00", interval: 9 });
  });

  it("CONTROL: a time it cannot read leaves the defaults rather than guessing", () => {
    expect(drawTimesFrom([{ ...CUP[0], time: "오후 12:45" }])).toEqual({});
    expect(drawTimesFrom([])).toEqual({});
  });

  it("the screen's re-draw starts from the saved times (the controls are shut over a saved sheet, so this reads the wiring)", () => {
    const src = readSource("src/components/FoursomeMaker.tsx");
    expect(src).toMatch(/const savedTimes = drawTimesFrom\(savedGroups\);/);
    expect(src).toMatch(/useState\(savedTimes\.firstTee \?\? "08:00"\)/);
    expect(src).toMatch(/useState\(savedTimes\.interval \?\? 10\)/);
  });

  it("CONTROL: with nothing saved the draw still opens at 8:00", () => {
    expect(renderToStaticMarkup(<FoursomeMaker players={field} stageId="s1" savedGroups={[]} />)).toContain('value="08:00"');
  });
});

describe("a saved draft is published as it stands", () => {
  it("offers Publish this sheet on a saved draft", () => {
    const html = renderToStaticMarkup(
      <FoursomeMaker players={field} stageId="s1" savedAt="2026-10-17T22:00:00.000Z" savedGroups={CUP} />,
    );
    expect(html).toContain("Publish this sheet");
  });

  it("CONTROL: not once it is published, and not where nothing is saved", () => {
    const published = renderToStaticMarkup(
      <FoursomeMaker players={field} stageId="s1" savedAt="2026-10-17T22:00:00.000Z" published savedGroups={CUP} />,
    );
    expect(published).not.toContain("Publish this sheet");
    expect(renderToStaticMarkup(<FoursomeMaker players={field} stageId="s1" savedGroups={[]} />)).not.toContain("Publish this sheet");
  });
});

describe("a sheet a group has started from is not offered a re-draw", () => {
  /** The same saved sheet each time; only whether Group 1 has teed off differs. */
  const sheet = (locks?: Record<number, string>) =>
    renderToStaticMarkup(<FoursomeMaker players={field} stageId="s1" savedAt="2026-10-17T22:00:00.000Z" savedGroups={CUP} locks={locks} />);

  it("once a group has teed off, the re-draw is gone and the screen says why", () => {
    const html = sheet({ 0: "Group 1 has teed off." });
    expect(html).not.toContain("Re-draw this sheet");
    expect(html).not.toContain("Re-draw it to change it");
    expect(html).toContain("data-redraw-shut");
    expect(html).toContain("cannot be drawn again");
  });

  it("CONTROL: before anybody has started, the same sheet offers the re-draw and not the reason", () => {
    for (const html of [sheet(), sheet({})]) {
      expect(html).toContain("Re-draw this sheet");
      expect(html).toContain("Re-draw it to change it");
      expect(html).not.toContain("data-redraw-shut");
    }
  });
});

describe("the line under the draw says what is on screen", () => {
  it("the sheet just published is the sheet they have — never 'a new draw'", () => {
    const line = sheetStatusLine({ published: true, onScreenIsSaved: true });
    expect(line).toBe("Published to players — this is the sheet they have.");
    expect(line).not.toMatch(/new draw|not saved/);
  });

  it("a draw that differs says so, and says what the players still have", () => {
    expect(sheetStatusLine({ published: true, onScreenIsSaved: false })).toMatch(/new and not saved\. Players still have the published sheet/);
    expect(sheetStatusLine({ published: false, onScreenIsSaved: false })).toMatch(/The saved sheet is unchanged/);
  });

  it("two sheets are the same when the same people go off the same tee at the same time, whatever the groups are called", () => {
    expect(sameSheet(CUP, CUP.map((g, i) => ({ ...g, name: `Tee time ${i + 1}` })))).toBe(true);
    expect(sameSheet(CUP, [{ ...CUP[0], time: "12:46 PM" }, CUP[1], CUP[2]])).toBe(false);
    expect(sameSheet(CUP, [{ ...CUP[0], playerIds: ["a", "b", "c", "e"] }, CUP[1], CUP[2]])).toBe(false);
    expect(sameSheet(CUP, CUP.slice(0, 2))).toBe(false);
  });
});

/**
 * GROUPS WITH CHANGES NOT SAVED ARE NEITHER "THE SHEET YOU SAVED" NOR "THE SHEET THEY HAVE" (29 Dec 2026).
 *
 * She moved a player on a saved sheet, saved nothing, and the line over the groups still said "this is the sheet you saved" beside
 * "Publish this sheet", which publishes the stored groups and not the ones she was looking at. So until the changes are saved or
 * cancelled the line says the draw below is not saved, and that press is not there. Save changes and Cancel are, always: either
 * brings it back, with its box shut.
 */
describe("changes not saved on a saved sheet", () => {
  /** Eleven of them: Group 3 is a three, so it has room. */
  const eleven = field.slice(0, 11);
  const ROOMY: TeeSheetGroup[] = [CUP[0], CUP[1], { ...CUP[2], playerIds: ["i", "j", "k"] }];
  const A_IN_3: TeeSheetGroup[] = [{ ...CUP[0], playerIds: ["b", "c", "d"] }, CUP[1], { ...CUP[2], playerIds: ["i", "j", "k", "a"] }];
  const STAMP = "2026-12-29T20:00:00.000Z";
  const LATER = "2026-12-29T20:05:00.000Z";

  const DRAFT_SAVED = "Saved as a draft — this is the sheet you saved.";
  const DRAFT_MOVED = "Saved as a draft — the draw below is new and not saved. The saved sheet is unchanged until you save this one.";
  const OUT_SAVED = "Published to players — this is the sheet they have.";
  const OUT_MOVED = "Published to players — the draw below is new and not saved. Players still have the published sheet until you save this one.";
  const REDRAW_IT = "Re-draw it to change it.";
  const BOX = "This shows the sheet below to every player, as it is. Publish it?";

  type Screen = Awaited<ReturnType<typeof pressable>>;
  const maker = (more: object = {}) => <FoursomeMaker players={eleven} stageId="s1" savedAt={STAMP} savedStart="tee" savedGroups={ROOMY} canMove {...more} />;
  const shown = (screen: Screen, name: string) => screen.box.all().filter((n) => n.nodeName === "BUTTON" && (n.getAttribute("aria-label") ?? n.textContent).trim() === name).length;
  const offered = (screen: Screen) => shown(screen, "Publish this sheet");
  const press = (screen: Screen, name: string) => screen.press(screen.button(new RegExp(`^\\s*${name}$`)));
  const moveTo = (screen: Screen, who: string, group: number) =>
    screen.fire(screen.find(`Move ${who}`, (n) => n.getAttribute("aria-label") === `Move zz Player ${who} to`), "onChange", { target: { value: String(group - 1) } });
  /** Whatever else is true, the way out is on the screen: the count, Save changes and Cancel. */
  const theWayOut = (screen: Screen, says: string) => {
    expect(screen.text()).toContain(says);
    expect([shown(screen, "Save changes"), shown(screen, "Cancel")], "Save changes and Cancel, one of each").toEqual([1, 1]);
  };

  beforeEach(() => {
    for (const f of Object.values(server)) f.mockReset();
    server.save.mockResolvedValue({ ok: true });
    server.show.mockResolvedValue({ ok: true });
    server.move.mockResolvedValue({ ok: true, said: "" });
  });

  it("CONTROL: with no move the draft is the sheet she saved, and it is offered", async () => {
    const screen = await pressable(maker());
    expect(screen.text()).toContain(`${DRAFT_SAVED} ${REDRAW_IT}`);
    expect(offered(screen)).toBe(1);
    screen.close();
  });

  it("RED M1: a move on a saved draft: the line says the draw below is not saved, and does not send her to the re-draw", async () => {
    const screen = await pressable(maker());
    moveTo(screen, "A", 3);
    theWayOut(screen, "1 change not saved yet.");
    expect(screen.text()).toContain(DRAFT_MOVED);
    expect(screen.text()).not.toContain(DRAFT_SAVED);
    expect(screen.text()).not.toContain(REDRAW_IT);
    screen.close();
  });

  it("RED M2: a move on a published sheet: players still have the published one, and the line says so", async () => {
    const screen = await pressable(maker({ published: true }));
    expect(screen.text(), "CONTROL: before the move").toContain(`${OUT_SAVED} ${REDRAW_IT}`);
    moveTo(screen, "A", 3);
    theWayOut(screen, "1 change not saved yet.");
    expect(screen.text()).toContain(OUT_MOVED);
    expect(screen.text()).not.toContain(OUT_SAVED);
    expect(screen.text()).not.toContain(REDRAW_IT);
    expect(offered(screen)).toBe(0);
    press(screen, "Cancel");
    expect(screen.text()).toContain(`${OUT_SAVED} ${REDRAW_IT}`);
    screen.close();
  });

  it("RED M3: Publish this sheet is not offered over a change not saved, and Cancel brings it back", async () => {
    const screen = await pressable(maker());
    moveTo(screen, "A", 3);
    theWayOut(screen, "1 change not saved yet.");
    expect(offered(screen), "Publish this sheet is offered over groups it would not publish").toBe(0);
    press(screen, "Cancel");
    expect(offered(screen), "the press did not come back").toBe(1);
    expect(screen.text()).toContain(`${DRAFT_SAVED} ${REDRAW_IT}`);
    screen.close();
  });

  it("RED M4: the box is open and she moves somebody: the box goes, and after Cancel the press is back with the box shut", async () => {
    const screen = await pressable(maker());
    press(screen, "Publish this sheet");
    expect(screen.text(), "CONTROL: the box is open").toContain(BOX);
    moveTo(screen, "A", 3);
    expect(screen.text(), "the box still offers to publish the sheet below, as it is").not.toContain(BOX);
    expect(shown(screen, "Publish the tee sheet")).toBe(0);
    theWayOut(screen, "1 change not saved yet.");
    press(screen, "Cancel");
    expect(offered(screen)).toBe(1);
    expect(screen.text(), "the box came back by itself").not.toContain(BOX);
    expect(server.show, "something was published on the way").not.toHaveBeenCalled();
    screen.close();
  });

  it("RED M5: and after Save changes too: the press is back over the sheet with the move in it, with the box shut", async () => {
    const screen = await pressable(maker());
    press(screen, "Publish this sheet");
    moveTo(screen, "A", 3);
    press(screen, "Save changes");
    await act(async () => {});
    expect(server.move).toHaveBeenCalledExactlyOnceWith("s1", STAMP, [expect.objectContaining({ playerId: "a" })]);
    screen.show(maker({ savedAt: LATER, savedGroups: A_IN_3 }));
    await act(async () => {});
    expect(screen.text(), "the box came back by itself").not.toContain(BOX);
    expect(offered(screen)).toBe(1);
    expect(screen.text()).toContain(`${DRAFT_SAVED} ${REDRAW_IT}`);
    screen.close();
  });

  it("CONTROL: move, Save changes, publish: the move is saved, then that sheet is published", async () => {
    const screen = await pressable(maker());
    moveTo(screen, "A", 3);
    press(screen, "Save changes");
    await act(async () => {});
    screen.show(maker({ savedAt: LATER, savedGroups: A_IN_3 }));
    await act(async () => {});
    press(screen, "Publish this sheet");
    press(screen, "Publish the tee sheet");
    await act(async () => {});
    expect(server.show).toHaveBeenCalledExactlyOnceWith("s1", true);
    expect(server.move.mock.invocationCallOrder[0]).toBeLessThan(server.show.mock.invocationCallOrder[0]);
    expect(screen.text()).toContain(`${OUT_SAVED} ${REDRAW_IT}`);
    screen.close();
  });

  it("RED M6: a sheet taken back with a change not saved: once the draw controls are shut, it is not offered until Cancel", async () => {
    const screen = await pressable(maker({ published: true }));
    moveTo(screen, "A", 3);
    screen.press(screen.button(/^\s*Re-draw this sheet/));
    press(screen, "Unpublish");
    await act(async () => {});
    expect(server.show).toHaveBeenCalledExactlyOnceWith("s1", false);
    press(screen, "Close the draw controls");
    theWayOut(screen, "1 change not saved yet.");
    expect(offered(screen)).toBe(0);
    expect(screen.text()).toContain(DRAFT_MOVED);
    press(screen, "Cancel");
    expect(offered(screen)).toBe(1);
    screen.close();
  });

  it("RED M7: a move and the same move back is still two changes not saved: not offered, and Cancel brings it back", async () => {
    const screen = await pressable(maker());
    moveTo(screen, "A", 3);
    moveTo(screen, "A", 1);
    theWayOut(screen, "2 changes not saved yet.");
    expect(offered(screen)).toBe(0);
    press(screen, "Cancel");
    expect(offered(screen)).toBe(1);
    screen.close();
  });

  it("RED M8: a move another desk's sheet has made impossible: still not saved, not offered, and Cancel brings it back", async () => {
    const screen = await pressable(maker());
    moveTo(screen, "A", 3);
    // The other desk put B in Group 3 first, so there is no room for A now.
    screen.show(maker({ savedAt: LATER, savedGroups: [{ ...CUP[0], playerIds: ["a", "c", "d"] }, CUP[1], { ...CUP[2], playerIds: ["i", "j", "k", "b"] }] }));
    await act(async () => {});
    theWayOut(screen, "1 change not saved yet.");
    expect(offered(screen)).toBe(0);
    press(screen, "Cancel");
    expect(offered(screen)).toBe(1);
    screen.close();
  });

  it("RED M9: a draw saved from this screen, the controls shut, then a group moved: not hers, though the deal is the saved one", async () => {
    const screen = await pressable(maker({ savedAt: "", savedStart: "", savedGroups: [] }));
    press(screen, "Save sheet");
    await act(async () => {});
    const sheet = server.save.mock.calls[0][1] as { groups: TeeSheetGroup[] };
    screen.show(maker({ savedGroups: sheet.groups }));
    await act(async () => {});
    press(screen, "Close the draw controls");
    const positions = screen.box.all().filter((n) => n.nodeName === "SELECT" && /position/i.test(n.getAttribute("aria-label") ?? ""));
    expect(positions.length).toBeGreaterThan(0);
    screen.fire(positions[0], "onChange", { target: { value: "1" } });
    await act(async () => {});
    expect(screen.text()).toContain("1 change not saved yet.");
    expect(screen.text()).toContain("the draw below is new and not saved");
    screen.close();
  });

  it("CONTROL: a first Save with the draw controls still open: it is the sheet she saved, with no press and no word of the re-draw", async () => {
    const screen = await pressable(maker({ savedAt: "", savedStart: "", savedGroups: [], canMove: false }));
    press(screen, "Save sheet");
    await act(async () => {});
    expect(server.save).toHaveBeenCalledTimes(1);
    const sheet = server.save.mock.calls[0][1] as { groups: TeeSheetGroup[] };
    for (const now of [null, maker({ savedAt: LATER, savedGroups: sheet.groups })]) {
      if (now) screen.show(now);
      await act(async () => {});
      expect(shown(screen, "Close the draw controls"), "the controls are still open").toBe(1);
      expect(screen.text()).toContain(DRAFT_SAVED);
      expect(offered(screen), "offered beside the open draw controls").toBe(0);
      expect(screen.text()).not.toContain(REDRAW_IT);
    }
    screen.close();
  });

  it.each([
    ["a group has started", { locks: { 0: "Group 1 has teed off." } }],
    ["a two-tee start", { savedStart: "split", savedGroups: [ROOMY[0], { ...ROOMY[1], startHole: 1, time: "12:45 PM" }, ROOMY[2]] }],
    ["a shotgun", { savedStart: "shotgun", savedGroups: ROOMY.map((g, i) => ({ ...g, startHole: i + 1, time: "12:45 PM" })) }],
    ["a withdrawn player still on the sheet", { players: eleven.slice(1) }],
    ["a round of matches", { moveMode: "groups" }],
  ])("CONTROL: %s, and no move: offered as it was", async (_, more) => {
    const screen = await pressable(maker(more));
    expect(offered(screen)).toBe(1);
    expect(screen.text()).toContain(DRAFT_SAVED);
    screen.close();
  });

  it("CONTROL: the tournament is completed meanwhile: nothing can be moved, so the line is about the saved sheet again", async () => {
    const screen = await pressable(maker());
    moveTo(screen, "A", 3);
    const final = "The tournament is completed, so its tee sheets are final.";
    screen.show(maker({ door: final, saveDoor: final }));
    await act(async () => {});
    expect(shown(screen, "Save changes")).toBe(0);
    expect(screen.text()).toContain(DRAFT_SAVED);
    screen.close();
  });
});
