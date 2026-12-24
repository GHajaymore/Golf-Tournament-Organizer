import { beforeEach, expect, it } from "vitest";
import parked from "./parked-rows.json";

/**
 * ROWS WRITTEN AHEAD OF THEIR FIX (20 Dec 2026). The hard cases of the lost scores were written before anything was built. Part 1 is
 * built; the rows in `parked-rows.json` are red until the piece beside each is. Nobody deletes one: it is run every time, and
 *
 * - while it is red, as expected, the run is green;
 * - the day it turns green the run goes RED on it ("Expect test to fail"): take its name out of the list, and it is a row like any other;
 * - a row taken out of its file, or given another name, turns the run red as well, because its name is still in the list.
 *
 * A race can go either way, so those are skipped by name and not run. The three browser rows of Part 2 are marked where they stand, in
 * `e2e/a-save-held-on-the-way.spec.ts`.
 */
const PIECES = {
  "Part 2": { owner: "whoever builds Part 2 of the lost-score fix", aim: "8 Jan 2027", latest: "15 Jan 2027", run: true },
  "Part 2, a race": { owner: "whoever builds Part 2 of the lost-score fix", aim: "8 Jan 2027", latest: "15 Jan 2027", run: false },
  "round E": { owner: "whoever builds round E (a save names its match)", aim: "8 Jan 2027", latest: "15 Jan 2027", run: true },
} as const;
type Piece = keyof typeof PIECES;
type Parked = { piece: string; under: string; rows: string[] };
const isPiece = (piece: string): piece is Piece => piece in PIECES;

/** A test or a group of them, as vitest holds it once the file is read. */
type Read = { fullTestName?: string; tasks?: readonly Read[] };
const namesIn = (tasks: readonly Read[]): string[] => tasks.flatMap((t) => (t.tasks ? namesIn(t.tasks) : t.fullTestName === undefined ? [] : [t.fullTestName]));

/** The rows of this file that wait for their fix. Called once, at the top of the file, before any other hook. */
export function parkedRows(file: keyof typeof parked): void {
  const listed: Parked[] = parked[file];
  const rows = new Map(listed.flatMap(({ piece, under, rows: names }) => names.map((name) => [under ? `${under} > ${name}` : name, piece] as const)));

  beforeEach(({ task, skip }) => {
    const piece = rows.get(task.fullTestName);
    if (piece === undefined || !isPiece(piece)) return;
    const { run, owner, latest } = PIECES[piece];
    if (!run) skip(`Parked, ${piece}: ${owner}, by ${latest}`);
    // Read by vitest when the row is over: red is then the right answer, and green the wrong one.
    (task as { fails?: boolean }).fails = true;
  });

  it("the rows parked for a later fix are all in this file, each under a piece of work that has an owner", ({ task }) => {
    const here = new Set(namesIn(task.file.tasks));
    expect([...rows.keys()].filter((name) => !here.has(name)), "parked, and no longer in this file").toEqual([]);
    expect([...new Set(rows.values())].filter((piece) => !isPiece(piece)), "parked for a piece of work nobody has named").toEqual([]);
  });
}
