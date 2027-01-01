import { afterEach, describe, expect, it, vi } from "vitest";

/** What each action answers, set by the test. */
const club = vi.hoisted(() => ({
  importMembers: (async () => ({})) as (csv: string) => Promise<unknown>,
  addField: (async () => ({})) as () => Promise<unknown>,
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/roster",
}));
vi.mock("@/components/scope-lock-focus", () => ({ focusScopeLockBanner: () => {} }));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} }));
vi.mock("@/app/actions/roster", () => {
  const done = async () => ({ ok: true });
  return {
    importCsvMembers: (csv: string) => club.importMembers(csv),
    addFieldToRoster: () => club.addField(),
    addMember: done,
    updateMember: done,
    setMemberStatus: done,
    deleteMember: done,
    addMembersToEvent: done,
    memberHandicapSuggestion: done,
    acceptClubHandicap: done,
  };
});

import type { MemberImportResult } from "@/app/actions/roster";
import type { CsvImportResult } from "@/app/actions/tournament";
import { ImportSummary, RosterClient } from "@/components/RosterClient";
import { ImportMembersButton } from "@/components/ImportMembers";
import { EntryListAnswer } from "@/components/EntryListAnswer";
import { heldIdWords, namesakeInFieldWords } from "@/lib/domain/entry-member";
import { act, pressable } from "./pressable";

/**
 * WHO WAS LEFT OUT IS SAID, IN THE RULED WORDS (Golf Product Lead, 24 Dec 2026, sections 4b and 4c), read off the real screens with
 * their real presses. Which lines are left out is `member-import-names-what-it-leaves.audit.test.ts`; here it is what she reads.
 */
type Screen = Awaited<ReturnType<typeof pressable>>;
let open: Screen | null = null;
const see = async (el: Parameters<typeof pressable>[0]) => (open = await pressable(el));
afterEach(() => {
  open?.close();
  open = null;
});

const answer = (over: Partial<MemberImportResult> = {}): MemberImportResult => ({
  imported: 0, updated: 0, skippedDuplicates: 0, skippedInvalid: 0, unknownColumns: [], nineReplaced: 0,
  leftOut: [], sameNameTwice: false, emailNotSaved: [], checkTheName: [], ...over,
});
const who = (...names: string[]) => names.map((name) => ({ name, lines: 1 }));
const summary = async (over: Partial<MemberImportResult>) => see(<ImportSummary result={answer(over)} onDismiss={() => {}} />);

const TELL_APART = "A handicap ID tells two people of one name apart: put it on each of them, in Members and in your file.";
const NEW_NUMBERS =
  "If your club gave out new member numbers, take that column out of the file and import it again. The handicaps are then updated and the old numbers stay.";
const NOTHING_TO_IMPORT = "Nothing to import — every row was already on the roster.";

