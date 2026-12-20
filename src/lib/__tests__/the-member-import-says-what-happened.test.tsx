import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NAMES_IN_SIGHT, importNotes, importNoteWords, type ImportNoteWhy } from "@/lib/domain/import-notes";

/**
 * WHAT A SECRETARY READS AFTER "IMPORT", on both screens that have it (QA's ruling, 20 Dec 2026): one sentence for each
 * reason, with the names; nothing for an ordinary file; and "nothing was added" only where that is known.
 */
const press = vi.hoisted(() => vi.fn());
vi.mock("@/app/actions/roster", () => ({ importCsvMembers: press }));
const { ImportSummary } = await import("@/components/RosterClient");
const { importMembers } = await import("@/components/import-press");

const noted = (...of: [ImportNoteWhy, string[]][]) => importNotes(new Map(of));
const none = { imported: 0, updated: 0, skippedDuplicates: 0, skippedInvalid: 0, unknownColumns: [], nineReplaced: 0 };
const read = (over: object) =>
  renderToStaticMarkup(<ImportSummary result={{ ...none, ...over }} onDismiss={() => {}} />).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const names = (n: number) => Array.from({ length: n }, (_, i) => `zz-N${i + 1} Frost`);

describe("the notes", () => {
  it("nobody to look at is no note", () => {
    expect(noted()).toEqual([]);
    expect(noted(["renamed", []])).toEqual([]);
    expect(read({ updated: 200, notes: [] })).toBe("200 updated");
  });

  it("what she must act on comes first, whatever order it was found in", () => {
    expect(noted(["email-added", ["zz-A"]], ["same-name", ["zz-B"]], ["not-told-apart", ["zz-C"]]).map((n) => n.why)).toEqual([
      "not-told-apart", "same-name", "email-added",
    ]);
  });

  it("a name found twice is said once; where each was added or left out, with how many", () => {
    expect(noted(["not-told-apart", ["zz-Tom", "zz-Tom"]])).toEqual([{ why: "not-told-apart", who: ["zz-Tom"] }]);
    expect(noted(["same-name", ["zz-Tom", "zz-Tom"]])).toEqual([{ why: "same-name", who: ["zz-Tom (2)"] }]);
  });

  it("the way out of two people nothing tells apart is said whole", () => {
    expect(read({ notes: noted(["not-told-apart", ["zz-Tom Hale", "zz-Rob Hale"]]) })).toBe(
      "Nothing was added or updated. Nothing was changed for 2 names, because nothing tells the people of each name apart: " +
        "zz-Tom Hale; zz-Rob Hale. Put the email or member number on the member in Members, and in your file, then import again.",
    );
  });

  it("a big move is said with both figures, and its limit", () => {
    expect(read({ updated: 1, notes: noted(["big-move", ["zz-Tom Hale: 21.4 to 8.2"]]) })).toBe(
      "1 updated 1 handicap moved by more than 5.0: zz-Tom Hale: 21.4 to 8.2. Check this is the same person.",
    );
  });

  it("a new number is said with both, and the way out of a number and an ID that are both new is said whole", () => {
    expect(read({ updated: 1, notes: noted(["number-changed", ["zz-Tom Hale, 101 to 205"]]) })).toBe(
      "1 updated Member number changed for 1 member: zz-Tom Hale, 101 to 205. Check it is the same person.",
    );
    expect(read({ updated: 2, notes: noted(["id-changed", ["zz-Tom Hale, 7001 to 7002", "zz-Ben Cole, 7003 to 7004"]]) })).toBe(
      "2 updated Handicap ID changed for 2 members: zz-Tom Hale, 7001 to 7002; zz-Ben Cole, 7003 to 7004. Check each is the same person.",
    );
    expect(read({ notes: noted(["number-and-id", ["zz-Tom Hale"]]) })).toBe(
      "Nothing was added or updated. Nothing was changed for 1 member, because the member number and the handicap ID are both different: " +
        "zz-Tom Hale. If it is the same person, correct them on the member in Members, then import again.",
    );
    expect(read({ imported: 1, notes: noted(["other-number", ["zz-Tom Hale, 205 beside 101"]]) })).toBe(
      "1 added 1 member added beside a member of the same name with another number or handicap ID: zz-Tom Hale, 205 beside 101. " +
        "If that is one person, delete the new one in Members and put the new number on the other.",
    );
  });

  it("emails added are a count, and every name is behind one press", () => {
    const [note] = noted(["email-added", names(183)]);
    expect(importNoteWords(note, false)).toEqual({ before: "Email added to 183 members.", names: "", after: "", more: 183 });
    expect(importNoteWords(note, true)).toMatchObject({ names: `${names(183).join("; ")}.`, more: 0 });
    expect(read({ updated: 183, notes: [note] })).toBe("183 updated Email added to 183 members. Show all 183 names");
    expect(read({ updated: 1, notes: noted(["email-added", ["zz-Tom Hale"]]) })).toBe("1 updated Email added to 1 member. Show the name");
  });

  it("a long list shows ten names and says how many there are; ten need no press", () => {
    const long = read({ notes: noted(["inactive", names(NAMES_IN_SIGHT + 1)]) });
    expect(long).toContain("zz-N10 Frost. Make them active in Members, then import again. Show all 11 names");
    expect(long).not.toContain("zz-N11 Frost");
    expect(read({ notes: noted(["inactive", names(NAMES_IN_SIGHT)]) })).not.toContain("Show");
  });

  it("every sentence is one a person can read: no reason is without words, and nobody is a someone", () => {
    const all: ImportNoteWhy[] = [
      "not-told-apart", "number-and-id", "inactive", "left-out", "number-changed", "id-changed", "big-move", "other-number",
      "same-name", "beside-guest", "no-email", "email-not-saved", "renamed", "email-changed", "still-inactive", "later-line", "repeated", "email-added",
    ];
    for (const why of all) {
      for (const n of [1, 2]) {
        const { before, after } = importNoteWords(noted([why, names(n)])[0], true);
        expect(before, why).toMatch(/^[A-Z0-9].*[:.]$/);
        expect(after, why).toMatch(/^$|^[A-Z].*\.$/);
        expect(`${before} ${after}`, why).not.toMatch(/\bsomeone\b|undefined/i);
      }
    }
  });
});

