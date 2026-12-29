import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TeeSheetGroup } from "@/lib/domain/tee-sheet";
import { act, pressable } from "./pressable";

/**
 * A SAVE THAT WAS REFUSED, AND WHAT THE TEE TIMES SCREEN SHOWS THEN (M1, 28 Dec 2026).
 *
 * Two desks draw one round. A saves; B saves and is told "The sheet changed while you were choosing. Look again and choose."
 * Golf ruling 4 (decision 9) says what is there to look at: "the sheet redrawn as stored". B's own draw left on the screen, now
 * standing over A's stamp, is one more press from replacing A's sheet with nobody having seen it. The real screen is drawn and
 * pressed here; the page read again is the stored sheet handed to it, as the refusal's own refresh hands it.
 *
 * And Publish to players, pressed over changes that are not saved: the box says so before the press.
 */
const save = vi.hoisted(() => vi.fn());
const move = vi.hoisted(() => vi.fn());
const publish = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/foursomes",
}));
vi.mock("@/app/actions/tee-sheet", () => ({ saveTeeSheet: save, setTeeSheetPublished: vi.fn(), moveInTeeSheet: move }));
vi.mock("@/app/actions/tournament", async (original) => ({ ...(await original<object>()), publishToPlayers: publish }));
// `pressable` has no HTMLElement of its own; the publish box asks one thing of it as it shuts.
vi.stubGlobal("HTMLElement", class {});

const { FoursomeMaker } = await import("@/components/FoursomeMaker");
const { LaunchConfirm } = await import("@/components/launch/LaunchConfirm");
const { useDrawOnScreen } = await import("@/components/next/publish-draw");

const CHANGED = "The sheet changed while you were choosing. Look again and choose.";
const LETTERS = "ABCDEFGHIJKL".split("");
const field = () => LETTERS.map((l, i) => ({ id: l, name: `zz Player ${l}`, handicap: i, seed: i + 1 }));
const groupsOf = (...fours: string[]): TeeSheetGroup[] => fours.map((ids, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: `8:${i}0 AM`, playerIds: ids.split("") }));
/** What desk A saved, and when. Backwards, so no shuffle of B's is it by chance. */
const DESK_A = groupsOf("LKJI", "HGFE", "DCBA");
const A_STAMP = "2026-12-28T08:01:00.000Z";
/** What was stored before either of them began, for the rows that draw again over a sheet. */
const BEFORE = groupsOf("ABCD", "EFGH", "IJKL");
const FIRST_STAMP = "2026-12-28T07:00:00.000Z";

type Screen = Awaited<ReturnType<typeof pressable>>;
const order = (screen: Screen) => [...screen.text().matchAll(/zz Player ([A-L])/g)].map((m) => m[1]).join("");
const stored = (groups: TeeSheetGroup[], savedAt: string) => ({ savedGroups: groups, savedStart: "tee", savedAt });
const maker = (more: object = {}) => <FoursomeMaker players={field()} stageId="s1" savedGroups={[]} isRound1 eventPublished={false} {...more} />;

/** The publish box's half of the press: it saves the draw the screen offers, and says when none is offered. */
function BoxPress() {
  const draw = useDrawOnScreen();
  return <button type="button" onClick={() => void draw?.save()}>{draw ? "zz box saves the draw" : "zz box has no draw"}</button>;
}
const withBox = (more: object = {}) => <>{maker(more)}<BoxPress /></>;

beforeEach(() => {
  for (const f of [save, move, publish]) f.mockReset();
  save.mockResolvedValue({ ok: false, error: CHANGED });
  move.mockResolvedValue({ ok: true });
  publish.mockResolvedValue({ ok: true, said: "" });
});

