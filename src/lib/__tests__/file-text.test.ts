import { describe, it, expect } from "vitest";
import { MAX_CSV_BYTES } from "@/lib/csv";
import { NOT_TEXT, readListFile, textFromBytes, withTheGuess } from "@/lib/file-text";
import { NOT_UTF8 } from "@/lib/domain/left-out-words";

/**
 * THE LETTERS OF A FILE, FROM ITS BYTES (28 Dec 2026). The bytes are written out by hand from the tables of each alphabet, never made by
 * the code under test: ú is C3 BA in UTF-8, FA in Windows-1252 and FA 00 in UTF-16 with the small end first; ñ is C3 B1, F1 and F1 00.
 */
const bytes = (...parts: Array<string | number>) => Uint8Array.from(parts.flatMap((p) => (typeof p === "number" ? [p] : [...p].map((c) => c.charCodeAt(0)))));
const wide = (text: string) => [...text].flatMap((c) => [c.charCodeAt(0), 0]);
const NUNEZ = "Name\nzz N\u00FA\u00F1ez";

describe("which letters a file's bytes are", () => {
  it("UTF-8, with a mark or without: read, and nothing was guessed", () => {
    const utf8 = bytes("Name\nzz N", 0xc3, 0xba, 0xc3, 0xb1, "ez");
    expect(textFromBytes(utf8)).toEqual({ text: NUNEZ, guessed: false });
    expect(textFromBytes(Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8]))).toEqual({ text: NUNEZ, guessed: false });
  });

  it("a spreadsheet's CSV on Windows: the same name, and it is a guess", () => {
    expect(textFromBytes(bytes("Name\nzz N", 0xfa, 0xf1, "ez"))).toEqual({ text: NUNEZ, guessed: true });
    // Its own curly apostrophe is byte 92.
    expect(textFromBytes(bytes("zz O", 0x92, "Hale"))).toEqual({ text: "zz O\u2019Hale", guessed: true });
  });

  it("a spreadsheet's Unicode Text is UTF-16 with its mark, either end first: read, and not a guess", () => {
    expect(textFromBytes(Uint8Array.from([0xff, 0xfe, ...wide("zz N"), 0xfa, 0, 0xf1, 0, ...wide("ez")]))).toEqual({ text: "zz N\u00FA\u00F1ez", guessed: false });
    expect(textFromBytes(Uint8Array.from([0xfe, 0xff, 0, 0x7a, 0, 0xfa]))).toEqual({ text: "z\u00FA", guessed: false });
  });

  it("UTF-16 with no mark is good UTF-8 full of zeros, and a spreadsheet's own file is no text at all: refused", () => {
    expect(textFromBytes(Uint8Array.from(wide("Name")))).toEqual({ refusal: NOT_TEXT });
    expect(textFromBytes(bytes("PK", 3, 4, 0x14, 0, 6, 0, 8, 0, 0xff))).toEqual({ refusal: NOT_TEXT });
    // A byte Windows gives no letter to is left as a control character: refused, not stored.
    expect(textFromBytes(bytes("zz N", 0x81, "ez"))).toEqual({ refusal: NOT_TEXT });
  });

  it("good UTF-8 that holds a Windows letter by its old number is read as that letter: O\u2019Brien, and no guess", () => {
    // U+0092 is C2 92 in UTF-8; 92 is the curly apostrophe in Windows-1252, and 80 is the euro sign.
    expect(textFromBytes(bytes("zz O", 0xc2, 0x92, "Brien ", 0xc2, 0x80))).toEqual({ text: "zz O\u2019Brien \u20AC", guessed: false });
    // The five numbers Windows has no letter for.
    for (const none of [0x81, 0x8d, 0x8f, 0x90, 0x9d]) expect(textFromBytes(bytes("zz O", 0xc2, none, "Brien")), none.toString(16)).toEqual({ refusal: NOT_TEXT });
    expect(textFromBytes(bytes("zz O", 0xc2, 0x92, "Brien", 0))).toEqual({ refusal: NOT_TEXT });
  });

  it("a mark that is not true of the bytes after it is refused, never read as something else", () => {
    expect(textFromBytes(Uint8Array.from([0xef, 0xbb, 0xbf, 0x7a, 0xfa]))).toEqual({ refusal: NOT_TEXT });
  });
});

describe("a chosen file of people", () => {
  const file = (content: Uint8Array, size = content.length) => ({ size, arrayBuffer: async () => content.slice().buffer });

  it("is measured as the text the server is sent: a list twice the bytes in UTF-16 goes in, and one too big in UTF-8 does not", async () => {
    const half = Uint8Array.from([0xff, 0xfe, ...wide("zz".repeat(300_000))]);
    expect(half.length).toBeGreaterThan(MAX_CSV_BYTES);
    expect(await readListFile(file(half))).toMatchObject({ guessed: false });
    // é is one byte in Windows and two in UTF-8: 500,000 of them are under the limit as they come and over it as they go.
    expect(await readListFile(file(new Uint8Array(500_000).fill(0xe9)))).toEqual({ refusal: expect.stringMatching(/^That file is 1\.0 MB/) });
  });

  it("one no alphabet could bring under the limit is not opened, and one that cannot be opened says so", async () => {
    let opened = 0;
    const huge = { size: 4 * MAX_CSV_BYTES + 1, arrayBuffer: async () => ((opened += 1), new ArrayBuffer(0)) };
    expect(await readListFile(huge)).toEqual({ refusal: expect.stringMatching(/^That file is 3\.6 MB/) });
    expect(opened).toBe(0);
    expect(await readListFile({ size: 9, arrayBuffer: async () => Promise.reject(new Error("moved")) })).toEqual({ refusal: "Couldn't read that file." });
  });

  it("the guess is said first, before what the server says of the file, and only where it was one", () => {
    expect(withTheGuess({ columnsSaid: ["Mobile"] }, true)).toEqual({ columnsSaid: [NOT_UTF8, "Mobile"] });
    expect(withTheGuess({}, true)).toEqual({ columnsSaid: [NOT_UTF8] });
    expect(withTheGuess({ columnsSaid: ["Mobile"] }, false)).toEqual({ columnsSaid: ["Mobile"] });
  });
});
