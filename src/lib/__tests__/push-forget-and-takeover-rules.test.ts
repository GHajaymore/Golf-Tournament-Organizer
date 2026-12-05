import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * THE PUSH FORGETS AND THE TAKEOVER RULE, WITHOUT A DATABASE (B47, 2026-12-05).
 * The same rules are proved against real rows in
 * `signing-out-takes-this-phones-alerts.audit.test.ts` and
 * `push-subscription.audit.test.ts`; this file holds the parts a real database
 * will not do on request: refuse a statement, or lose a race between two.
 *
 *   part a   a forget the database refuses is RETURNED, typed, naming the
 *            caller, and the log carries the error's class and code, never its
 *            message (Prisma prints the query's arguments, the address among them)
 *   part 5   Sign out's forget reads and deletes only the session's own rows
 *   part 3   a save on an endpoint another address holds re-stamps it only with
 *            the row's own keys; a create that loses the race is refused too
 */

const ME = "zz-forget-me@example.invalid";
const PHONE = "https://push.example.invalid/zz-forget/phone";
const OTHER_PHONE = "https://push.example.invalid/zz-forget/other";

const jar = vi.hoisted(() => new Map<string, string>());
const db = vi.hoisted(() => ({
  findMany: vi.fn(),
  deleteMany: vi.fn(),
  updateMany: vi.fn(),
  create: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("@/lib/db", () => ({ prisma: { pushSubscription: db, playerPassPush: db } }));

const { forgetEveryDevicePush, forgetThisDevicePush, fileAccountPush, pushFailureName, PUSH_HERE_COOKIE } = await import(
  "@/lib/services/push"
);
const { endpointFingerprint } = await import("@/lib/domain/push-device");

let said: string[] = [];
beforeEach(() => {
  jar.clear();
  for (const f of Object.values(db)) f.mockReset();
  said = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(" ")));
});
afterEach(() => vi.restoreAllMocks());

describe("a forget the database refuses (part a)", () => {
  it("is returned as a failure naming its caller, and logged without the address", async () => {
    db.deleteMany.mockRejectedValue(Object.assign(new Error(`Invalid where { email: "${ME}" }`), { code: "P2024" }));
    const forgot = await forgetEveryDevicePush(ME, "password reset");
    expect(forgot, "a refused forget read as a success").toEqual({ ok: false, caller: "password reset", failure: "Error P2024" });
    expect(said).toEqual(["[push] password reset: could not forget this person's devices (Error P2024)"]);
    expect(said.join(" ")).not.toContain("zz-forget-me");
  });

  it("a success says how many went", async () => {
    db.deleteMany.mockResolvedValue({ count: 3 });
    expect(await forgetEveryDevicePush(` ${ME.toUpperCase()} `, "sign out everywhere")).toEqual({ ok: true, forgotten: 3 });
    expect(db.deleteMany).toHaveBeenCalledWith({ where: { email: ME } });
  });

  it("names a failure by class and code only: never a message, never a made-up name or code", () => {
    expect(pushFailureName("a string thrown")).toBe("unknown");
    expect(pushFailureName(new TypeError(`bad ${ME}`))).toBe("TypeError");
    expect(pushFailureName(Object.assign(new Error("x"), { name: `Error for ${ME}` }))).toBe("Error");
    expect(pushFailureName(Object.assign(new Error("x"), { code: ME }))).toBe("Error");
  });
});

describe("Sign out's forget of this device (part 5)", () => {
  it("with nothing sent, finds this browser's device by the cookie's fingerprint, among the session's own rows only", async () => {
    jar.set(PUSH_HERE_COOKIE, await endpointFingerprint(PHONE));
    db.findMany.mockResolvedValue([
      { id: "row-phone", endpoint: PHONE },
      { id: "row-other", endpoint: OTHER_PHONE },
    ]);
    db.deleteMany.mockResolvedValue({ count: 1 });
    expect(await forgetThisDevicePush(ME, "", "sign out")).toEqual({ ok: true, forgotten: 1 });
    expect(db.findMany.mock.calls[0][0].where, "the read reached beyond the session's own address").toEqual({ email: ME });
    expect(db.deleteMany).toHaveBeenCalledWith({ where: { email: ME, id: { in: ["row-phone"] } } });
  });

  it("with neither an endpoint sent nor a device remembered, reads nothing", async () => {
    expect(await forgetThisDevicePush(ME, "", "sign out")).toEqual({ ok: true, forgotten: 0 });
    expect(db.findMany).not.toHaveBeenCalled();
    expect(db.deleteMany).not.toHaveBeenCalled();
  });
});

describe("taking over an endpoint's row (part 3)", () => {
  const SUB = { endpoint: PHONE, p256dh: "mine-k", auth: "mine-a" };

  it("re-stamps a row only when it is this address's, or carries the save's own keys", async () => {
    db.updateMany.mockResolvedValue({ count: 1 });
    db.findMany.mockResolvedValue([]);
    expect(await fileAccountPush(ME, SUB)).toBe("filed");
    expect(db.updateMany.mock.calls[0][0].where).toEqual({ endpoint: PHONE, OR: [{ email: ME }, { p256dh: "mine-k", auth: "mine-a" }] });
    expect(db.create).not.toHaveBeenCalled();
  });

  it("an endpoint another address holds, without its keys: refused, nothing created, nothing trimmed", async () => {
    db.updateMany.mockResolvedValue({ count: 0 });
    db.create.mockRejectedValue(Object.assign(new Error("Unique constraint failed on endpoint"), { code: "P2002" }));
    expect(await fileAccountPush(ME, SUB), "a save took another account's row over").toBe("held-by-another");
    expect(db.updateMany).toHaveBeenCalledTimes(2);
    expect(db.findMany, "a refused save went on to trim").not.toHaveBeenCalled();
  });

  it("a create that loses the race to the same address's own save is still filed", async () => {
    db.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
    db.create.mockRejectedValue(Object.assign(new Error("Unique constraint failed on endpoint"), { code: "P2002" }));
    db.findMany.mockResolvedValue([]);
    expect(await fileAccountPush(ME, SUB)).toBe("filed");
  });

  it("any other database failure is not read as 'held by another'", async () => {
    db.updateMany.mockResolvedValue({ count: 0 });
    db.create.mockRejectedValue(Object.assign(new Error("connection lost"), { code: "P1001" }));
    await expect(fileAccountPush(ME, SUB)).rejects.toThrow("connection lost");
  });
});