describe("the member import's answer", () => {
  it("one line left out", async () => {
    const s = await summary({ updated: 4, leftOut: who("zz-Tom Hale") });
    expect(s.text()).toBe(
      "4 updated1 line was left out, because the app cannot tell which member it is: zz-Tom Hale. Nothing was changed or added for that name. Add or correct it by hand in Members.",
    );
  });

  it("several lines, one of the names on two of them, and how to tell the two apart", async () => {
    const s = await summary({ imported: 1, leftOut: [{ name: "zz-Ann Smith", lines: 1 }, { name: "zz-Tom Hale", lines: 2 }], sameNameTwice: true });
    expect(s.text()).toBe(
      `1 added3 lines were left out, because the app cannot tell which members they are: zz-Ann Smith, zz-Tom Hale (2 lines). Nothing was changed or added for these names. Add or correct them by hand in Members.${TELL_APART}`,
    );
  });

  it("an email not saved: one, and several, after the names left out", async () => {
    const one = await summary({ imported: 1, emailNotSaved: who("zz-Pat Hale") });
    expect(one.text()).toBe("1 addedThe email was not saved for 1 member, because another member has it: zz-Pat Hale.");
    one.close();
    const s = await summary({ imported: 2, emailNotSaved: who("zz-Pat Hale", "zz-Lee Moss"), leftOut: who("zz-Tom Hale"), sameNameTwice: true });
    const said = s.text();
    expect(said).toContain("The email was not saved for 2 members, because other members have them: zz-Pat Hale, zz-Lee Moss.");
    expect([said.indexOf("2 added"), said.indexOf("was left out"), said.indexOf(TELL_APART), said.indexOf("The email was not saved")]).toEqual(
      [said.indexOf("2 added"), said.indexOf("was left out"), said.indexOf(TELL_APART), said.indexOf("The email was not saved")].sort((a, b) => a - b),
    );
  });

  it("a member known by the name alone, and what was filled in on him: one, and several", async () => {
    const one = await summary({ updated: 1, checkTheName: [{ name: "zz-Tom Hale", filled: ["member number 205 added"] }] });
    expect(one.text()).toBe("1 updatedFound by name only: zz-Tom Hale (member number 205 added). If that is the wrong zz-Tom Hale, correct it in Members.");
    one.close();
    const s = await summary({
      updated: 5,
      checkTheName: [
        { name: "zz-Tom Hale", filled: ["member number 205 added"] },
        { name: "zz-Ann Moss", filled: ["handicap ID 9001 and phone added"] },
        { name: "zz-Lee Reed", filled: ["phone changed, was +1 555 0100"] },
      ],
    });
    expect(s.text()).toBe(
      "5 updated3 members were found by name only: zz-Tom Hale (member number 205 added), zz-Ann Moss (handicap ID 9001 and phone added), zz-Lee Reed (phone changed, was +1 555 0100). If one is the wrong person, correct it in Members.",
    );
  });

  it("nothing saved and lines left out: never that every row was already there. Control: a file with nothing in it still says so", async () => {
    const s = await summary({ leftOut: who("zz-Tom Hale") });
    expect(s.text()).not.toContain(NOTHING_TO_IMPORT);
    expect(s.text().startsWith("1 line was left out")).toBe(true);
    s.close();
    expect((await summary({})).text()).toBe(NOTHING_TO_IMPORT);
  });

  it("K4-A a handicap that could not be read is named with its line and the cell as written; one who had a handicap is said to keep it", async () => {
    const one = await summary({ imported: 2, unread: { count: 1, first: [{ line: 5, name: "zz-Cal", cell: "12..4" }] } });
    expect(one.text()).toBe('2 added1 handicap could not be read and was left blank: line 5, zz-Cal ("12..4"). Type it on Members.');
    one.close();
    const kept = await summary({ updated: 1, unread: { count: 1, first: [{ line: 2, name: "zz-Lee", cell: "Scr" }] }, unreadKept: true });
    expect(kept.text()).toBe(
      '1 updated1 handicap could not be read and was left blank: line 2, zz-Lee ("Scr"). Type it on Members.A member who already had a handicap keeps it.',
    );
  });

  it("K4-A six unread: five in sight and 'and 1 more', with no press", async () => {
    const first = ["A", "B", "C", "D", "E"].map((n, i) => ({ line: i + 2, name: `zz-${n}`, cell: `x${i}` }));
    const s = await summary({ imported: 6, unread: { count: 6, first } });
    expect(s.text()).toBe(
      '6 added6 handicaps could not be read and were left blank: line 2, zz-A ("x0"), line 3, zz-B ("x1"), line 4, zz-C ("x2"), line 5, zz-D ("x3"), line 6, zz-E ("x4") and 1 more. Type them on Members.',
    );
    expect(s.text()).not.toContain("Show all");
  });

  it("K4-A a line with more values than headings is named, a column with nothing in it is said, and neither is 'every row was already there'", async () => {
    const s = await summary({
      tooManyValues: { count: 1, first: [{ line: 2, name: "zz-Bea", cell: "" }] },
      columnsSaid: ["Mobile has nothing in it, so Phone was used."],
    });
    expect(s.text()).toBe(
      '1 line was left out because it has more values than headings: line 2 (zz-Bea). If a handicap is written with a comma, such as 12,4, put it in quotes ("12,4") or save the file with semicolons, then import that line again. If a line has a tick or a note to the right of the table, give that column a heading or clear it.Mobile has nothing in it, so Phone was used.',
    );
    expect(s.text()).not.toContain(NOTHING_TO_IMPORT);
  });

  it("a line that is only a name, and somebody of it in the field, is named with its line", async () => {
    const e = await see(<EntryListAnswer result={{ imported: 5, skippedDuplicates: 0, skippedInvalid: 0, inField: { count: 1, first: [{ line: 3, name: "zz Ann Hale", cell: "" }] } }} />);
    expect(e.text()).toContain("1 line was left out, because somebody of that name already has an entry and the line has no email, handicap ID or member number: line 3 (zz Ann Hale).");
  });

  it("a line left out because he is in the field with no email is named, with where the email goes", async () => {
    const e = await see(<EntryListAnswer result={{ imported: 5, skippedDuplicates: 0, skippedInvalid: 0, emailNotAdded: { count: 1, first: [{ line: 3, name: "zz-Tom Hale", cell: "" }], on: "handicap ID", inField: true, emailBox: true } }} />);
    expect(e.text()).toContain("zz-Tom Hale is already in the field (same handicap ID). The email was not added: add it in the Email box beside the name, on Entries.");
  });

  it("who was left out for what Members holds, and who went in beside somebody, is said after the import, each once", async () => {
    const [OUT, IN, TWICE] = ["zz left out sentence", "zz went in beside sentence", "zz twice on one number sentence"];
    const e = await see(<EntryListAnswer result={{ imported: 5, skippedDuplicates: 0, skippedInvalid: 0, leftOutSaid: [OUT], besideSaid: [IN], oneNumber: [TWICE] }} />);
    for (const words of [OUT, IN, TWICE]) expect(e.text().split(words), words).toHaveLength(2);
  });

  it("a column the app does not know is named on Entries as on Members", async () => {
    const e = await see(<EntryListAnswer result={{ imported: 5, skippedDuplicates: 0, skippedInvalid: 0, unknownColumns: ["Playing Hcp"] }} />);
    expect(e.text()).toContain("Ignored column: Playing Hcp. Rename to a recognised heading and upload again to bring it in.");
  });

  it("a total and a line with no name are named, on Members and on Entries, and a file of nothing else is not called up to date", async () => {
    const over = { totals: { count: 1, first: [{ line: 42, name: "", cell: "Total" }] }, noName: { count: 1, first: [{ line: 9, name: "", cell: "" }] } };
    const WORDS = '1 line was left out because it is a total and not a person: line 42 ("Total"). If it is a person, add them by hand.1 line was left out because it has no name: line 9.';
    const s = await summary(over);
    expect(s.text()).toBe(WORDS);
    s.close();
    const e = await see(<EntryListAnswer result={{ imported: 5, skippedDuplicates: 0, skippedInvalid: 0, ...over }} />);
    expect(e.text()).toContain(WORDS);
  });

  it("K4-A a cell from the file is drawn as text: markup in it is never an element", async () => {
    const s = await summary({ imported: 1, unread: { count: 1, first: [{ line: 2, name: "zz-<b>Cal</b>", cell: "<img src=x>" }] } });
    expect(s.text()).toContain('line 2, zz-<b>Cal</b> ("<img src=x>")');
  });

  it("23 names: ten in sight, then a press for all of them", async () => {
    const names = Array.from({ length: 23 }, (_, i) => `zz-Golfer ${String.fromCharCode(65 + i)}`);
    const s = await summary({ leftOut: who(...names) });
    expect(s.text()).toContain("23 lines were left out, because the app cannot tell which members they are: zz-Golfer A, ");
    expect(s.text()).toContain("zz-Golfer J");
    expect(s.text()).not.toContain("zz-Golfer K");
    // More than ten lines: the club may have renumbered.
    expect(s.text()).toContain(NEW_NUMBERS);
    s.press(s.button("Show all 23 names"));
    for (const n of names) expect(s.text()).toContain(n);
    expect(s.text()).not.toContain("Show all");
    expect(s.text()).toContain(`: ${names.join(", ")}. Nothing was changed or added for these names.`);
  });

  it("control: ten lines and ten names need no press, and say nothing about new numbers", async () => {
    const s = await summary({ leftOut: who(...Array.from({ length: 10 }, (_, i) => `zz-Golfer ${i}`)) });
    expect(s.text()).toContain("zz-Golfer 9");
    expect(s.text()).not.toMatch(/Show all|new member numbers/);
  });
});

