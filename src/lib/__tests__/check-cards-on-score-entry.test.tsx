import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { act, pressable } from "./pressable";
import { back, line, onScoreEntry } from "./check-cards-fixture";
import { CHANGED_WHILE_READING } from "@/lib/domain/check-cards";
import { CheckCards } from "@/components/entry/CheckCards";
import { NEW_ACT_MS } from "@/components/room/useJustChanged";

/**
 * CHECK CARDS & CLOSE, AS IT IS PRESSED (S8). What is drawn for which round is `checkCards`'s (its own file holds that); these rows hold
 * what a press SENDS and what its answer does to the card: the first press sends no yes, the yes carries the sentence on the screen, a
 * sentence that changed is asked again, and a refusal is said at the press.
 */

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams("stepper=1&build=1"),
  usePathname: () => "/entry",
  unstable_rethrow: () => undefined,
  unstable_isUnrecognizedActionError: () => false,
}));
type Answer = { ok: boolean; error?: string; said?: string; needsUnsignedConfirm?: boolean; finishFirst?: { id: string; name: string } };
const setRoundClosed = vi.fn<(stageId: string, closed: boolean, agreed?: string | boolean) => Promise<Answer>>();
const removeSignup = vi.fn<(id: string) => Promise<Answer>>();
vi.mock("@/app/actions/tournament", () => ({
  setRoundClosed: (...a: Parameters<typeof setRoundClosed>) => setRoundClosed(...a),
  removeSignup: (id: string) => removeSignup(id),
  setStageDeadlineOverride: async () => undefined,
}));

const Q1 = "1 card is not signed yet. Close Round 1 anyway?";
const Q2 = "2 cards are not signed yet. Close Round 1 anyway?";
const asks = (error: string): Answer => ({ ok: false, needsUnsignedConfirm: true, error });

let drawn: Awaited<ReturnType<typeof pressable>> | null = null;
/** Every line asked for on the page, and whether a view of it answered. */
let asked: unknown[] = [];
let heard = true;
beforeEach(() => {
  asked = [];
  heard = true;
  push.mockReset();
  setRoundClosed.mockReset();
  removeSignup.mockReset();
  // A link drawn on the page asks the browser when it is idle (`next/link`), by this name.
  vi.stubGlobal("self", globalThis);
  vi.stubGlobal("dispatchEvent", (e: CustomEvent) => (asked.push(e.detail), !heard));
});
afterEach(() => {
  // What a row stubbed goes first: `close` puts back what was there before the page was drawn.
  vi.unstubAllGlobals();
  drawn?.close();
  drawn = null;
});
const answered = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const press = async (name: string | RegExp) => {
  drawn!.press(drawn!.button(name));
  await answered();
};
/** The yes takes nothing for a second after its question comes. */
const readIt = () => act(async () => void (await new Promise((r) => setTimeout(r, NEW_ACT_MS + 50))));
const WAITING = { cards: back(line("Ann", "writing", 14), line("Bo", "none")) };

