import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readSource } from "./source";

/**
 * A REFUSAL SAID ON BLUR WAITS FOR THE PRESS (B165).
 *
 * A box that refuses on blur drew its line at the button's mousedown, the page moved, and the press was
 * lost. `saidAfterPress` holds the line until the press is delivered, on the mouse sequence AND the finger's
 * (whose pointerup comes BEFORE the mousedown that blurs the box), and never leaves it unsaid.
 */
type Ev = { pointerType?: string; target?: unknown };
type Listener = (e?: Ev) => void;

async function load() {
  vi.resetModules();
  const listeners: Record<string, Array<{ fn: Listener; capture: boolean }>> = {};
  const stub = { addEventListener: (type: string, fn: Listener, capture?: boolean) => { (listeners[type] ??= []).push({ fn, capture: capture === true }); } };
  const g = globalThis as unknown as { document: unknown; window: unknown };
  g.document = stub;
  g.window = stub;
  const mod = await import("@/lib/after-the-press");
  /** `fromElement`: an element's event reaching the window, which only a CAPTURE listener hears (focus does not bubble). */
  const fire = (type: string, e?: Ev, fromElement = false) => (listeners[type] ?? []).filter((l) => !fromElement || l.capture).forEach((l) => l.fn(e ?? { target: stub }));
  return { saidAfterPress: mod.saidAfterPress, CEILING_MS: mod.CEILING_MS, fire };
}

afterEach(() => {
  vi.useRealTimers();
  const g = globalThis as { document?: unknown; window?: unknown };
  delete g.document;
  delete g.window;
});

describe("saidAfterPress", () => {
  it("says it at once when no press is under way (a Tab, a click on nothing)", async () => {
    const { saidAfterPress } = await load();
    const say = vi.fn();
    saidAfterPress(say);
    expect(say).toHaveBeenCalledTimes(1);
  });

  it("MOUSE: holds it through pointerdown, mousedown (the blur), pointerup, mouseup and the click", async () => {
    vi.useFakeTimers();
    const { saidAfterPress, fire } = await load();
    const say = vi.fn();
    fire("pointerdown", { pointerType: "mouse" });
    fire("mousedown");
    saidAfterPress(say); // the blur
    fire("pointerup", { pointerType: "mouse" });
    fire("mouseup");
    expect(say, "said in the same task as the release, before the click").not.toHaveBeenCalled();
    fire("click");
    expect(say).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(say).toHaveBeenCalledTimes(1);
  });

  it("TOUCH: pointerup comes BEFORE the mousedown that blurs, and the line still waits for the click", async () => {
    vi.useFakeTimers();
    const { saidAfterPress, fire } = await load();
    const say = vi.fn();
    fire("pointerdown", { pointerType: "touch" });
    fire("pointerup", { pointerType: "touch" });
    vi.advanceTimersByTime(1); // a task passes between the finger lifting and the compatibility mouse events
    fire("mousedown");
    saidAfterPress(say); // the blur, after pointerup
    expect(say, "said between mousedown and mouseup: the button moves under the finger").not.toHaveBeenCalled();
    fire("mouseup");
    fire("click");
    expect(say, "said before the click was delivered").not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(say).toHaveBeenCalledTimes(1);
  });

  it("a cancelled pointer (a scroll, a long press) says it at once", async () => {
    vi.useFakeTimers();
    const { saidAfterPress, fire } = await load();
    const say = vi.fn();
    fire("pointerdown", { pointerType: "touch" });
    saidAfterPress(say);
    fire("pointercancel");
    expect(say).toHaveBeenCalledTimes(1);
  });

  it.each(["keydown", "visibilitychange", "dragend", "contextmenu", "blur"])(
    "a press that never ends is given up on at %s: said at once, and the next refusal is not held",
    async (type) => {
      vi.useFakeTimers();
      const { saidAfterPress, fire } = await load();
      const say = vi.fn();
      fire("pointerdown", { pointerType: "mouse" }); // a select's popup, a menu: no pointerup ever arrives
      saidAfterPress(say);
      expect(say).not.toHaveBeenCalled();
      fire(type);
      expect(say).toHaveBeenCalledTimes(1);
      const next = vi.fn();
      saidAfterPress(next);
      expect(next, "the hold was left stuck").toHaveBeenCalledTimes(1);
    },
  );

  it("the box's OWN blur (an element's, reaching the window in capture) does not end the hold (CI 46343971443)", async () => {
    vi.useFakeTimers();
    const { saidAfterPress, fire } = await load();
    const say = vi.fn();
    fire("pointerdown", { pointerType: "mouse" });
    fire("blur", { target: {} }, true); // the box loses focus at the mousedown
    saidAfterPress(say);
    expect(say, "an element's blur ended the hold").not.toHaveBeenCalled();
    vi.advanceTimersByTime(400);
    expect(say).not.toHaveBeenCalled();
  });

  it("a press that never ends is given up on at the ceiling", async () => {
    vi.useFakeTimers();
    const { saidAfterPress, fire, CEILING_MS } = await load();
    const say = vi.fn();
    fire("pointerdown", { pointerType: "touch" });
    fire("pointerup", { pointerType: "touch" });
    saidAfterPress(say);
    vi.advanceTimersByTime(CEILING_MS - 1);
    expect(say).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(say).toHaveBeenCalledTimes(1);
  });
});

