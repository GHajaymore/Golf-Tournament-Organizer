import { csvSizeRefusal, MAX_CSV_BYTES } from "./csv";
import { NOT_UTF8 } from "./domain/left-out-words";

/**
 * THE LETTERS OF A FILE SOMEBODY CHOSE, FROM ITS BYTES (28 Dec 2026). ONE answer, for every screen that takes a list.
 *
 * `file.text()` reads everything as UTF-8 and puts � where it cannot. A spreadsheet that saves "CSV" on Windows writes another
 * alphabet, so "Núñez" was stored as "N��ez" and nothing was said. By the bytes:
 *
 *   a byte-order mark                 the alphabet it names: UTF-8, or the UTF-16 a spreadsheet's "Unicode Text" is
 *   none, and it is good UTF-8        UTF-8
 *   none, and it is not               Windows-1252, which is a GUESS (a Czech or an old Mac file is another), so it is said (`NOT_UTF8`)
 *
 * Each is read strictly, so a letter is never lost here. An old system that changed its files to UTF-8 a number at a time wrote
 * Windows' own letters by their old numbers, 80 to 9F, where UTF-8 has only control characters: those are read as the letters they
 * were (O’Brien). A file that still holds one, or a zero, is no list: UTF-16 with no mark, or the spreadsheet's own file and not a CSV.
 */
export type FileText = { text: string; guessed: boolean } | { refusal: string };

export const NOT_TEXT = 'That file could not be read as text, so nothing was imported. Save it as "CSV UTF-8" and upload it.';
const NOT_OPENED = "Couldn't read that file.";

const MARKS: ReadonlyArray<[mark: readonly number[], alphabet: string]> = [
  [[0xef, 0xbb, 0xbf], "utf-8"],
  [[0xff, 0xfe], "utf-16le"],
  [[0xfe, 0xff], "utf-16be"],
];

/**
 * The letters Windows-1252 keeps at 80 to 9F, in order; the five numbers it gives no letter stand as they are. Written out because not every
 * `TextDecoder` knows them: Node 20 reads "windows-1252" as Latin-1 and leaves 92 a control character where a browser gives ’.
 */
const WINDOWS_LETTERS =
  "\u20AC\u0081\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u008D\u017D\u008F" +
  "\u0090\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u009D\u017E\u0178";

/** The text of these bytes read in this alphabet, or null where any of them is not a letter of it. */
function strictly(bytes: Uint8Array, alphabet: string): string | null {
  try {
    return new TextDecoder(alphabet, { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export function textFromBytes(bytes: Uint8Array): FileText {
  const marked = MARKS.find(([mark]) => mark.every((b, i) => bytes[i] === b))?.[1];
  const known = strictly(bytes, marked ?? "utf-8");
  const read = known ?? (marked ? null : strictly(bytes, "windows-1252"));
  // The five numbers Windows gives no letter come back as they went in, and are refused below.
  const text = read && read.replace(/[\u0080-\u009F]/g, (c) => WINDOWS_LETTERS[c.charCodeAt(0) - 0x80]);
  if (text === null || /[\0\u0080-\u009F]/.test(text)) return { refusal: NOT_TEXT };
  return { text, guessed: known === null };
}

/**
 * A chosen file of PEOPLE, read and small enough to send, or why not. The server is sent the text, so the text is what is measured: the
 * same list is twice the bytes in UTF-16. A file no alphabet could bring under the limit is refused before it is read.
 */
export async function readListFile(file: Pick<File, "size" | "arrayBuffer">): Promise<FileText> {
  const huge = file.size > 4 * MAX_CSV_BYTES ? csvSizeRefusal(file.size) : null;
  if (huge) return { refusal: huge };
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return { refusal: NOT_OPENED };
  }
  const read = textFromBytes(bytes);
  if ("refusal" in read) return read;
  const tooBig = csvSizeRefusal(new TextEncoder().encode(read.text).length);
  return tooBig ? { refusal: tooBig } : read;
}

/** What a check or an import answered, with what the screen alone knows said first: the alphabet was a guess. */
export function withTheGuess<R extends { columnsSaid?: string[] }>(answer: R, guessed: boolean): R {
  return guessed ? { ...answer, columnsSaid: [NOT_UTF8, ...(answer.columnsSaid ?? [])] } : answer;
}
