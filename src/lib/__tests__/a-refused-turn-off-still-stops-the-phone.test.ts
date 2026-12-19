import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readSource } from "./source";
import { PUSH_WAIT_MS, TURN_OFF_FAILED, turnOffThisBrowser } from "@/lib/push-client";

/**
 * A REFUSED TURN OFF STILL STOPS THE PHONE (B58 R-3, the #1157 security review).
 *
 * Turn off asks the server to forget the caller's row (`removePushSubscription`), which is budgeted
 * (`push-device`). On a refusal — the budget spent, perhaps by somebody else holding the same
 * forwarded link, or the limiter's database down — the switch returned before the browser let go,
 * so the phone went on getting alerts for up to a quarter-hour. Now the browser lets go whatever the
 * server said, and the refusal is said after.
 */

const ENDPOINT = "https://push.example.invalid/zz-refused-turn-off";
const REFUSED = "Too many alert changes just now. Wait 12 minutes and try again.";
const never = <T>() => new Promise<T>(() => {});

function phone(unsubscribe: () => Promise<boolean> = async () => true) {
  return { endpoint: ENDPOINT, unsubscribe: vi.fn(unsubscribe) } as unknown as PushSubscription & { unsubscribe: ReturnType<typeof vi.fn> };
}

describe("Turn off stops this phone even when the server says no", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("a refused press still lets the browser go, and says the refusal after", async () => {
    const sub = phone();
    const forget = vi.fn(async () => ({ ok: false, error: REFUSED }));
    const out = await turnOffThisBrowser(sub, forget);
    expect(forget).toHaveBeenCalledWith(ENDPOINT);
    expect(sub.unsubscribe, "a refused Turn off left the phone getting alerts").toHaveBeenCalledOnce();
    expect(out).toEqual({ stopped: true, error: REFUSED });
  });

  it("a server that cannot be reached (the press throws) still lets the browser go", async () => {
    const sub = phone();
    const out = await turnOffThisBrowser(sub, async () => {
      throw new Error("network down");
    });
    expect(sub.unsubscribe).toHaveBeenCalledOnce();
    expect(out).toEqual({ stopped: true, error: TURN_OFF_FAILED });
  });

  it("a refusal with no words of its own is given the switch's", async () => {
    const out = await turnOffThisBrowser(phone(), async () => ({ ok: false }));
    expect(out.error).toBe(TURN_OFF_FAILED);
  });

  it("CONTROL: an agreed press forgets the row, lets the browser go, and says nothing", async () => {
    const sub = phone();
    expect(await turnOffThisBrowser(sub, async () => ({ ok: true }))).toEqual({ stopped: true, error: "" });
    expect(sub.unsubscribe).toHaveBeenCalledOnce();
  });

  it("refused AND a browser that never lets go: not stopped, within the limit, so the switch stays on and says why", async () => {
    const sub = phone(never);
    let out: Awaited<ReturnType<typeof turnOffThisBrowser>> | "pending" = "pending";
    void turnOffThisBrowser(sub, async () => ({ ok: false, error: REFUSED })).then((v) => (out = v));
    await vi.advanceTimersByTimeAsync(PUSH_WAIT_MS + 50);
    expect(out).toEqual({ stopped: false, error: REFUSED });
  });

  it("agreed but the browser never lets go: the row is forgotten, so this viewer's alerts here are off", async () => {
    let out: Awaited<ReturnType<typeof turnOffThisBrowser>> | "pending" = "pending";
    void turnOffThisBrowser(phone(never), async () => ({ ok: true })).then((v) => (out = v));
    await vi.advanceTimersByTimeAsync(PUSH_WAIT_MS + 50);
    expect(out).toEqual({ stopped: true, error: "" });
  });

  it("the switch's Turn off goes through it, and never returns on a refusal before the browser lets go", () => {
    const client = readSource("src", "components", "PushToggleClient.tsx");
    const disable = client.slice(client.indexOf("const disable = async"), client.indexOf("if (state ==="));
    expect(disable, "Turn off no longer asks the one rule").toContain("turnOffThisBrowser(sub, removePushSubscription)");
    expect(disable, "Turn off asks the server itself again, and can return before the browser lets go").not.toContain(
      "removePushSubscription(sub.endpoint)",
    );
  });
});