const LOST = "We did not hear back, so it may have gone in. Import the file again: nobody is added twice.";
const aFile = { size: 20, arrayBuffer: async () => new TextEncoder().encode("name\nzz-Tom Hale").buffer };
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

describe("the answer is lost on the way back", () => {
  it("Members says it may have gone in", async () => {
    club.importMembers = async () => Promise.reject(new TypeError("Failed to fetch"));
    const s = await see(<RosterClient clubName="zz club" eventName="" history={null} fieldLocked={null} members={[]} fieldSize={0} unlinkedCount={0} />);
    await s.fire(s.find("the file box", (n) => n.nodeName === "INPUT" && n.props.type === "file"), "onChange", { target: { files: [aFile] } });
    await settle();
    expect(s.text()).toContain(LOST);
    expect(s.text()).not.toContain("nothing was added");
  });

  it("Import members, on Entries and at the draw, says the same", async () => {
    club.importMembers = async () => Promise.reject(new TypeError("Failed to fetch"));
    const s = await see(<ImportMembersButton />);
    // The file box is made on the press and never drawn: the stand-in document is given one that can be chosen from.
    const chosen: Array<() => void> = [];
    const box = { style: {}, files: [aFile], addEventListener: (_: string, on: () => void) => void chosen.push(on), click: () => {}, remove: () => {} };
    const doc = document as unknown as { createElement: (n: string) => unknown; body: unknown };
    const make = doc.createElement.bind(doc);
    doc.createElement = (n: string) => (n === "input" ? box : make(n));
    doc.body = { appendChild: () => {} };
    s.press(s.button(/Import members/));
    expect(chosen, "the press made no file box").toHaveLength(1);
    act(() => chosen[0]());
    await settle();
    expect(s.text()).toContain(LOST);
    expect(s.text()).not.toContain("nothing was added");
  });
});