describe("desk B is refused because desk A saved first (golf ruling 4, decision 9: the sheet redrawn as stored)", () => {
  const LAST = "LKJIHGFEDCBA";

  it("CONTROL: with no refusal and no sheet, B's own draw is on the screen, and it is not A's", async () => {
    const screen = await pressable(maker());
    expect(order(screen).split("").sort().join("")).toBe(LETTERS.join(""));
    expect(order(screen)).not.toBe(LAST);
    screen.close();
  });

  it("RED R2: Save sheet: after the refusal the screen shows A's sheet and says why, and nothing of B's is a press from being stored", async () => {
    const screen = await pressable(maker());
    screen.press(screen.button(/Save sheet/));
    await act(async () => {});
    expect(save).toHaveBeenCalledTimes(1);
    expect(screen.text()).toContain(CHANGED);
    screen.show(maker(stored(DESK_A, A_STAMP)));
    await act(async () => {});
    expect(order(screen), "B's draw is still on the screen, over A's stamp").toBe(LAST);
    expect(screen.text(), "the reason went with the draw").toContain(CHANGED);
    screen.close();
  });

  it("RED R2: the same where B was drawing again over a sheet both of them had", async () => {
    const screen = await pressable(maker(stored(BEFORE, FIRST_STAMP)));
    screen.press(screen.button(/Re-draw this sheet/));
    screen.press(screen.button(/Reshuffle/));
    screen.press(screen.button(/Save sheet/));
    await act(async () => {});
    expect(save.mock.calls[0]?.[3], "CONTROL: B's save says which sheet it was drawn over").toBe(FIRST_STAMP);
    screen.show(maker(stored(DESK_A, A_STAMP)));
    await act(async () => {});
    expect(order(screen)).toBe(LAST);
    screen.close();
  });

  it("RED R2: from the publish box: after the refusal the screen shows A's sheet and offers the box no draw to put over it", async () => {
    const screen = await pressable(withBox());
    screen.press(screen.button("zz box saves the draw"));
    await act(async () => {});
    expect(save).toHaveBeenCalledTimes(1);
    screen.show(withBox(stored(DESK_A, A_STAMP)));
    await act(async () => {});
    expect(order(screen)).toBe(LAST);
    // A's sheet is what is on the screen and what is stored, so the next press of the box saves nothing first.
    expect(screen.button(/^zz box/).textContent).toBe("zz box has no draw");
    screen.close();
  });

  it("CONTROL: refused for another reason, with nothing stored since, B's draw stays where it was", async () => {
    save.mockResolvedValue({ ok: false, error: "That sheet is too large to be one round." });
    const screen = await pressable(maker());
    const mine = order(screen);
    screen.press(screen.button(/Save sheet/));
    await act(async () => {});
    screen.show(maker());
    await act(async () => {});
    expect(order(screen)).toBe(mine);
    expect(screen.text()).toContain("too large");
    screen.close();
  });
});

describe("Publish to players over moves that are not saved", () => {
  const lists = { fixed: [], players: [{ key: "zz", text: "zz what players see" }], open: null } as never;
  const launchOpen = { warnings: [], stepsOpen: 0, steps: 5 } as never;
  const summary = { eventId: "e", name: "zz Medal", dates: "", course: "", overall: "", players: 12, flights: 1, rounds: 1 };
  const both = (more: object) => (
    <>
      {maker({ canMove: true, ...more })}
      <LaunchConfirm summary={summary} launchOpen={launchOpen} lists={lists} drawn={{ stageId: "s1", launchOpen, lists }} onClose={() => {}} />
    </>
  );
  const box = (screen: Screen) => screen.find("the publish box", (x) => x.props.role === "dialog").textContent;
  const moves = (screen: Screen, who: string, to: number) =>
    screen.fire(screen.find(`Move ${who}`, (x) => x.getAttribute("aria-label") === `Move zz Player ${who} to`), "onChange", { target: { value: String(to) } });
  /** Any true way of saying it: unsaved, not saved, won't be saved, aren't saved, does not save. */
  const SAYS_NOT_SAVED = /unsaved|not (?:be )?saved|not save\b|(?:n[’']t|never) (?:be )?saved?\b/i;
  /** Eleven of the twelve in three groups: L has none. */
  const ELEVEN = groupsOf("ABCD", "EFGH", "IJK");

  it("CONTROL: with nothing moved the box does not speak of saving", async () => {
    const screen = await pressable(both(stored(ELEVEN, FIRST_STAMP)));
    expect(box(screen)).not.toMatch(SAYS_NOT_SAVED);
    screen.close();
  });
  it("CONTROL: with everybody in a group and nothing moved, nothing is saved first and the box does not say so", async () => {
    const screen = await pressable(both(stored(BEFORE, FIRST_STAMP)));
    expect(box(screen)).not.toContain("saved first");
    expect(box(screen)).not.toMatch(SAYS_NOT_SAVED);
    screen.close();
  });
  it("CONTROL: with everybody in a group, the moves are saved first and the box says that", async () => {
    // H, alone in the fourth group, goes to join E, F and G.
    const screen = await pressable(both(stored(groupsOf("ABCD", "EFG", "IJKL", "H"), FIRST_STAMP)));
    moves(screen, "H", 1);
    expect(box(screen)).toContain("is saved first");
    expect(box(screen)).not.toMatch(SAYS_NOT_SAVED);
    screen.close();
  });
  it("RED R5: one player has no group and a move is not saved: the box says, before the press, that the move is not saved by it", async () => {
    const screen = await pressable(both(stored(ELEVEN, FIRST_STAMP)));
    moves(screen, "A", 2);
    expect(screen.text(), "CONTROL: the move is on the screen and not stored").toContain("1 change not saved yet.");
    expect(box(screen)).toMatch(SAYS_NOT_SAVED);
    expect(publish, "said before the press").not.toHaveBeenCalled();
    screen.close();
  });
});
