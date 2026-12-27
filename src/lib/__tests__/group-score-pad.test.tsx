import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { HoleByHoleCard, type CardPlayer } from "@/components/HoleByHoleCard";
import { GroupScoring, type PartnerSave } from "@/components/GroupScoring";
import { figuresOf } from "@/lib/domain/phone-card";
import { act, pressable } from "./pressable";
import { readSource } from "./source";
import { declarationsOf } from "./token-contrast";

/**
 * THE GROUP'S SCORE PAD (C2b, 11 Dec 2026): one press a score for four, and never a score nobody pressed, nor one on
 * the wrong card. Real React with real timers (`pressable.ts`), so the gaps between taps are the thing under test.
 * Order on its own is `card-cursor.test.ts`; sizes, the first frame and the stored rows are `e2e/group-score-pad.spec.ts`.
 */

const heard = vi.hoisted(() => ({ say: null as null | ((t: string) => void) }));
vi.mock("@/lib/dictation", () => ({
  startDictation: (h: { onTranscript: (t: string) => void; onEnd: () => void }) => {
    heard.say = (t) => (h.onTranscript(t), h.onEnd());
    return { stop: () => {} };
  },
}));
vi.mock("@/app/actions/tournament", () => ({ saveScorecard: vi.fn() }));

type Cards = Record<string, (number | null)[]>;
type Extra = Partial<Parameters<typeof HoleByHoleCard>[0]>;
const PARS = [4, 5, 3, 4, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 5, 3, 4];
const FOUR: CardPlayer[] = ["Ann", "Ben", "Cy", "Dee"].map((n) => ({ id: n, name: `${n} Zz` }));
const blank = (holes = 18) => new Array(holes).fill(null) as (number | null)[];
const blanks = (players = FOUR, holes = 18): Cards => Object.fromEntries(players.map((p) => [p.id, blank(holes)]));

/** The parent every screen is: it keeps the cards and takes each press. */
const kept = { cards: {} as Cards, picks: {} as Record<string, boolean[]>, sent: [] as unknown[][], put: (() => {}) as (c: Cards) => void };
function Holder({ start, ...more }: { start: Cards } & Extra) {
  const [cards, setCards] = useState(start);
  const [picks, setPicks] = useState<Record<string, boolean[]>>({});
  kept.cards = cards;
  kept.picks = picks;
  kept.put = setCards;
  const write = (id: string, hole: number, v: number | null) => setCards((c) => ({ ...c, [id]: c[id].map((x, i) => (i === hole ? v : x)) }));
  return (
    <HoleByHoleCard
      players={FOUR}
      holes={18}
      pars={PARS}
      yards={[]}
      strokeIndex={[]}
      cards={cards}
      onSet={(id, hole, v) => {
        kept.sent.push([id, hole + 1, v]);
        write(id, hole, v);
      }}
      {...more}
      {...(more.onPickUp
        ? {
            pickedUp: picks,
            onPickUp: (id: string, hole: number, on: boolean) => {
              kept.sent.push([id, hole + 1, on ? "X" : "not X"]);
              setPicks((p) => ({ ...p, [id]: Array.from({ length: 18 }, (_, i) => (i === hole ? on : p[id]?.[i] === true)) }));
              if (on) write(id, hole, null);
            },
          }
        : {})}
    />
  );
}

