import { startTransition, use, useState, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { unplacedRefusal, type TeeSheetGroup } from "@/lib/domain/tee-sheet";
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
 *
 * And what that press said, once it is no longer so (29 Dec 2026): "…are not published: 2 players have no group." stood on the screen
 * after both had been given one. It is true of the sheet as it was when it was pressed, so it goes on her next press anywhere, on
 * Back, and when the screen is left. No redraw takes it down: the press's own and somebody else's change leave it where it is.
 */
const save = vi.hoisted(() => vi.fn());
const move = vi.hoisted(() => vi.fn());
const publish = vi.hoisted(() => vi.fn());
const showSheet = vi.hoisted(() => vi.fn());
/** The address of the screen, which a row may leave. */
const at = vi.hoisted(() => ({ path: "/foursomes" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => at.path,
}));
vi.mock("@/app/actions/tee-sheet", () => ({ saveTeeSheet: save, setTeeSheetPublished: showSheet, moveInTeeSheet: move }));
vi.mock("@/app/actions/tournament", async (original) => ({ ...(await original<object>()), publishToPlayers: publish }));
// `pressable` has no HTMLElement of its own; the publish box asks one thing of it as it shuts.
vi.stubGlobal("HTMLElement", class {});

const { FoursomeMaker } = await import("@/components/FoursomeMaker");
const { LaunchConfirm } = await import("@/components/launch/LaunchConfirm");
const { sayPublished, useDrawOnScreen } = await import("@/components/next/publish-draw");
const { PublishedLine } = await import("@/components/next/PublishedLine");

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
  for (const f of [save, move, publish, showSheet]) f.mockReset();
  at.path = "/foursomes";
  // The tab remembers the line from one row to the next: said on no screen, it is on none.
  sayPublished("", "");
  save.mockResolvedValue({ ok: false, error: CHANGED });
  move.mockResolvedValue({ ok: true });
  publish.mockResolvedValue({ ok: true, said: "" });
  showSheet.mockResolvedValue({ ok: true });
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
    expect(box(screen)).toContain("Somebody has no group, so publishing does not save the changes on your screen. To keep them, press Cancel and save them first.");
    expect(publish, "said before the press").not.toHaveBeenCalled();
    screen.close();
  });
  it("a later round nobody has drawn: the groups on the screen are the screen's own, and the box does not ask her to save them", async () => {
    const screen = await pressable(both({ stageId: "s2", isRound1: false }));
    expect(order(screen), "CONTROL: a draw is on the screen").toHaveLength(12);
    expect(box(screen)).not.toMatch(SAYS_NOT_SAVED);
    screen.close();
  });
  it("RED R6: a move on a later round is not saved: the box says so, and no more once the move is cancelled or the screen is left", async () => {
    const LATER = "Publishing does not save the changes on your screen. To keep them, press Cancel and save them first.";
    const round2 = { ...stored(groupsOf("ABCD", "EFG", "IJKL", "H"), FIRST_STAMP), stageId: "s2", isRound1: false };
    const publishBox = <LaunchConfirm summary={summary} launchOpen={launchOpen} lists={lists} drawn={{ stageId: "s1", launchOpen, lists }} onClose={() => {}} />;
    const on = (tab: string) => <>{tab === "tee times" && maker({ canMove: true, ...round2 })}{publishBox}</>;
    const screen = await pressable(on("tee times"));
    expect(box(screen), "CONTROL: nothing moved").not.toMatch(SAYS_NOT_SAVED);
    moves(screen, "H", 1);
    expect(screen.text(), "CONTROL: the move is on the screen and not stored").toContain("1 change not saved yet.");
    expect(box(screen)).toContain(LATER);
    expect(box(screen)).not.toContain("Somebody has no group");
    // The bar's own Cancel is drawn above the box's.
    screen.press(screen.find("the bar's Cancel", (x) => x.props.role === "region").all().find((x) => x.nodeName === "BUTTON" && x.textContent.trim() === "Cancel")!);
    expect(box(screen), "the move is cancelled").not.toMatch(SAYS_NOT_SAVED);
    moves(screen, "H", 1);
    expect(box(screen)).toContain(LATER);
    screen.show(on("home"));
    await act(async () => {});
    expect(box(screen), "she has left the Tee times screen").not.toMatch(SAYS_NOT_SAVED);
    screen.close();
  });
});