describe("a press of Import that fails", () => {
  beforeEach(() => {
    vi.stubGlobal("navigator", { onLine: true });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const club = (answer: { signedIn: boolean; reaches: boolean } | "down") =>
    vi.stubGlobal("fetch", async () => {
      if (answer === "down") throw new TypeError("Failed to fetch");
      return Response.json(answer);
    });
  const lost = () => press.mockRejectedValueOnce(new TypeError("Failed to fetch"));

  it("the answer is handed over as it came", async () => {
    press.mockResolvedValueOnce({ ...none, imported: 3 });
    expect(await importMembers("name\nzz-Tom")).toEqual({ result: { ...none, imported: 3 } });
    expect(press).toHaveBeenLastCalledWith("name\nzz-Tom");
  });

  it("an answer lost on the way back may have gone in: never that nothing was added", async () => {
    for (const answer of [{ signedIn: true, reaches: true }, "down"] as const) {
      club(answer);
      lost();
      expect(await importMembers("x")).toEqual({ error: "We did not hear back. It may have gone in. Press Import again: nobody is added twice." });
    }
  });

  it("a fault nobody can name does not say either", async () => {
    club({ signedIn: true, reaches: true });
    press.mockRejectedValueOnce(Object.assign(new Error("An error occurred in the Server Components render."), { digest: "1234567890" }));
    expect(await importMembers("x")).toEqual({ error: "Something went wrong, and it may not have gone in. Press Import again: nobody is added twice." });
  });

  it("no signal when it was pressed: nothing was added, and that is known", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    lost();
    expect(await importMembers("x")).toEqual({ error: "Nothing was added, because there is no signal. Press it again when the signal is back." });
  });
});