let drawn: Awaited<ReturnType<typeof pressable>> | null = null;
async function open(start: Cards = blanks(), more: Extra = {}) {
  const on = (drawn = await pressable(<Holder start={start} {...more} />));
  const pad = () => on.find("pad", (n) => n.getAttribute("class") === "sc-pad");
  const key = (figure: number) => pad().all().find((n) => n.nodeName === "BUTTON" && n.firstChild?.textContent === String(figure))!;
  return {
    ...on,
    key,
    tap: (figure: number) => on.press(key(figure)),
    wait: (ms: number) => act(() => void vi.advanceTimersByTime(ms)),
    /** A tap, and the whole time a person leaves before the next. */
    score: (figure: number) => {
      on.press(key(figure));
      act(() => void vi.advanceTimersByTime(450));
    },
    /** What the pad says it scores: "Ben, hole 1". */
    scores: () => pad().getAttribute("aria-label")!.replace("Score for ", ""),
    tile: (name: string) => on.button(new RegExp(`^${name} Zz, hole `)),
    other: () => on.find("Other", (n) => n.nodeName === "INPUT"),
    again: (extra: Extra) => on.show(<Holder start={start} {...more} {...extra} />),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  kept.sent = [];
  heard.say = null;
});
afterEach(() => {
  drawn?.close();
  drawn = null;
  vi.useRealTimers();
});

describe("one press a score, for everybody on the card", () => {
  it("four players, eighteen pars: 72 presses where it was 89, Next never pressed, every card as it was pressed", async () => {
    const c = await open();
    let presses = 0;
    for (let h = 0; h < 18; h += 1) {
      for (const p of FOUR) {
        expect(c.scores()).toBe(`${p.id}, hole ${h + 1}`);
        c.score(PARS[h]);
        presses += 1;
      }
    }
    expect(presses).toBe(72);
    for (const p of FOUR) expect(kept.cards[p.id], p.id).toEqual(PARS);
    expect(c.scores(), "the last hole keeps the last player").toBe("Dee, hole 18");
    expect(kept.sent, "one write a press").toHaveLength(72);
  });

  it.each([
    ["a par 3", [3], [1, 2, 3, 4, 5, 6, 7]],
    ["a par 4", [4], [2, 3, 4, 5, 6, 7, 8]],
    ["a par 5", [5], [3, 4, 5, 6, 7, 8, 9]],
    ["a par 6", [6], [4, 5, 6, 7, 8, 9, 10]],
    ["a hole with no par", [], [2, 3, 4, 5, 6, 7, 8]],
  ])("on %s every key stores the figure it shows, for the player it names", async (_, pars, figures) => {
    for (const f of figures) {
      kept.sent = [];
      const c = await open(blanks(FOUR, 1), { pars, holes: 1 });
      c.press(c.tile("Cy"));
      expect(c.scores()).toBe("Cy, hole 1");
      c.tap(f);
      expect(kept.sent).toEqual([["Cy", 1, f]]);
      expect(c.tile("Cy").textContent, "and the tile shows that figure").toMatch(new RegExp(`${f}$`));
      c.close();
      drawn = null;
    }
  });
});

describe("a double tap is one score", () => {
  it.each([120, 200, 300, 399])("a second tap %i ms after the first leaves a par a par, and the next player blank", async (gap) => {
    const c = await open();
    c.tap(4);
    c.wait(gap);
    c.tap(4);
    c.wait(1_000);
    expect(kept.cards.Ann[0], "the par became something else").toBe(4);
    expect(kept.cards.Ben[0], "the second tap scored the next player").toBeNull();
    expect(c.scores()).toBe("Ben, hole 1");
  });

  it("CONTROL: 450 ms later it is the next player's score", async () => {
    const c = await open();
    c.tap(4);
    c.wait(450);
    c.tap(5);
    expect([kept.cards.Ann[0], kept.cards.Ben[0]]).toEqual([4, 5]);
  });

  it("on the press that finishes the hole, the next hole stays blank; the note names who or which hole", async () => {
    const c = await open();
    c.tap(4);
    c.wait(300);
    expect(c.key(4).props["aria-disabled"]).toBe("true");
    c.tap(4);
    expect(c.text()).toContain("Ben: that tap came too fast to count. Tap again.");
    c.wait(700);
    for (let i = 0; i < 2; i += 1) c.score(4);
    c.tap(4);
    c.wait(300);
    c.tap(4);
    expect(c.text()).toContain("Hole 2: that tap came too fast to count. Tap again.");
    expect(Object.values(kept.cards).map((s) => s.slice(0, 2))).toEqual(FOUR.map(() => [4, null]));
    expect(kept.sent).toHaveLength(4);
  });

  it("on a phone held up for half a second, the card moves late and the second tap is still dropped", async () => {
    const c = await open();
    c.tap(4);
    // The script did not run for 500 ms: the timer fires late, and the second touch is read straight after it.
    vi.setSystemTime(Date.now() + 500);
    c.wait(160);
    expect(c.scores(), "CONTROL: the light has moved").toBe("Ben, hole 1");
    c.tap(4);
    expect(kept.cards.Ben[0]).toBeNull();
    c.wait(240);
    c.tap(4);
    expect(kept.cards.Ben[0], "and the pad is back 240 ms after the move").toBe(4);
  });

  it("the tile's name and Next end the window at once: they are decisions", async () => {
    const c = await open();
    c.tap(4);
    c.wait(200);
    c.press(c.tile("Cy"));
    c.tap(6);
    expect(kept.cards.Cy[0]).toBe(6);
  });
});