describe("the boxes that refuse on blur say it through it", () => {
  it.each([
    ["PrizesClient.tsx", "setAmountRefused({ id: p.id, error: refused })"],
    ["ContestsClient.tsx", "setStakeSaid({ kind: row.kind, error: refused })"],
    ["CasualRoundPanel.tsx", "setHandicapRefusal(why)"],
    ["RegistrationClient.tsx", "setHandicapRefused({ at: p.id, text: said })"],
  ])("%s", (file, call) => {
    const src = readSource("src", "components", file);
    expect(src).toContain(`saidAfterPress(() => ${call})`);
  });

  /**
   * HELD, THEN WIPED BY THE SAME PRESS (B166, CI run 47464333490, 20 of 20): the staff handicap refusal went
   * into `rowSaid`, which every press of the Registration table clears as it starts, and its save clears again.
   * Held until the press was delivered, it was said and wiped by that very press. Its own state, which only its
   * box clears: no press's start sets it.
   */
  it("RegistrationClient: the handicap box's refusal is its own, and no press of the table clears it", () => {
    const src = readSource("src", "components", "RegistrationClient.tsx");
    const start = src.indexOf("const startTransition = (work");
    expect(start, "CONTROL: the table's press start is where it was").toBeGreaterThan(-1);
    const pressStart = src.slice(start, src.indexOf("startRawTransition(work)", start));
    expect(pressStart, "CONTROL: the press start clears the row's refusal").toContain('setRowError("")');
    expect(pressStart).not.toContain("setHandicapRefused");
    expect(src.match(/setHandicapRefused\(/g)?.length, "only the box's own blur sets or clears it").toBe(3);
  });
});

/**
 * THE SWEEP: no onBlur handler anywhere in `src` may set a refusal straight away. A fourth box written later
 * that does passes the three exact strings above, so this reads every handler.
 *
 * EXEMPT, with its reason: TeamsClient's name refusal is the SERVER's answer, set after an await, long after
 * the press that blurred the box was delivered (B165 follow-up, dated 13 Dec 2026).
 */
const EXEMPT = new Set(["src/components/TeamsClient.tsx"]);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === "__tests__" || name === "node_modules" ? [] : sources(p);
    return p.endsWith(".tsx") ? [p] : [];
  });
}

/** The text of each `onBlur={...}` handler, by brace matching. */
function blurHandlers(src: string): string[] {
  const out: string[] = [];
  let at = src.indexOf("onBlur={");
  while (at !== -1) {
    let depth = 0;
    let i = at + "onBlur=".length;
    for (; i < src.length; i++) {
      if (src[i] === "{") depth++;
      else if (src[i] === "}" && --depth === 0) break;
    }
    out.push(src.slice(at, i + 1));
    at = src.indexOf("onBlur={", i);
  }
  return out;
}

describe("no onBlur handler sets a refusal without saidAfterPress", () => {
  const files = sources("src").map((f) => f.replace(/\\/g, "/")).filter((f) => readSource(...f.split("/")).includes("onBlur={"));
  // A setter that says something refused: setXRefus*, setXSaid, setXRefused, setXError, setRowError.
  const SETS = /\bset\w*(?:Refus|Said|Error)\w*\(/g;

  it("finds the handlers (CONTROL)", () => {
    const n = files.reduce((s, f) => s + blurHandlers(readSource(...f.split("/"))).length, 0);
    expect(n).toBeGreaterThanOrEqual(14);
  });

  it.each(files)("%s", (f) => {
    if (EXEMPT.has(f)) return;
    for (const h of blurHandlers(readSource(...f.split("/")))) {
      // What is set after an `await` is the SERVER's answer, long after the press was delivered.
      const cut = h.indexOf("await ");
      const bare = [...h.matchAll(SETS)].filter((m) => cut < 0 || m.index! < cut).filter((m) => !h.slice(Math.max(0, m.index! - 30), m.index!).includes("saidAfterPress(() =>"));
      // Clearing is not saying: `set...("")` and `set...(null)` need no hold.
      const saying = bare.filter((m) => !/^\(\s*(""|null|false)\s*\)/.test(h.slice(m.index! + m[0].length - 1)));
      expect(saying.map((m) => m[0]), `${f}: an onBlur sets a refusal without saidAfterPress`).toEqual([]);
    }
  });
});
