import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * THE DEMO'S CATCH-UP: AT MOST ONCE EVERY FEW MINUTES, AND NOTHING TWICE
 * (2026-12-08; docs/claude/demo-club.md).
 *
 * Viewing a demo page plays the demo club's day up to now (`services/demo-catch-up.ts`). Held here
 * without a database: the claim's rule (`mayClaimDemoCatchUp`, which the claim's SQL `WHERE` spells
 * out), the catch-up's own behaviour around the claim, and the replay's idempotence
 * (`demoReplayWrites`). The real rows — the one-statement claim under concurrency, and a non-demo club
 * never written — are `the-demo-club-catch-up.audit.test.ts`.
 */
const h = vi.hoisted(() => ({
  claimRows: [] as Array<{ key: string }>,
  claimThrows: false,
  queries: [] as unknown[][],
  advance: [] as Array<{ mark: string; at?: Date }>,
  advanceThrows: false,
  afterCallbacks: [] as Array<() => unknown>,
}));
vi.mock("@/lib/db", () => ({
  prisma: {
    $queryRaw: async (...args: unknown[]) => {
      h.queries.push(args);
      if (h.claimThrows) throw new Error("database away");
      return h.claimRows;
    },
  },
}));
vi.mock("@/lib/services/demo-club", () => ({
  demoMark: () => "zz-demo-unit",
  advanceDemoReplay: async (input: { mark: string; at?: Date }) => {
    h.advance.push(input);
    if (h.advanceThrows) throw new Error("writer failed");
    return { ok: true, day: "2031-03-12", reset: false, holesWritten: 3, cards: 3 };
  },
}));
vi.mock("next/server", () => ({ after: (cb: () => unknown) => void h.afterCallbacks.push(cb) }));

import { DEMO_CATCH_UP_EVERY_MINUTES, demoCatchUpKey, demoCatchUpWindow, mayClaimDemoCatchUp } from "@/lib/domain/demo-catch-up";
import { catchUpDemoAfterResponse, catchUpDemoReplay } from "@/lib/services/demo-catch-up";
import { DEMO_FIELD, demoReplayWrites, demoShareTokens } from "@/lib/domain/demo-club";

const T0 = new Date("2031-03-12T15:00:00.000Z");
const plus = (minutes: number, from = T0) => new Date(from.getTime() + minutes * 60_000);

beforeEach(() => {
  h.claimRows = [];
  h.claimThrows = false;
  h.queries = [];
  h.advance = [];
  h.advanceThrows = false;
  h.afterCallbacks = [];
});

describe("the claim's rule: once every interval, whoever is looking", () => {
  it("is free when nobody has claimed, and taken for the interval after a claim", () => {
    expect(DEMO_CATCH_UP_EVERY_MINUTES).toBeGreaterThan(0);
    expect(mayClaimDemoCatchUp(null, demoCatchUpWindow(T0))).toBe(true);
    const stored = demoCatchUpWindow(T0).expiresAt;
    expect(mayClaimDemoCatchUp(stored, demoCatchUpWindow(T0)), "the same instant again").toBe(false);
    expect(mayClaimDemoCatchUp(stored, demoCatchUpWindow(plus(1))), "a minute later").toBe(false);
    expect(mayClaimDemoCatchUp(stored, demoCatchUpWindow(plus(DEMO_CATCH_UP_EVERY_MINUTES - 1 / 60))), "a second short").toBe(false);
    expect(mayClaimDemoCatchUp(stored, demoCatchUpWindow(plus(DEMO_CATCH_UP_EVERY_MINUTES))), "the interval passed").toBe(true);
    expect(mayClaimDemoCatchUp(stored, demoCatchUpWindow(plus(600))), "hours later").toBe(true);
  });

  it("a stored claim no claim could have written (far in the future) does not shut it for good", () => {
    const farAhead = plus(24 * 60).toISOString();
    expect(mayClaimDemoCatchUp(farAhead, demoCatchUpWindow(T0))).toBe(true);
  });

  it("a view every ten seconds for half an hour catches up once per interval, no more", () => {
    let stored: string | null = null;
    let runs = 0;
    for (let s = 0; s < 30 * 60; s += 10) {
      const w = demoCatchUpWindow(new Date(T0.getTime() + s * 1000));
      if (mayClaimDemoCatchUp(stored, w)) {
        stored = w.expiresAt;
        runs += 1;
      }
    }
    expect(runs).toBe(30 / DEMO_CATCH_UP_EVERY_MINUTES);
  });

  it("each demo has its own claim, so a test's demo never spends the real one's", () => {
    expect(demoCatchUpKey("")).not.toBe(demoCatchUpKey("zz-demo-x"));
    expect(demoCatchUpKey("zz-demo-x")).toContain("zz-demo-x");
  });
});

