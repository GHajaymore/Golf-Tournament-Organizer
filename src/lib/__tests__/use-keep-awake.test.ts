import { describe, it, expect, vi } from "vitest";
import { keepAwake } from "../use-keep-awake";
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

  it("is detected by feature, never by user agent, and the player card uses it", () => {
    expect(readSource("src/lib/use-keep-awake.ts")).not.toMatch(/userAgent/);
    expect(readSource("src/components/PlayerCard.tsx")).toContain("useKeepAwake()");
  });
});
