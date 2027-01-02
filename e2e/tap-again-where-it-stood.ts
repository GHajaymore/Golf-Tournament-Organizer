import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";

/**
 * A TAP AGAIN WHERE A PRESS STOOD, FOLLOWED OVER THE SCREEN THAT COMES NEXT (2 Jan 2027; QA 93.1 and 95.5).
 *
 * The fault: a press is tapped, and a way out (Sign out, "Enter another round code") comes to stand on that spot, on this screen
 * or on the one the press leads to, so a repeat tap leaves with nobody having chosen to. `player-frame-second-taps.spec.ts`
 * makes its repeat on the screen the tap was made on. This one keeps watching when the page is another page: what it knows is
 * kept in the tab's own store, and every new page of the tab takes the watch up again.
 *
 * NOTHING HERE WAITS ON A SLOW OR A FAST MACHINE. The first tap is a real one (`page.mouse`, on a pixel). From then on, in
 * EVERY frame, the page asks what stands on that pixel. The first time it is a press whose words are the ones watched for, and
 * it takes taps, the page clicks it as a finger does (`detail` 1) and says so. The watch ends half a second (`forMs`) after the
 * screen has arrived: another address, or, with `comes`, a press of those words being on the page at all.
 *
 * It also says where such a press stood under the REST of the tapped press, so the caller can walk that part with a first tap.
 */

const KEY = "zz-tap-again";
/** A thumb's repeat is over by then: a tap made later than this after a screen came is somebody choosing it. */
export const REPEAT_BY_MS = 500;

/** Part of a press, as fractions of its width and height. */
export type Part = { fx: number; fy: number };
export const MIDDLE: Part = { fx: 0.5, fy: 0.5 };

export type TapAgain = {
  /** What the first tap came down on. */
  first: string;
  /** The address it was made on. */
  from: string;
  x: number;
  y: number;
  /** The tapped press, as it stood. */
  left: number;
  top: number;
  width: number;
  height: number;
  began: number;
  /** When the screen watched for had come (a clock's ms); 0 where it never did. */
  arrived: number;
  /** The watched press the repeat came down on, or null where none ever stood on the spot. */
  met: string | null;
  /** The address it was met on. */
  where: string;
  /** ms from the screen arriving to the repeat; -1 where it was met before that, or never. */
  ms: number;
  /** Everything that stood on the spot, in the order it came. */
  stood: string[];
  /** Where a watched press stood under the rest of the tapped press. */
  near: Array<Part & { on: string }>;
  done: boolean;
};

type Watch = { key: string; meets: string; comes: boolean; forMs: number; giveUpMs: number; arm: boolean };

/** Runs in the page, and in every page the tab opens after it. It may use nothing from outside itself. */
function watch(cfg: Watch) {
  const PRESS = "button, a[href], label, summary, input, select, [role='button'], [role='tab']";
  const meets = new RegExp(cfg.meets);
  const words = (el: Element) => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
  const greyed = (el: Element) => (el as HTMLButtonElement).disabled === true;
  const pressAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest(PRESS) ?? null;
  const say = (el: Element | null) => (el ? `the press "${words(el)}"${greyed(el) ? " (greyed)" : ""}` : "nothing to press");
  const watched = (el: Element | null) => el !== null && !greyed(el) && meets.test(words(el));
  const read = (): TapAgain | null => {
    try {
      return JSON.parse(window.sessionStorage.getItem(cfg.key) ?? "null");
    } catch {
      return null;
    }
  };
  const keep = (s: TapAgain) => window.sessionStorage.setItem(cfg.key, JSON.stringify(s));

  const follow = (s: TapAgain) => {
    const frame = () => {
      const now = Date.now();
      const p = pressAt(s.x, s.y);
      const on = say(p);
      let changed = false;
      if (s.stood[s.stood.length - 1] !== on && s.stood.length < 24) {
        s.stood.push(on);
        changed = true;
      }
      const here = window.location.pathname !== s.from || (cfg.comes && Array.from(document.querySelectorAll(PRESS)).some(watched));
      if (!s.arrived && here) {
        s.arrived = now;
        changed = true;
      }
      for (const fy of [0.5, 0.25, 0.75, 0.9]) {
        for (const fx of [0.1, 0.3, 0.7, 0.9, 0.5]) {
          if (s.near.some((n) => n.fx === fx && n.fy === fy)) continue;
          const q = pressAt(s.left + s.width * fx, s.top + s.height * fy);
          if (!watched(q)) continue;
          s.near.push({ fx, fy, on: say(q) });
          changed = true;
        }
      }
      if (watched(p)) {
        s.met = on;
        s.where = window.location.pathname;
        s.ms = s.arrived ? now - s.arrived : -1;
        s.done = true;
        keep(s);
        p!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, clientX: s.x, clientY: s.y }));
        return;
      }
      if ((s.arrived && now - s.arrived > cfg.forMs) || now - s.began > cfg.giveUpMs) {
        s.done = true;
        keep(s);
        return;
      }
      if (changed) keep(s);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  };

  if (!cfg.arm) {
    // A new page of the tab: the watch goes on where the last page left it.
    const s = read();
    if (s && !s.done) follow(s);
    return;
  }
  window.sessionStorage.removeItem(cfg.key);
  const first = (e: PointerEvent) => {
    removeEventListener("pointerdown", first, true);
    const tapped = pressAt(e.clientX, e.clientY);
    const box = tapped?.getBoundingClientRect();
    const s: TapAgain = {
      first: say(tapped),
      from: window.location.pathname,
      x: e.clientX,
      y: e.clientY,
      left: box?.left ?? e.clientX,
      top: box?.top ?? e.clientY,
      width: box?.width ?? 0,
      height: box?.height ?? 0,
      began: Date.now(),
      arrived: 0,
      met: null,
      where: "",
      ms: -1,
      stood: [],
      near: [],
      done: false,
    };
    keep(s);
    follow(s);
  };
  addEventListener("pointerdown", first, true);
}

