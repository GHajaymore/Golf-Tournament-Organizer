import { describe, it, expect } from "vitest";
import { leadersWithYou } from "@/lib/domain/scoreboard";

type Row = { id: string; rank?: number; ranked?: boolean; started?: boolean };
const row = (id: string, rank: number, extra: Partial<Row> = {}): Row => ({
  id,
  rank,
  ranked: true,
  started: true,
  ...extra,
});
const shape = (out: { row: Row; gap: boolean }[]) => out.map((x) => [x.row.id, x.gap]);

/** Places 1, 2, 3, 4, T5, T5, 7: the small board shows five rows. */
const field = [row("a", 1), row("b", 2), row("c", 3), row("d", 4), row("e", 5), row("f", 5), row("g", 7)];

describe("the small board never draws a break between two players level on a place", () => {
  it("(a) a player level with the last row shown follows it with no break", () => {
    expect(shape(leadersWithYou(field, "f", 5))).toEqual([
      ["a", false],
      ["b", false],
      ["c", false],
      ["d", false],
      ["e", false],
      ["f", false],
    ]);
  });

  it("(b) a player on a different place below the fold keeps the break", () => {
    expect(shape(leadersWithYou(field, "g", 5))).toEqual([
      ["a", false],
      ["b", false],
      ["c", false],
      ["d", false],
      ["e", false],
      ["g", true],
    ]);
  });

  it("(c) inside the top rows, absent, or no youId: the leaders as they are", () => {
    const ids = ["a", "b", "c", "d", "e"];
    for (const you of ["c", "zz", ""]) {
      const out = leadersWithYou(field, you, 5);
      expect(out.map((x) => x.row.id)).toEqual(ids);
      expect(out.every((x) => !x.gap)).toBe(true);
    }
  });

  it("(d) rows with no rank are never joined: the break stays", () => {
    const bare = ["a", "b", "c", "d", "e", "f"].map((id) => ({ id }));
    expect(shape(leadersWithYou(bare, "f", 5)).at(-1)).toEqual(["f", true]);
    const allUnranked = bare.map((r) => ({ ...r, ranked: false }));
    expect(leadersWithYou(allUnranked, "f", 5)).toEqual([]);
  });

  it("(e) an unranked or not-started player is never joined to a ranked row", () => {
    const unranked = [...field.slice(0, 5), row("f", 0, { ranked: false })];
    expect(shape(leadersWithYou(unranked, "f", 5)).at(-1)).toEqual(["f", true]);
    const notStarted = [...field.slice(0, 5), row("f", 5, { started: false })];
    expect(shape(leadersWithYou(notStarted, "f", 5)).at(-1)).toEqual(["f", true]);
  });

  it("which level rows are shown stays board order: the fifth shown is not swapped for the player", () => {
    const out = leadersWithYou(field, "f", 5);
    expect(out.map((x) => x.row.id)).toEqual(["a", "b", "c", "d", "e", "f"]);
  });
});
