import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readSource } from "./source";
import {
  forgetThroughRoute,
  PUSH_WAIT_MS,
  TURN_OFF_FAILED,
  TURN_OFF_NOT_REACHED,
  TURN_OFF_ROUTE,
  TURN_OFF_UNCONFIRMED,
  turnOffThisBrowser,
  type TurnOffAnswer,
} from "@/lib/push-client";

/**
 * A REFUSED TURN OFF STILL STOPS THE PHONE (B58 R-3, the #1157 security review).
 *
 * Turn off asks the server to forget the caller's row (`removePushSubscription`), which is budgeted
 * (`push-device`). On a refusal — the budget spent, perhaps by somebody else holding the same
 * forwarded link, or the limiter's database down — the switch returned before the browser let go,
 * so the phone went on getting alerts for up to a quarter-hour. Now the browser lets go whatever the
 * server said, and the refusal is said after.
 *
 * A server that NEVER answers (B47 part 4) is asked once more. That retry was first built on the
 * server action, and CI measured it never leaving the browser (run 47500643893): React sends a
 * client's server actions one at a time, so the second waited behind the hung first. These tests
 * model that queue (`oneAtATime`) so a design that waits behind a silent ask cannot pass here.
 */

const ENDPOINT = "https://push.example.invalid/zz-refused-turn-off";
const REFUSED = "Too many alert changes just now. Wait 12 minutes and try again.";
const KEYS = { p256dh: "zz-key", auth: "zz-auth" };
const never = <T>() => new Promise<T>(() => {});

function phone(unsubscribe: () => Promise<boolean> = async () => true) {
  return { endpoint: ENDPOINT, toJSON: () => ({ endpoint: ENDPOINT, keys: KEYS }), unsubscribe: vi.fn(unsubscribe) } as unknown as PushSubscription & { unsubscribe: ReturnType<typeof vi.fn> };
}

/**
 * A server that never answers, seen from the network: every request that LEAVES the browser is
 * counted, and none is answered; a cancelled one fails at once (as `fetch` rejects on abort).
 */
function silentServer() {
  const sent: { signal?: AbortSignal; settled: boolean }[] = [];
  const send = (signal?: AbortSignal) => {
    const req = { signal, settled: false };
    sent.push(req);
    return new Promise<never>((_, reject) => {
      signal?.addEventListener("abort", () => {
        req.settled = true;
        reject(new DOMException("The operation was aborted.", "AbortError"));
      });
    });
  };
  return { sent, send };
}

/**
 * React's queue for one client's server actions, modelled: a call leaves the browser only when every
 * earlier call has SETTLED. A transport that cannot be cancelled never frees it.
 */
function oneAtATime<R>(send: (endpoint: string, signal: AbortSignal) => Promise<R>) {
  let tail: Promise<unknown> = Promise.resolve();
  return (endpoint: string, signal: AbortSignal): Promise<R> => {
    const run = tail.then(() => send(endpoint, signal));
    tail = run.catch(() => {});
    return run;
  };
}

