import { describe, it, expect } from "vitest";
import { CLUBHOUSE_PAGE_MAX_MS, CLUBHOUSE_PAGE_MS, nextPage, pageDwellMs, pageHeight, pageStarts, pageWords, rowsPerColumn, seatFor, tailStarts, type Atom } from "../clubhouse-pages";

/**
 * Where the clubhouse screen breaks a long board into pages (2026-10-24). The
 * browser half — a long field paging on a 1280x720 screen, the page changing
 * on its own — is `e2e/clubhouse-and-event-page.spec.ts`.
 */

/** `n` rows of `h` pixels, one under the other from `from`. */
const rows = (n: number, h: number, from = 0): Atom[] =>
  Array.from({ length: n }, (_, i) => ({ top: from + i * h, bottom: from + (i + 1) * h }));

/** Every row is shown whole on some page: it starts at or after a page's top and ends by its bottom. */
function everyRowWhole(atoms: Atom[], starts: number[], view: number) {
  for (const a of atoms) {
    const page = starts.some((s) => a.top >= s - 0.01 && a.bottom <= s + view + 0.01);
    expect(page, `row ${a.top}-${a.bottom} is cut on every page (${starts.join(", ")})`).toBe(true);
  }
}

describe("a board that fits", () => {
  it("is one page", () => {
    expect(pageStarts(rows(5, 60), 400, 300)).toEqual([0]);
    expect(pageStarts(rows(5, 60), 300, 300)).toEqual([0]);
  });

  it("is one page when nothing has been measured yet", () => {
    expect(pageStarts([], 0, 0)).toEqual([0]);
    expect(pageStarts([], 500, 0)).toEqual([0]);
  });
});

describe("a long board", () => {
  it("breaks between rows, never through one", () => {
    // Rows of 70 on a 500 screen: 7 whole rows (490) fit, the 8th (490-560) would be cut.
    const atoms = rows(20, 70);
    const starts = pageStarts(atoms, 500, 1400);
    expect(starts.slice(0, 3)).toEqual([0, 490, 980]);
    everyRowWhole(atoms, starts, 500);
    // CONTROL: breaking at the screen's height instead cuts a row in half.
    expect(() => everyRowWhole(atoms, [0, 500, 1000], 500)).toThrow();
  });

  it("breaks on the innermost row a section holds, not on the section", () => {
    // A heading, then a section (an outer list item) holding twelve rows.
    const heading: Atom = { top: 0, bottom: 40 };
    const section: Atom = { top: 40, bottom: 40 + 12 * 50 };
    const inner = rows(12, 50, 40);
    const starts = pageStarts([heading, section, ...inner], 300, 640);
    // The first page holds the heading and five rows (to 290); the 6th starts at 290.
    expect(starts[1]).toBe(290);
    everyRowWhole(inner, starts, 300);
  });

  it("ends the page at the screen's edge where the edge falls between rows", () => {
    const atoms = [{ top: 0, bottom: 100 }, { top: 300, bottom: 400 }];
    expect(pageStarts(atoms, 200, 400)).toEqual([0, 200]);
  });

  it("always moves forward, even past a row taller than the screen", () => {
    const starts = pageStarts([{ top: 0, bottom: 2000 }], 500, 2000);
    expect(starts).toEqual([0, 500, 1000, 1500]);
    for (let i = 1; i < starts.length; i += 1) expect(starts[i]).toBeGreaterThan(starts[i - 1]);
  });

  it("reaches the bottom: the last page shows the last row", () => {
    const atoms = rows(33, 64);
    const total = 33 * 64;
    const starts = pageStarts(atoms, 600, total);
    expect(starts[starts.length - 1] + 600).toBeGreaterThanOrEqual(total);
    everyRowWhole(atoms, starts, 600);
  });
});

describe("how much of the screen a page shows", () => {
  it("ends where the next page starts, so its last row is not half-shown; the last page shows it all", () => {
    const starts = pageStarts(rows(20, 70), 500, 1400); // [0, 490, 980]
    expect(pageHeight(starts, 0, 500)).toBe(490);
    expect(pageHeight(starts, 1, 500)).toBe(490);
    expect(pageHeight(starts, 2, 500)).toBe(500);
    // Past the end, the last page.
    expect(pageHeight(starts, 9, 500)).toBe(500);
    expect(pageHeight([0], 0, 500)).toBe(500);
  });
});

describe("turning the pages", () => {
  it("goes on to the next, and back to the first after the last", () => {
    expect(nextPage(0, 3)).toBe(1);
    expect(nextPage(1, 3)).toBe(2);
    expect(nextPage(2, 3)).toBe(0);
    expect(nextPage(0, 1)).toBe(0);
  });

  it("says which page is up only when there is more than one", () => {
    expect(pageWords(1, 3)).toBe("Page 2 of 3");
    expect(pageWords(0, 1)).toBe("");
    // A board that shrank under a page that no longer exists says the last one.
    expect(pageWords(5, 3)).toBe("Page 3 of 3");
  });
});

