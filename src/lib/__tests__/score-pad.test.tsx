import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StrokePad } from "@/components/StrokePad";
import { HoleByHoleCard } from "@/components/HoleByHoleCard";
import { ScoreCell } from "@/components/ScorecardTable";
import { ACCENT_PRESETS, DARK_GROUND, DEFAULT_CLUB_THEME, LIGHT_GROUND, SECONDARY_PRESETS, SUNLIGHT_RATIO, contrastRatio, hslToHex, themeVarsFor, type ClubTheme, type Ground } from "@/lib/themes";
import { declarationsOf, over, resolve, toHex, type Rgba } from "./token-contrast";
import { readSource } from "./source";
import { drawnWords } from "./drawn-words";

/**
 * THE ONE-PRESS SCORE PAD (C2a, 11 Dec 2026). The two risks are a wrong score and a lost one, so each rule here is
 * one of those: what each key is worth, that a press only ever sets, that a typed 10 is never a 1, that nothing can
 * be pressed before the page is live, and that the score just entered is read back. What only a browser can show
 * (sizes, the first frame, two quick taps) is `e2e/one-press-score-pad.spec.ts` and `e2e/player.spec.ts`.
 */

const pad = vi.hoisted(() => ({ props: null as null | { onPick: (v: number | null, moveOn?: boolean) => void } }));
vi.mock("@/components/StrokePad", async (original) => {
  const real = (await original()) as typeof import("@/components/StrokePad");
  return { StrokePad: (p: Parameters<typeof real.StrokePad>[0]) => ((pad.props = p), real.StrokePad(p)) };
});

type PadProps = Parameters<typeof StrokePad>[0];
const padProps = (over: Partial<PadProps> = {}): PadProps => ({ label: "Score for hole 7", boxLabel: "Strokes on hole 7", par: 4, strokes: null, onPick: () => {}, onDone: () => {}, onType: () => {}, live: true, holding: false, ...over });
const draw = (over: Partial<PadProps> = {}) => renderToStaticMarkup(<StrokePad {...padProps(over)} />);
/** The cells in order, as a person reads them: "4 Par". */
const cells = (html: string) =>
  [...html.matchAll(/<(button|label)\b[^>]*>(.*?)<\/\1>/g)].map((m) => m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());

type El = ReactElement<{ children?: ReactNode; onClick?: () => void; onChange?: (e: unknown) => void; onInput?: (e: unknown) => void; onFocus?: (e: unknown) => void; onKeyDown?: (e: unknown) => void }>;
/** The pad's own elements, so a press can be made without a browser. */
function elements(over: Partial<PadProps> = {}) {
  let root: ReactNode = null;
  function Probe() {
    root = StrokePad(padProps(over));
    return null;
  }
  renderToStaticMarkup(<Probe />);
  return parts(root);
}
function parts(root: ReactNode) {
  const all: El[] = [];
  const walk = (n: ReactNode): void => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (n && typeof n === "object" && "props" in n) {
      all.push(n as El);
      walk((n as El).props.children);
    }
  };
  walk(root);
  return { keys: all.filter((e) => e.type === "button"), box: all.find((e) => e.type === "input")! };
}

type Caret = "over it" | "after it" | "before it";
/**
 * What a person does in the box, done to the real component with the score held as a card holds it, and the caret
 * wherever the browser left it. `open` is the thumb on the box; `Enter` draws the next hole, holding `next`, under the
 * caret. Answers what the box shows at the end and every score that was sent.
 */
