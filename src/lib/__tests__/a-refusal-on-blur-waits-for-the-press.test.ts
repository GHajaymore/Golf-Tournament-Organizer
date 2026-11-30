import { afterEach, describe, expect, it, vi } from "vitest";
import { readSource } from "./source";

/**
 * A REFUSAL SAID ON BLUR WAITS FOR THE PRESS (B165).
 *
 * A box that refuses on blur drew its line at the button's mousedown, the page moved, and the press was
 * lost. `saidAfterPress` holds the line until the pointer is up and the click delivered.
 */
type Listener = () => void;

async function load() {
  vi.resetModules();
  const listeners: Record<string, Listener[]> = {};
  (globalThis as unknown as { document: unknown }).document = {
    addEventListener: (type: string, fn: Listener) => { (listeners[type] ??= []).push(fn); },
  };
  const mod = await import("@/lib/after-the-press");
  const fire = (type: string) => (listeners[type] ?? []).forEach((fn) => fn());
  return { saidAfterPress: mod.saidAfterPress, fire };
}

afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { document?: unknown }).document;
});

describe("saidAfterPress", () => {
  it("says it at once when no pointer is down (a Tab, a tap away)", async () => {
    const { saidAfterPress } = await load();
    const say = vi.fn();
    saidAfterPress(say);
    expect(say).toHaveBeenCalledTimes(1);
  });

  it("holds it while a pointer is down, and says it after the release and the click", async () => {
    vi.useFakeTimers();
    const { saidAfterPress, fire } = await load();
    const say = vi.fn();
    fire("pointerdown");
    saidAfterPress(say);
    expect(say).not.toHaveBeenCalled();
    fire("pointerup");
    expect(say, "said in the same task as the release, before the click").not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(say).toHaveBeenCalledTimes(1);
  });

  it("a cancelled pointer releases it too", async () => {
    vi.useFakeTimers();
    const { saidAfterPress, fire } = await load();
    const say = vi.fn();
    fire("pointerdown");
    saidAfterPress(say);
    fire("pointercancel");
    vi.runAllTimers();
    expect(say).toHaveBeenCalledTimes(1);
  });
});

describe("the boxes that refuse on blur say it through it", () => {
  it.each([
    ["PrizesClient.tsx", "setAmountRefused({ id: p.id, error: refused })"],
    ["ContestsClient.tsx", "setStakeSaid({ kind: row.kind, error: refused })"],
    ["CasualRoundPanel.tsx", "setHandicapRefusal(why)"],
  ])("%s", (file, call) => {
    const src = readSource("src", "components", file);
    expect(src).toContain(`saidAfterPress(() => ${call})`);
  });
});
