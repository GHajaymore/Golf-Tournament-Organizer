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
const aFile = { size: 20, text: async () => "name\nzz-Tom Hale" };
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

  it("control: with neither, only the counts", async () => {
    expect(await list({})).toBe(" Imported 5.");
  });
});

describe("the way out of a name already in the field, which can be followed", () => {
  const TOM = "zz-Tom Hale";
  const LEAD = "zz-Tom Hale is already in the field under that name. If this is a different zz-Tom Hale, ";
  const FIRST_THE_OTHER = `${LEAD}first put a handicap ID on the one already entered, in Members. Then add this one with a handicap ID.`;

  /** What is known of the one entered; and whether the tournament is under way, where taking him out is a withdrawal. */
  const says = (known: Partial<Parameters<typeof namesakeInFieldWords>[2]>, underWay = false) =>
    namesakeInFieldWords(TOM, TOM, { ghin: "", memberNumber: "", email: "", inMembers: false, ...known }, underWay);

  it("the one entered has a handicap ID: give this one another, whether or not he is in Members", () => {
    expect(says({ ghin: "7001", inMembers: true })).toBe(`${LEAD}add a handicap ID and press Add again.`);
    expect(says({ ghin: "7001", memberNumber: "101", inMembers: true })).toBe(`${LEAD}add a handicap ID and press Add again.`);
    expect(says({ ghin: "7001" })).toBe(`${LEAD}add a handicap ID and press Add again.`);
  });

  it("he has none and is filed under nobody in Members: never sent there, where no handicap ID would reach his entry", () => {
    expect(says({})).toBe(`${LEAD}add their email and press Add again. With no email, remove the one already entered and add both, each with a handicap ID.`);
  });

  it("under way there is no Remove: he is withdrawn", () => {
    expect(says({}, true)).toBe(`${LEAD}add their email and press Add again. With no email, withdraw the one already entered and add both, each with a handicap ID.`);
  });

  it("under way and entered with an email, a withdrawn entry still holds the name: the second way out is not offered. Not under way it is", () => {
    const withEmail = { email: "zz-tom@example.invalid" };
    expect(says(withEmail, true)).toBe(`${LEAD}add their email and press Add again.`);
    expect(says(withEmail)).toMatch(/With no email, remove the one already entered/);
  });

  it("he has none: give him one first, in Members. The same where he has only a member number, which Add has no box for", () => {
    expect(says({ inMembers: true })).toBe(FIRST_THE_OTHER);
    expect(says({ inMembers: true }, true)).toBe(FIRST_THE_OTHER);
    // A handicap ID on this one alone would be compared with nothing, and the same refusal would come back.
    expect(says({ memberNumber: "101", inMembers: true })).toBe(FIRST_THE_OTHER);
  });

  it("a handicap ID the other member of the name holds", () => {
    expect(heldIdWords("7002", TOM, TOM)).toBe(
      "7002 is the handicap ID of the other zz-Tom Hale on your members list, so it was not saved. If this entry is the other zz-Tom Hale, remove it and add the right one with that handicap ID.",
    );
  });
});
