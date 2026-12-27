import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
}));
/** Every stake the screen sent, and what it said it saw. */
const club = vi.hoisted(() => ({ stakes: [] as unknown[], handicaps: [] as unknown[] }));
/** Every handicap too. */
vi.mock("@/app/actions/tournament", () => ({
  updateSignup: async (_player: string, press: unknown) => {
    club.handicaps.push(press);
    return { ok: true };
  },
}));
vi.mock("@/app/actions/side-games", () => ({
  saveSideGame: async (_round: string, kind: string, buyInCents: number, _group: string, _players: unknown, press: { saw?: unknown }) => {
    club.stakes.push({ kind, buyInCents, saw: press.saw });
    return { ok: true };
  },
}));

import { CasualRoundPanel } from "@/components/CasualRoundPanel";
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
 * BY HAND: what the person saw is what the row held as the page was drawn, whichever of the two it was, unless the browser had put
 * something else back in the box (below). So the figure goes, once, and says it saw that. A value the browser put back in the box is nobody's typing (`TypedBeforeLoad`), and is never sent.
 *
 * The page here is the server's markup first; the page's own first script hears the typing; then React takes the page over.
 */

type Heard = "focusin" | "beforeinput" | "input";
/** The script the root layout puts at the top of every page, run on this document: tells it what happens in a box. */
function theFirstScript() {
  const parts = (TypedBeforeLoad() as ReactElement<{ children: ReactNode[] }>).props.children;
  const script = parts.find((p): p is ReactElement<{ dangerouslySetInnerHTML: { __html: string } }> => isValidElement(p) && p.type === "script")!;
  const listens = new Map<string, (e: unknown) => void>();
  const page = { addEventListener: (type: string, hears: (e: unknown) => void) => void listens.set(type, hears) };
  new Function("window", "document", script.props.dangerouslySetInnerHTML.__html)({}, page);
  if (!listens.has("input")) throw new Error("CONTROL: the page's first script listens for no typing");
  return (type: Heard, el: Pressable) => listens.get(type)?.({ target: el });
}
/** What it does as somebody types in `el`, and nothing else has been heard of the box. */
const hearsTyping = (el: Pressable) => theFirstScript()("input", el);

/**
 * THE BOX SHOWED SOMETHING ELSE THAN THE ROW (the review of 27 Dec 2026). They come back to the page, another desk has made the row 30, and
 * the browser puts the 20 they had back in the box. They change it to 25 before the script is there. BY HAND: they saw 20, so the press
 * says 20, and the club, holding 30, asks. `heard` is what the browser tells of it: the box taken up by a finger or by the page's own code,
 * the letter about to come, the letter. `put` is when the browser puts the old figure back.
 */
