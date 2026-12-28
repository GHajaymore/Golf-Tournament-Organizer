import { describe, expect, it } from "vitest";
import { judgeSave, readSends, sendsOfANewCard, type SavedCell } from "@/lib/domain/save-order";
import { overThePresses, stampsOfTheClub, stampsOfTheClubsFirst, stillInOrder, type CardInOrder } from "@/lib/services/save-order";

/**
 * WHAT A WRITE OF THE CLUB'S OWN KEEPS BESIDE IT (27 Dec 2026): a file of scores, a match worked again from its cards, an entry put back.
 * Worked by hand on a card of four holes at number 7, nothing kept: a 4 and a 5, and a file that puts a 6 where the 5 was.
 * The same on real rows, writer by writer: `a-figure-the-club-puts-there-is-a-write.audit.test.ts` and
 * `a-match-worked-again-says-its-order.audit.test.ts`.
 */
const HOLES = 4;
const card = (before: SavedCell[], sends = "", writeNo = 7): CardInOrder => ({ writeNo, sends: readSends(sends, HOLES), before });
const WAS = [4, 5, null, null];
const FILE = [4, 6, null, null];
/** What is kept per hole, and whether the number goes up. */
const kept = (stamps: { sends: string; writeNo?: unknown }) => ({ holes: readSends(stamps.sends, HOLES).holes, up: stamps.writeNo !== undefined });
/** Told 7 and pressed a 3 on the 2nd; the page is drawn with the card as it is now. */
const late = (sends: string, stored: SavedCell[], writeNo = 8) =>
  judgeSave({ page: { key: "zz.phone", seen: 7, n: [null, 1, null, null] }, writeNo, sends: readSends(sends, HOLES), sent: stored.map((v, i) => (i === 1 ? 3 : v)), stored, read: stored });

describe("the club's own write says which holes it put there", () => {
  it("a file: the hole it changed and no other, at the next number; a late press on it is asked about", () => {
    const stamps = stampsOfTheClub(card(WAS), FILE, "holes");
    expect(kept(stamps)).toEqual({ holes: [null, { no: 8, value: 6 }, null, null], up: true });
    expect(late(stamps.sends, FILE)).toMatchObject({ ok: false, disputed: [1] });
    expect(late("", FILE, 7), "CONTROL: with nothing kept it is written, unasked").toMatchObject({ ok: true, write: [1] });
  });

  it("the same figures again, or blanks where it holds blanks: nothing kept, and the number stays", () => {
    for (const how of ["holes", "worked"] as const) expect(kept(stampsOfTheClub(card(FILE), FILE, how)), how).toEqual({ holes: [null, null, null, null], up: false });
  });

  it("a Final result: every hole, the ones it left as they were too", () => {
    expect(kept(stampsOfTheClub(card(["A", "H", null, null]), ["A", "A", "A", null], "whole"))).toEqual({
      holes: [{ no: 8, value: "A" }, { no: 8, value: "A" }, { no: 8, value: "A" }, { no: 8, value: null }], up: true,
    });
  });

  it("a match worked again: the holes that came out different, and one worked to nothing on every hole is no Clear", () => {
    expect(kept(stampsOfTheClub(card(["A", "H", null, null]), ["A", "A", null, null], "worked"))).toEqual({ holes: [null, { no: 8, value: "A", under: 0 }, null, null], up: true });
    const none = [null, null, null, null];
    for (const how of ["worked", "whole"] as const) {
      const { sends } = stampsOfTheClub(card(["H", "H", "H", "H"]), none, how);
      expect(sendsOfANewCard(readSends(sends, HOLES)).holes, `${how}: a player's first score is asked about, as if the match had been cleared`).toEqual(none);
    }
  });

  it("a card a file begins: its figures at the first number, and one with none on it stays where it starts", () => {
    const starts = { writeNo: 0, sends: readSends("", HOLES) };
    expect([stampsOfTheClubsFirst(starts, FILE).writeNo, readSends(stampsOfTheClubsFirst(starts, FILE).sends, HOLES).holes]).toEqual([1, [{ no: 1, value: 4 }, { no: 1, value: 6 }, null, null]]);
    expect(stampsOfTheClubsFirst({ ...starts, writeNo: 3 }, [null, null, null, null]).writeNo).toBe(3);
  });
});

describe("a write of the club's own, and a press that lands between its read and it", () => {
  /** One row, as a database holds it: a write lands where every column it names still says that. */
  const table = (moves: (row: { figure: number; writeNo: number; sends: string }) => void, times = 1) => {
    const row = { figure: 5, writeNo: 7, sends: "none" };
    let left = times;
    return {
      row,
      write: (figure: number) =>
        overThePresses(
          row,
          async (row) => (row.figure === 5 ? { ...row } : null),
          async (row, read, still) => {
            expect(still).toEqual(stillInOrder(read));
            if (left > 0) moves(row);
            left -= 1;
            if (!Object.entries(still).every(([column, value]) => row[column as keyof typeof row] === value)) return 0;
            Object.assign(row, { figure, sends: `${read.sends}, then the file` });
            return 1;
          },
        ),
    };
  };

  it("only what is kept of the presses moved: it is read again, written, and the press is still kept", async () => {
    const t = table((row) => (row.sends = "a press"));
    expect(await t.write(6)).toBe(1);
    expect(t.row).toEqual({ figure: 6, writeNo: 7, sends: "a press, then the file" });
  });

  it("the figure moved too: nothing is written, and the writer is told", async () => {
    const t = table((row) => Object.assign(row, { figure: 3, writeNo: 8, sends: "a score" }));
    expect(await t.write(6)).toBe(0);
    expect(t.row).toEqual({ figure: 3, writeNo: 8, sends: "a score" });
  });

  it("a row that will not settle is given up, never written over", async () => {
    let presses = 0;
    const t = table((row) => (row.sends = `press ${(presses += 1)}`), 1_000);
    expect(await t.write(6)).toBe(0);
    expect(t.row.figure).toBe(5);
  });
});