describe("putting a score right", () => {
  it("a slip put right before the card moves is that player's, and the card still moves on", async () => {
    const c = await open();
    for (let i = 0; i < 3; i += 1) c.score(4);
    c.tap(4);
    c.wait(100);
    c.tap(5);
    c.wait(450);
    expect(kept.cards.Dee[0]).toBe(5);
    expect(c.scores(), "the slip finished the hole, so the correction found it finished and stayed").toBe("Ann, hole 2");
  });

  it("an earlier player, hole finished: only that cell changes and nothing moves", async () => {
    const c = await open();
    for (let i = 0; i < 4; i += 1) c.score(4);
    c.press(c.button(/Previous/));
    expect(c.scores()).toBe("Ann, hole 1");
    c.press(c.tile("Cy"));
    expect(c.key(4).props["aria-pressed"], "their score is the filled key").toBe(true);
    c.score(6);
    c.wait(1_000);
    expect(c.scores()).toBe("Cy, hole 1");
    expect(FOUR.map((p) => kept.cards[p.id][0])).toEqual([4, 4, 6, 4]);
    expect(FOUR.map((p) => kept.cards[p.id][1])).toEqual([null, null, null, null]);
  });

  it("mid-hole, the light goes on to whoever has nothing, and comes back to one left out", async () => {
    const c = await open();
    c.score(4);
    c.press(c.button(/Cy Zz, hole/));
    c.score(5);
    expect(c.scores()).toBe("Dee, hole 1");
    c.score(4);
    expect(c.scores(), "Ben was left out").toBe("Ben, hole 1");
    c.press(c.button(/Next/));
    expect(c.scores()).toBe("Ann, hole 2");
    expect(c.text()).toContain("Hole 1: Ann 4, Ben no score yet, Cy 5, Dee 4");
  });

  const type = (c: Awaited<ReturnType<typeof open>>, ...values: string[]) => {
    for (const value of values) c.fire(c.other(), "onChange", { target: { value } });
  };

  it("a 10 is typed for the lit player: the 1 waits for what follows, the 10 finishes the hole, and no Enter is needed", async () => {
    const c = await open();
    for (let i = 0; i < 3; i += 1) c.score(4);
    type(c, "1");
    c.wait(1_000);
    expect(c.scores(), "the light moved on a 1 that was going to be a 10").toBe("Dee, hole 1");
    expect(c.other().getAttribute("aria-label")).toBe("Strokes for Dee Zz on hole 1");
    type(c, "10");
    c.wait(450);
    expect(kept.cards.Dee[0]).toBe(10);
    expect(c.scores()).toBe("Ann, hole 2");
  });

  it("with Ann's 10 typed, the next key is Ben's score and not Ann's", async () => {
    const c = await open();
    type(c, "1", "10");
    c.wait(450);
    c.tap(5);
    expect([kept.cards.Ann[0], kept.cards.Ben[0]]).toEqual([10, 5]);
  });

  it.each([
    ["1", "Ann"], ["2", "Ann"], ["3", "Ann"], ["4", "Ben"], ["9", "Ben"], ["12", "Ben"], ["30", "Ben"],
  ])("typed %s, the pad is then %s's: only a figure no digit can follow moves the light", async (value, then) => {
    const c = await open();
    type(c, value);
    c.wait(1_000);
    expect(kept.cards.Ann[0]).toBe(Number(value));
    expect(c.scores()).toBe(`${then}, hole 1`);
  });

  it("a typed 1 is finished by Enter, and lights the next", async () => {
    const c = await open();
    type(c, "1");
    c.fire(c.other(), "onKeyDown", { key: "Enter" });
    c.wait(450);
    expect(kept.cards.Ann[0]).toBe(1);
    expect(c.scores()).toBe("Ben, hole 1");
  });

  it("a digit that follows the light to the next player is dropped with its note, like any tap that came too fast", async () => {
    const c = await open();
    type(c, "4");
    c.wait(300);
    type(c, "5");
    expect([kept.cards.Ann[0], kept.cards.Ben[0]]).toEqual([4, null]);
    expect(c.text()).toContain("Ben: that tap came too fast to count. Tap again.");
  });

  it("typed over a score on a finished hole, nothing moves; and one player's card waits for Enter or Next", async () => {
    const c = await open();
    for (let i = 0; i < 4; i += 1) c.score(4);
    c.press(c.button(/Previous/));
    type(c, "9");
    c.wait(1_000);
    expect(c.scores()).toBe("Ann, hole 1");
    c.close();
    const solo = await open(blanks(FOUR.slice(0, 1)), { players: FOUR.slice(0, 1) });
    type(solo, "9");
    solo.wait(1_000);
    expect(solo.other().getAttribute("aria-label")).toBe("Strokes on hole 1");
  });

  it("a 1, 2 or 3 typed says the card is waiting, in the room it always holds; the next digit, a tap or the move on clears it", async () => {
    const c = await open();
    const waiting = "Ann: 1 so far. Type another digit for 10 or more, or tap the next name.";
    const line = () => c.find("waiting", (n) => n.getAttribute("data-waiting-digit") !== null);
    expect(line().textContent, "held, and empty, before any digit").toBe("");
    expect(readSource("src/components/HoleByHoleCard.tsx").split("<p data-waiting-digit")[1].split(">")[0], "two lines held").toContain("minHeight: 42");
    expect(line().getAttribute("aria-live")).toBe("polite");
    type(c, "1");
    expect(line().textContent).toBe(waiting);
    type(c, "10");
    expect(line().textContent, "the next digit").toBe("");
    c.wait(450);
    expect(c.scores()).toBe("Ben, hole 1");
    type(c, "2");
    expect(line().textContent).toBe("Ben: 2 so far. Type another digit for 10 or more, or tap the next name.");
    c.press(c.tile("Cy"));
    expect(line().textContent, "a tap on a name").toBe("");
    type(c, "4");
    expect(line().textContent, "a figure no digit follows is not waiting").toBe("");
  });

  it("after the pad moves on, the live line names who is lit now", async () => {
    const c = await open();
    type(c, "4");
    c.wait(450);
    expect(c.text()).toContain("Ann 4, par. Now Ben.");
    expect(c.scores()).toBe("Ben, hole 1");
  });

  it("Other opened straight after a key is for the player just pressed: the card does not move under it", async () => {
    const c = await open();
    c.tap(4);
    c.wait(100);
    c.fire(c.other(), "onFocus");
    c.wait(1_000);
    expect(c.scores()).toBe("Ann, hole 1");
  });

  it("a score still under the caret when Enter moves on is selected, so the next figure replaces it", async () => {
    const c = await open({ ...blanks(), Ann: [4, 5, ...blank(16)] }, { meId: "Ben", startHole: 1 });
    c.press(c.tile("Dee"));
    c.box.ownerDocument.activeElement = c.other();
    const before = c.other().selected;
    c.press(c.tile("Ann"));
    expect(c.other().selected).toBeGreaterThan(before);
  });
});

