import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRIZE_CATEGORY_BLANK } from "@/lib/domain/prize-amount";

/**
 * PRIZES & SIDE GAMES, pressed as the secretary presses it (1 Jan 2027), in the real room with its real Dock. What could move under a
 * finger is pressed by PLACE and not by name, because a thumb does.
 *
 * The club is a stand-in: each press is held until the row answers it, and the page read again is the room drawn with the new list.
 */
type Answer = { ok: boolean; error?: string } | undefined;
const club = vi.hoisted(() => ({ sent: [] as unknown[][], waiting: [] as { answer: (a: unknown) => void; fail: (e: unknown) => void }[] }));
const door = vi.hoisted(() => (name: string) => (...args: unknown[]) => {
  club.sent.push([name, ...args]);
  return new Promise((answer, fail) => void club.waiting.push({ answer, fail }));
});
vi.mock("next/navigation", async (real) => ({ ...(await real<object>()), useRouter: () => ({ push: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/prizes" }));
// A plain link: `next/link` watches the window, and there is none here.
vi.mock("@/components/RoomLink", () => ({ default: ({ children, ...rest }: React.ComponentProps<"a">) => <a {...rest}>{children}</a> }));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out
vi.mock("@/components/scope-lock-focus", async (real) => ({ ...(await real<object>()), focusScopeLockBanner: () => {} })); // it watches the page
vi.mock("@/app/actions/tournament", () => ({
  addPrize: door("add"), updatePrize: door("amount"), removePrize: door("remove"), applyPrizeStructure: door("list"),
  setOnePrizePerPlayer: door("rule"), setPrizeCounts: door("counts"), setPrizeWinner: door("winner"),
}));

const { PrizesRoom } = await import("@/components/prizes/PrizesRoom");
import type { ComponentProps } from "react";
import type { PrizeRow } from "@/components/PrizesClient";
import type { ScopeLock } from "@/lib/domain/tournament-status";
import { NEW_ACT_MS } from "@/components/room/useJustChanged";
import { act, pressable, type Pressable } from "./pressable";
import { ALL_WELL, phoneHasNoSignal, theClubAnswers } from "./the-press-check";

const NAMES = ["Best gross", "Runner-up", "Best net", "Longest putt"];
const list = (n = 4, over: Partial<PrizeRow> = {}): PrizeRow[] =>
  NAMES.slice(0, n).map((category, i) => ({ id: `p${i + 1}`, category, detail: `zz detail ${i + 1}`, amount: 10 * (i + 1), winnerId: null, counts: true, ...over }));
const room = (over: Partial<ComponentProps<typeof PrizesRoom>> = {}) => (
  <PrizesRoom
    notices={[]}
    money={{ says: "Money: Tournament kitty", answered: true, setup: <p>zz the choice</p> }}
    prizes={list()}
    names={null}
    onePrizePerPlayer={false}
    lock={{ locks: [], correction: null, isAdmin: true }}
    next={{ line: { lead: "Next:", says: "draw the first round." }, press: { label: "Make the tee sheet", href: "/foursomes" } }}
    {...over}
  >
    <p>zz the side games</p>
  </PrizesRoom>
);

let on: Awaited<ReturnType<typeof pressable>>;
const settle = async (ms = 1) => {
  for (let i = 0; i < 4; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
};
const draw = async (over: Parameters<typeof room>[0] = {}) => {
  on = await pressable(room(over));
  await settle();
};
const again = async (over: Parameters<typeof room>[0] = {}) => {
  on.show(room(over));
  await settle();
};
const answer = async (a: Answer) => {
  club.waiting.shift()!.answer(a);
  await settle();
};
const lose = async () => {
  club.waiting.shift()!.fail(new TypeError("Failed to fetch"));
  await settle();
};
const there = (is: (n: Pressable) => boolean) => on.box.all().filter((n) => n.nodeType === 1 && is(n));
const rows = () => there((n) => n.nodeName === "LI");
/** The rows' own controls: what is under a thumb that lands on that row's right. */
const ends = (i: number) => rows()[i].all().filter((n) => n.nodeName === "BUTTON" || (n.nodeName === "INPUT" && n.props.type === "number"));
const names = () => rows().map((li) => NAMES.find((name) => li.textContent.startsWith(name)));
const foot = () => on.find("the Dock", (n) => n.hasAttribute("data-dock"));
const footPress = (words: string) => foot().all().find((n) => (n.nodeName === "BUTTON" || n.nodeName === "A") && n.textContent.trim() === words)!;
const box = (label: string) => {
  const of = on.find(label, (n) => n.nodeName === "LABEL" && n.textContent.startsWith(label)).getAttribute("for");
  return on.find(label, (n) => n.nodeName === "INPUT" && n.getAttribute("id") === of);
};
const write = async (el: Pressable, value: string) => {
  el.value = value;
  on.fire(el, "onChange", { target: el });
  await settle();
};
/** A figure typed in a row's amount box, and the box left. */
const typeAmount = async (i: number, value: string) => {
  const el = ends(i)[0];
  el.ownerDocument.activeElement = el;
  on.fire(el, "onInput", { target: el });
  el.value = value;
  el.ownerDocument.activeElement = null;
  on.fire(el, "onBlur", { target: el });
  await settle();
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("scrollBy", () => {});
  theClubAnswers(ALL_WELL);
  club.sent.length = 0;
  club.waiting.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  on.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("the list stands still", () => {
  it("the first of three removed, and the same place tapped again: two remain", async () => {
    await draw({ prizes: list(3) });
    on.press(ends(0)[1]);
    on.press(ends(0)[0]); // "Remove", where the box was
    await settle();
    expect(club.sent).toEqual([["remove", "p1"]]);
    await answer(undefined);
    await again({ prizes: list(3).slice(1) });
    expect(names(), "a row moved up under the thumb").toEqual(["Best gross", "Runner-up", "Best net"]);
    expect(rows()[0].textContent).toContain("Removed");
    expect(ends(0), "what was removed can be pressed").toEqual([]);
    expect(on.text()).toContain("2 prizes");
    expect(club.sent).toHaveLength(1);
  });

  it("an amount the club refuses opens no line in the list: its own row says so, the foot says why by name, and what was typed stays", async () => {
    await draw();
    const before = rows().map((li) => li.all().length);
    await typeAmount(0, "-5");
    expect(rows()[0].textContent).toContain("Saving");
    await answer({ ok: false, error: "An amount cannot be less than nothing." });
    expect(rows()[0].textContent).toContain("Not saved");
    expect(ends(0)[0].value).toBe("-5");
    expect(ends(0)[0].props["aria-invalid"]).toBe(true);
    expect(foot().textContent).toContain("Best gross: An amount cannot be less than nothing.");
    expect(on.box.all().filter((n) => n.nodeType === 1 && n.textContent === "An amount cannot be less than nothing."), "it is said in the list too").toEqual([]);
    expect(rows().map((li) => li.all().length).slice(1), "a row under it changed").toEqual(before.slice(1));
    expect(rows()[0].textContent, "the detail gave up its place").toContain("zz detail 1");
  });

  it("no signal: the figure is kept, the row says Not saved, and the foot says why by the prize's name", async () => {
    await draw();
    phoneHasNoSignal();
    await typeAmount(0, "75");
    await lose();
    expect(ends(0)[0].value).toBe("75");
    expect(rows()[0].textContent).toContain("Not saved");
    expect(foot().textContent).toMatch(/Best gross: not saved, because there is no signal\./);
  });

  it("a removal refused is said at the foot by name, and the row is there with its bin", async () => {
    await draw({ prizes: list(3) });
    on.press(ends(1)[1]);
    on.press(ends(1)[0]);
    await settle();
    await answer({ ok: false, error: "zz the club said no." });
    expect(foot().textContent).toContain("Runner-up: zz the club said no.");
    expect(ends(1)).toHaveLength(2);
  });

  it("the rule: its tick comes before the list, and each line's Counts is there only while it is on", async () => {
    await draw({ onePrizePerPlayer: true });
    const all = on.box.all();
    const ticks = there((n) => n.nodeName === "INPUT" && n.props.type === "checkbox");
    expect(ticks).toHaveLength(5);
    expect(all.indexOf(ticks[0])).toBeLessThan(all.indexOf(rows()[0]));
    on.fire(ticks[2], "onChange", { target: { checked: false } });
    await settle();
    expect(club.sent).toEqual([["counts", "p2", false]]);
    await answer({ ok: true });
    await again({ onePrizePerPlayer: false });
    expect(there((n) => n.props.type === "checkbox")).toHaveLength(1);
  });
});

describe("adding", () => {
  const open = () => on.press(on.button("Add a prize"));

  it("no prize yet: it says so, and the lists and the boxes are open", async () => {
    await draw({ prizes: [] });
    expect(on.text()).toContain("No prizes yet.");
    expect(box("Category")).toBeTruthy();
    expect(footPress("Add the prize")).toBeTruthy();
  });

  it("no name: the club's words over the foot, and what was typed stays", async () => {
    await draw();
    open();
    await write(box("Amount"), "40");
    on.press(footPress("Add the prize"));
    await settle();
    await answer({ ok: false, error: PRIZE_CATEGORY_BLANK });
    expect(foot().textContent).toContain(PRIZE_CATEGORY_BLANK);
    expect(box("Amount").value).toBe("40");
  });

  it("a double tap as the press becomes the event's next one adds one prize and goes nowhere", async () => {
    await draw();
    open();
    await write(box("Category"), "Nearest the pin");
    await write(box("Amount"), "15");
    on.fire(footPress("Add the prize"), "onClick");
    on.fire(footPress("Adding…"), "onClick");
    await settle();
    expect(club.sent).toEqual([["add", "Nearest the pin", 15, ""]]);
    await answer({ ok: true });
    const next = footPress("Make the tee sheet");
    const stopped = vi.fn();
    on.fire(next, "onClick", { preventDefault: stopped });
    expect(stopped, "the second tap followed the event's next press").toHaveBeenCalledTimes(1);
    await settle(NEW_ACT_MS + 50);
    expect(footPress("Make the tee sheet").props["aria-disabled"]).toBeUndefined();
    open();
    expect(box("Category").value, "the last one is still in the boxes").toBe("");
  });

  it("the answer lost: it does not say it was not added", async () => {
    await draw();
    open();
    await write(box("Category"), "Nearest the pin");
    on.press(footPress("Add the prize"));
    await settle();
    await lose();
    expect(foot().textContent).toContain("We cannot tell whether it was added. Look at the list before you press again.");
    expect(box("Category").value).toBe("Nearest the pin");
  });

  it("a ready list closes the boxes when they are empty, and leaves them open with what was typed in them", async () => {
    await draw();
    open();
    on.press(on.button(/Best gross & net$/));
    await settle();
    expect(club.sent[0][0]).toBe("list");
    await answer({ ok: true });
    expect(there((n) => n.textContent === "Category")).toEqual([]);
    open();
    await write(box("Category"), "zz mine");
    on.press(on.button(/Best gross & net$/));
    await settle();
    await answer({ ok: true });
    expect(box("Category").value).toBe("zz mine");
  });
});

describe("what may still be pressed", () => {
  const FINISHED: ScopeLock = { scope: "money", by: "completed", because: "Locked because the tournament is completed.", wayOut: { says: "Reopen it on the dashboard", href: "/dashboard" }, correctable: false };
  const boxes = () => there((n) => n.nodeName === "INPUT" && !n.props.disabled);

  it("finished: the amounts read as figures, no bin and no adding, why under the list, and the Dock still says what is next", async () => {
    await draw({ lock: { locks: [FINISHED], correction: null, isAdmin: true } });
    expect(boxes()).toEqual([]);
    expect(rows().flatMap((li) => li.all().filter((n) => n.nodeName === "BUTTON"))).toEqual([]);
    expect(rows()[3].textContent).toMatch(/40/);
    expect(on.text()).not.toContain("Add a prize");
    expect(on.text().indexOf("Locked because the tournament is completed.")).toBeGreaterThan(on.text().indexOf("Longest putt"));
    expect(footPress("Make the tee sheet")).toBeTruthy();
  });

  it("archived: it all reads, and there is no Dock", async () => {
    await draw({ next: null });
    expect(boxes()).toEqual([]);
    expect(there((n) => n.hasAttribute("data-dock"))).toEqual([]);
  });

  it("how money works: one shut line that says the answer, and open while nobody has given one", async () => {
    await draw();
    expect(on.button(/^How money works here/).getAttribute("aria-expanded")).toBe("false");
    expect(on.text()).toContain("Money: Tournament kitty");
    expect(on.text()).not.toContain("zz the choice");
    on.close();
    await draw({ money: { says: "Money: Players settle up", answered: false, setup: <p>zz the choice</p> } });
    expect(on.text()).toContain("zz the choice");
  });
});
