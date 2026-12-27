import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
}));
/** Every stake the screen sent, and what it said it saw. */
const club = vi.hoisted(() => ({ stakes: [] as unknown[] }));
vi.mock("@/app/actions/side-games", () => ({
  saveSideGame: async (_round: string, kind: string, buyInCents: number, _group: string, _players: unknown, press: { saw?: unknown }) => {
    club.stakes.push({ kind, buyInCents, saw: press.saw });
    return { ok: true };
  },
}));

import { ContestsClient } from "@/components/ContestsClient";
import { TypedBeforeLoad } from "@/components/TypedBeforeLoad";
import { useSaveQueue } from "@/components/useSaveQueue";
import { useTypedBoxes, type TypedBoxes } from "@/components/useTypedBoxes";
import { act, pressable, type Pressable } from "./pressable";

/**
 * A FIGURE TYPED BEFORE THE PAGE IS LIVE (27 Dec 2026).
 *
 * On a slow phone the boxes are drawn before the page's script is there, and people type in them. A box that saves when it is left was
 * then taken to have shown what they had typed. Two things came of it, by whether an event of the typing reached the page before the box
 * was left (the typing itself can bring that part of the page to life, and `TypedBeforeLoadSync` sends one a moment after):
 *
 *   it had come   the press said it saw the person's own figure, and was refused: "Removed on another screen"
 *   it had not    the box was left as one nobody had typed in, so the figure was not sent and the box went back to the old one
 *
 * BY HAND: what the person saw is what the row held as the page was drawn, whichever of the two it was. So the figure goes, once, and
 * says it saw that. A value the browser put back in the box is nobody's typing (`TypedBeforeLoad`), and is never sent.
 *
 * The page here is the server's markup first; the page's own first script hears the typing; then React takes the page over.
 */

/** The script the root layout puts at the top of every page, run on this document: what it does as somebody types in `el`. */
function hearsTyping(el: Pressable) {
  const parts = (TypedBeforeLoad() as ReactElement<{ children: ReactNode[] }>).props.children;
  const script = parts.find((p): p is ReactElement<{ dangerouslySetInnerHTML: { __html: string } }> => isValidElement(p) && p.type === "script")!;
  let input: ((e: unknown) => void) | undefined;
  const page = { addEventListener: (type: string, hears: (e: unknown) => void) => void (type === "input" && (input = hears)) };
  new Function("window", "document", script.props.dangerouslySetInnerHTML.__html)({}, page);
  if (!input) throw new Error("CONTROL: the page's first script listens for no typing");
  input({ target: el });
}

let now: TypedBoxes<string>;
let sent: { typed: string; saw: unknown }[] = [];
/** One row; `two`: with a second box for it before the first, as the prize list has one for a desk and one for a phone. */
function Screen({ stored, two = false }: { stored: string; two?: boolean }) {
  const queue = useSaveQueue();
  now = useTypedBoxes(new Map([["a", stored]]), { read: (el) => el.value, write: (value) => value, queue });
  const leave = (typed: string) =>
    now.leave("a", typed, async (saw) => {
      sent.push({ typed, saw: saw((amount) => ({ amount })) });
      return { ok: true };
    });
  const drawn = (label: string) => (
    <input aria-label={label} ref={now.box("a")} onInput={now.typing("a")} defaultValue={stored} onBlur={(e) => void leave(e.currentTarget.value)} />
  );
  return (
    <>
      {two && drawn("the other box")}
      {drawn("the box")}
    </>
  );
}

let screen: Awaited<ReturnType<typeof pressable>>;
const called = (label: string) => (n: Pressable) => n.getAttribute("aria-label") === label;
const box = () => screen.find("the box", called("the box"));
const settled = () => act(() => new Promise<void>((r) => void setTimeout(r, 0)));
/** The page as the server drew it, the keyboard in its box and this in it, typed or put back there by the browser; and then the script. */
async function drawnThen(stored: string, holds: string, { typed = true, two = false } = {}) {
  sent = [];
  screen = await pressable(<Screen stored={stored} two={two} />, (page) => {
    const el = page.find(called("the box"))!;
    if (el.value !== stored) throw new Error(`CONTROL: the server drew "${el.value}" in the box, not "${stored}"`);
    el.focus();
    el.value = holds;
    if (typed) hearsTyping(el);
  });
}
async function leaves() {
  const el = box();
  el.ownerDocument.activeElement = null;
  screen.fire(el, "onBlur");
  await settled();
}
afterEach(() => screen.close());