describe("a pick-up", () => {
  const picks: Extra = { onPickUp: () => {}, pickedUp: {} };

  it("is that player's press: it lights the next, finishes the hole, and is read back as X", async () => {
    const c = await open(blanks(), picks);
    for (let i = 0; i < 3; i += 1) c.score(4);
    c.press(c.button("Dee Zz picked up on hole 1"));
    c.wait(450);
    expect(kept.sent.at(-1)).toEqual(["Dee", 1, "X"]);
    expect(c.scores()).toBe("Ann, hole 2");
    expect(c.text()).toContain("Hole 1: Ann 4, Ben 4, Cy 4, Dee X");
    expect(c.button("Hole 1, complete"), "a hole finished by picking up read as unfinished").toBeTruthy();
  });

  it.each([100, 300])("a second tap %i ms later does not take it back", async (gap) => {
    const c = await open(blanks(FOUR.slice(0, 1), 1), { ...picks, players: FOUR.slice(0, 1), holes: 1 });
    c.press(c.button("Ann Zz picked up on hole 1"));
    c.wait(gap);
    c.press(c.button("Ann Zz picked up on hole 1"));
    expect(kept.sent).toEqual([["Ann", 1, "X"]]);
    // CONTROL: a person who means it can.
    c.wait(450);
    c.press(c.button("Ann Zz picked up on hole 1"));
    expect(kept.sent.at(-1)).toEqual(["Ann", 1, "not X"]);
  });

  it("a 6 nobody called a pick-up is a 6, and a pick-up is an X whatever figure is recorded beside it", () => {
    const html = renderToStaticMarkup(
      <HoleByHoleCard players={FOUR.slice(0, 2)} holes={1} pars={[4]} yards={[]} strokeIndex={[]} cards={{ Ann: [6], Ben: [6] }} pickedUp={{ Ann: [false], Ben: [true] }} onPickUp={() => {}} onSet={() => {}} />,
    );
    expect(html).toContain('aria-label="Ann Zz, hole 1, par 4: 6, double bogey"');
    expect(html).toMatch(/is-double">6<\/b>/);
    expect(html).toContain('aria-label="Ben Zz, hole 1, par 4: picked up');
    expect(html).toMatch(/<b class="sc-score">X<\/b>/);
  });
});

describe("what arrives while a thumb is on the pad", () => {
  it("a partner's score from their own phone does not move the light", async () => {
    const c = await open();
    c.press(c.tile("Cy"));
    act(() => kept.put({ ...kept.cards, Cy: [7, ...blank(17)] }));
    expect(c.scores(), "the key under the thumb is now somebody else's").toBe("Cy, hole 1");
  });

  it("the lit partner signs: the pad is the next player's, and a tap already on its way is dropped", async () => {
    const c = await open();
    c.press(c.tile("Cy"));
    c.again({ players: FOUR.map((p) => (p.id === "Cy" ? { ...p, signed: true } : p)) });
    expect(c.scores()).toBe("Ann, hole 1");
    c.tap(5);
    expect(kept.sent).toEqual([]);
    c.wait(450);
    c.tap(5);
    expect(kept.sent).toEqual([["Ann", 1, 5]]);
    expect(c.tile("Cy").props.disabled).toBe(true);
    expect(c.text()).toContain("Cy’s card is signed or flagged, so it takes no score here. If it is wrong, tell them or the committee.");
  });

  it("another group on the same screen opens on its own first player", async () => {
    const c = await open({ ...blanks(), Eve: blank(), Fay: blank() });
    c.score(4);
    c.again({ players: [{ id: "Eve", name: "Eve Zz" }, { id: "Fay", name: "Fay Zz" }] });
    c.wait(450);
    c.tap(5);
    expect(kept.sent.at(-1)).toEqual(["Eve", 1, 5]);
  });

  it("another match is another card: both call their players A and B, so the card is told which match it is", async () => {
    const sides = [{ id: "A", name: "Ann Zz" }, { id: "B", name: "Ben Zz" }];
    const c = await open({ A: blank(), B: blank() }, { players: sides });
    c.press(c.button(/^Ben Zz, hole/));
    c.again({ players: [{ id: "A", name: "Cy Zz" }, { id: "B", name: "Dee Zz" }] });
    expect(c.scores(), "CONTROL: by the ids alone it cannot tell").toBe("Dee, hole 1");
    const entry = readSource("src/components/ScoreEntryClient.tsx");
    expect(entry.split("<HoleByHoleCard"), "one card for a match").toHaveLength(2);
    expect(entry.split("<HoleByHoleCard")[1].split("/>")[0]).toContain("key={active.id}");
  });

  it("every card signed: no pad, and nothing to press on a name", async () => {
    const c = await open({ Ann: [4], Ben: [5] }, { holes: 1, players: FOUR.slice(0, 2).map((p) => ({ ...p, signed: true })) });
    expect(c.box.all().filter((n) => n.getAttribute("class") === "sc-pad")).toHaveLength(0);
    expect(c.box.all().filter((n) => n.getAttribute("class") === "sc-tile" && !n.props.disabled)).toHaveLength(0);
  });

  it("a hole that was spoken stays to be read, and so does the tap that fixes it; a signed card is not said to have taken one", async () => {
    const c = await open(blanks(), { voice: true, players: FOUR.map((p) => (p.id === "Dee" ? { ...p, signed: true } : p)) });
    c.press(c.button("Say the scores for hole 1"));
    act(() => heard.say!("four five three four"));
    expect(c.text()).toContain("— Ann 4, Ben 5, Cy 3. Check them. Tap a name to fix one.");
    expect(kept.cards.Dee[0]).toBeNull();
    c.press(c.tile("Ben"));
    c.score(6);
    expect(c.scores()).toBe("Ben, hole 1");
    expect(kept.cards.Ben[0]).toBe(6);
  });

  it("and straight on the player who was lit, whose place was opened before the hole was spoken", async () => {
    const c = await open(blanks(), { voice: true });
    c.press(c.button("Say the scores for hole 1"));
    act(() => heard.say!("four five three four"));
    c.score(5);
    expect(c.scores(), "the hole moved on while it was being checked").toBe("Ann, hole 1");
  });
});

describe("no key moves under a press", () => {
  const two = FOUR.slice(0, 2);
  const card = (more: Extra = {}, cards: Cards = blanks(two)) =>
    renderToStaticMarkup(<HoleByHoleCard players={two} holes={18} pars={PARS} yards={[]} strokeIndex={[]} cards={cards} onSet={() => {}} {...more} />);
  const none = new Array(18).fill("none");
  const syncLine = (html: string) => /<div class="sc-sync">(.*?)<\/div>/.exec(html)?.[1] ?? "not drawn";

  it.each([["a group", two], ["one player", two.slice(0, 1)]])("%s: a refusal is said under the pad, in the line's own room, once", (_, players) => {
    const last = { players, holes: 1, refusal: "This round is closed." };
    const html = card({ ...last, sync: ["refused"] }, { Ann: [5], Ben: [4] });
    expect(syncLine(html), "the line under the pad says it").toContain("This round is closed.");
    expect(html.indexOf("This round is closed."), "CONTROL: the refusal is on the screen").toBeGreaterThan(0);
    expect(html.match(/data-hole-sync=/g), "said once").toHaveLength(1);
    expect(html.indexOf('data-hole-sync="refused"')).toBeGreaterThan(html.indexOf('class="sc-pad"'));
    // CONTROL: the two quiet states are still above, where they were.
    const sent = card({ ...last, sync: ["sent"] }, { Ann: [5], Ben: [4] });
    expect(syncLine(sent)).toContain("Sent");
    expect(sent.match(/data-hole-sync=/g)).toHaveLength(1);
  });

  it("the players' tiles are ONE ROW ABOVE the pad, 52px high, and the lit name's line is under it: no name can move a key", () => {
    const html = card();
    expect(html.indexOf('class="sc-tiles"'), "CONTROL: the tiles are drawn").toBeGreaterThan(0);
    expect(html.indexOf('class="sc-tiles"')).toBeLessThan(html.indexOf('class="sc-pad"'));
    expect(html.indexOf('class="sc-who"'), "the lit name's line is under the keys").toBeGreaterThan(html.indexOf('class="sc-pad"'));
    const synced = card({ sync: none });
    expect(synced.indexOf('class="sc-sync"'), "CONTROL: the sync line is drawn").toBeGreaterThan(0);
    expect(synced.indexOf('class="sc-sync"')).toBeGreaterThan(synced.indexOf('class="sc-who"'));
    const css = readSource("src/app/design-system.css");
    expect(declarationsOf(css, ".sc-tile")).toMatchObject({ height: "52px" });
    expect(declarationsOf(css, ".sc-tile > span")).toMatchObject({ "white-space": "nowrap", "text-overflow": "ellipsis" });
  });

  it("a refusal said under the pad scrolls itself into view, clear of the tab bar (honest-card.spec: a 568px phone)", () => {
    const src = readSource("src/components/HoleByHoleCard.tsx");
    expect(src).toMatch(/if \(refusedHere\) sayHere\.current\?\.scrollIntoView\?\.\(\{ block: "nearest" \}\)/);
    expect(src).toContain('<div ref={sayHere} className="sc-sync">');
    expect(declarationsOf(readSource("src/app/design-system.css").replace(/@media[^{]*\{[^{}]*\{[^}]*\}\s*\}/, ""), ".sc-sync")).toMatchObject({ "scroll-margin-bottom": "96px" });
  });

  it("the group holds the sync line's room on a blank hole", () => {
    expect(syncLine(card({ sync: none }))).toBe("");
  });

  it("the lit name holds the room of the longest name and the most shots", () => {
    const players: CardPlayer[] = [
      { id: "Ann", name: "Ann Zz", shotsOn: (h) => (h === 5 ? 2 : h === 6 ? 1 : 0) },
      { id: "Ben", name: "Ben Zz", shotsOn: (h) => (h === 0 ? -1 : 0) },
    ];
    const html = card({ players });
    expect([...html.matchAll(/<span aria-hidden="true" data-room="([^"]*)"/g)].map((m) => m[1])).toEqual(["Ann · •• 2 shots", "Ben · + 1 shot given back"]);
    const css = readSource("src/app/design-system.css");
    expect(declarationsOf(css, ".sc-who > [data-room]::after")).toMatchObject({ content: "attr(data-room)", visibility: "hidden" });
    // Laid over one another: side by side or one under the other they would hold no room at all.
    expect(declarationsOf(css, ".sc-who > *")).toMatchObject({ "grid-area": "1 / 1" });
    // A tile says a name and a score and nothing else: no progress, no room held for it.
    expect(html.slice(html.indexOf('class="sc-tiles"'), html.indexOf('class="sc-pad"'))).not.toMatch(/no score yet|thru |<small|data-room/);
  });

  it("the lit tile is drawn inside its edge: the light moving re-wraps no name", () => {
    const lit = declarationsOf(readSource("src/app/design-system.css"), '.sc-tile[aria-current="true"]');
    expect(Object.keys(lit).sort()).toEqual(["border-color", "box-shadow"]);
    expect(lit["box-shadow"]).toMatch(/^inset /);
  });

  it("a signature is said under the pad, and a pin sheet with a hole missing keeps its line", () => {
    const signed = card({ players: [two[0], { ...two[1], signed: true }] });
    expect(signed.indexOf("Ben’s card is signed")).toBeGreaterThan(signed.indexOf('class="sc-pad"'));
    expect(card({ pins: [null, "back-left"] as unknown as Extra["pins"] })).toContain("min-height:1.45em");
  });

  it("the round code's totals and a match's standing hold their line above the pad", () => {
    const play = readSource("src/components/PlayCardStep.tsx");
    expect(play).toContain('minWidth: "3ch"');
    expect(play, "a refusal beside the count wrapped the line").toContain('"Not saved" : `${filledHoles}/${holeCount} holes`');
    expect(readSource("src/components/MatchStrokeKeeper.tsx")).toContain('minHeight: "2.8em"');
  });
});

describe("the tiles", () => {
  it("say the whole of it to a screen reader, and which is lit; the press is announced, quietly", async () => {
    const c = await open(blanks(), { players: FOUR.map((p) => ({ ...p, shotsOn: (h: number) => (h > 0 ? 0 : p.id === "Ben" ? 1 : p.id === "Cy" ? -1 : p.id === "Dee" ? -2 : 0) })) });
    c.score(5);
    expect(c.button("Ann Zz, hole 1, par 4: 5, bogey")).toBeTruthy();
    expect(c.button("Ben Zz, hole 1, par 4: not scored, receives 1 shot").getAttribute("aria-current")).toBe("true");
    expect(c.button("Cy Zz, hole 1, par 4: not scored, gives back 1 shot")).toBeTruthy();
    expect(c.button("Dee Zz, hole 1, par 4: not scored, gives back 2 shots")).toBeTruthy();
    expect(c.text()).toContain("Ann 5, bogey. Now Ben.");
    for (let i = 0; i < 2; i += 1) c.score(4);
    c.score(6);
    expect(c.text()).toContain("Dee 6, double bogey. Now hole 2, Ann.");
    expect(c.box.all().filter((n) => n.getAttribute("role") === "status")).toHaveLength(0);
  });

  it("no stepper is left anywhere in the app", () => {
    expect(readSource("src/components/HoleByHoleCard.tsx")).not.toMatch(/One (more|fewer) stroke|Somebody picked up|dense/);
  });
});

describe("a partner's card that changed on their own phone", () => {
  it("is not written over by a hole pressed while the last save was still out", async () => {
    const answers: Array<(a: Awaited<ReturnType<PartnerSave>>) => void> = [];
    const sent: (number | null)[][] = [];
    const save: PartnerSave = (_stage, _id, strokes) => {
      sent.push(figuresOf(strokes));
      return new Promise((resolve) => answers.push(resolve));
    };
    const on = (drawn = await pressable(
      <GroupScoring
        stageId="s1" holes={3} pars={[4, 4, 4]} yards={[]} strokeIndex={[]} me={{ id: "me", name: "Ann Zz" }} myStrokes={[4, 4, 4]} onSetMine={() => {}} mySeenOn={() => null}
        mySync={["sent", "sent", "sent"]} partners={[{ id: "ben", name: "Ben Zz", strokes: [null, null, null], revision: "r0" }]} holding={() => false} savePartner={save}
      />,
    ));
    const key = (figure: number) => on.find("pad", (n) => n.getAttribute("class") === "sc-pad").all().find((n) => n.nodeName === "BUTTON" && n.firstChild?.textContent === String(figure))!;
    const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    on.press(on.button(/^Hole 1,/));
    on.press(key(5));
    await wait(700);
    expect(sent, "CONTROL: the first save is out").toEqual([[5, null, null]]);
    on.press(on.button(/^Hole 2,/));
    on.press(key(6));
    await wait(100);
    // The answer: Ben has been keeping his own card, and it says otherwise.
    await act(async () => answers[0]({ ok: false, conflict: { revision: "r9", strokes: [3, 3, 3] } }));
    await wait(5_000);
    expect(sent, "this phone's card went over Ben's own").toHaveLength(1);
    expect(on.text()).toContain("Ben’s card was changed at the club or on another phone. Hole 1 is now 3, you had 5; hole 2 is now 3, you had 6; hole 3 is now 3.");
    on.press(on.button(/^Hole 2,/));
    expect(on.button(/^Ben Zz, hole 2/).getAttribute("aria-label")).toBe("Ben Zz, hole 2, par 4: 3, birdie");
  });
});