/** The pages that take the watch up again. One page watches for one way out: its later pages are told the first call's words. */
const followed = new WeakSet<Page>();

/** What stands on a pixel of the page now, in the watch's own words: for a CONTROL that the watch can name a press. */
export const pressUnder = (page: Page, x: number, y: number): Promise<string> =>
  page.evaluate(
    ([px, py]) => {
      const el = document.elementFromPoint(px, py)?.closest("button, a[href], label, summary, input, select, [role='button'], [role='tab']") ?? null;
      return el ? `the press "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 80)}"` : "nothing to press";
    },
    [x, y] as const,
  );

/**
 * One tap on `part` of `press`, and the watch until half a second after the next screen has come. `meets`: the words of the way
 * out that must not take a repeat. `comes`: the screen has arrived when a press of those words is on the page (the page stays
 * at its address); without it, when the address is another one.
 */
export async function tapAgainWhereItStood(page: Page, press: Locator, part: Part, opts: { meets: RegExp; comes?: boolean; forMs?: number }): Promise<TapAgain> {
  const cfg = { key: KEY, meets: opts.meets.source, comes: opts.comes === true, forMs: opts.forMs ?? REPEAT_BY_MS, giveUpMs: 30_000 };
  if (!followed.has(page)) {
    followed.add(page);
    await page.addInitScript(watch, { ...cfg, arm: false });
  }
  await press.scrollIntoViewIfNeeded();
  const box = await press.boundingBox();
  expect(box, "CONTROL: the press to tap is not drawn").not.toBeNull();
  const at = { x: Math.round(box!.x + box!.width * part.fx), y: Math.round(box!.y + box!.height * part.fy) };
  await page.evaluate(watch, { ...cfg, arm: true });
  await page.mouse.click(at.x, at.y);
  // The page may be between two screens when it is asked: asked again.
  const state = (): Promise<TapAgain | null> => page.evaluate((key) => JSON.parse(window.sessionStorage.getItem(key) ?? "null") as TapAgain | null, KEY).catch(() => null);
  await expect.poll(async () => (await state())?.done === true, { timeout: 60_000, message: "CONTROL: the watch of the tapped spot never ended" }).toBe(true);
  return (await state())!;
}

/** One walk, in words, for a failing sentence and the report's notes. */
export function saidOf(r: TapAgain, wide: number): string {
  const spot = `${wide} px wide, the first tap at (${r.x}, ${r.y}) on ${r.from}: it came down on ${r.first}`;
  const then = r.met
    ? `${r.ms >= 0 ? `${r.ms} ms after the next screen came` : "before the next screen came"}, the repeat tap came down on ${r.met} (${r.where})`
    : `no repeat was made: the spot held, in turn, ${r.stood.join(", then ") || "nothing"}`;
  return `${spot}; ${then}`;
}