describe("the yes carries the sentence it answers", () => {
  it("the first press sends no yes; the question is drawn, and its answer sends that very sentence", async () => {
    setRoundClosed.mockResolvedValueOnce(asks(Q1)).mockResolvedValueOnce({ ok: true, said: "Round 1 is closed." });
    drawn = await pressable(onScoreEntry(WAITING));
    await press("Close Round 1 without them");
    expect(setRoundClosed.mock.calls).toEqual([["r1", true, ""]]);
    expect(drawn.text()).toContain(Q1);
    expect(drawn.text(), "CONTROL: nothing changed while she read it").not.toContain(CHANGED_WHILE_READING);
    const box = drawn.find("the question", (n) => n.getAttribute("aria-label") === "Before you close it");
    expect(drawn.box.ownerDocument.activeElement, "the keyboard goes to the question").toBe(box);
    await readIt();
    await press("Close Round 1 anyway");
    expect(setRoundClosed.mock.calls[1]).toEqual(["r1", true, Q1]);
    expect(drawn.text()).not.toContain(Q1);
    expect(drawn.text()).toContain("Round 1 is closed.");
  });

  it("a card returned between the question and the yes: asked again in the new words, and the next yes carries those", async () => {
    setRoundClosed.mockResolvedValueOnce(asks(Q1)).mockResolvedValueOnce(asks(Q2)).mockResolvedValueOnce({ ok: true });
    drawn = await pressable(onScoreEntry(WAITING));
    await press("Close Round 1 without them");
    await press("Close Round 1 anyway");
    expect(setRoundClosed, "a second tap on the first press agreed to a question nobody had read").toHaveBeenCalledTimes(1);
    await readIt();
    await press("Close Round 1 anyway");
    expect(drawn.text()).toContain(Q2);
    expect(drawn.text()).not.toContain(Q1);
    expect(drawn.text()).toContain(CHANGED_WHILE_READING);
    await press("Close Round 1 anyway");
    expect(setRoundClosed, "a second tap on the yes agreed to the new question unread").toHaveBeenCalledTimes(2);
    await readIt();
    await press("Close Round 1 anyway");
    expect(setRoundClosed.mock.calls.map((c) => c[2])).toEqual(["", Q1, Q2]);
  });

  it("Cancel sends nothing, and the next press asks afresh", async () => {
    setRoundClosed.mockResolvedValue(asks(Q1));
    drawn = await pressable(onScoreEntry(WAITING));
    await press("Close Round 1 without them");
    await press("Cancel");
    expect(drawn.text()).not.toContain(Q1);
    await press("Close Round 1 without them");
    expect(setRoundClosed.mock.calls.map((c) => c[2])).toEqual(["", ""]);
  });

  it("no signal at the yes: the question stays, the reason is said at the press, and the same yes can be pressed again", async () => {
    setRoundClosed.mockResolvedValueOnce(asks(Q1)).mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce({ ok: true });
    drawn = await pressable(onScoreEntry(WAITING));
    await press("Close Round 1 without them");
    await readIt();
    vi.stubGlobal("navigator", { onLine: false, userAgent: "" });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await press("Close Round 1 anyway");
    expect(drawn.text()).toContain("Not closed yet, because there is no signal.");
    expect(drawn.text(), "the question is still there to be read").toContain(Q1);
    await press("Close Round 1 anyway");
    expect(setRoundClosed.mock.calls[2]).toEqual(["r1", true, Q1]);
    expect(drawn.text()).not.toContain("no signal");
  });

  it("closed at another desk while she read: the question goes, and no press without words is left", async () => {
    setRoundClosed.mockResolvedValueOnce(asks(Q1));
    drawn = await pressable(onScoreEntry(WAITING));
    await press("Close Round 1 without them");
    drawn.show(onScoreEntry({ ...WAITING, closed: true }));
    expect(drawn.text()).not.toContain(Q1);
    expect(drawn.box.all().filter((n) => n.nodeName === "BUTTON" && !(n.textContent ?? "").trim() && !n.getAttribute("aria-label"))).toEqual([]);
  });

  it("a refusal is said in the card's foot with its way out, and no question is opened", async () => {
    setRoundClosed.mockResolvedValueOnce({ ok: false, error: "Close Week 1 first.", finishFirst: { id: "w1", name: "Week 1" } });
    drawn = await pressable(onScoreEntry());
    await press("Close Round 1");
    expect(drawn.text()).toContain("Close Week 1 first.");
    expect(drawn.find("the way out", (n) => n.nodeName === "A" && n.textContent === "Open Week 1 on Score entry").getAttribute("href")).toBe("/entry?round=w1&stepper=1&build=1");
    expect(drawn.text()).not.toContain("anyway");
  });

  it("Reopen sends false, and says the round is open again", async () => {
    setRoundClosed.mockResolvedValueOnce({ ok: true });
    drawn = await pressable(onScoreEntry({ closed: true }));
    await press("Reopen Round 1");
    expect(setRoundClosed.mock.calls[0].slice(0, 2)).toEqual(["r1", false]);
    expect(drawn.text()).toContain("Round 1 is open again.");
  });

  it("a press that has only just come takes nothing: the yes tapped twice closes the round and does not reopen it", async () => {
    drawn = await pressable(onScoreEntry());
    drawn.show(onScoreEntry({ closed: true }));
    await press("Reopen Round 1");
    expect(setRoundClosed).not.toHaveBeenCalled();
  });
});

