import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * THE DEMO'S CATCH-UP: AT MOST ONCE EVERY FEW MINUTES, AND NOTHING TWICE
 * (2026-12-08; docs/claude/demo-club.md).
 *
 * Viewing a demo page plays the demo club's day up to now (`services/demo-catch-up.ts`). Held here
 * without a database: the claim's bounds (`demoCatchUpWindow`), the catch-up's own behaviour around
 * the claim (refused: nothing written), and the replay's idempotence (`demoReplayWrites`). The real
 * rows — the one-statement claim over half an hour of views and under concurrency, and a non-demo
 * club never written — are `the-demo-club-catch-up.audit.test.ts`.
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

import { DEMO_CATCH_UP_EVERY_MINUTES, demoCatchUpKey, demoCatchUpWindow } from "@/lib/domain/demo-catch-up";
import { catchUpDemoAfterResponse, catchUpDemoReplay } from "@/lib/services/demo-catch-up";
import { DEMO_FIELD, demoReplayWrites, demoRoundMinute, demoShareTokens } from "@/lib/domain/demo-club";
import { cardsReachTheClock } from "../../../e2e/demo-fixture.mjs";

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

describe("the claim's bounds: once every interval, whoever is looking", () => {
  it("a claim holds for exactly the interval, in UTC instants that sort as text", () => {
    expect(DEMO_CATCH_UP_EVERY_MINUTES).toBeGreaterThan(0);
    // Short of a hole (14 minutes), so a watcher's board is never more than a hole behind.
    expect(DEMO_CATCH_UP_EVERY_MINUTES).toBeLessThan(14);
    const w = demoCatchUpWindow(T0);
    expect(w.now).toBe("2031-03-12T15:00:00.000Z");
    expect(w.expiresAt).toBe(plus(DEMO_CATCH_UP_EVERY_MINUTES).toISOString());
    // The next view's `now` reaches this claim's expiry exactly when the interval has passed, and not before.
    expect(demoCatchUpWindow(plus(DEMO_CATCH_UP_EVERY_MINUTES - 1 / 60)).now < w.expiresAt).toBe(true);
    expect(demoCatchUpWindow(plus(DEMO_CATCH_UP_EVERY_MINUTES)).now >= w.expiresAt).toBe(true);
  });

  it("a claim from this very instant is never 'impossibly far ahead', and a day-ahead one is", () => {
    const w = demoCatchUpWindow(T0);
    expect(w.expiresAt <= w.impossiblyAfter, "a real claim would be taken over at once").toBe(true);
    expect(plus(24 * 60).toISOString() > w.impossiblyAfter).toBe(true);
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

describe("the demo's board is never 'Live' with nobody started, at any minute of the club's day", () => {
  // 7 Dec, 19:37 and 20:15 ET: the board read Live, "updated just now", all 24 "not started".
  const players = DEMO_FIELD.map(([, handicap], i) => ({ id: `p${i}`, handicap }));
  const roundKey = `${demoShareTokens("zz-demo-unit").today}:2031-03-12`;
  const FULL = DEMO_FIELD.length * 18;
  const holesAt = (clubMinute: number) =>
    demoReplayWrites({ players, roundKey, minute: demoRoundMinute(clubMinute), holes: 18, stored: new Map() }).reduce(
      (n, w) => n + w.strokes.filter((s) => s !== null).length,
      0,
    );

  it("from the first minute after midnight to the last, somebody has played a hole and somebody is still out", () => {
    let before = 0;
    for (let m = 0; m < 24 * 60; m += 1) {
      const holes = holesAt(m);
      expect(holes, `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")} at the club: nobody started`).toBeGreaterThan(0);
      expect(holes, `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")} at the club: everybody in`).toBeLessThan(FULL);
      expect(holes, "the board went backwards").toBeGreaterThanOrEqual(before);
      before = holes;
    }
  });

  it("is the club's day stretched over the round, worked from the rule by hand", () => {
    // The round has somebody on a played hole and somebody still out from 8:14 (the 8:00 group's first
    // hole: 494) to 15:41 (a minute before the 11:30 group's eighteenth: 690 + 252 - 1 = 941).
    expect(demoRoundMinute(0)).toBe(494);
    expect(demoRoundMinute(24 * 60 - 1)).toBe(941);
    // 19:37 and 20:15, the two sightings: 494 + floor(1177 x 448 / 1440) and 494 + floor(1215 x 448 / 1440).
    expect(demoRoundMinute(19 * 60 + 37)).toBe(494 + 366);
    expect(demoRoundMinute(20 * 60 + 15)).toBe(494 + 378);
    expect(holesAt(19 * 60 + 37)).toBeGreaterThan(0);
    expect(holesAt(20 * 60 + 15)).toBeGreaterThan(holesAt(19 * 60 + 37));
  });
});

describe("the browser spec's check cannot pass when nothing was written (QA gate 1 on #1551)", () => {
  // e2e/demo-club.spec.ts empties the demo's cards, lets a view catch up, then polls `cardsReachTheClock`.
  const players = DEMO_FIELD.map(([, handicap], i) => ({ id: `p${i}`, handicap }));
  const roundKey = `${demoShareTokens("zz-demo-unit").today}:2031-03-12`;
  const due = (clubMinute: number) =>
    demoReplayWrites({ players, roundKey, minute: demoRoundMinute(clubMinute), holes: 18, stored: new Map() }).reduce(
      (n, w) => n + w.strokes.filter((s) => s !== null).length,
      0,
    );

  it("at every minute of the day: the writer disabled (no holes) is refused, the writer working is accepted", () => {
    for (let m = 0; m < 24 * 60; m += 1) {
      const expected = due(m);
      const at = `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
      expect(cardsReachTheClock(0, expected), `${at}: nothing written, and the check passed (${expected} due)`).toBe(false);
      expect(cardsReachTheClock(expected, expected), `${at}: the writer's own cards refused`).toBe(true);
    }
    // The window QA found: just after midnight three holes are due, within 3 of none.
    expect(due(0)).toBe(3);
    expect(due(44)).toBe(3);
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
