import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * A SAVE'S ORDER, AT THE DOOR (24 Dec 2026): what `services/save-order.ts` makes of what was posted, before the rule is asked
 * (`save-order.test.ts` has the rule). A page from before says none, so the first thing held here is that a save without one, or with one
 * that cannot be read, is a save as it always was.
 */
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
const { codeWriter, namedNotIn, pageOf, pressInOrder, stampsOf, stampsOfTheFirst, writerOf } = await import("@/lib/services/save-order");
const { readSends, sendsAfter, sendsColumn } = await import("@/lib/domain/save-order");

const from = { p: "zzannspage1", seen: 2, n: [1, null, 3] };
const NOTHING = readSends("", 3);
afterEach(() => {
  vi.restoreAllMocks();
});

describe("the page a save came from", () => {
  it("is none where the save says none, and nothing is logged", () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect([pageOf(undefined, 3, "m"), pageOf({ from: undefined, writer: "user:ann" }, 3, "m"), pageOf({ from: null, writer: "user:ann" }, 3, "m")]).toEqual([null, null, null]);
    expect(warned).not.toHaveBeenCalled();
  });

  it("is none where it cannot be read, one line is logged, and what was posted is not in it", () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(pageOf({ from: { ...from, p: "ZZ ann" }, writer: "user:ann" }, 3, "zz-match")).toBeNull();
    expect(warned).toHaveBeenCalledTimes(1);
    expect(String(warned.mock.calls[0][0])).toMatch(/^\[save-order\] zz-match: /);
    expect(String(warned.mock.calls[0][0])).not.toContain("ZZ ann");
  });

  it("keeps the number heard and the presses, and is one page each time it sends", () => {
    const page = pageOf({ from, writer: "user:ann" }, 3, "m");
    expect(page).toMatchObject({ seen: 2, n: [1, null, 3] });
    expect(pageOf({ from: { ...from, n: [2, null, 3] }, writer: "user:ann" }, 3, "m")?.key).toBe(page?.key);
    expect(page?.key).toMatch(/^[0-9a-f]{8}\.[0-9a-f]{10}$/);
  });

  it("is another page for another name, and for another person", () => {
    const keys = [
      pageOf({ from, writer: "user:ann" }, 3, "m"),
      pageOf({ from: { ...from, p: "zzannspage2" }, writer: "user:ann" }, 3, "m"),
      pageOf({ from, writer: "user:ben" }, 3, "m"),
    ].map((page) => page?.key ?? "");
    expect(new Set(keys).size).toBe(3);
    const writers = keys.map((key) => key.split(".")[0]);
    expect(writers[1], "Ann's two pages are Ann's").toBe(writers[0]);
    expect(writers[2]).not.toBe(writers[0]);
  });

  it("is a player's own on a round code and by a player link, and otherwise the person signed in", () => {
    expect(codeWriter({ playerId: "p1" })).toBe("player:p1");
    expect(writerOf({ userId: "", email: "", guest: { playerId: "p1" } })).toBe("player:p1");
    expect(writerOf({ userId: "u1", email: "Ann@example.invalid" })).toBe("user:u1");
    expect(writerOf({ userId: "", email: "Ann@example.invalid" })).toBe("mail:ann@example.invalid");
  });
});

describe("what an answer and a row are told", () => {
  it("the holes that are not in, by the number on the card, and nothing where there is none", () => {
    const logged = vi.spyOn(console, "info").mockImplementation(() => {});
    expect(namedNotIn("m", [], 1)).toEqual({});
    expect(logged).not.toHaveBeenCalled();
    expect(namedNotIn("m", [0, 2], 1)).toEqual({ notIn: [1, 3] });
    expect(namedNotIn("m", [0, 2], 10), "a round on the back nine").toEqual({ notIn: [10, 12] });
  });

  it("a card's number moves on where a hole changed, and only there", () => {
    const card = { writeNo: 4, sends: NOTHING, before: [4, 4, null] };
    expect(stampsOf(card, [4, 5, null], null, [])).toEqual({ sends: '{"h":[0,[5,5],0],"p":[]}', writeNo: { increment: 1 } });
    expect(stampsOf(card, [4, 4, null], null, []), "nothing changed, and nothing was said").toEqual({ sends: "" });
    expect(stampsOfTheFirst(card, [4, 4, 4], null, [])).toEqual({ sends: '{"h":[0,0,[5,4]],"p":[]}', writeNo: 5 });
  });

  it("a Final result or a Clear that says no order is the next one, as it always was, and stamps every hole", () => {
    expect(pressInOrder({ page: null, match: { writeNo: 6, sends: "" }, no: 7, stored: ["A", null, null], after: [null, null, null], cards: [] })).toEqual({
      is: "next",
      notIn: [],
      written: '{"h":[[7,null],[7,null],[7,null]],"p":[]}',
      pressed: "",
    });
  });

  it("one that says it: older than a press on a card it would take away, with the holes that still say something else", () => {
    const page = pageOf({ from: { ...from, n: [1, 1, 1] }, writer: "user:ann" }, 3, "m")!;
    const later = sendsAfter({ sends: NOTHING, no: 1, before: [null, null, null], after: [4, null, null], page: { ...page, n: [2, null, null] }, took: [0], whole: false });
    const clear = { page, match: { writeNo: 2, sends: "" }, no: 3, stored: ["A", null, null], after: [null, null, null] };
    expect(pressInOrder({ ...clear, cards: [later] })).toMatchObject({ is: "older", notIn: [0] });
    const next = pressInOrder({ ...clear, cards: [] });
    expect(next.is).toBe("next");
    expect(readSends(next.written, 3)).toEqual({ holes: [0, 1, 2].map(() => ({ no: 3, value: null })), pages: [{ key: page.key, last: [1, 1, 1] }] });
    expect(sendsColumn(readSends(next.written, 3))).toBe(next.written);
  });
});