describe("a line opens what it names", () => {
  it("a card being written opens on the page; a player with no card opens in place, with the two answers", async () => {
    removeSignup.mockResolvedValue({ ok: false, error: "Zz Bo is in the draw." });
    drawn = await pressable(onScoreEntry(WAITING));
    drawn.press(drawn.button(/^Zz Ann/));
    expect(asked).toEqual([{ what: "card", id: "zz-ann", stageId: "r1" }]);
    drawn.press(drawn.button(/^Zz Bo/));
    expect(asked, "opening in place asks the page for nothing").toHaveLength(1);
    drawn.press(drawn.button("Enter Zz Bo’s card"));
    expect(asked[1]).toEqual({ what: "card", id: "zz-bo", stageId: "r1" });
    drawn.press(drawn.button(/^ ?Withdrew$/));
    expect(removeSignup, "the first press only asks").not.toHaveBeenCalled();
    await press(/Yes, Zz Bo withdrew$/);
    expect(removeSignup).toHaveBeenCalledWith("zz-bo");
    expect(drawn.text()).toContain("Zz Bo is in the draw.");
    expect(push).not.toHaveBeenCalled();
  });

  it("a withdrawal says what the club said: who moved in, and whose group is short", async () => {
    const said = "Zz Bo is withdrawn. Zz Cy moves in from the waiting list.";
    removeSignup.mockResolvedValue({ ok: true, said });
    drawn = await pressable(onScoreEntry(WAITING));
    drawn.press(drawn.button(/^Zz Bo/));
    drawn.press(drawn.button(/^ ?Withdrew$/));
    await press(/Yes, Zz Bo withdrew$/);
    expect(drawn.text()).toContain(said);
  });

  it("while the field rule refuses a withdrawal, Withdrew is greyed and its reason is said beside it", async () => {
    const why = "Nobody can be withdrawn now.";
    for (const door of [null, why]) {
      drawn?.close();
      drawn = await pressable(onScoreEntry(WAITING, { withdrawDoor: door }));
      drawn.press(drawn.button(/^Zz Bo/));
      expect(Boolean(drawn.button(/^ ?Withdrew$/).props.disabled), String(door)).toBe(door !== null);
      expect(drawn.text().includes(why)).toBe(door !== null);
    }
  });

  it("where no part of the page has it, the press goes to the round's own address, the preview kept", async () => {
    heard = false;
    const match = { id: "m1", label: "Zz Ann v Zz Bo", done: false, disputed: true };
    drawn = await pressable(onScoreEntry({ kind: "match", cards: null, matches: [match] }));
    drawn.press(drawn.button("Open Zz Ann v Zz Bo"));
    expect(push).toHaveBeenCalledWith("/entry?round=r1&m=m1&stepper=1&build=1");
  });

  it("the first six are drawn and every disputed one with them; Show all draws the rest", async () => {
    const many = ["A", "B", "C", "D", "E", "F", "G", "H"].map((n) => line(n, "none"));
    drawn = await pressable(onScoreEntry({ cards: back(...many) }));
    const names = () => drawn!.box.all().filter((n) => n.getAttribute("data-check-line") !== null).length;
    expect(names()).toBe(6);
    drawn.press(drawn.button("Show all 8"));
    expect(names()).toBe(8);
    drawn.show(onScoreEntry({ cards: back(...many.map((l) => ({ ...l, state: "disputed" as const, holes: 18 }))) }, { stageId: "r2" }));
    expect(names(), "all of them wait on a ruling").toBe(8);
  });
});

describe("what stands where", () => {
  const html = renderToStaticMarkup(onScoreEntry(WAITING));
  it("the press is under everything that can change: the lines, the window and what closing does", () => {
    const at = (s: string) => {
      expect(html, s).toContain(s);
      return html.indexOf(s);
    };
    const order = ["Zz Bo", "Scoring window", "What closing does", "Close Round 1 without them"].map(at);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("the scoring window is one shut line that says the day it follows", () => {
    const says = (scoringWindow: Parameters<typeof onScoreEntry>[1]) => renderToStaticMarkup(onScoreEntry({}, scoringWindow)).replace(/<[^>]+>/g, " ");
    expect(says({ scoringWindow: { deadline: "2026-10-12" } })).toMatch(/Follows the date · .*Oct/);
    expect(says({})).toContain("Open, with no date");
    expect(says({ scoringWindow: { deadline: "2026-10-12", override: false } })).toContain("Kept open");
  });

  it("closed, or with only the window to offer, the foot says what the event does next, for the frame does not", () => {
    const next = { line: { lead: "Next:", says: "make the draw for Round 2." }, press: { label: "Make the draw", href: "/foursomes" } };
    for (const facts of [{ closed: true }, { closeOffered: false }]) {
      const markup = renderToStaticMarkup(onScoreEntry(facts, {}, next));
      expect(markup, JSON.stringify(facts)).toContain("make the draw for Round 2.");
      expect(markup).toMatch(/<a[^>]*class="c-primary"[^>]*>Make the draw<\/a>/);
    }
    expect(renderToStaticMarkup(onScoreEntry({}, {}, next)), "CONTROL: a round to close has its own").not.toContain("make the draw");
    const alone = renderToStaticMarkup(<CheckCards round={null} next={next} />);
    expect(alone).toContain("make the draw for Round 2.");
    expect(alone).not.toContain("Scoring window");
    expect(renderToStaticMarkup(<CheckCards round={null} next={null} />)).toBe("");
  });
});
