import { playerTeeCounts } from "../tournament-settings";

/**
 * THE ENTRY FILE'S TEE COLUMN, READ AS THE ORGANIZER MOVING PLAYERS ONE BY ONE (E2; Golf Product Lead ruling, 22 Dec 2026).
 *
 * A Tee column in a file the SECRETARY imports on Entries, shown row by row on Check the list before Import is pressed, is
 * the third of the three levels (`docs/claude/handicaps-and-tees.md`): the same decision as the Tees box on each row, made
 * for many rows with one press. So the file is matched against EXACTLY the sets that box offers (`teesForEvent`), by name,
 * ignoring upper and lower case and the spaces round it, and by nothing looser: "Ladies" is not "Red (ladies')". The
 * write is the Tees box's own action, `setPlayerTee`, with its refusals in its words; nothing here writes or checks a
 * second time what that action checks.
 *
 * Pure: the sets and the policy are handed in (`fileTeesFor` in `services/entry-file-tees.ts` reads them), so the preview
 * and the import, which both call `matchFileTee`, cannot answer differently for the same row. Reached only by the entry
 * import (`the-organizer-decides-the-tees.test.ts`): what a GOLFER types never puts anybody on tees (`teeMatcherFor`,
 * deleted 13 Oct, did).
 */

/** A set the Entries Tees box offers: its id, its stored name, and whose course it is. */
export interface OfferedTee {
  id: string;
  name: string;
  courseId: string;
}

/**
 * Whether the column can move anybody on this tournament, and if not why. Asked once per file, before any row:
 * - `moves`: the organizer decides player by player (`playerTeeCounts`) and there are sets to put them on;
 * - `noCourse`: no course with tees is chosen yet (the set-up journey imports first, then chooses the course);
 * - `one` / `flight`: a player's own set would not count, so nobody is moved.
 */
export type FileTeeState = "moves" | "noCourse" | "one" | "flight";

export interface FileTees {
  state: FileTeeState;
  offered: readonly OfferedTee[];
}

/** What one row's cell comes to. */
export type FileTee =
  | { kind: "blank" }
  | { kind: "set"; teeId: string; name: string }
  | { kind: "unknown"; said: string }
  | { kind: "two"; said: string; sameCourse: boolean }
  /** The cell names something, but the tournament moves nobody by file (`FileTeeState` other than `moves`). */
  | { kind: "held"; said: string };

/** The state of the column on a tournament, from its policy (as stored, read through `settingsOf`) and the sets offered. */
export function fileTeeState(policy: string, offered: readonly OfferedTee[]): FileTeeState {
  if (offered.length === 0) return "noCourse";
  if (playerTeeCounts(policy)) return "moves";
  return policy === "flight" ? "flight" : "one";
}

const key = (name: string) => name.trim().toLowerCase();

/** One row's Tee cell against the sets the Tees box offers. The preview and the import both ask this, and only this. */
export function matchFileTee(cell: string, tees: FileTees): FileTee {
  const said = cell.trim();
  if (!said) return { kind: "blank" };
  if (tees.state !== "moves") return { kind: "held", said };
  const hits = tees.offered.filter((t) => key(t.name) === key(said));
  if (hits.length === 1) return { kind: "set", teeId: hits[0].id, name: hits[0].name };
  if (hits.length === 0) return { kind: "unknown", said };
  return { kind: "two", said, sameCourse: new Set(hits.map((t) => t.courseId)).size === 1 };
}

/** The line above the rows of Check the list, for a file that has a Tee column. */
export const FILE_TEE_LINE: Record<FileTeeState, string> = {
  moves: "The Tee column puts each player on the tees it names. A blank leaves them on the tees they would play anyway.",
  noCourse: "No course with tees is chosen yet, so the Tee column moves nobody. Choose the course on Event details first, then import this file.",
  one: "This tournament plays one set of tees for everyone, so the Tee column moves nobody. Change who decides under Tees on Event details first, then import.",
  flight:
    "This tournament plays each flight off its own tees, so the Tee column moves nobody. Set the flight's tees, or change who decides under Tees on Event details first.",
};

/** Said beside a row the file would skip as already in the field, when its cell names a set. */
export const FILE_TEE_KEPT = "Their tees stay as they are.";

/**
 * The same row, where the entry is on no tees of its own and the cell names a set it could be put on: what is left when an import was
 * stopped before it reached them. "They stay as they are" called that whole. The Golf Product Lead's words, 25 Dec 2026: the room is
 * named as the sentences beside it name it, and "on no tees yet" read as if they could not play.
 */
export const FILE_TEE_NONE_YET = "Already in the field, so the file does not set their tees. Set theirs on Entries.";

/** What Check the list says of the tees of a row already in the field: the file moves nobody who is in, whatever its cell says. */
export function inFieldTeeCheck(cell: string, tees: FileTees, onNoTees: boolean): string {
  return onNoTees && matchFileTee(cell, tees).kind === "set" ? FILE_TEE_NONE_YET : FILE_TEE_KEPT;
}

/** The Check beside one row, or null when there is nothing to say about its tees. */
export function fileTeeCheck(match: FileTee): string | null {
  if (match.kind === "unknown") {
    return `No tees called “${match.said}” on this tournament's course. They play the tees they would anyway; set theirs on Entries.`;
  }
  if (match.kind === "two") {
    return match.sameCourse
      ? `This tournament's course has two sets called “${match.said}”. Set theirs on Entries after the import.`
      : `Two of this tournament's courses have tees called “${match.said}”. Set theirs on Entries after the import.`;
  }
  return null;
}

/**
 * A set chosen by hand at the other desk while the list was importing: the file's was not put over it (the Golf Product Lead, 25 Dec
 * 2026). The import's own words, after the player's name: no page of hers showed the set, so the Tees box's sentence for a press
 * (`teesChosenSince`) is not hers. `held`: the set he is on now; null, one the list was not offered when it began.
 */
export function chosenWhileImporting(held: string | null, named: string): string {
  return `Somebody chose ${held ?? "other tees"} while this list was importing, so the file's ${named} was not set. Change it on Entries if ${named} is right.`;
}

/** The import's line, when at least one player was put on the tees the file names. */
export function fileTeesPlacedLine(count: number): string {
  return `${count} ${count === 1 ? "is" : "are"} on the tees the file names.`;
}
