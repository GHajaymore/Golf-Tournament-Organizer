import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MOST_RETURNS, SETTLE_MS, THE_PERSON_MOVES, bringIntoView } from "@/lib/bring-into-view";

/**
 * A REFUSAL IS IN VIEW ONCE THE PAGE HAS SETTLED (J12, 2026-11-09; B177, 2026-12-01).
 *
 * Found by `e2e/locked-setup-refuses-in-words.spec.ts` on CI (run 42718807588, "Cut the field for
 * Round 2: the refusal is not in view"): the box was pressed at the top of Rounds & formats, the
 * refusal was said under it, and then the "Locked" banner arrived above and pushed the sentence
 * below the fold — the page's scroll was 0 throughout, where a browser does not hold the place.
 * `tournament-access.spec.ts:230` was the same class with no lock at all: something above arrived
 * late. So the guarantee is on `bringIntoView` itself, for all 65 sites, and it is about the LAYOUT
 * moving, never about a scroll.
 *
 * The browser specs prove the screen. This holds, without a browser (this suite has no DOM), what
 * they rest on: a fake element, a fake IntersectionObserver and fake timers.
 */

type Entry = { intersectionRatio: number };
let observers: FakeObserver[] = [];
class FakeObserver {
  disconnected = false;
  constructor(public cb: (entries: Entry[]) => void) {
    observers.push(this);
  }
  observe() {}
  disconnect() {
    this.disconnected = true;
  }
  report(ratio: number) {
    if (!this.disconnected) this.cb([{ intersectionRatio: ratio }]);
  }
}

let rectTop = 0;
let scrollY = 0;
let added: Array<[string, unknown]> = [];
let removed: Array<[string, unknown]> = [];
const listeners = new Map<string, Array<(e: unknown) => void>>();
const inside = { name: "a field inside the refusal" };
const outside = { name: "somewhere else" };
const scrollIntoView = vi.fn();
const el = {
  scrollIntoView,
  getBoundingClientRect: () => ({ top: rectTop - scrollY }),
  contains: (n: unknown) => n === inside,
};

function fire(type: string, target?: unknown) {
  for (const fn of listeners.get(type) ?? []) fn({ target });
}

class FakeNode {}
function install() {
  const add = (type: string, fn: (e: unknown) => void) => {
    added.push([type, fn]);
    listeners.set(type, [...(listeners.get(type) ?? []), fn]);
  };
  const remove = (type: string, fn: (e: unknown) => void) => {
    removed.push([type, fn]);
    listeners.set(type, (listeners.get(type) ?? []).filter((f) => f !== fn));
  };
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  vi.stubGlobal("Node", FakeNode);
  vi.stubGlobal("window", {
    get scrollY() {
      return scrollY;
    },
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (t: ReturnType<typeof setTimeout>) => clearTimeout(t),
    addEventListener: add,
    removeEventListener: remove,
  });
  vi.stubGlobal("document", { addEventListener: add, removeEventListener: remove });
}

// instanceof Node is how the code tells a focus target from nothing: make the fakes pass it.
Object.setPrototypeOf(inside, FakeNode.prototype);
Object.setPrototypeOf(outside, FakeNode.prototype);

/** The page grows above the refusal and nobody scrolls: the J12 shape. */
function pageGrows(by: number) {
  rectTop += by;
}