describe("a file that was not saved as UTF-8", () => {
  /** "name", then zz Núñez as Windows writes it: ú is one byte, FA, and ñ is F1. */
  const windows = { size: 13, arrayBuffer: async () => Uint8Array.from([...Buffer.from("name\nzz N"), 0xfa, 0xf1, ...Buffer.from("ez")]).buffer };

  it("Members sends the server the letters she would read, and says it guessed them, above what the import says", async () => {
    let sent = "";
    club.importMembers = async (csv: unknown) => {
      sent = String(csv);
      return { imported: 1, updated: 0, skippedDuplicates: 0, skippedInvalid: 0, unknownColumns: [], nineReplaced: 0, leftOut: [], sameNameTwice: false, emailNotSaved: [], checkTheName: [], columnsSaid: ["zz-the server's own"] };
    };
    const s = await see(<RosterClient clubName="zz club" eventName="" history={null} fieldLocked={null} members={[]} fieldSize={0} unlinkedCount={0} />);
    await s.fire(s.find("the file box", (n) => n.nodeName === "INPUT" && n.props.type === "file"), "onChange", { target: { files: [windows] } });
    await settle();
    expect(sent).toBe("name\nzz Núñez");
    expect(s.text()).toContain('This file was not saved as UTF-8. Check the names with accents, such as "Núñez", and correct any that are wrong by hand.zz-the server');
  });
});

