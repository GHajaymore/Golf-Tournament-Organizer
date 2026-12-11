import { describe, it, expect, vi } from "vitest";
import { keepAwake, keepAwakeWhile } from "../use-keep-awake";
import { readSource } from "./source";

const flush = () => new Promise((r) => setTimeout(r, 0));

function fakes(opts: { reject?: boolean } = {}) {
  const sentinels: { release: ReturnType<typeof vi.fn> }[] = [];
  const request = vi.fn(async () => {
    if (opts.reject) throw new Error("NotAllowedError");
    const s = { release: vi.fn(async () => {}) };
    sentinels.push(s);
    return s;
  });
  const listeners = new Set<() => void>();
  const doc = {
    visibilityState: "visible",
    addEventListener: (_t: string, l: () => void) => listeners.add(l),
    removeEventListener: (_t: string, l: () => void) => listeners.delete(l),
  };
  return { nav: { wakeLock: { request } }, doc, request, sentinels, listeners };
}

describe("keep the screen awake while scores are entered", () => {
  it("asks for a screen lock on mount", async () => {
    const f = fakes();
    keepAwake(f.nav, f.doc);
    await flush();
    expect(f.request).toHaveBeenCalledWith("screen");
    expect(f.sentinels).toHaveLength(1);
  });

  it("releases the lock and stops listening on unmount", async () => {
    const f = fakes();
    const stop = keepAwake(f.nav, f.doc);
    await flush();
    stop();
    expect(f.sentinels[0].release).toHaveBeenCalledTimes(1);
    expect(f.listeners.size).toBe(0);
  });

  it("releases a lock that arrives after unmount", async () => {
    const f = fakes();
    const stop = keepAwake(f.nav, f.doc);
    stop();
    await flush();
    expect(f.sentinels[0].release).toHaveBeenCalledTimes(1);
  });

  it("asks again when the page becomes visible again", async () => {
    const f = fakes();
    keepAwake(f.nav, f.doc);
    await flush();
    f.doc.visibilityState = "hidden";
    f.listeners.forEach((l) => l());
    await flush();
    expect(f.request).toHaveBeenCalledTimes(1);
    f.doc.visibilityState = "visible";
    f.listeners.forEach((l) => l());
    await flush();
    expect(f.request).toHaveBeenCalledTimes(2);
  });

  it("does not throw when the browser has no wake lock", () => {
    const f = fakes();
    expect(() => keepAwake({}, f.doc)()).not.toThrow();
    expect(() => keepAwake(undefined, undefined)()).not.toThrow();
    expect(f.listeners.size).toBe(0);
  });

  it("does not throw, or leak a rejection, when the request is refused", async () => {
    const f = fakes({ reject: true });
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    let stop = () => {};
    expect(() => {
      stop = keepAwake(f.nav, f.doc);
    }).not.toThrow();
    await flush();
    expect(() => stop()).not.toThrow();
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("sends no second request while the first is still pending, and releases the one granted", async () => {
    const grants: ((s: { release: ReturnType<typeof vi.fn> }) => void)[] = [];
    const request = vi.fn(
      () => new Promise<{ release: ReturnType<typeof vi.fn> }>((res) => grants.push(res)),
    );
    const f = fakes();
    const stop = keepAwake({ wakeLock: { request } } as never, f.doc);
    f.listeners.forEach((l) => l()); // visible again while the first is pending
    f.listeners.forEach((l) => l());
    expect(request).toHaveBeenCalledTimes(1);
    const sentinel = { release: vi.fn(async () => {}) };
    grants[0](sentinel);
    await flush();
    stop();
    expect(sentinel.release).toHaveBeenCalledTimes(1);
  });

  it("releases a lock granted after unmount while a request was pending", async () => {
    const grants: ((s: { release: ReturnType<typeof vi.fn> }) => void)[] = [];
    const request = vi.fn(
      () => new Promise<{ release: ReturnType<typeof vi.fn> }>((res) => grants.push(res)),
    );
    const f = fakes();
    const stop = keepAwake({ wakeLock: { request } } as never, f.doc);
    stop();
    const sentinel = { release: vi.fn(async () => {}) };
    grants[0](sentinel);
    await flush();
    expect(sentinel.release).toHaveBeenCalledTimes(1);
  });

  // keepAwakeWhile IS the hook's effect (the hook is one line, pinned below), so these
  // three walk what React does with it: run it, and call what it returned on a change
  // of `enabled` or on unmount.
  it("(a) disabled, as on an approved card, asks for nothing and listens to nothing", async () => {
    const f = fakes();
    const stop = keepAwakeWhile(false, f.nav, f.doc);
    await flush();
    expect(f.request).not.toHaveBeenCalled();
    expect(f.listeners.size).toBe(0);
    expect(() => stop()).not.toThrow();
  });

  it("(b) going from enabled to disabled releases the lock exactly once and asks for no other", async () => {
    const f = fakes();
    const stop = keepAwakeWhile(true, f.nav, f.doc); // the card opens
    await flush();
    expect(f.sentinels).toHaveLength(1);
    stop(); // the card is approved: React runs the old effect's cleanup ...
    const next = keepAwakeWhile(false, f.nav, f.doc); // ... then the new effect
    await flush();
    expect(f.sentinels[0].release).toHaveBeenCalledTimes(1);
    expect(f.request).toHaveBeenCalledTimes(1);
    expect(f.listeners.size).toBe(0);
    next(); // and leaving the page afterwards releases nothing twice
    expect(f.sentinels[0].release).toHaveBeenCalledTimes(1);
  });

  it("(c) unmounting releases a lock the browser grants only afterwards", async () => {
    const grants: ((s: { release: ReturnType<typeof vi.fn> }) => void)[] = [];
    const request = vi.fn(
      () => new Promise<{ release: ReturnType<typeof vi.fn> }>((res) => grants.push(res)),
    );
    const f = fakes();
    const stop = keepAwakeWhile(true, { wakeLock: { request } } as never, f.doc);
    stop(); // the player leaves /me/card before the browser answers
    const sentinel = { release: vi.fn(async () => {}) };
    grants[0](sentinel);
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
    expect(sentinel.release).toHaveBeenCalledTimes(1);
  });

  it("(d) the hook's effect RETURNS keepAwakeWhile's cleanup, and an approved card turns it off", () => {
    const hook = readSource("src/lib/use-keep-awake.ts");
    const body = hook.slice(hook.indexOf("export function useKeepAwake("));
    expect(body.length).toBeLessThan(hook.length);
    // An expression body: `() => { keepAwakeWhile(...); }` would drop the cleanup, and
    // React would never release the lock (it would outlive the card and an approval).
    expect(body).toMatch(/useEffect\(\s*\(\)\s*=>\s*keepAwakeWhile\(\s*enabled\s*,\s*navigator\s*,\s*document\s*\)\s*,\s*\[\s*enabled\s*\]\s*\)/);
    expect(readSource("src/components/PlayerCard.tsx")).toContain("useKeepAwake(!locked)");
  });

  it("is detected by feature, never by user agent, and the player card uses it", () => {
    expect(readSource("src/lib/use-keep-awake.ts")).not.toMatch(/userAgent/);
    expect(readSource("src/components/PlayerCard.tsx")).toContain("useKeepAwake(");
  });
});