describe("a refusal is in view once the page settles", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    observers = [];
    added = [];
    removed = [];
    listeners.clear();
    rectTop = 40;
    scrollY = 0;
    scrollIntoView.mockClear();
    install();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("scrolls the least it can when it appears", () => {
    bringIntoView(el as unknown as HTMLElement);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
  });

  it("does nothing for no element", () => {
    expect(bringIntoView(null)).toBeUndefined();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("the page moves under it (a banner above, a card arriving): it is brought back", () => {
    bringIntoView(el as unknown as HTMLElement);
    pageGrows(120);
    observers[0].report(0);
    expect(scrollIntoView, "the refusal was left below the fold").toHaveBeenCalledTimes(2);
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: "nearest" });
  });

  it("control, J12: appears at scroll 0, a banner of 120px mounts above, and it ends with two scrolls", () => {
    bringIntoView(el as unknown as HTMLElement);
    pageGrows(120);
    observers[0].report(0);
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
  });

  it("somebody scrolls (its place on the page is unchanged): not answered, and a later shift is not either", () => {
    bringIntoView(el as unknown as HTMLElement);
    scrollY = 300; // the viewport moved; the element did not
    observers[0].report(0);
    expect(scrollIntoView, "the person's scroll was fought").toHaveBeenCalledTimes(1);
    pageGrows(120);
    observers[0].report(0);
    expect(scrollIntoView, "a shift after the person scrolled was answered").toHaveBeenCalledTimes(1);
  });

  it.each(THE_PERSON_MOVES.map((t) => [t]))("the person's %s ends the watch", (type) => {
    bringIntoView(el as unknown as HTMLElement);
    fire(type);
    pageGrows(120);
    observers[0].report(0);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("focus moving away from the refusal ends the watch; focus inside it keeps it", () => {
    bringIntoView(el as unknown as HTMLElement);
    fire("focusin", inside);
    pageGrows(120);
    observers[0].report(0);
    expect(scrollIntoView, "focus inside the refusal ended the watch").toHaveBeenCalledTimes(2);
    fire("focusin", outside);
    pageGrows(120);
    observers[0].report(0);
    expect(scrollIntoView, "focus elsewhere did not end the watch").toHaveBeenCalledTimes(2);
  });

  it("a slow redraw: the banner mounts 6 s after the refusal (a loaded runner's round trip) and the refusal is still brought back", () => {
    bringIntoView(el as unknown as HTMLElement);
    vi.advanceTimersByTime(6000);
    pageGrows(120);
    observers[0].report(0);
    expect(scrollIntoView, "the watch was over before the lock's redraw landed").toHaveBeenCalledTimes(2);
  });

  it("the banner then takes focus (focusScopeLockBanner): the watch ends there, the banner's own scroll is not fought", () => {
    bringIntoView(el as unknown as HTMLElement);
    vi.advanceTimersByTime(6000);
    pageGrows(120);
    observers[0].report(0);
    fire("focusin", outside); // the banner, outside the refusal
    pageGrows(120);
    observers[0].report(0);
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
  });

  it("after the settle window a shift is not answered", () => {
    bringIntoView(el as unknown as HTMLElement);
    vi.advanceTimersByTime(SETTLE_MS + 1);
    pageGrows(120);
    observers[0].report(0);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("never a tug of war: it lets go after the most returns", () => {
    bringIntoView(el as unknown as HTMLElement);
    for (let i = 0; i < MOST_RETURNS + 2; i++) {
      pageGrows(50);
      observers[0].report(0);
    }
    expect(scrollIntoView).toHaveBeenCalledTimes(1 + MOST_RETURNS);
  });

  it("a refusal fully in view is left where it is", () => {
    bringIntoView(el as unknown as HTMLElement);
    observers[0].report(1);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("the cleanup it returns disconnects the observer and removes every listener it added", () => {
    const stop = bringIntoView(el as unknown as HTMLElement);
    expect(typeof stop).toBe("function");
    expect(added.length).toBe(THE_PERSON_MOVES.length + 1);
    (stop as () => void)();
    expect(observers[0].disconnected).toBe(true);
    expect(removed.map(([t]) => t).sort()).toEqual(added.map(([t]) => t).sort());
    expect(vi.getTimerCount(), "the settle timer was left running").toBe(0);
  });

  it("where there is no IntersectionObserver it is the one scroll it always was", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    expect(bringIntoView(el as unknown as HTMLElement)).toBeUndefined();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });
});
