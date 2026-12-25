import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * B145: a busy Event lock is words, not a raw error — and an empty course list rewrites nothing it need not.
 *
 * `setEventCourses` takes `lockEventFirst` (B140). When that wait runs out (55P03), deadlocks (40P01) or the transaction
 * times out (P2028), the press answers with the redraw's own words (`REDRAW_BUSY_REFUSAL`) through `refusedIfBusy`, the one
 * mapping. An empty list means "no courses on this event": rounds and matches that HOLD a course are detached, but rows that
 * hold none are not rewritten (`courseId: { not: null, notIn: [] }`, never `notIn: []` alone, which is every row).
 */

const session = { email: "zz-busy@example.invalid", name: "zz organizer", eventId: "zz-event", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
vi.mock("@/lib/services/club-archive", async (orig) => ({ ...(await orig<object>()), assertEventWritable: async () => {} }));

const calls: { model: string; op: string; args: unknown }[] = [];
let lockFails: unknown = null;
/** The tournament as it is read once it is locked: a draft with no course and nothing scored. */
const draft = {
  id: "zz-event", name: "zz tournament", organizationId: "zz-org", createdAt: new Date(0), status: "draft", shape: "event", archivedAt: null, playKind: "",
  leaguePoints: "", attendanceMode: "everyone", course: "", courseId: null, customPars: "", customStrokeIndex: "", courseMode: "fixed", defaultTeeId: null,
  defaultTeeKept: false, courseRef: null, courses: [], stages: [], scorecards: [], teamScorecards: [], matches: [], bracketWinners: [],
};
const found = (model: string) => (model === "event" ? [draft] : []);
const tx = new Proxy({} as Record<string, unknown>, {
  get: (_t, model: string) =>
    new Proxy({}, { get: (_m, op: string) => async (args: unknown) => { calls.push({ model, op, args }); return op === "findMany" ? found(model) : op === "findUnique" ? null : { count: 0 }; } }),
});
vi.mock("@/lib/db", () => ({
  prisma: {
    event: { findUnique: async () => ({ organizationId: "zz-org" }) },
    course: { findMany: async () => [] },
    $transaction: async (cb: (t: unknown) => Promise<unknown>) => cb(tx),
  },
}));
vi.mock("@/lib/services/round-cards", async (orig) => ({
  ...(await orig<object>()),
  lockEventFirst: async () => {
    if (lockFails) throw lockFails;
  },
}));

const { setEventCourses } = await import("@/app/actions/courses");
const { REDRAW_BUSY_REFUSAL, redrawBusy } = await import("@/lib/services/round-cards");

beforeEach(() => {
  calls.length = 0;
  lockFails = null;
});

describe("a busy Event lock", () => {
  it("is recognised for lock timeout, deadlock and transaction timeout", () => {
    expect(redrawBusy({ code: "P2010", meta: { code: "55P03" } })).toBe(true);
    expect(redrawBusy({ message: "deadlock detected" })).toBe(true);
    expect(redrawBusy({ code: "P2028" })).toBe(true);
    // The database ended the statement for taking too long: told by its code, or only in words.
    expect(redrawBusy({ code: "P2010", meta: { code: "57014" } })).toBe(true);
    expect(redrawBusy({ message: "canceling statement due to statement timeout" })).toBe(true);
    expect(redrawBusy({ message: "row 157014 was not found" }), "a figure that only holds those digits").toBe(false);
    expect(redrawBusy({ code: "P2002" })).toBe(false);
  });

  it.each([{ code: "P2010", meta: { code: "55P03" } }, { code: "P2010", meta: { code: "40P01" } }, { code: "P2028" }])(
    "comes back from setEventCourses as the refusal in words (%j)",
    async (err) => {
      lockFails = err;
      expect(await setEventCourses([])).toEqual({ ok: false, error: REDRAW_BUSY_REFUSAL });
    },
  );

  it("logs a transaction timeout (P2028) when it tells it as busy, and says nothing for a plain lock wait", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      lockFails = { code: "P2028", message: "Transaction already closed" };
      expect(await setEventCourses([])).toEqual({ ok: false, error: REDRAW_BUSY_REFUSAL });
      expect(log).toHaveBeenCalledTimes(1);
      expect(String(log.mock.calls[0][0])).toMatch(/P2028/);
      log.mockClear();
      lockFails = { code: "P2010", meta: { code: "55P03" } };
      await setEventCourses([]);
      expect(log).not.toHaveBeenCalled();
      lockFails = { code: "P2010", meta: { code: "57014" } };
      expect(await setEventCourses([]), "a statement the database ended is told and logged the same").toEqual({ ok: false, error: REDRAW_BUSY_REFUSAL });
      expect(String(log.mock.calls[0]?.[0])).toMatch(/57014/);
    } finally {
      log.mockRestore();
    }
  });

  it("still throws what is not a busy lock", async () => {
    lockFails = new Error("connection reset");
    await expect(setEventCourses([])).rejects.toThrow("connection reset");
  });
});

describe("setEventCourses with an empty list", () => {
  it("detaches only rounds and matches that hold a course, never rewriting rows that hold none", async () => {
    expect(await setEventCourses([])).toEqual({ ok: true });
    for (const model of ["stage", "match"]) {
      const w = calls.find((c) => c.model === model && c.op === "updateMany")!.args as { where: { courseId: unknown } };
      expect(w.where.courseId).toEqual({ not: null, notIn: [] });
    }
  });
});