const HELD = [
  { holds: "nothing", stored: "" },
  { holds: "a figure", stored: "10" },
];
describe("a figure typed before the page is live", () => {
  describe.each(HELD)("the row holds $holds", ({ stored }) => {
    it("no event of the typing comes before the box is left: the figure is sent, and says it saw what the row held", async () => {
      await drawnThen(stored, "5");
      expect(box().value, "the letters went as the page came to life").toBe("5");
      await leaves();
      expect(sent).toEqual([{ typed: "5", saw: { amount: stored } }]);
    });

    it("its event comes just after the page is live: the same", async () => {
      await drawnThen(stored, "5");
      screen.fire(box(), "onInput");
      await leaves();
      expect(sent).toEqual([{ typed: "5", saw: { amount: stored } }]);
    });

    it("begun before the page is live and finished after: one press, and it saw what the row held", async () => {
      await drawnThen(stored, "5");
      box().value = "52";
      screen.fire(box(), "onInput");
      await leaves();
      expect(sent).toEqual([{ typed: "52", saw: { amount: stored } }]);
    });

    it.each([{ two: false }, { two: true }])("another screen changes the row while they are still in the box (a second box for it: $two): the press says what they saw", async ({ two }) => {
      await drawnThen(stored, "5", { two });
      screen.show(<Screen stored="30" two={two} />);
      await settled();
      if (two) expect(screen.find("the other box", called("the other box")).value, "CONTROL: the other box does not show the new figure").toBe("30");
      expect(box().value, "CONTROL: the box with the keyboard in it was written over").toBe("5");
      await leaves();
      expect(sent).toEqual([{ typed: "5", saw: { amount: stored } }]);
    });

    it("CONTROL: the keyboard is in the box and nothing was typed: nothing is sent", async () => {
      await drawnThen(stored, stored, { typed: false });
      await leaves();
      expect(sent).toEqual([]);
    });
  });

  it("the browser put an old 20 back in the box and nobody typed: nothing is sent, and the box shows the 30 the row holds", async () => {
    await drawnThen("30", "20", { typed: false });
    await leaves();
    expect([sent, box().value]).toEqual([[], "30"]);
  });
});

/**
 * THE REAL STAKE BOX: what a game is played for is its stake and its note, one fact. With no event to tell the form when the typing began,
 * the note was not said, and a game played for a ball was refused as one another screen had changed. BY HAND: the person saw the ball.
 */
describe("a stake typed in Prizes before the page is live", () => {
  const game = (buyInCents: number, stakeNote: string) => ({ id: "g1", kind: "birdies", buyInCents, stakeNote, entrantIds: [], pending: [], entryMode: "opt-in" as const, excluded: [] });
  const STAKE = "Stake for Birdie pot";
  const prizes = (games: ReturnType<typeof game>[]) => <ContestsClient roundLabel="Round 1" stageId="s1" headToHead={false} contests={[]} field={[]} sideGames={games} />;
  const theStake = () => screen.find(STAKE, called(STAKE));
  const ROWS = [
    { row: "no such game", games: [], saw: { buyInCents: 0, stakeNote: null } },
    { row: "a game for money", games: [game(1000, "")], saw: { buyInCents: 1000, stakeNote: "" } },
    { row: "a game for a ball", games: [game(0, "a ball")], saw: { buyInCents: 0, stakeNote: "a ball" } },
  ];
  const WAYS = [
    { way: "no event of the typing", then: async () => {} },
    { way: "its event comes just after", then: async () => screen.fire(theStake(), "onInput") },
    { way: "another screen makes it a game for lunch meanwhile", then: async () => (screen.show(prizes([game(0, "lunch")])), await settled()) },
  ];
  describe.each(ROWS)("$row", ({ games, saw }) => {
    it.each(WAYS)("$way: the 5 goes once, and says the stake and the note that were there", async ({ then }) => {
      club.stakes.length = 0;
      screen = await pressable(prizes(games), (page) => {
        const el = page.find(called(STAKE))!;
        el.focus();
        el.value = "5";
        hearsTyping(el);
      });
      await then();
      const el = theStake();
      el.ownerDocument.activeElement = null;
      screen.fire(el, "onBlur", { target: el });
      await settled();
      expect(club.stakes).toEqual([{ kind: "birdies", buyInCents: 500, saw }]);
    });
  });
});