describe("the field added to Members", () => {
  const members = () => <RosterClient clubName="zz club" eventName="zz medal" history={null} fieldLocked={null} members={[]} fieldSize={2} unlinkedCount={2} />;
  const pressed = async (r: object) => {
    club.addField = async () => ({ ok: true, added: 0, linked: 0, notAdded: [], ...r });
    const s = await see(members());
    s.press(s.button(/Add 2 to the roster/));
    await settle();
    return s.text();
  };
  const ALREADY = "Everyone in the field was already on the roster";

  it("names one, and never says everyone was already there beside it", async () => {
    const said = await pressed({ notAdded: who("zz-Tom Hale") });
    expect(said).toContain("1 player was not added to Members, because the app cannot tell which member it is: zz-Tom Hale. Add or correct that member by hand.");
    expect(said).not.toContain(ALREADY);
  });

  it("names several, after how many were added", async () => {
    const said = await pressed({ added: 3, linked: 3, notAdded: who("zz-Tom Hale", "zz-Ann Moss") });
    expect(said).toContain("3 added to the roster from the field.");
    expect(said).toContain("2 players were not added to Members, because the app cannot tell which members they are: zz-Tom Hale, zz-Ann Moss. Add or correct those members by hand.");
  });

  it("control: with nobody left out it says what it always said", async () => {
    expect(await pressed({ linked: 2 })).toContain(ALREADY);
  });
});

describe("the entry list's answer", () => {
  const list = async (over: Partial<CsvImportResult>) => (await see(<EntryListAnswer result={{ imported: 5, skippedDuplicates: 0, skippedInvalid: 0, ...over }} />)).text();

  it("one entered without a link, and several", async () => {
    expect(await list({ notLinked: who("zz-Tom Hale") })).toContain(
      "1 player was entered without a link to Members, because the app cannot tell which member it is: zz-Tom Hale. Nothing was changed in Members.",
    );
    open?.close();
    expect(await list({ notLinked: who("zz-Tom Hale", "zz-Ann Moss") })).toContain(
      "2 players were entered without a link to Members, because the app cannot tell which members they are: zz-Tom Hale, zz-Ann Moss. Nothing was changed in Members.",
    );
  });

  it("a row nothing tells apart from another of its name is named; rows already in the field stay a count", async () => {
    const said = await list({ sameName: who("zz-Tom Hale"), skippedDuplicates: 2 });
    expect(said).toContain("Imported 5, skipped 2 duplicates.");
    expect(said).toContain(
      "1 row was left out, because nothing tells it apart from another row of that name: zz-Tom Hale. Give each of them a handicap ID in the file, then import it again.",
    );
  });

  it("a line left out on a number alone, and one with no mobile, are named after the import and not only counted", async () => {
    const said = await list({
      skippedDuplicates: 1,
      skippedInvalid: 1,
      sameNumber: { count: 1, first: [{ line: 3, name: "zz-Tom Hale", cell: "" }], on: "member number" },
      noMobile: { count: 1, first: [{ line: 2, name: "zz-Bea", cell: "" }], commas: { count: 1, first: [{ line: 2, name: "zz-Bea", read: "12", next: "4", sure: true }] } },
    });
    expect(said).toContain("1 line was left out, because another line or entry of that name has the same member number: line 3 (zz-Tom Hale). If it is a different person, put their own email on that line and import the file again.");
    expect(said).toContain('1 line was left out because this club asks for a mobile: line 2 (zz-Bea). The handicap may be written with a comma: 12 with "4" in the next cell. Add the mobile to the file, or add zz-Bea on Entries.');
  });

  it("a row on another player's email is named with its own reason, and is not one of the duplicates: one, and several", async () => {
    const one = await list({ emailTaken: who("zz-Sam Hale") });
    expect(one).toContain(
      "1 row was left out, because its email is already used by another player in the field: zz-Sam Hale. An email is one player's sign-in. Take the email off that row, or give it another, then import it again.",
    );
    expect(one).not.toContain("duplicate");
    open?.close();
    expect(await list({ emailTaken: who("zz-Sam Hale", "zz-Ann Moss", "zz-Lee Reed") })).toContain(
      "3 rows were left out, because their emails are already used by other players in the field: zz-Sam Hale, zz-Ann Moss, zz-Lee Reed. An email is one player's sign-in. Take the email off those rows, or give them another, then import it again.",
    );
  });

  it("K4-A what the file's cells and columns did: the unread handicaps sent to Entries, the lines with too many values, the column used", async () => {
    const said = await list({
      unread: { count: 2, first: [{ line: 5, name: "zz-Cal", cell: "12..4" }, { line: 6, name: "zz-Dan", cell: "Scr" }] },
      tooManyValues: { count: 2, first: [{ line: 2, name: "zz-Bea", cell: "" }, { line: 7, name: "zz-Eve", cell: "" }] },
      columnsSaid: ["Mobile has nothing in it, so Phone was used."],
    });
    expect(said).toContain('2 handicaps could not be read and were left blank: line 5, zz-Cal ("12..4"), line 6, zz-Dan ("Scr"). Type them on Entries.');
    expect(said).toContain(
      '2 lines were left out because they have more values than headings: line 2 (zz-Bea) and line 7 (zz-Eve). If a handicap is written with a comma, such as 12,4, put it in quotes ("12,4") or save the file with semicolons, then import those lines again. If a line has a tick or a note to the right of the table, give that column a heading or clear it.',
    );
    expect(said).toContain("Mobile has nothing in it, so Phone was used.");
    open?.close();
    // CONTROL: an answer with none of the three says none of them.
    const plain = await list({});
    expect(plain).toBe(" Imported 5.");
  });

  it("the file's tees: how many are on them, why the column moved nobody, and each player it did not move", async () => {
    expect(await list({ onFileTees: 3 })).toBe(" Imported 5. 3 are on the tees the file names.");
    open?.close();
    const said = await list({
      onFileTees: 1,
      teesLine: "The Tee column moves nobody here.",
      teesNotSet: [{ name: "zz-Tom Hale", why: "No tees called Purple." }, { name: "zz-Ann Moss", why: "Two courses have White." }],
    });
    expect(said).toContain("1 is on the tees the file names.");
    expect(said).toContain("The Tee column moves nobody here.");
    expect(said).toContain("zz-Tom Hale: No tees called Purple.");
    expect(said).toContain("zz-Ann Moss: Two courses have White.");
  });

  it("control: with neither, only the counts", async () => {
    expect(await list({})).toBe(" Imported 5.");
  });
});