describe("what Publish to players said, on the Tee times screen, once it is no longer so", () => {
  const lists = { fixed: [], players: [{ key: "zz", text: "zz what players see" }], open: null } as never;
  const launchOpen = { warnings: [], stepsOpen: 0, steps: 5 } as never;
  const summary = { eventId: "e", name: "zz Medal", dates: "", course: "", overall: "", players: 12, flights: 1, rounds: 1 };

  const NOT_OUT = "Published to players. Round 1's tee times are not published: 2 players have no group.";
  const OUT = "Published to players. Tee times are out for Round 1.";
  const REFUSED = "2 players have no group. Put each in a group, or draw the sheet again.";
  const YOURS = "Saved as a draft — this is the sheet you saved.";
  const THEIRS = "Published to players — this is the sheet they have.";

  /** Ten of the twelve in three groups, two places free: K and L have none. */
  const TEN = groupsOf("ABCD", "EFG", "HIJ");
  const ELEVEN = groupsOf("ABCD", "EFGK", "HIJ");
  const TWELVE = groupsOf("ABCD", "EFGK", "HIJL");
  const stampOf = (n: number) => `2026-12-29T20:0${n}:00.000Z`;
  const first = stored(TEN, stampOf(1));

  /** Taken off after every row, passed or not: one left standing would hear the next row's line. */
  let standing: Screen | null = null;
  const draw = async (element: Parameters<typeof pressable>[0]) => (standing = await pressable(element));
  afterEach(() => {
    standing?.close();
    standing = null;
  });

  /** The screen as the console draws it: the line over it, the groups, and (until she is done with it) the publish box. */
  const screenOf = (more: object, box = false) => (
    <>
      <PublishedLine />
      {maker({ canMove: true, eventPublished: true, ...more })}
      {box && <LaunchConfirm summary={summary} launchOpen={launchOpen} lists={lists} drawn={{ stageId: "s1", launchOpen, lists }} onClose={() => {}} />}
    </>
  );
  const line = (screen: Screen) => screen.box.all().filter((n) => n.nodeType === 1 && "data-published-line" in n.props).map((n) => n.textContent.trim()).join(" | ");
  const redraw = async (screen: Screen, more: object, box = false) => {
    screen.show(screenOf(more, box));
    await act(async () => {});
  };
  const pressAnywhere = (screen: Screen) => screen.press(screen.box);
  const pressPublish = (screen: Screen) => screen.press(screen.button(/^\s*Publish to players$/));

  /** Pressed in the box on a tournament not yet published; the server answers, and its redraw says the tournament is published. */
  async function published(more: object, said: string, after: object = more) {
    publish.mockResolvedValue({ ok: true, said });
    const screen = await draw(screenOf({ ...more, eventPublished: false }, true));
    pressPublish(screen);
    await act(async () => {});
    await redraw(screen, after);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(line(screen), "CONTROL: the press's own answer").toBe(said);
    return screen;
  }
  /** "Publish this sheet", refused because two have no group. */
  async function refusedPublish(screen: Screen) {
    showSheet.mockResolvedValue({ ok: false, error: REFUSED });
    screen.press(screen.button(/^\s*Publish this sheet$/));
    screen.press(screen.button(/^\s*Publish the tee sheet$/));
    await act(async () => {});
    expect(screen.text(), "CONTROL: refused, and it says why").toContain(REFUSED);
    showSheet.mockResolvedValue({ ok: true });
  }

  it.each([
    ["the line is said, then the redraw arrives", false],
    ["the redraw arrives, then the line is said", true],
  ])("CONTROL P1: the press's own redraw brings another sheet and keeps the line: %s", async (_, redrawFirst) => {
    let answer: (a: { ok: boolean; said: string }) => void = () => {};
    publish.mockImplementation(() => new Promise((done) => (answer = done)));
    // Nothing was saved: the draw on the screen is saved first, so the redraw brings its stamp, and the sheet is out.
    const screen = await draw(screenOf({ eventPublished: false }, true));
    save.mockResolvedValue({ ok: true });
    pressPublish(screen);
    await act(async () => {});
    expect(publish).toHaveBeenCalledTimes(1);
    const own = { ...stored(TWELVE, stampOf(2)), published: true };
    if (redrawFirst) await redraw(screen, own, true);
    await act(async () => answer({ ok: true, said: OUT }));
    if (!redrawFirst) await redraw(screen, own, true);
    expect(line(screen)).toBe(OUT);
    // And read again, the same: still there.
    await redraw(screen, own);
    expect(line(screen)).toBe(OUT);
  });

  it("CONTROL P2: a move not saved, and a redraw that changes nothing, keep the refusal; the line went as she pressed Publish this sheet", async () => {
    const screen = await published(first, NOT_OUT);
    await refusedPublish(screen);
    await redraw(screen, stored(groupsOf("ABCD", "EFG", "HIJ"), stampOf(1)));
    expect(line(screen)).toBe("");
    expect(screen.text()).toContain(REFUSED);
    screen.fire(screen.find("Move A", (n) => n.getAttribute("aria-label") === "Move zz Player A to"), "onChange", { target: { value: "1" } });
    await act(async () => {});
    expect(screen.text(), "CONTROL: the move is on the screen and not stored").toContain("1 change not saved yet.");
    expect(screen.text()).toContain(REFUSED);
  });

  it("RED P3: she puts one of the two in a group, and one redraw says the tournament is published and brings her new sheet: the line goes", async () => {
    const screen = await published(first, NOT_OUT, { ...first, eventPublished: false });
    pressAnywhere(screen);
    await redraw(screen, stored(ELEVEN, stampOf(2)));
    expect(line(screen), "it still says 2 players have no group").toBe("");
    expect(screen.text()).toContain(YOURS);
  });

  it("RED P4: and the refusal under Publish goes with it, and the draft is said to be hers again", async () => {
    const screen = await published(first, NOT_OUT);
    await refusedPublish(screen);
    await redraw(screen, stored(ELEVEN, stampOf(2)));
    expect(screen.text(), "it still says 2 players have no group").not.toContain(REFUSED);
    expect(screen.text()).toContain(YOURS);
  });

  it("RED P5: both are given one, and nothing is published yet: neither is said", async () => {
    const screen = await published(first, NOT_OUT);
    await refusedPublish(screen);
    await redraw(screen, stored(TWELVE, stampOf(2)));
    expect([line(screen), screen.text().includes(REFUSED)]).toEqual(["", false]);
  });

  it("RED P6: one of the two is taken out of the week and the sheet is as it was: neither is said", async () => {
    const screen = await published(first, NOT_OUT);
    await refusedPublish(screen);
    await redraw(screen, { ...first, players: field().slice(0, 11) });
    expect([line(screen), screen.text().includes(REFUSED)]).toEqual(["", false]);
  });

  it("RED P7: another desk saves a sheet with the same two left out: the line stays until she presses, and goes then", async () => {
    const screen = await published(first, NOT_OUT);
    await redraw(screen, stored(groupsOf("BCD", "EFGA", "HIJ"), stampOf(2)));
    expect(line(screen)).toBe(NOT_OUT);
    pressAnywhere(screen);
    expect(line(screen)).toBe("");
    expect(screen.text()).toContain(YOURS);
  });

  it("RED P8: she gives both one and the sheet is published: the line goes, and the sheet is the one they have", async () => {
    const screen = await published(first, NOT_OUT);
    pressAnywhere(screen);
    await redraw(screen, { ...stored(TWELVE, stampOf(2)), published: true });
    expect(line(screen)).toBe("");
    expect(screen.text()).toContain(THEIRS);
  });

  it("RED P9: the tee times went out with the press and she takes them back: the line no longer says they are out", async () => {
    const whole = stored(TWELVE, stampOf(1));
    const screen = await published(whole, OUT, { ...whole, published: true });
    pressAnywhere(screen);
    await redraw(screen, { ...whole, published: false });
    expect(line(screen)).toBe("");
    expect(screen.text()).toContain(YOURS);
  });

  it("RED P10: Back opens another round on the same screen: the line is not said over its sheet", async () => {
    const screen = await published(first, NOT_OUT);
    screen.heard("popstate");
    await redraw(screen, { ...stored(TWELVE, stampOf(3)), stageId: "s2", isRound1: false });
    expect(line(screen)).toBe("");
  });

  it("RED P11: to another screen and back: it is not said there, and it does not come back", async () => {
    at.path = "/dashboard";
    const screen = await draw(<PublishedLine />);
    act(() => sayPublished("/dashboard", NOT_OUT));
    expect(line(screen), "CONTROL: said where it was pressed").toBe(NOT_OUT);
    at.path = "/foursomes";
    screen.show(<PublishedLine />);
    await act(async () => {});
    expect(line(screen), "CONTROL: said on another screen").toBe("");
    at.path = "/dashboard";
    screen.show(<PublishedLine />);
    await act(async () => {});
    expect(line(screen), "it came back").toBe("");
  });

  /** The page as Next holds it: one it has, or one still on its way. */
  type Page = object | Promise<object>;
  let setPage: (page: Page) => void = () => {};
  function Router({ first }: { first: object }): ReactElement {
    const [page, set] = useState<Page>(first);
    setPage = set;
    return screenOf(page instanceof Promise ? use(page) : page);
  }
  /** As Next answers a press that read the page again: the answer first, then the new page. */
  const answers = (res: object, page: object) => {
    let go: () => void = () => {};
    const answer = new Promise((done) => {
      let settle: (page: object) => void = () => {};
      const coming = new Promise<object>((r) => (settle = r));
      startTransition(() => setPage(coming));
      go = () => {
        done(res);
        void Promise.resolve().then(() => settle(page));
      };
    });
    setTimeout(() => go(), 5);
    return answer;
  };
  const publishSheet = (screen: Screen) => {
    screen.press(screen.button(/^\s*Publish this sheet$/));
    screen.press(screen.button(/^\s*Publish the tee sheet$/));
  };

  it("RED P12: another desk has placed one of the two, and Publish this sheet is refused for the other: it is said, and goes once she is placed", async () => {
    const screen = await draw(<Router first={first} />);
    showSheet.mockImplementation(() => answers({ ok: false, error: unplacedRefusal(1) }, stored(ELEVEN, stampOf(2))));
    publishSheet(screen);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(showSheet).toHaveBeenCalledTimes(1);
    expect(screen.text(), "the redraw did not land").toContain("Group 2");
    expect(screen.text(), "the press was refused and nothing says so").toContain(unplacedRefusal(1));
    // And the last one placed: it goes.
    act(() => setPage(stored(TWELVE, stampOf(3))));
    await act(async () => {});
    expect(screen.text()).not.toContain("no group.");
  });

  it("CONTROL P13: refused for five in a group, and then somebody is placed: that is still so, and it stays", async () => {
    const screen = await draw(<Router first={first} />);
    showSheet.mockResolvedValue({ ok: false, error: "zz five in Group 1" });
    publishSheet(screen);
    await act(async () => {});
    expect(screen.text()).toContain("zz five in Group 1");
    act(() => setPage(stored(ELEVEN, stampOf(2))));
    await act(async () => {});
    expect(screen.text(), "a refusal that is still so was taken down").toContain("zz five in Group 1");
  });
});
