import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holdSecondTaps, SECOND_TAP_MS } from "@/components/SecondTapGuard";
import { readSource } from "./source";

/**
 * A SECOND TAP TAKES NOBODY ELSE (1 Jan 2027). The walk on a real page is `e2e/a-second-tap-takes-nobody-else.spec.ts`; this is
 * the rule itself, by the clock: what stands under the finger, when it came there, and whether the tap is taken.
 *
 * BY HAND: a thumb's repeat comes 150 to 350 ms after the first tap. So a tap 250 ms after something else came to stand on the spot is
 * the repeat, however long the answer took, and a tap a second after it is somebody choosing what they now see.
 */

/** A control; on a card's strip of holes when said so. */
class Thing {
  constructor(public name: string, private onStrip = false) {}
  closest(what: string) {
    return what === "[data-repeat-taps]" && !this.onStrip ? null : this;
  }
}
type Ear = (e: unknown) => void;
const ears = new Map<string, Ear>();
let under: Thing | null = null;
let changed: () => void = () => {};
let watching = false;
let looks = 0;
let stop = () => {};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
  vi.stubGlobal("Element", Thing);
  vi.stubGlobal("window", { addEventListener: (n: string, f: Ear) => void ears.set(n, f), removeEventListener: (n: string) => void ears.delete(n) });
  vi.stubGlobal("document", { body: {}, elementFromPoint: () => (looks++, under) });
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => Number(setTimeout(f, 16)));
  vi.stubGlobal("cancelAnimationFrame", (n: number) => clearTimeout(n));
  vi.stubGlobal(
    "MutationObserver",
    class {
      constructor(f: () => void) {
        changed = () => void (watching && f());
      }
      observe() {
        watching = true;
      }
      disconnect() {
        watching = false;
      }
    },
  );
  looks = 0;
  stop = holdSecondTaps();
});
afterEach(() => {
  stop();
  expect([...ears.keys()], "something is still listening").toEqual([]);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** A finger comes down on a control: true when its press is taken. */
function tap(on: Thing, at = { x: 100, y: 100 }, detail = 1): boolean {
  let taken = true;
  ears.get("pointerdown")!({ target: on, clientX: at.x, clientY: at.y });
  ears.get("click")!({ detail, preventDefault: () => {}, stopImmediatePropagation: () => void (taken = false) });
  return taken;
}
/** The page is drawn again with this on the spot. */
function nowStands(what: Thing | null) {
  under = what;
  changed();
}
const wait = (ms: number) => vi.advanceTimersByTime(ms);

const first = new Thing("Accept the first");
const second = new Thing("Accept the second");
const third = new Thing("Accept the third");

describe("a repeat tap on a spot where something else has come to stand", () => {
  it("is not taken, however slow the answer was", () => {
    for (const answer of [60, 400, 2_000, 9_000]) {
      under = first;
      expect(tap(first), "the first tap").toBe(true);
      wait(answer);
      nowStands(second);
      wait(250);
      expect(tap(second), `250 ms after the line left, ${answer} ms after the first tap`).toBe(false);
      wait(1_000);
      expect(tap(second), "a second later it is a press that was meant").toBe(true);
      wait(20_000);
    }
  });

  it("is not taken when it comes before the next frame is drawn, nor is a third one", () => {
    under = first;
    tap(first);
    wait(200);
    nowStands(second);
    expect(tap(second)).toBe(false);
    wait(200);
    expect(tap(second)).toBe(false);
    nowStands(third);
    wait(SECOND_TAP_MS - 50);
    expect(tap(third), "timed from the LAST change").toBe(false);
  });

  it("is not taken when the line left a gap first and the next one came up after it", () => {
    under = first;
    tap(first);
    wait(500);
    nowStands(null);
    wait(900);
    nowStands(second);
    wait(250);
    expect(tap(second)).toBe(false);
  });
});

it("a list moved by code, or a sheet that slid in, is seen when it moves and not at the next thing drawn", () => {
  for (const moved of ["scroll", "transitionend"]) {
    under = first;
    tap(first);
    under = second;
    ears.get(moved)!({});
    wait(300);
    expect(tap(second), moved).toBe(false);
    wait(SECOND_TAP_MS);
    // Something else on the page is drawn: the spot itself has stood still, so the press that was meant is taken.
    changed();
    wait(16);
    expect(tap(second), `${moved}, a meant tap after it`).toBe(true);
    wait(20_000);
  }
});

describe("every other tap is taken", () => {
  it("hole after hole at one spot of a card's strip, which moves under the finger on purpose", () => {
    under = first;
    tap(first);
    wait(60);
    const hole = new Thing("Hole 9", true);
    nowStands(hole);
    wait(200);
    expect(tap(hole)).toBe(true);
  });

  it("the same control again and again, as on a score pad or a plus and a minus", () => {
    under = first;
    for (let i = 0; i < 5; i++) {
      expect(tap(first)).toBe(true);
      wait(120);
      nowStands(first);
    }
  });

  it("another control beside it that was there all along", () => {
    under = first;
    tap(first);
    wait(150);
    expect(tap(second, { x: 110, y: 100 })).toBe(true);
  });

  it("a tap 30 px away from the spot that changed", () => {
    under = first;
    tap(first);
    wait(100);
    nowStands(second);
    wait(100);
    expect(tap(second, { x: 130, y: 100 })).toBe(true);
  });

  it("a key on the keyboard, whose click carries no tap", () => {
    under = first;
    tap(first);
    nowStands(second);
    wait(100);
    expect(tap(second, { x: 100, y: 100 }, 0)).toBe(true);
  });

  it("a tap after the page was scrolled, by a finger or a wheel", () => {
    for (const scroll of ["pointercancel", "wheel"]) {
      under = first;
      tap(first);
      nowStands(second);
      ears.get(scroll)!({});
      wait(100);
      expect(tap(second), scroll).toBe(true);
      wait(20_000);
    }
  });
});

it("a browser test that presses what has just come to stand on a spot waits longer than the guard holds it", () => {
  const waits = Number(/SPOT_TAKES_A_PRESS_AGAIN_MS = (\d+)/.exec(readSource("e2e/press-settled.ts"))?.[1]);
  expect(waits, "e2e/press-settled.ts: the wait before a press on a spot that has just changed").toBeGreaterThan(SECOND_TAP_MS);
});

it("looks once a frame however much is drawn, and not at all before the first tap or ten seconds after it", () => {
  nowStands(second);
  wait(100);
  expect(looks).toBe(0);
  under = first;
  tap(first);
  for (let i = 0; i < 50; i++) nowStands(first);
  wait(16);
  expect(looks).toBe(1);
  wait(10_000);
  nowStands(second);
  wait(16);
  expect(watching).toBe(false);
  expect(looks).toBe(1);
});