describe("the catch-up around its claim", () => {
  it("runs the replay for the demo it was given, at the instant it was given, when the claim is won", async () => {
    h.claimRows = [{ key: demoCatchUpKey("zz-demo-unit") }];
    const res = await catchUpDemoReplay({ mark: "zz-demo-unit", at: T0 });
    expect(res).toMatchObject({ ran: true, replay: { ok: true } });
    expect(h.advance).toEqual([{ mark: "zz-demo-unit", at: T0 }]);
    // One statement: the claim is a single query, with the key and the window as bound values.
    expect(h.queries).toHaveLength(1);
    const values = h.queries[0].slice(1);
    expect(values).toContain(demoCatchUpKey("zz-demo-unit"));
    expect(values).toContain(demoCatchUpWindow(T0).now);
    expect(values).toContain(demoCatchUpWindow(T0).expiresAt);
  });

  it("writes nothing when somebody else holds the claim", async () => {
    h.claimRows = [];
    expect(await catchUpDemoReplay({ mark: "zz-demo-unit", at: T0 })).toEqual({ ran: false, why: "claimed recently" });
    expect(h.advance).toHaveLength(0);
  });

  it("never throws after a page is sent: a failed claim or a failed replay is said, not thrown", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      h.claimThrows = true;
      expect(await catchUpDemoReplay({ mark: "zz-demo-unit", at: T0 })).toEqual({ ran: false, why: "failed" });
      expect(h.advance).toHaveLength(0);
      h.claimThrows = false;
      h.claimRows = [{ key: "k" }];
      h.advanceThrows = true;
      expect(await catchUpDemoReplay({ mark: "zz-demo-unit", at: T0 })).toEqual({ ran: false, why: "failed" });
    } finally {
      quiet.mockRestore();
    }
  });

  it("a page's call takes nothing from the request, and runs after the answer for the server's own demo", async () => {
    expect(catchUpDemoAfterResponse.length, "an argument is a way for a request to reach the writer").toBe(0);
    h.claimRows = [{ key: "k" }];
    catchUpDemoAfterResponse();
    expect(h.advance, "nothing runs before the answer is sent").toHaveLength(0);
    expect(h.afterCallbacks).toHaveLength(1);
    await h.afterCallbacks[0]();
    expect(h.advance.map((a) => a.mark)).toEqual(["zz-demo-unit"]);
  });
});

describe("the replay's writes are idempotent", () => {
  const players = DEMO_FIELD.map(([, handicap], i) => ({ id: `p${i}`, handicap }));
  const roundKey = `${demoShareTokens("zz-demo-unit").today}:2031-03-12`;
  const at = (hh: number, mm: number) => hh * 60 + mm;
  const apply = (stored: Map<string, (number | null)[]>, writes: ReturnType<typeof demoReplayWrites>) => {
    for (const w of writes) stored.set(w.playerId, w.strokes);
  };

  it("written once, asked again at the same minute, writes nothing", () => {
    const stored = new Map<string, (number | null)[]>();
    const first = demoReplayWrites({ players, roundKey, minute: at(11, 30), holes: 18, stored });
    expect(first.length).toBeGreaterThan(0);
    apply(stored, first);
    expect(demoReplayWrites({ players, roundKey, minute: at(11, 30), holes: 18, stored })).toEqual([]);
    // Nor at an earlier minute: the replay never takes a played hole back.
    expect(demoReplayWrites({ players, roundKey, minute: at(9, 0), holes: 18, stored })).toEqual([]);
  });

  it("a later minute writes only the holes played since", () => {
    const stored = new Map<string, (number | null)[]>();
    apply(stored, demoReplayWrites({ players, roundKey, minute: at(9, 0), holes: 18, stored }));
    const later = demoReplayWrites({ players, roundKey, minute: at(9, 14), holes: 18, stored });
    // 9:14: the 8:00 group has played five (one more), the 8:30 group three (one more), the 9:00 group one (new).
    expect(later.map((w) => [w.playerId, w.holesChanged])).toEqual(
      ["p0", "p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"].map((id) => [id, 1]),
    );
  });

  it("nothing is due before the first tee", () => {
    expect(demoReplayWrites({ players, roundKey, minute: at(7, 59), holes: 18, stored: new Map() })).toEqual([]);
  });

  it("a stranger's score on a played hole is put back, and only that hole is written", () => {
    const stored = new Map<string, (number | null)[]>();
    apply(stored, demoReplayWrites({ players, roundKey, minute: at(10, 0), holes: 18, stored }));
    const card = [...(stored.get("p0") ?? [])];
    stored.set("p0", [1, ...card.slice(1)]);
    const writes = demoReplayWrites({ players, roundKey, minute: at(10, 0), holes: 18, stored });
    expect(writes).toEqual([{ playerId: "p0", strokes: card, holesChanged: 1 }]);
  });
});