function typeInto(start: number | null, caret: Caret, does: string[], how: { composing?: boolean; next?: number } = {}) {
  const sent: (number | null)[] = [];
  let shows = "";
  function Holder() {
    const [held, setHeld] = useState(start);
    const [at, setAt] = useState(0);
    const [from, setFrom] = useState<number | null>(null);
    const hole = does.slice(0, at).includes("Enter") ? 8 : 7;
    const { box } = parts(StrokePad(padProps({ strokes: held, boxLabel: `Strokes on hole ${hole}`, onPick: (v) => (sent.push(v), setHeld(v)) })));
    const was = String((box.props as { value?: unknown }).value ?? "");
    shows = was;
    if (at === does.length) return null;
    const did = does[at];
    setAt(at + 1);
    if (did === "open") {
      const thumb = { currentTarget: { select: () => {} } };
      box.props.onFocus!(thumb);
      (box.props.onClick as (e: unknown) => void)(thumb);
      setFrom(caret === "before it" ? 0 : null);
      return null;
    }
    if (did === "Enter") {
      setHeld(how.next ?? null);
      return null;
    }
    const over = caret === "over it" && does[at - 1] === "open";
    const i = from ?? was.length;
    const text = did === "Backspace" ? (over ? "" : was.slice(0, -1)) : over ? did : was.slice(0, i) + did + was.slice(i);
    setFrom(null); // React writes the score back, and the caret goes after it.
    const target = { value: text };
    const nativeEvent = did === "Backspace" ? { inputType: "deleteContentBackward", data: null } : { inputType: "insertText", data: how.composing ? text : did, isComposing: !!how.composing };
    const e = { target, currentTarget: target, nativeEvent };
    box.props.onInput?.(e);
    if (text !== was) box.props.onChange!(e); // React sends no change for the figure already there.
    return null;
  }
  renderToStaticMarkup(<Holder />);
  return { shows, sent };
}

describe("eight cells, par always the third", () => {
  it.each([
    [3, ["1 Ace", "2 Birdie", "3 Par", "4 Bogey", "5 Double", "6 +3", "7 +4", "Other"]],
    [4, ["2 Eagle", "3 Birdie", "4 Par", "5 Bogey", "6 Double", "7 +3", "8 +4", "Other"]],
    [5, ["3 Eagle", "4 Birdie", "5 Par", "6 Bogey", "7 Double", "8 +3", "9 +4", "Other"]],
  ])("a par %i", (par, want) => {
    expect(cells(draw({ par }))).toEqual(want);
  });

  it("without a course card the figures run 2 to 8 and claim no golf word or mark", () => {
    expect(cells(draw({ par: undefined }))).toEqual(["2", "3", "4", "5", "6", "7", "8", "Other"]);
    expect(draw({ par: undefined, strokes: 8 })).not.toMatch(/is-(under|eagle|over|double)/);
  });

  it("says which hole it scores, fills only the score it holds, and Other holds the figure with its mark", () => {
    const html = draw({ strokes: 5 });
    expect(html).toContain('role="group" aria-label="Score for hole 7"');
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-pressed="true"><b>5<\/b>/);
    expect(cells(html).at(-1)).toBe("Score");
    expect(html).toMatch(/class="sc-score is-over"/);
    expect(html).toMatch(/aria-label="Strokes on hole 7"[^>]* value="5"/);
    // CONTROL: an 11 fills no key, and is still shown.
    expect(draw({ strokes: 11 })).not.toContain('aria-pressed="true"');
    expect(draw({ strokes: 11 })).toContain('value="11"');
  });
});