describe("Turn off stops this phone even when the server says no", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("a refused press still lets the browser go, and says the refusal after", async () => {
    const sub = phone();
    const forget = vi.fn(async () => ({ ok: false, error: REFUSED }));
    const out = await turnOffThisBrowser(sub, forget);
    expect(forget).toHaveBeenCalledWith(ENDPOINT, expect.any(AbortSignal), KEYS);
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

  it("a server that never answers is asked once more, then the browser lets go and the words say the server was not reached (B47 part 4)", async () => {
    const sub = phone();
    const forget = vi.fn(() => never<{ ok: boolean }>());
    let out: Awaited<ReturnType<typeof turnOffThisBrowser>> | "pending" = "pending";
    void turnOffThisBrowser(sub, forget, 1000).then((v) => (out = v));
    await vi.advanceTimersByTimeAsync(999);
    expect(out, "waited on the server for ever").toBe("pending");
    await vi.advanceTimersByTimeAsync(1100);
    expect(forget, "a silent server was not asked a second time").toHaveBeenCalledTimes(2);
    expect(sub.unsubscribe, "a silent server left the browser subscribed").toHaveBeenCalledOnce();
    expect(out).toEqual({ stopped: true, error: TURN_OFF_UNCONFIRMED });
  });

  it("a server silent the first time and agreeing the second is a clean turn off", async () => {
    const forget = vi.fn().mockImplementationOnce(() => never<{ ok: boolean }>()).mockResolvedValueOnce({ ok: true });
    let out: Awaited<ReturnType<typeof turnOffThisBrowser>> | "pending" = "pending";
    void turnOffThisBrowser(phone(), forget, 1000).then((v) => (out = v));
    await vi.advanceTimersByTimeAsync(1100);
    expect(out).toEqual({ stopped: true, error: "" });
  });

  it("a silent server AND a browser that never lets go: not stopped, and the words say alerts may still arrive", async () => {
    let out: Awaited<ReturnType<typeof turnOffThisBrowser>> | "pending" = "pending";
    void turnOffThisBrowser(phone(never), () => never<{ ok: boolean }>(), 1000).then((v) => (out = v));
    await vi.advanceTimersByTimeAsync(2000 + PUSH_WAIT_MS + 100);
    expect(out).toEqual({ stopped: false, error: TURN_OFF_NOT_REACHED });
  });

  it("a press that throws is an answer, not silence: it is not asked again", async () => {
    const forget = vi.fn(async () => {
      throw new Error("network down");
    });
    await turnOffThisBrowser(phone(), forget, 1000);
    expect(forget).toHaveBeenCalledOnce();
  });

  it("a silent ask is CANCELLED before the second is sent, so the retry never waits for it to settle", async () => {
    const signals: AbortSignal[] = [];
    const abortedWhenSecondSent: boolean[] = [];
    const forget = vi.fn((_: string, signal: AbortSignal) => {
      if (signals.length === 1) abortedWhenSecondSent.push(signals[0].aborted);
      signals.push(signal);
      return never<TurnOffAnswer>();
    });
    void turnOffThisBrowser(phone(), forget, 1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(forget, "the retry was not made the moment the first ask's limit ran out").toHaveBeenCalledTimes(2);
    expect(abortedWhenSecondSent, "the second ask was sent while the silent first was still running").toEqual([true]);
    await vi.advanceTimersByTimeAsync(1100);
    expect(signals[1].aborted, "the silent second ask was left running").toBe(true);
  });

  it("even behind a one-at-a-time queue (React's, for server actions), BOTH asks leave the browser through the Turn off route", async () => {
    const server = silentServer();
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => server.send(init.signal ?? undefined)),
    );
    const sub = phone();
    let out: Awaited<ReturnType<typeof turnOffThisBrowser>> | "pending" = "pending";
    void turnOffThisBrowser(sub, oneAtATime(forgetThroughRoute), 1000).then((v) => (out = v));
    await vi.advanceTimersByTimeAsync(1000);
    expect(server.sent.length, "the press was not asked a second time: the retry queued behind the silent first").toBe(2);
    expect(server.sent[0].settled, "CONTROL: the first ask was not cancelled").toBe(true);
    await vi.advanceTimersByTimeAsync(1100);
    expect(out).toEqual({ stopped: true, error: TURN_OFF_UNCONFIRMED });
    expect(sub.unsubscribe).toHaveBeenCalledOnce();
  });

  it("CONTROL: the queue model holds back a transport that cannot be cancelled (a server action): one ask leaves, never two", async () => {
    const server = silentServer();
    // A server action takes no signal, so nothing it is given can cancel it.
    const serverAction = (_endpoint: string) => server.send();
    void turnOffThisBrowser(phone(), oneAtATime(serverAction), 1000);
    await vi.advanceTimersByTimeAsync(2000 + PUSH_WAIT_MS + 100);
    expect(server.sent.length, "the model does not queue, so the test above proves nothing").toBe(1);
  });

  it("the default ask is the Turn off route: a POST of the endpoint, carrying the signal that cancels it", async () => {
    const server = silentServer();
    const fetchMock = vi.fn((_url: string, init: RequestInit) => server.send(init.signal ?? undefined));
    vi.stubGlobal("fetch", fetchMock);
    void turnOffThisBrowser(phone(), undefined, 1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchMock, "the default Turn off does not ask the route, twice").toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(TURN_OFF_ROUTE);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ endpoint: ENDPOINT, keys: KEYS });
    expect(init.signal?.aborted, "the silent first ask was not cancelled").toBe(true);
  });

  it("the route's own answer is read; anything else (a gateway's page, a redirect) is the switch's words", async () => {
    const answer = (body: string, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));
    answer(JSON.stringify({ ok: false, error: REFUSED }), 429);
    expect(await forgetThroughRoute(ENDPOINT, new AbortController().signal)).toEqual({ ok: false, error: REFUSED });
    answer(JSON.stringify({ ok: true }));
    expect(await forgetThroughRoute(ENDPOINT, new AbortController().signal)).toEqual({ ok: true, error: undefined });
    answer("<html>Bad gateway</html>", 502);
    expect(await forgetThroughRoute(ENDPOINT, new AbortController().signal)).toEqual({ ok: false, error: TURN_OFF_FAILED });
  });

  it("the switch's Turn off goes through it, by the route, and never returns on a refusal before the browser lets go", () => {
    const client = readSource("src", "components", "PushToggleClient.tsx");
    const disable = client.slice(client.indexOf("const disable = async"), client.indexOf("if (state ==="));
    expect(disable, "Turn off no longer asks the one rule, by the route it can cancel").toContain("turnOffThisBrowser(sub)");
    // A server action cannot be cancelled: a retry behind a silent one never leaves the browser (CI run 47500643893).
    expect(client, "Turn off asks a server action again, which a silent server holds and the retry queues behind").not.toMatch(
      /removePushSubscription/,
    );
    const pushClient = readSource("src", "lib", "push-client.ts");
    const transport = pushClient.slice(pushClient.indexOf("export async function forgetThroughRoute"), pushClient.indexOf("export async function turnOffThisBrowser"));
    expect(transport, "the route is not asked with the signal that cancels it").toMatch(/fetch\(TURN_OFF_ROUTE,[^]*?\bsignal\b/);
    expect(readSource("src", "app", "api", "push", "turn-off", "route.ts"), "the route does not hand the press to the one rule").toContain(
      "removePushSubscription(",
    );
  });
});