describe("the way out of a name already in the field, which can be followed", () => {
  const TOM = "zz-Tom Hale";
  const LEAD = "zz-Tom Hale is already in the field under that name. If this is a different zz-Tom Hale, ";
  const FIRST_THE_OTHER = `${LEAD}first put a handicap ID on the one already entered, in Members. Then add this one with a handicap ID.`;

  const BY_EMAIL = "add their email, then add them again.";
  const OUT_AND_BACK = "withdraw the one already entered, add this one with a handicap ID, then press Put back beside the first.";
  const BOTH_AGAIN = "remove the one already entered and add both, each with a handicap ID.";
  const BOTH_WITH_THEIR_OWN = "remove the one already entered and add both, each with their own handicap ID.";
  const ANOTHER_NAME = "make this one's name different, such as with a middle initial, then add them again.";

  /** What is known of the one entered, and how things stand: under way (Withdraw, not Remove), a guest being added, a place he would lose. */
  const says = (known: Partial<Parameters<typeof namesakeInFieldWords>[2]>, now: Partial<Parameters<typeof namesakeInFieldWords>[3]> = {}) =>
    namesakeInFieldWords(TOM, TOM, { ghin: "", ownGhin: "", memberNumber: "", email: "", inMembers: false, ...known }, { guest: false, ghin: "", underWay: false, keepsPlace: true, ...now });

  it("the one entered has a handicap ID: give this one another, whether or not he is in Members", () => {
    expect(says({ ghin: "7001", inMembers: true })).toBe(`${LEAD}add a handicap ID, then add them again.`);
    expect(says({ ghin: "7001", memberNumber: "101", inMembers: true })).toBe(`${LEAD}add a handicap ID, then add them again.`);
    expect(says({ ghin: "7001" })).toBe(`${LEAD}add a handicap ID, then add them again.`);
  });

  it("the handicap ID typed is the one entered's: said, where it is on his entry; where only Members gives it to his name, an email is the way", () => {
    expect(says({ ghin: "7001", ownGhin: "7001", inMembers: true }, { ghin: " 07001 " })).toBe(`${TOM} is already in the field with handicap ID 07001.`);
    const MEMBERS_GIVES = `${TOM} is already in the field under that name, and Members gives handicap ID 7001 to that name. If this is a different ${TOM}, `;
    const his = { ghin: "7001", inMembers: true };
    expect(says(his, { ghin: "7001" })).toBe(`${MEMBERS_GIVES}${BY_EMAIL} With no email, ${BOTH_WITH_THEIR_OWN}`);
    // "Their own": the one Members gives the first would be refused again, out or in.
    expect(says(his, { ghin: "7001", underWay: true })).toBe(`${MEMBERS_GIVES}${BY_EMAIL} With no email, withdraw the one already entered, add this one with their own handicap ID, then press Put back beside the first.`);
    expect(says(his, { ghin: "7001", underWay: true, keepsPlace: false })).toBe(`${MEMBERS_GIVES}${BY_EMAIL} With no email, ${ANOTHER_NAME}`);
    expect(says(his, { ghin: "7001", guest: true })).toBe(`${MEMBERS_GIVES}${BOTH_WITH_THEIR_OWN}`);
  });

  it("he has none and is filed under nobody in Members: never sent there, where no handicap ID would reach his entry", () => {
    expect(says({})).toBe(`${LEAD}${BY_EMAIL} With no email, ${BOTH_AGAIN}`);
  });

  it("under way there is no Remove: he is withdrawn, this one is added, and he is put back with all he had", () => {
    expect(says({}, { underWay: true })).toBe(`${LEAD}${BY_EMAIL} With no email, ${OUT_AND_BACK}`);
  });

  it("where he would lose his place by it, or he is entered with an email and his name is held even when he is out: a different name, before launch and after", () => {
    for (const underWay of [true, false]) {
      expect(says({}, { underWay, keepsPlace: false })).toBe(`${LEAD}${BY_EMAIL} With no email, ${ANOTHER_NAME}`);
      expect(says({ email: "zz-tom@example.invalid" }, { underWay })).toBe(`${LEAD}${BY_EMAIL} With no email, ${ANOTHER_NAME}`);
    }
  });

  it("a guest is shown no Email box, so no sentence for one says email", () => {
    const guest = true;
    expect(says({}, { guest, underWay: true })).toBe(`${LEAD}${OUT_AND_BACK}`);
    expect(says({}, { guest })).toBe(`${LEAD}${BOTH_AGAIN}`);
    expect(says({}, { guest, underWay: true, keepsPlace: false })).toBe(`${LEAD}${ANOTHER_NAME}`);
    expect(says({ email: "zz-tom@example.invalid" }, { guest, underWay: true })).toBe(`${LEAD}${ANOTHER_NAME}`);
    for (const known of [{ ghin: "7001" }, { inMembers: true }]) expect(says(known, { guest, underWay: true })).not.toMatch(/email/i);
  });

  it("he has none: give him one first, in Members. The same where he has only a member number, which Add has no box for", () => {
    expect(says({ inMembers: true })).toBe(FIRST_THE_OTHER);
    expect(says({ inMembers: true }, { underWay: true })).toBe(FIRST_THE_OTHER);
    // A handicap ID on this one alone would be compared with nothing, and the same refusal would come back.
    expect(says({ memberNumber: "101", inMembers: true })).toBe(FIRST_THE_OTHER);
  });

  it("a handicap ID the other member of the name holds", () => {
    expect(heldIdWords("7002", TOM, TOM)).toBe(
      "7002 is the handicap ID of the other zz-Tom Hale on your members list, so it was not saved. If this entry is the other zz-Tom Hale, remove it and add the right one with that handicap ID.",
    );
  });
});
