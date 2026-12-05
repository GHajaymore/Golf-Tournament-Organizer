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

type Entry = { intersectionRatio: number; boundingClientRect: { height: number }; intersectionRect: { height: number } };
let observers: FakeObserver[] = [];
class FakeObserver {
  disconnected = false;
  observed = 0;
  unobserved = 0;
  constructor(
    public cb: (entries: Entry[]) => void,
    public options?: IntersectionObserverInit,
  ) {
    observers.push(this);
  }
  observe() {
    this.observed++;
  }
  unobserve() {
    this.unobserved++;
  }
  disconnect() {
    this.disconnected = true;
  }
  /** A report as a browser makes it: the share in view, and the element's height and the part of it in the band. */
  report(ratio: number, height = 20) {
    if (!this.disconnected)
      this.cb([{ intersectionRatio: ratio, boundingClientRect: { height }, intersectionRect: { height: height * ratio } }]);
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
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest", behavior: "instant" });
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
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: "nearest", behavior: "instant" });
  });

  it("control, J12: appears at scroll 0, a banner of 120px mounts above, and it ends with two scrolls", () => {
    bringIntoView(el as unknown as HTMLElement);
    pageGrows(120);
    observers[0].report(0);
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
  });

  it("the PERSON scrolls (wheel, then the viewport moves; its place on the page is unchanged): not answered, and a later shift is not either", () => {
    bringIntoView(el as unknown as HTMLElement);
    fire("wheel");
    scrollY = 300; // the viewport moved; the element did not
    observers[0].report(0);
    expect(scrollIntoView, "the person's scroll was fought").toHaveBeenCalledTimes(1);
    pageGrows(120);
    observers[0].report(0);
    expect(scrollIntoView, "a shift after the person scrolled was answered").toHaveBeenCalledTimes(1);
  });

  it("B177-e: the page scrolls with NO input from the person (or the refusal grows): the keeper returns, it does not stop, and answers a later shift too", () => {
    bringIntoView(el as unknown as HTMLElement);
    scrollY = 300; // the viewport moved; the element did not; nobody touched anything
    observers[0].report(0);
    expect(scrollIntoView, "the keeper stopped on a scroll that was not the person's").toHaveBeenCalledTimes(2);
    pageGrows(120);
    observers[0].report(0);
    expect(scrollIntoView, "a shift after its own scroll was not answered").toHaveBeenCalledTimes(3);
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

  it("the real slow order: refusal drawn, redraw lands after 1.2 s, the banner takes focus before the observer reports: nothing is fought and every listener is gone", () => {
    bringIntoView(el as unknown as HTMLElement);
    vi.advanceTimersByTime(1764);
    pageGrows(120); // the banner mounts above
    fire("focusin", outside); // focusScopeLockBanner: the banner is not inside the refusal
    observers[0].report(0); // the observer's report comes after: it was disconnected
    expect(scrollIntoView, "the keeper fought the banner's own move").toHaveBeenCalledTimes(1);
    expect(observers[0].disconnected).toBe(true);
    expect(removed.map(([t]) => t).sort(), "a listener was left on").toEqual(added.map(([t]) => t).sort());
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

  /**
   * B177-e2, MEASURED ON THE PHONE (CI run 47486257621, `tournament-access.spec.ts:338`, phone only): the refusal wraps
   * to two lines mid-screen and grows by 240px to about 280px, its last 17px past the fold. Ratio 0.94: a keeper that
   * counts "whole" as a share (0.9) leaves it; one that counts pixels brings it back. The desktop's one-line refusal at
   * the fold, grown the same, is at 0.08 and was returned either way, which is why the desktop stayed green.
   */
  it("B177-e2: a TALL refusal grown 17px past the fold (ratio 0.94) is brought back whole", () => {
    bringIntoView(el as unknown as HTMLElement);
    observers[0].report(263 / 280, 280);
    expect(scrollIntoView, "a tall refusal cut off by a line was counted whole").toHaveBeenCalledTimes(2);
  });

  it("CONTROL: a one-line refusal flush on the fold by half a pixel is whole, not returned", () => {
    bringIntoView(el as unknown as HTMLElement);
    observers[0].report(19.5 / 20, 20);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("the band it is watched in is the page's own scroll-padding (the phone's tab bar at the foot, the sticky band at the top)", () => {
    vi.stubGlobal("document", {
      addEventListener: () => {},
      removeEventListener: () => {},
      documentElement: {},
    });
    vi.stubGlobal("getComputedStyle", () => ({ scrollPaddingTop: "104px", scrollPaddingBottom: "80px" }));
    bringIntoView(el as unknown as HTMLElement);
    expect(observers[0].options?.rootMargin, "a refusal behind the tab bar was counted in view").toBe("-104px 0px -80px 0px");
  });

  it("CONTROL: a page with no scroll-padding ('auto') is watched in the whole window", () => {
    vi.stubGlobal("document", {
      addEventListener: () => {},
      removeEventListener: () => {},
      documentElement: {},
    });
    vi.stubGlobal("getComputedStyle", () => ({ scrollPaddingTop: "auto", scrollPaddingBottom: "auto" }));
    bringIntoView(el as unknown as HTMLElement);
    expect(observers[0].options?.rootMargin).toBe("0px 0px 0px 0px");
  });

  it("a growth that crosses no threshold is still looked at: its size changing asks the observer for a fresh report", () => {
    const resizers: Array<{ cb: () => void; disconnected: boolean }> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        disconnected = false;
        constructor(public cb: () => void) {
          resizers.push(this);
        }
        observe() {}
        disconnect() {
          this.disconnected = true;
        }
      },
    );
    const stop = bringIntoView(el as unknown as HTMLElement) as () => void;
    expect(resizers, "nothing watches the refusal's size").toHaveLength(1);
    resizers[0].cb(); // it grew a line
    expect(observers[0].unobserved, "the observer was not asked again after a growth").toBe(1);
    expect(observers[0].observed).toBe(2);
    stop();
    expect(resizers[0].disconnected, "the size watch was left running").toBe(true);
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

/**
 * B177-d, MEASURED FROM THE TRACES of CI run 46829198531 (`tournament-access.spec.ts:230`, 3 of 10 repeats).
 * The page says `html { scroll-behavior: smooth }`, so a bare `scrollIntoView` is an animation. The order:
 *   1. the refusal mounts while "Saving…" holds the confirm buttons on one line, its bottom edge 22px below the fold;
 *   2. the keeper calls scrollIntoView; the observer's first report arrives MID-FLIGHT: not whole, same place on the page;
 *   3. that reads as "somebody scrolled": the watch ends (the scroll settles at 22, the refusal's bottom on the edge);
 *   4. the press finishes, "Cancel" wraps to a second line, the refusal is pushed 40px below the fold: unwatched.
 * The fake below honours `behavior` the way a browser does: only "instant" has landed when the call returns.
 */
describe("the keeper's own smooth scroll is not mistaken for the person's", () => {
  const VIEWPORT = 900;
  const HEIGHT = 18;
  let pageTop = 0;
  let queued: number | null = null;
  const smoothAware = {
    scrollIntoView: vi.fn((opts?: { block?: string; behavior?: string }) => {
      const bottom = pageTop + HEIGHT;
      const target = Math.max(scrollY, bottom - VIEWPORT); // block: "nearest", the least
      if (opts?.behavior === "instant") scrollY = target;
      else queued = target; // `scroll-behavior: smooth` on the page: in flight, not landed
    }),
    getBoundingClientRect: () => ({ top: pageTop - scrollY }),
    contains: () => false,
  };
  const visible = () => pageTop - scrollY + HEIGHT <= VIEWPORT && pageTop - scrollY >= 0;
  const settleScroll = () => {
    if (queued !== null) scrollY = queued;
    queued = null;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    observers = [];
    listeners.clear();
    scrollY = 0;
    queued = null;
    pageTop = 904; // bottom edge at 922: 22px below the fold
    smoothAware.scrollIntoView.mockClear();
    install();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("the buttons wrap after the press finishes: the refusal is brought back into view", () => {
    bringIntoView(smoothAware as unknown as HTMLElement);
    // The observer's first report, wherever the scroll has got to: mid-flight if it is an animation, whole if it has landed.
    observers[0].report(visible() ? 1 : 0.4);
    settleScroll();
    expect(scrollY, "the first scroll did not bring the refusal's bottom edge to the fold").toBe(22);
    pageTop += 40; // "Cancel" wraps to a second line
    observers[0].report(visible() ? 1 : 0);
    settleScroll();
    expect(visible(), "the refusal was left below the fold after the buttons wrapped").toBe(true);
  });

  it("flush on the fold by a fraction of a pixel (ratio 0.97) is not a person scrolling: the later wrap is still answered", () => {
    bringIntoView(smoothAware as unknown as HTMLElement);
    observers[0].report(0.97); // run 46832475155: sub-pixel, not whole, place on the page unchanged
    expect(observers[0].disconnected, "a refusal flush on the fold ended the watch").toBe(false);
    pageTop += 40; // "Cancel" wraps
    observers[0].report(0);
    expect(visible(), "the refusal was left below the fold after a flush first report").toBe(true);
  });
});
