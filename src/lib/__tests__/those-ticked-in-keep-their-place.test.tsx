import { afterEach, describe, expect, it, vi } from "vitest";
import { AskedToJoin } from "@/components/TickIn";
import { pressable } from "./pressable";

/**
 * THE LIST OF THOSE WHO ASKED TO JOIN STANDS STILL (1 Jan 2027).
 *
 * THE FAULT, seen in a browser on a phone: three had asked; the first was ticked in, the next name moved up into his place, and a second
 * tap a quarter of a second later put that next player in the game. `e2e/prizes-two-taps.spec.ts` taps it; here every place is read.
 */
const ANN = { id: "a", name: "zz Ann" };
const BEA = { id: "b", name: "zz Bea" };
const CAT = { id: "c", name: "zz Cat" };
const DOT = { id: "d", name: "zz Dot" };

let screen: Awaited<ReturnType<typeof pressable>>;
afterEach(() => screen.close());
const ticked = vi.fn();
const list = (asking: (typeof ANN)[], inGame: string[] = [], over: { disabled?: boolean } = {}) => <AskedToJoin asking={asking} inGame={inGame} onTick={ticked} {...over} />;
/** The places in the order drawn: what each says to a reader, and whether a finger finds a live control there. */
const places = () => {
  const row = screen.box.all().find((n) => (n.getAttribute("class") ?? "").split(" ").includes("btn"))!.parentNode!;
  return row.children.map((el) => {
    if (el.tagName === "BUTTON") return `${el.textContent}${el.props.disabled ? " (shut)" : " (live)"}`;
    return el.children.filter((c) => c.getAttribute("aria-hidden") === null).map((c) => c.textContent).join("");
  });
};

describe("who asked to join a game", () => {
  it("one ticked in keeps his place and says so; nobody below him moves, and the last one in leaves the list standing", async () => {
    screen = await pressable(list([ANN, BEA, CAT]));
    expect(places()).toEqual(["Tick in zz Ann (live)", "Tick in zz Bea (live)", "Tick in zz Cat (live)"]);
    screen.show(list([BEA, CAT], ["a"]));
    expect(places()).toEqual(["zz Ann is in", "Tick in zz Bea (live)", "Tick in zz Cat (live)"]);
    expect(screen.text()).toContain("Asked to join (2)");
    screen.show(list([], ["a", "b", "c"]));
    expect(places()).toEqual(["zz Ann is in", "zz Bea is in", "zz Cat is in"]);
    expect(screen.text(), "a count of nobody stands over those who are in").not.toContain("Asked to join");
    expect(screen.text()).toContain("Nobody is waiting to join");
  });

  it("his place is as wide as the control that stood there: its words are still laid out under his, and no reader hears them", async () => {
    screen = await pressable(list([ANN, BEA]));
    screen.show(list([BEA], ["a"]));
    const under = screen.box.all().filter((n) => n.nodeType === 1 && n.getAttribute("aria-hidden") !== null);
    expect(under.map((n) => n.textContent)).toEqual(["Tick in zz Ann"]);
  });

  it("somebody who asks later stands last; one no longer asking and not in is out, and why is said; one who asks again can be ticked in", async () => {
    screen = await pressable(list([ANN, CAT]));
    screen.show(list([ANN, BEA], []));
    expect(places()).toEqual(["Tick in zz Ann (live)", "zz Cat is out", "Tick in zz Bea (live)"]);
    expect(screen.text()).toContain("They are not in the game until you tick them in. Whoever is out was taken out, or took their name back.");
    screen.show(list([ANN, BEA, CAT, DOT], []));
    expect(places()).toEqual(["Tick in zz Ann (live)", "Tick in zz Cat (live)", "Tick in zz Bea (live)", "Tick in zz Dot (live)"]);
    expect(screen.text()).not.toContain("Whoever is out");
  });

  it("ticked in and taken out again while the page is open: he is out, with why, and nothing offers a press the club would refuse", async () => {
    screen = await pressable(list([ANN]));
    screen.show(list([], ["a"]));
    expect(screen.text()).not.toContain("Whoever is out");
    screen.show(list([], []));
    expect(places()).toEqual(["zz Ann is out"]);
    expect(screen.text()).toContain("Whoever is out was taken out, or took their name back. To put them in, use 'In the pot' on this card.");
  });

  it("nobody asking draws nothing, and every control waits while a save is out", async () => {
    screen = await pressable(list([]));
    expect(screen.text().trim()).toBe("");
    screen.show(list([ANN], [], { disabled: true }));
    expect(places()).toEqual(["Tick in zz Ann (shut)"]);
  });
});