describe("what a press and a typed figure send", () => {
  it("each key sends its own figure, once, and pressing the score again never clears it", () => {
    const sent: unknown[][] = [];
    const { keys } = elements({ strokes: 4, onPick: (...a) => sent.push(a) });
    for (const k of keys) k.props.onClick!();
    expect(sent).toEqual([[2], [3], [4], [5], [6], [7], [8]]);
  });

  it("typing never moves the card on, a figure nobody can take is not sent, and emptying clears", () => {
    const sent: unknown[][] = [];
    const { box } = elements({ onPick: (...a) => sent.push(a) });
    for (const value of ["1", "10", "99", ""]) box.props.onChange!({ target: { value } });
    expect(sent).toEqual([[1, false], [10, false], [null, false]]);
  });

  /** WebKit, 12 Dec 2026: 6 held, 9 typed, the caret was back after the 6, "69" is no score, and the hole was cleared and saved. */
  describe.each<Caret>(["over it", "after it", "before it"])("the box opened on a score, the caret %s", (caret) => {
    const typed = (held: number | null, ...does: string[]) => typeInto(held, caret, ["open", ...does]);

    it("a letter or a space typed beside the score is not that score said again", () => {
      for (const junk of ["x", " ", "b"]) expect(typed(6, junk), JSON.stringify(junk)).toEqual({ shows: "6", sent: [] });
    });

    it("the first figure typed replaces the score, and nothing else is ever sent", () => {
      expect(typed(6, "9")).toEqual({ shows: "9", sent: [9] });
      expect(typed(1, "2"), "never a 12 or a 21").toEqual({ shows: "2", sent: [2] });
      expect(typed(10, "4")).toEqual({ shows: "4", sent: [4] });
      expect(typed(6, "6").shows).toBe("6");
    });

    it("1 then 0 is a 10: over nothing, over a 6 and over a 1", () => {
      expect(typed(null, "1", "0")).toEqual({ shows: "10", sent: [1, 10] });
      expect(typed(6, "1", "0")).toEqual({ shows: "10", sent: [1, 10] });
      expect(typed(1, "1", "0").shows).toBe("10");
    });

    it("deleting clears it, all of it: a 10 is never left a 1", () => {
      for (const held of [6, 10]) expect(typed(held, "Backspace")).toEqual({ shows: "", sent: [null] });
      expect(typed(6, "Backspace", "5")).toEqual({ shows: "5", sent: [null, 5] });
    });

    it("what is no score is not sent and the score stays, and the next figure still replaces it", () => {
      for (const junk of ["0", "a", "-", "99"]) expect(typed(6, junk), junk).toEqual({ shows: "6", sent: [] });
      expect(typed(6, "0", "9")).toEqual({ shows: "9", sent: [9] });
      expect(typed(6, "9", "9"), "99 after a 9").toEqual({ shows: "9", sent: [9] });
    });

    it("opened again it replaces again, and so it does over the next hole's score after Enter", () => {
      expect(typed(6, "1", "open", "5")).toEqual({ shows: "5", sent: [1, 5] });
      expect(typeInto(6, caret, ["open", "4", "Enter", "9"], { next: 4 })).toEqual({ shows: "9", sent: [4, 9] });
    });
  });

  it.each<Caret>(["after it", "before it"])("a keyboard that sends the whole word as it composes is read the same, the caret %s", (caret) => {
    expect(typeInto(6, caret, ["open", "9"], { composing: true })).toEqual({ shows: "9", sent: [9] });
    expect(typeInto(6, caret, ["open", "1", "0"], { composing: true })).toEqual({ shows: "10", sent: [1, 10] });
  });

  it("a figure typed into a box that holds one replaces it: after a 5, a 9 is never a 59", () => {
    const { box } = elements({ strokes: 5 });
    const select = vi.fn();
    const at = { currentTarget: { select } };
    box.props.onFocus!(at);
    expect(select, "focus, by a thumb or the Tab key").toHaveBeenCalledTimes(1);
    (box.props.onClick as (e: unknown) => void)(at);
    expect(select, "and the press, which may put the caret back").toHaveBeenCalledTimes(2);
  });

  it("the box opened says so, so the card does not move from under what is typed", () => {
    const onType = vi.fn();
    const { box } = elements({ onType });
    const at = { currentTarget: { select: () => {} } };
    box.props.onFocus!(at);
    (box.props.onClick as (e: unknown) => void)(at);
    expect(onType).toHaveBeenCalledTimes(2);
  });

  it("Enter finishes a typed score, and does nothing in an empty box", () => {
    const onDone = vi.fn();
    elements({ onDone }).box.props.onKeyDown!({ key: "Enter" });
    expect(onDone).not.toHaveBeenCalled();
    elements({ onDone, strokes: 10 }).box.props.onKeyDown!({ key: "Enter" });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("nothing can be pressed or typed before the page is live; while the card holds, the keys say so and stay pressable", () => {
    expect(draw({ live: false }).match(/ disabled=""/g)).toHaveLength(8);
    const held = draw({ holding: true });
    expect(held.match(/aria-disabled="true"/g)).toHaveLength(7);
    expect(held).not.toContain(' disabled=""');
  });
});

/**
 * C0, 12 Dec 2026. THE FULL CARD'S BOXES (ScoreCell). A tap on a held 2 and a 3 typed was saved as a 23: the tap selected
 * nothing, and the card kept no memory of what was typed. By hand, what a person means by it: the box was opened on a
 * score, so the figure typed is the score, whatever it held and wherever the caret is. A 1 may be the start of a 10, so
 * it waits for the next figure; any other figure is the whole score and the card moves on to the next hole.
 */
function typeInGrid(start: number | "X" | null, caret: Caret, does: string[], how: { composing?: boolean; noData?: boolean; picksUp?: boolean } = {}) {
  const sent: (number | null)[] = [];
  const picks: boolean[] = [];
  let shows = "";
  let moves = 0;
  let selected = 0;
  const next = { focus: () => void (moves += 1), select: () => {} };
  function Holder() {
    const [held, setHeld] = useState(start === "X" ? 7 : start);
    const [up, setUp] = useState(start === "X");
    const [at, setAt] = useState(0);
    const cell = ScoreCell({ hole: 6, value: held, par: 4, pickedUp: up, onSet: (v) => (sent.push(v), setHeld(v)), ...(how.picksUp === false ? {} : { onPickUp: (on: boolean) => (picks.push(on), setUp(on)) }) });
    const { box } = parts(cell);
    const was = String((box.props as { value?: unknown }).value ?? "");
    shows = was;
    if (at === does.length) return null;
    const did = does[at];
    setAt(at + 1);
    if (did === "open") {
      const thumb = { currentTarget: { select: () => void (selected += 1) } };
      box.props.onFocus!(thumb);
      (box.props.onClick as (e: unknown) => void)(thumb);
      return null;
    }
    const over = caret === "over it" && does[at - 1] === "open";
    const i = caret === "before it" && does[at - 1] === "open" ? 0 : was.length;
    const text = did === "Backspace" ? (over ? "" : was.slice(0, -1)) : over ? did : was.slice(0, i) + did + was.slice(i);
    const target: Record<string, unknown> = { value: text };
    target.closest = () => ({ querySelectorAll: () => [target, next] });
    const nativeEvent = did === "Backspace" ? { inputType: "deleteContentBackward", data: null } : how.noData ? { inputType: "insertFromPaste", data: null } : { inputType: "insertText", data: how.composing ? text : did, isComposing: !!how.composing };
    const e = { target, currentTarget: target, nativeEvent };
    box.props.onInput?.(e);
    if (text !== was) box.props.onChange!(e);
    return null;
  }
  renderToStaticMarkup(<Holder />);
  return { shows, sent, moves, picks, selected };
}

describe("a score box in a grid (ScoreCell)", () => {
  describe.each<Caret>(["over it", "after it", "before it"])("tapped on a score, the caret %s", (caret) => {
    const typed = (held: number | "X" | null, ...does: string[]) => typeInGrid(held, caret, ["open", ...does]);

    it("the figure typed is the score: over a 2, a 3 is a 3 and never a 23", () => {
      for (const held of [1, 2, 3, 6, 10, 12]) {
        for (const figure of [2, 3, 4, 9]) {
          const want = { shows: String(figure), moves: 1 };
          expect(typed(held, String(figure)), `${figure} over ${held}`).toMatchObject(want);
        }
      }
      expect(typed(2, "3").sent).toEqual([3]);
      expect(typed(3, "0"), "a 0 over a 3 is no score, and never a 30").toMatchObject({ shows: "3", sent: [], moves: 0 });
    });

    it("1 waits, and 10, 11 and 12 are typed as they are said, over nothing, a 1 and a 6", () => {
      for (const held of [null, 1, 6]) {
        expect(typed(held, "1"), `1 over ${held}`).toMatchObject({ shows: "1", moves: 0 });
        for (const n of ["0", "1", "2"]) expect(typed(held, "1", n), `1${n} over ${held}`).toMatchObject({ shows: `1${n}`, moves: 1 });
      }
    });

    it("a 1 left and opened again is a score held, like any other", () => {
      expect(typed(6, "1", "open", "5")).toMatchObject({ shows: "5", sent: [1, 5], moves: 1 });
    });

    it("deleting clears it, all of it, and stays on the hole: a 10 is never left a 1", () => {
      for (const held of [6, 10]) expect(typed(held, "Backspace")).toMatchObject({ shows: "", sent: [null], moves: 0 });
    });

    it("a letter, a space or no score at all changes nothing and does not move on", () => {
      for (const junk of ["a", " ", "-", "0", "99"]) expect(typed(6, junk), JSON.stringify(junk)).toEqual({ shows: "6", sent: [], moves: 0, picks: [], selected: 2 });
    });

    it("an X over a score is the pick-up, where the card takes one, and nothing where it does not", () => {
      for (const x of ["x", "X"]) {
        expect(typed(6, x)).toMatchObject({ shows: "X", sent: [], moves: 0, picks: [true] });
        expect(typeInGrid(6, caret, ["open", x], { picksUp: false })).toMatchObject({ shows: "6", sent: [], moves: 0 });
      }
    });

    it("a score over an X takes the pick-up back; deleting it does too; a letter leaves it", () => {
      expect(typed("X", "5")).toMatchObject({ shows: "5", sent: [5], moves: 1, picks: [false] });
      expect(typed("X", "1", "0")).toMatchObject({ shows: "10", sent: [1, 10], picks: [false] });
      expect(typed("X", "Backspace")).toMatchObject({ shows: "", sent: [null], picks: [false] });
      expect(typed("X", "a")).toMatchObject({ shows: "X", sent: [], picks: [] });
    });
  });

  it("the same score typed over itself is that hole done: on to the next, and nothing new is sent", () => {
    expect(typeInGrid(4, "over it", ["open", "4"])).toMatchObject({ shows: "4", sent: [], moves: 1 });
  });

  it("the last box of the card has nowhere to go, and a second figure there is the score", () => {
    expect(typeInGrid(null, "after it", ["open", "2", "3"])).toMatchObject({ shows: "3", sent: [2, 3] });
  });

  it("a keyboard that composes is read the same", () => {
    expect(typeInGrid(2, "after it", ["open", "3"], { composing: true })).toMatchObject({ shows: "3", sent: [3] });
    expect(typeInGrid(6, "after it", ["open", "1", "0"], { composing: true })).toMatchObject({ shows: "10", sent: [1, 10] });
  });

  it("a paste that does not say what it put in: the whole box is read first (12 over a 1 read as a 2, 10 as nothing)", () => {
    for (const figure of ["12", "10"]) expect(typeInGrid(1, "over it", ["open", figure], { noData: true })).toMatchObject({ shows: figure, moves: 1 });
    expect(typeInGrid(6, "after it", ["open", "9"], { noData: true }), "69 is no score, so what was put in is").toMatchObject({ shows: "9", sent: [9] });
    expect(typeInGrid(6, "after it", ["open", "b"], { noData: true }), "6b is not a 6").toMatchObject({ shows: "6", sent: [], moves: 0 });
  });

  it("CONTROL: a blank card fills in one pass, a hole a figure", () => {
    expect(typeInGrid(null, "after it", ["open", "4"])).toMatchObject({ shows: "4", sent: [4], moves: 1 });
  });
});

describe("the one-player card", () => {
  const blank = () => new Array(18).fill(null) as (number | null)[];
  const fours = new Array(18).fill(4) as number[];
  const onSet = vi.fn();
  type CardProps = Parameters<typeof HoleByHoleCard>[0];
  const card = (strokes: (number | null)[], more: Partial<CardProps> = {}, shots?: (h: number) => number) =>
    renderToStaticMarkup(
      <HoleByHoleCard holes={18} pars={fours} yards={[]} strokeIndex={[]} players={[{ id: "p1", name: "zz-Ann", shotsOn: shots }]} cards={{ p1: strokes }} onSet={onSet} {...more} />,
    );
  const lineOf = (html: string) => /<p aria-live="polite" aria-atomic="true"[^>]*>(.*?)<\/p>/.exec(html)?.[1];
  const said = (html: string) => {
    const line = lineOf(html);
    return line === undefined ? "no line" : drawnWords(line);
  };
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    onSet.mockClear();
  });

  it("a press writes that figure to the hole on the card, once", () => {
    card([5, 4]);
    pad.props!.onPick(8);
    expect(onSet.mock.calls).toEqual([["p1", 2, 8]]);
  });

  it("reads the last hole back in words, and says which hole the card is on", () => {
    expect(said(card([5]))).toBe("Hole 1: 5, bogey. Now hole 2.");
    expect(said(card([4, 6]))).toBe("Hole 2: 6, double bogey. Now hole 3.");
    expect(said(card([5], { pars: [] })), "a word with no par to measure by").toBe("Hole 1: 5. Now hole 2.");
    expect(said(card([5], { firstHole: 10, holes: 9 }))).toBe("Hole 10: 5, bogey. Now hole 11.");
    expect(said(card(blank())), "there is nothing before the first hole").toBe("");
  });

  it("says a hole was left without a score, or picked up", () => {
    // The holder teed off the 3rd, so the card opens there with the 2nd behind it.
    const third = { meId: "p1", startHole: 3 };
    expect(said(card(blank(), third))).toBe("Hole 2: no score yet. Now hole 3.");
    expect(said(card(blank(), { ...third, pickedUp: { p1: [false, true] } }))).toBe("Hole 2: picked up. Now hole 3.");
    // A hole is marked only when Picked up was pressed, so that is what is read back; the same figure put in as a score is a score.
    expect(said(card([6], { pickedUp: { p1: [true] } }))).toBe("Hole 1: picked up. Now hole 2.");
    expect(said(card([6], { pickedUp: { p1: [false] } }))).toBe("Hole 1: 6, double bogey. Now hole 2.");
  });

  it("the line above the pad holds its height on every hole of a card with shots, and is not drawn on one without", () => {
    const line = /min-height:44px;margin-top:8px/;
    expect(card(blank(), {}, (h) => (h === 0 ? 1 : 0))).toContain("• 1 shot on this hole");
    const noShotHere = card(blank(), {}, (h) => (h === 5 ? 1 : 0));
    expect(noShotHere).not.toContain("shot on this hole");
    expect(noShotHere, "the keys would move up on a hole without a shot").toMatch(line);
    expect(card(blank(), {}, () => -1)).toContain("+ 1 shot given back on this hole");
    expect(card(blank(), {}, () => 0)).not.toMatch(line);
  });

  it("the line that says where the score is holds its height on a blank hole, so a press moves no key", () => {
    const line = (html: string) => /<div class="sc-sync">(.*?)<\/div>/.exec(html)?.[1] ?? "not drawn";
    const rest = new Array(17).fill("none");
    expect(line(card(blank(), { sync: ["none", ...rest] })), "a blank hole holds the room").toBe("");
    // One hole on the card, so a scored hole is the one shown: the last hole, where nothing moves on and no second tap is held.
    expect(line(card([5], { holes: 1, sync: ["phone"] }))).toContain("On your phone");
    expect(card(blank()), "staff have no queue, so no empty line").not.toContain("sc-sync");
    // The room held is the line's own: 8px of margin and 1.45 of 14px, the margin kept inside it (`flow-root`). Twice the
    // words' height where they take two lines: 244px of them, in a round code's card 92px narrower than the phone.
    // It is UNDER the pad (12 Dec 2026): above it, its blank was 21px (41 at 320) of the way to the last key.
    const css = readSource("src/app/design-system.css");
    const NARROW = /@media \(max-width: (\d+)px\) \{ \.sc-sync \{ min-height: (\d+)px; \} \}/;
    expect(declarationsOf(css.replace(NARROW, ""), ".sc-sync")).toMatchObject({ "min-height": `${Math.ceil(8 + 14 * 1.45)}px`, display: "flow-root" });
    expect(card(blank(), { sync: ["none", ...rest] }).indexOf("sc-sync"), "the line is under the pad, where it takes no height from the keys' way").toBeGreaterThan(card(blank(), { sync: ["none", ...rest] }).indexOf('class="sc-pad"'));
    const narrow = NARROW.exec(css);
    expect(Number(narrow?.[1])).toBeGreaterThanOrEqual(244 + 92);
    expect(Number(narrow?.[2])).toBe(Math.ceil(8 + 2 * 14 * 1.45));
  });

  it("the Picked up button is one size, pressed or not, so the press that marks it moves no key", () => {
    const button = (on: boolean) => /<button[^>]*picked up on hole 1"[^>]*style="([^"]*)"/.exec(card([6], { holes: 1, onPickUp: () => {}, pickedUp: { p1: [on] } }, () => 1))?.[1] ?? "";
    for (const on of [false, true]) expect(button(on), String(on)).toContain("flex:0 0 clamp(124px, 50%, 204px);padding:0 8px");
  });

  it("Picked up is one button above the pad, and only where a round offers it", () => {
    const html = card(blank(), { onPickUp: () => {}, pickedUp: {} });
    expect(html.match(/picked up on hole 1"/g)).toHaveLength(1);
    expect(html.indexOf("picked up on hole 1")).toBeLessThan(html.indexOf('class="sc-pad"'));
    expect(card(blank())).not.toContain("picked up on hole");
  });

  it("one player is drawn no tiles and no name: the card is as it was (the group's is `group-score-pad.test.tsx`)", () => {
    const html = card([5]);
    expect(html).not.toMatch(/sc-tile|Score for zz-Ann|aria-current="true" aria-label="zz-Ann/);
    expect(html).toContain('aria-label="Strokes on hole 2"');
  });

  it("the pad arrives with the card: with no signal a chunk never fetched cannot be", () => {
    const src = readSource("src/components/HoleByHoleCard.tsx");
    expect(src).toContain('import { StrokePad } from "./StrokePad";');
    expect(src + readSource("src/components/StrokePad.tsx")).not.toMatch(/next\/dynamic|\blazy\(|\bimport\(/);
  });
});

/**
 * READ IN FULL SUN, ON EVERY CLUB'S COLOURS. The declarations are read out of the stylesheet itself and resolved
 * against the tokens a club really gets, for every accent beside every second colour and a club's own colour at
 * every tenth degree. Edges and fills 3:1, words 7:1.
 */
describe("the pad's colours, both grounds", () => {
  const css = readSource("src/app/design-system.css");
  /** The worst ground a key can sit on, written as numbers so no hex literal stands in a component file (`brand-consistency`). */
  const BLACK: Rgba = { r: 0, g: 0, b: 0, a: 1 };
  const KEY = ".sc-pad > *";
  const PRESSED = '.sc-pad [aria-pressed="true"], .sc-pad [aria-pressed="true"] small';
  const colourOf = (selector: string, property: string) => {
    const value = declarationsOf(css, selector)[property];
    if (!value) throw new Error(`${selector} declares no ${property}`);
    return property === "border" ? value.replace(/^1px solid /, "") : value;
  };

  /** The worst ratio each part reaches, over the themes given. */
  function worst(ground: Ground) {
    const clubs: ClubTheme[] = ACCENT_PRESETS.flatMap((a) => SECONDARY_PRESETS.map((s) => ({ ...DEFAULT_CLUB_THEME, accentKey: a.key, accentHex: "", secondaryKey: s.key, secondaryHex: "", appearance: ground.key })));
    for (let hue = 0; hue < 360; hue += 10) clubs.push({ ...DEFAULT_CLUB_THEME, accentKey: "custom", accentHex: hslToHex(hue, 80, 50), appearance: ground.key });
    const low: Record<string, number> = {};
    const note = (part: string, ratio: number) => (low[part] = Math.min(low[part] ?? Infinity, ratio));
    for (const club of clubs) {
      const vars = themeVarsFor(club, ground);
      const key = over(resolve(colourOf(KEY, "background"), vars), BLACK);
      const fill = over(resolve(colourOf(PRESSED, "background"), vars), key);
      const ratio = (selector: string, property: string, on: typeof key) => contrastRatio(toHex(over(resolve(colourOf(selector, property), vars), on)), toHex(on));
      note("edge", ratio(KEY, "border", key));
      note("figure", ratio(KEY, "color", key));
      note("word", ratio(".sc-pad small", "color", key));
      note("typed figure", ratio(".sc-pad input", "color", key));
      note("pressed fill", contrastRatio(toHex(fill), toHex(key)));
      // One rule for the key and its word, so one sum.
      note("pressed label", ratio(PRESSED, "color", fill));
      // A group's names above the pad (C2b): whose score it takes has to be read in the sun too.
      const tile = over(resolve(colourOf(".sc-tile", "background"), vars), BLACK);
      note("tile edge", ratio(".sc-tile", "border", tile));
      note("lit edge", ratio('.sc-tile[aria-current="true"]', "border-color", tile));
      note("name", ratio(".sc-tile", "color", tile));
      note("shots", ratio(".sc-tile i", "color", tile));
      note("lit name and shots", ratio(".sc-who", "color", tile));
    }
    return { low, clubs: clubs.length };
  }

  it.each([LIGHT_GROUND, DARK_GROUND])("on the $key ground", (ground) => {
    const { low, clubs } = worst(ground);
    expect(clubs, "CONTROL: the sweep tried a real number of clubs").toBeGreaterThan(80);
    for (const part of ["edge", "pressed fill", "tile edge", "lit edge"]) expect(low[part], part).toBeGreaterThanOrEqual(3);
    for (const part of ["figure", "word", "typed figure", "pressed label", "name", "shots", "lit name and shots"]) expect(low[part], part).toBeGreaterThanOrEqual(SUNLIGHT_RATIO);
  });

  it("CONTROL: the hairline the pad used to be drawn with is refused by the same sum", () => {
    const vars = themeVarsFor(DEFAULT_CLUB_THEME, LIGHT_GROUND);
    const surface = resolve("var(--color-surface)", vars);
    expect(contrastRatio(toHex(over(resolve("var(--color-divider)", vars), surface)), toHex(surface))).toBeLessThan(3);
  });

  it("Other fills its cell in every browser: an absolutely placed box is stretched to neither edge by inset alone", () => {
    expect(declarationsOf(css, ".sc-pad input")).toMatchObject({ position: "absolute", inset: "0", width: "100%", height: "100%" });
  });

  it("tokens only: no hex and no opacity in any rule of the pad or the names above it", () => {
    const rules = [...css.matchAll(/([^{}]*\.sc-(?:pad|tile|who)[^{}]*)\{([^{}]*)\}/g)];
    expect(rules.length).toBeGreaterThanOrEqual(17);
    for (const [, selector, body] of rules) expect(body, selector).not.toMatch(/#[0-9a-f]{3}|opacity|\brgb|\bhsl/i);
  });
});
