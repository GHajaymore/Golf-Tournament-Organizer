import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NAMES_IN_SIGHT, importNotes, importNoteWords, type ImportNoteWhy } from "@/lib/domain/import-notes";
import type { ImportQuestion } from "@/lib/domain/import-answers";

/**
 * WHAT A SECRETARY READS AFTER "IMPORT", on both screens that have it (QA's ruling, 20 Dec 2026): one sentence for each
 * reason, with the names; nothing for an ordinary file; and "nothing was added" only where that is known.
 */
const press = vi.hoisted(() => vi.fn());
vi.mock("@/app/actions/roster", () => ({ importCsvMembers: press }));
const { ImportSummary } = await import("@/components/RosterClient");
const { ImportQuestions } = await import("@/components/ImportQuestions");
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
    expect(noted(["email-added", ["zz-A"]], ["same-name", ["zz-B"]], ["changed-meanwhile", ["zz-C"]]).map((n) => n.why)).toEqual([
      "changed-meanwhile", "same-name", "email-added",
    ]);
  });

  it("a name found twice is said once; where each was added or left out, with how many", () => {
    expect(noted(["changed-meanwhile", ["zz-Tom", "zz-Tom"]])).toEqual([{ why: "changed-meanwhile", who: ["zz-Tom"] }]);
    expect(noted(["same-name", ["zz-Tom", "zz-Tom"]])).toEqual([{ why: "same-name", who: ["zz-Tom (2)"] }]);
  });

  // Since the import asks (design of 22 Dec 2026), two people nothing tells apart are a QUESTION, drawn inside the answer;
  // until the one-row question (piece 6) it names each row and gives the design's words 11 as the way out.
  it("the way out of two people nothing tells apart is said whole", () => {
    const asked = (row: number, name: string, number: string, theirs: string): ImportQuestion => ({
      row, name, asked: `1${"0".repeat(32)}`, why: "not-told-apart", inList: false, couldBe: ["new"],
      says: { memberNumber: number, ghin: "", email: "", handicap: "8.2" },
      members: [{ id: "m1", name, active: true, memberNumber: theirs, ghin: "", email: "", handicap: "8.0" }],
    });
    const questions = [asked(2, "zz-Tom Hale", "205", "101"), asked(3, "zz-Rob Hale", "", "")];
    const html = renderToStaticMarkup(
      <ImportSummary result={{ ...none, questions }} onDismiss={() => {}} onLeave={() => {}}>
        <ImportQuestions questions={questions} pending={false} onAnswer={() => {}} />
      </ImportSummary>,
    );
    expect(html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).toBe(
      "2 rows need an answer. Nothing has been changed for them. Not changed yet, because the file does not say who these are: " +
        "zz-Tom Hale, 205 (row 2; you have 101); zz-Rob Hale (row 3). Change the number, handicap ID or email in Members, " +
        "or add the new person there. Then import the same file again. Leave them as they are",
    );
  });

  it("an answer that could not be saved says so, and why, whole", () => {
    expect(read({ notes: noted(["changed-meanwhile", ["zz-Tom Hale"]]) })).toBe(
      "Nothing was added or updated. 1 name was changed while you were answering, so nothing was " +
        "saved for it: zz-Tom Hale. Here is the question again.",
    );
  });

  it("a big move is said with both figures, and its limit", () => {
    expect(read({ updated: 1, notes: noted(["big-move", ["zz-Tom Hale, 21.4 to 8.2"]]) })).toBe(
      "1 updated Handicap moved by more than 5.0 for 1 member: zz-Tom Hale, 21.4 to 8.2. Check it is the same person.",
    );
  });

  it("a new number is said with both, and the way out of a number and an ID that are both new is said whole", () => {
    expect(read({ updated: 1, notes: noted(["number-changed", ["zz-Tom Hale, 101 to 205"]]) })).toBe(
      "1 updated Member number changed for 1 member: zz-Tom Hale, 101 to 205. Check it is the same person.",
    );
    expect(read({ updated: 2, notes: noted(["id-changed", ["zz-Tom Hale, 7001 to 7002", "zz-Ben Cole, 7003 to 7004"]]) })).toBe(
      "2 updated Handicap ID changed for 2 members: zz-Tom Hale, 7001 to 7002; zz-Ben Cole, 7003 to 7004. Check each is the same person.",
    );
    // A number and an ID both new, and a namesake under another number, are questions since 22 Dec (above). A FIRST
    // number filled in from a row known by its name alone is said, with who else has it (QA's S4).
    expect(read({ updated: 1, notes: noted(["number-added", ["zz-Tom Hale, 102 (zz-Tom Hale has 102 too)"]]) })).toBe(
      "1 updated Member number added to 1 member: zz-Tom Hale, 102 (zz-Tom Hale has 102 too). Check it is the same person.",
    );
    expect(read({ imported: 1, notes: noted(["same-name", ["zz-Tom Hale, 205 (you also have zz-Tom Hale, 101)"]]) })).toBe(
      "1 added 1 member added beside others of the same name: zz-Tom Hale, 205 (you also have zz-Tom Hale, 101). " +
        "Check it is not the same person.",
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
      "changed-meanwhile", "two-rows-one-member", "answer-together", "waits", "inactive", "left-out", "number-changed", "id-changed",
      "number-added", "id-added", "big-move", "same-name", "beside-guest", "no-email", "email-not-saved", "renamed", "email-changed",
      "still-inactive", "later-line", "repeated", "email-added",
    ];
    // "shared-id" (QA's S5) has no words round it: each of its names is a whole sentence of its own.
    expect(importNoteWords(noted(["shared-id", ["The handicap ID 0000 is on 3 people, so it was not used"]])[0], true)).toMatchObject({
      before: "", after: "", names: "The handicap ID 0000 is on 3 people, so it was not used.",
    });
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