const IN_ORDER: Heard[] = ["focusin", "beforeinput", "input"];
function putBackThenTyped(el: Pressable, back: string, typed: string, heard: readonly Heard[] = IN_ORDER, put: "first" | "after the keyboard" = "first") {
  const hears = theFirstScript();
  if (put === "first") el.value = back;
  el.focus();
  if (heard.includes("focusin")) hears("focusin", el);
  el.value = back;
  if (heard.includes("beforeinput")) hears("beforeinput", el);
  if (!heard.includes("input")) return;
  el.value = typed;
  hears("input", el);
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

  /** The page as the server drew it, this done to its box (and the other one), and then the script. */
  async function cameBack(row: string, does: (el: Pressable, other: Pressable) => void, two = false) {
    sent = [];
    screen = await pressable(<Screen stored={row} two={two} />, (page) => does(page.find(called("the box"))!, page.find(called("the other box"))!));
  }
  const EVENT = [
    { event: "no event of the typing comes", then: () => {} },
    { event: "its event comes just after", then: () => void screen.fire(box(), "onInput") },
  ];
  describe.each(EVENT)("the browser put an old figure back, and they typed over it; $event", ({ then }) => {
    it.each([
      { row: "30", back: "20", typed: "25", saw: "20", case: "a 20 over the 30 the row holds" },
      { row: "30", back: "", typed: "25", saw: "", case: "nothing, over the 30" },
      { row: "", back: "20", typed: "25", saw: "20", case: "a 20 where the row holds nothing now" },
      { row: "30", back: "20", typed: "20", saw: "20", case: "a 20, and they typed and came back to it" },
      { row: "10", back: "10", typed: "5", saw: "10", case: "CONTROL: what the row holds" },
    ])("$case: the press says the $saw they saw", async ({ row, back, typed, saw }) => {
      await cameBack(row, (el) => putBackThenTyped(el, back, typed));
      then();
      expect(box().value, "the letters went as the page came to life").toBe(typed);
      await leaves();
      expect(sent).toEqual([{ typed, saw: { amount: saw } }]);
    });

    it.each([
      { way: "the page's own code put the keyboard in, and the browser says no more before the letter", heard: ["focusin", "input"] as const, put: "first" as const },
      { way: "the keyboard was in before the script could hear of it", heard: ["beforeinput", "input"] as const, put: "first" as const },
      { way: "the browser puts the 20 back with the keyboard in the box already", heard: IN_ORDER, put: "after the keyboard" as const },
    ])("$way: the 20 all the same", async ({ heard, put }) => {
      await cameBack("30", (el) => putBackThenTyped(el, "20", "25", heard, put));
      then();
      await leaves();
      expect(sent).toEqual([{ typed: "25", saw: { amount: "20" } }]);
    });

    it("a 20, and they type the 30 the row holds: that is stored already, so nothing is sent", async () => {
      await cameBack("30", (el) => putBackThenTyped(el, "20", "30"));
      then();
      await leaves();
      expect([sent, box().value, now.notSaved("a")]).toEqual([[], "30", null]);
    });

    it("the letters after the first change nothing of it", async () => {
      await cameBack("30", (el) => {
        const hears = theFirstScript();
        el.value = "20";
        el.focus();
        for (const next of ["2", "", "2", "25"]) {
          hears("beforeinput", el);
          el.value = next;
          hears("input", el);
          hears("focusin", el);
        }
      });
      then();
      await leaves();
      expect(sent).toEqual([{ typed: "25", saw: { amount: "20" } }]);
    });

    it("a second box for the row shows the 30: the press says the 20 of the box they typed in", async () => {
      await cameBack("30", (el) => putBackThenTyped(el, "20", "25"), true);
      then();
      expect(screen.find("the other box", called("the other box")).value).toBe("30");
      await leaves();
      expect(sent).toEqual([{ typed: "25", saw: { amount: "20" } }]);
    });
  });

  it("what stood in the box they were in before is not said of this one", async () => {
    await cameBack(
      "30",
      (el, other) => {
        const hears = theFirstScript();
        other.value = "7";
        hears("focusin", other);
        el.focus();
        el.value = "25";
        hears("input", el);
      },
      true,
    );
    await leaves();
    expect(sent).toEqual([{ typed: "25", saw: { amount: "30" } }]);
  });

  it("the keyboard is put in the box and nobody types: nothing is kept on it, nothing is sent, and it shows the 30", async () => {
    let kept: string[] = ["not looked at"];
    await cameBack("30", (el) => {
      const before = Object.keys(el);
      putBackThenTyped(el, "20", "", ["focusin", "beforeinput"]);
      kept = Object.keys(el).filter((k) => !before.includes(k));
    });
    await leaves();
    expect([kept, sent, box().value]).toEqual([[], [], "30"]);
  });

  it("what stood in a password box is not kept on it, and in a text box it is", () => {
    const keptIn = (type: string) => {
      const el = { tagName: "INPUT", type, value: "zz stood" } as unknown as Pressable;
      const hears = theFirstScript();
      hears("focusin", el);
      hears("beforeinput", el);
      el.value = "zz typed";
      hears("input", el);
      return (el as unknown as { __thqStood?: string }).__thqStood;
    };
    expect([keptIn("password"), keptIn("text")]).toEqual([undefined, "zz stood"]);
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

  /** BY HAND: money has no note. A box they saw empty, where the row holds money now, said nothing of a game: neither a stake nor a note. */
  describe.each([
    { back: "20", row: "a game for 30", games: [game(3000, "")], saw: { buyInCents: 2000, stakeNote: "" } },
    { back: "20", row: "a game for lunch", games: [game(0, "lunch")], saw: { buyInCents: 2000, stakeNote: "" } },
    { back: "20", row: "no such game", games: [], saw: { buyInCents: 2000, stakeNote: "" } },
    { back: "", row: "a game for 30", games: [game(3000, "")], saw: { buyInCents: 0, stakeNote: null } },
    { back: "", row: "a game for lunch", games: [game(0, "lunch")], saw: { buyInCents: 0, stakeNote: "lunch" } },
  ])("the browser put \"$back\" back and the row holds $row now", ({ back, games, saw }) => {
    it.each(WAYS.slice(0, 2))("$way: the 25 says the stake they saw, and no note they did not", async ({ then }) => {
      club.stakes.length = 0;
      screen = await pressable(prizes(games), (page) => putBackThenTyped(page.find(called(STAKE))!, back, "25"));
      await then();
      const el = theStake();
      el.ownerDocument.activeElement = null;
      screen.fire(el, "onBlur", { target: el });
      await settled();
      expect(club.stakes).toEqual([{ kind: "birdies", buyInCents: 2500, saw }]);
    });
  });
});

/**
 * THE REAL HANDICAP BOX: what stood in it may be no index at all, emptied or half typed. BY HAND: they saw no index, and the press says so
 * outright. Said as nothing, it is a press that saw nothing to ask about, and another screen's index would be replaced without a word.
 */
describe("a handicap typed on a casual round before the page is live", () => {
  const ANNS = "Ann Zed's handicap";
  it.each([
    { holds: "12", back: "", saw: null, case: "an emptied box put back" },
    { holds: "12", back: "+", saw: null, case: "half an index put back" },
    { holds: "12", back: "20", saw: 20, case: "another index put back" },
    { holds: "12", back: "12", saw: 12, case: "CONTROL: what the row holds" },
    { holds: "60", back: "60", saw: 60, case: "an index the club would not take today, and holds" },
  ])("$case: the 15 says it saw $saw", async ({ holds, back, saw }) => {
    club.handicaps.length = 0;
    const round = <CasualRoundPanel bare stageId="s1" holes={18} scoringBasis="net" players={[{ id: "p1", name: "Ann Zed", handicap: holds }]} />;
    screen = await pressable(round, (page) => putBackThenTyped(page.find(called(ANNS))!, back, "15"));
    const el = screen.find(ANNS, called(ANNS));
    el.ownerDocument.activeElement = null;
    screen.fire(el, "onBlur", { target: el });
    await settled();
    expect(club.handicaps).toEqual([{ handicap: 15, saw: { handicap: saw } }]);
  });
});