describe("rows to a page on a TV (one line a row, two columns)", () => {
  // A row: the score's 26px at line-height 1.2 (31.2) + 6+6 padding + 1 border = 44.2 board px
  // (inherited 1.55 would be 53.3: that is what the TV sheet sets 1.2 against).
  // 1280x720, zoom 1.12: head 76 board px (85 screen), foot 43 (48), so 587 screen = 524 board px.
  const view = (720 - 76 * 1.12 - 43 * 1.12) / 1.12;
  const ROW = 31.2 + 13;

  it("seats about twenty rows a page at 1280x720 where the old two-line rows seated five", () => {
    const perColumn = rowsPerColumn(view, 26, ROW);
    expect(perColumn).toBe(11);
    expect(perColumn * 2).toBeGreaterThanOrEqual(20);
    // The old layout: 365px head, 77px rows, 720 screen.
    expect(Math.floor((720 - 365) / 77)).toBe(4);
  });

  it("seats a 1920x1080 screen with room to spare", () => {
    const perColumn = rowsPerColumn((1080 - 76 * 1.45 - 43 * 1.45) / 1.45, 26, ROW);
    expect(perColumn).toBe(13);
    expect(perColumn * 2).toBeGreaterThanOrEqual(24);
  });

  it("would seat 18 or fewer on the inherited 1.55 line-height (why the TV sets its own)", () => {
    expect(rowsPerColumn(view, 26, 26 * 1.55 + 13) * 2).toBe(18);
    expect(rowsPerColumn(view, 26, 30 * 1.55 + 13) * 2).toBeLessThan(18);
  });

  it("sizes the column by the tallest row, so a cut line never pushes a row off the screen", () => {
    expect(rowsPerColumn(500, 0, 50)).toBe(10);
    expect(rowsPerColumn(500, 0, 90)).toBe(5);
    expect(rowsPerColumn(500, 40, 50)).toBe(9);
  });

  it("is never fewer than one row, whatever it is told", () => {
    expect(rowsPerColumn(0, 0, 50)).toBe(1);
    expect(rowsPerColumn(30, 0, 50)).toBe(1);
    expect(rowsPerColumn(500, 900, 50)).toBe(1);
    expect(rowsPerColumn(500, 0, 0)).toBe(1);
  });

  it("puts places 1..N down the left and N+1..2N down the right, the next page below", () => {
    const seat = (i: number) => seatFor(i, 3, 2);
    expect(seat(0)).toEqual({ page: 0, column: 1, row: 1 });
    expect(seat(2)).toEqual({ page: 0, column: 1, row: 3 });
    expect(seat(3)).toEqual({ page: 0, column: 2, row: 1 });
    expect(seat(5)).toEqual({ page: 0, column: 2, row: 3 });
    expect(seat(6)).toEqual({ page: 1, column: 1, row: 4 });
    expect(seat(11)).toEqual({ page: 1, column: 2, row: 6 });
  });

  it("gives every row its own seat", () => {
    const seats = Array.from({ length: 23 }, (_, i) => seatFor(i, 4, 2));
    expect(new Set(seats.map((s) => `${s.column}/${s.row}`)).size).toBe(23);
  });

  it("makes a 23-player field two pages on a TV, not five", () => {
    const pagesFor = (count: number, perColumn: number, columns: number) => seatFor(count - 1, perColumn, columns).page + 1;
    expect(pagesFor(23, 11, 2)).toBe(2);
    expect(pagesFor(22, 11, 2)).toBe(1);
    expect(pagesFor(23, 4, 1)).toBe(6);
  });
});

describe("what follows a list seated in columns", () => {
  const rowStarts = [0, 500];
  const contests = rows(3, 40, 1000).map((a) => ({ top: a.top + 10, bottom: a.bottom + 10 }));

  it("gets pages of its own after the last row-page when it does not fit under it", () => {
    const out = tailStarts(rowStarts, 900, contests, 600, 1200);
    expect(out.slice(0, 2)).toEqual(rowStarts);
    expect(out.length).toBeGreaterThan(2);
    expect(out[2]).toBe(900);
  });

  it("adds no page when it fits under the last row-page", () => {
    expect(tailStarts(rowStarts, 900, contests, 800, 1200)).toEqual(rowStarts);
    expect(tailStarts([0], 400, [], 600, 500)).toEqual([0]);
  });
});

describe("how long a page stays up", () => {
  it("is longer for more rows, within 10 and 20 seconds", () => {
    expect(pageDwellMs(5)).toBe(10_000);
    expect(pageDwellMs(20)).toBe(16_000);
    expect(pageDwellMs(100)).toBe(CLUBHOUSE_PAGE_MAX_MS);
  });

  it("takes a 23-player field about half the minute it took (two pages, not five)", () => {
    expect(5 * CLUBHOUSE_PAGE_MS).toBe(60_000);
    expect(pageDwellMs(22) + pageDwellMs(1)).toBeLessThan(30_000 + 1_000);
  });

  it("keeps the old 12 seconds where the rows are not known", () => {
    expect(pageDwellMs(0)).toBe(CLUBHOUSE_PAGE_MS);
    expect(pageDwellMs(Number.NaN)).toBe(CLUBHOUSE_PAGE_MS);
  });
});
