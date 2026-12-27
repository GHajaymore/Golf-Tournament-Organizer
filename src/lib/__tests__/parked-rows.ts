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
  /**
   * Found on the first run of `two-people-on-one-hole` (25 Dec 2026), by reading and not yet by a run of the cure. On My card a copy
   * found on the phone is put to the player BEFORE anything is sent, where the club holds another score for a hole (`PlayerCard`'s own
   * question, 12 Dec 2026). So after a reload the screen keeps the player's figure, and the next hole waits on the phone behind the
   * question. Nothing is lost and the club's correction stands, but it is a question the club can now answer itself: the copy says the
   * order of its presses. By round code the send asks (`PlayCardStep`), and these rows are green there. The cure is the same on My card,
   * for a card that is not signed; it changes the chooser `e2e/offline.spec.ts` presses, so it is not built without a run.
   */
  "My card asks before it sends": { owner: "whoever builds Part 2 of the lost-score fix", aim: "8 Jan 2027", latest: "15 Jan 2027", run: true },
  /**
   * Found by reading (25 Dec 2026). A save out when the page is opened again may land after the page was drawn. The page goes on saying that
   * the score was "not sent" and that "the club's is shown", with the club's old score on the card, until the next save is answered or the
   * page is opened again. No score is lost or signed by it: the green rows beside these say so. `what-a-reopened-page-sends` holds the same
   * sentence on a page from before the order of presses (N5, N6, N7b), and changes with it. The words are the Golf Product Lead's.
   */
  "The club's is shown, and it is not": { owner: "whoever builds Part 2 of the lost-score fix, with the Golf Product Lead's words", aim: "8 Jan 2027", latest: "15 Jan 2027", run: true },
  /**
   * Row 44b (F5 of the read of Change my card; Golf's second ruling on it, 26 Dec 2026), LOW: a file writes the same score this phone sent
   * and never heard about, on a card not finished, so nothing certifies it; the player's own later score then goes over the file's unasked.
   * What stands is her own score on her own card, and she must still certify it. The cure: a file is a press on each hole it writes.
   */
  "A file is a press on each hole it writes": { owner: "whoever next opens importScores, and no later than the date", aim: "12 February 2027", latest: "12 February 2027", run: true },
  /** Golf's ruling 4b (25 Dec 2026), MEDIUM: a single match stopped part-way is made final without a word. Nobody is named first, and the money is right. */
  "Ruling 4b, a single match stopped part-way": { owner: "whoever builds K8", aim: "20 Jan 2027", latest: "20 Jan 2027", run: true },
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
