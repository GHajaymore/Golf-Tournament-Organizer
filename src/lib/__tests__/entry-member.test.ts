import { describe, it, expect } from "vitest";
import {
  whoIsEntering as whoIsEnteringOf,
  sameEntrant,
  personKey,
  idKey,
  numberKey,
  leavesTheNameFree,
  keepsHisPlace,
  namesakeInFieldWords,
  heldIdWords,
  type EntrantSays,
  type MemberHeld,
} from "../domain/entry-member";

/**
 * WHO AN ENTRANT IS ON THE MEMBERS LIST, AND WHETHER TWO ENTRIES OF ONE NAME ARE ONE PERSON (the Entries doors,
 * 22 Dec 2026). Each expectation is worked from the ruling in words (a club with a father and a son of one name, a
 * family on one address, a typed handicap far from the one held), not from the function's table, so a change that
 * quietly re-orders the table goes red here. The doors themselves are `entries-doors-*.audit.test.ts`.
 */

const says = (over: Partial<EntrantSays> = {}): EntrantSays => ({ name: "Zz Tom Hale", email: "", ghin: "", memberNumber: "", handicap: null, ...over });
const held = (id: string, over: Partial<MemberHeld> = {}): MemberHeld => ({ id, name: "Zz Tom Hale", email: "", ghin: "", memberNumber: "", handicap: null, ...over });

/**
 * ASKED WITH THE MEMBERS BOTH WAYS ROUND, EVERY TIME: the doors read them with no order asked, so the database hands them over in any,
 * and one order's right answer proves nothing of the other's.
 */
const whoIsEntering = (...[who, members, ...rest]: Parameters<typeof whoIsEnteringOf>): ReturnType<typeof whoIsEnteringOf> => {
  const answer = whoIsEnteringOf(who, members, ...rest);
  expect(whoIsEnteringOf(who, [...members].reverse(), ...rest), "the order the members came in changed the answer").toEqual(answer);
  return answer;
};

describe("the keys two entries are compared by", () => {
  it("a name: capitals, accents and spaces aside", () => {
    expect(personKey("José  Núñez")).toBe("jose nunez");
    expect(personKey(" TOM hale ")).toBe("tom hale");
  });

  it("a name written the surname first is the same name, what follows it stays last, and more commas than that are left as typed", () => {
    for (const one of ["Hale, Ann", "HALE,ANN", " hale ,  ann ", "Ann Hale", "Ann Hale,"]) expect(personKey(one), one).toBe("ann hale");
    expect(personKey("de la Cruz, José")).toBe("jose de la cruz");
    for (const jr of ["Hale, Ann, Jr.", "Hale, Jr, Ann", "Hale, Ann Jr", "Hale Jr., Ann", "Ann Hale, Jr", "Ann Hale Jr."]) expect(personKey(jr), jr).toBe("ann hale jr");
    // One part and what follows it: never "jr smith", never "ltd zz golf".
    expect(["Smith, Jr", "Smith, III", "zz Golf, Ltd.", "zz Golf, Inc"].map(personKey)).toEqual(["smith jr", "smith iii", "zz golf ltd", "zz golf inc"]);
    // Co is a first name.
    expect(personKey("Nguyen, Co")).toBe("co nguyen");
    expect(personKey("Hale, Ann, Bea")).toBe("hale, ann, bea");
    // CONTROL: a father and his son are two names, and a surname that begins as one of these words does is a surname.
    expect(personKey("Hale, Ann Jr")).not.toBe(personKey("Hale, Ann"));
    expect(["Ann Jr", "Jr", "Coe, Ann", "Ann Co"].map(personKey)).toEqual(["ann jr", "jr", "ann coe", "ann co"]);
  });

  it("the marks round a nickname are no part of the name: the club holds him with them or without", () => {
    expect(personKey('Tom "Tank" Hale')).toBe("tom tank hale");
    expect(personKey('Tom "Tank" Hale')).toBe(personKey("Tom Tank Hale"));
    expect(personKey("Tom O'Hale")).not.toBe(personKey("Tom OHale"));
  });

  it("the mark in O'Brien is one mark however it is typed, and a curly nickname is a straight one; with no mark it is another name", () => {
    for (const mark of ["'", "\u2019", "\u2018", "\u02BC", "`", "\u00B4"]) expect(personKey(`Zz Pat O${mark}Brien`), mark).toBe("zz pat o'brien");
    expect(personKey("Zz Rob \u201CBob\u201D Hale")).toBe(personKey('Zz Rob "Bob" Hale'));
    expect(personKey("Zz Al O'Hale")).not.toBe(personKey("Zz Al OHale"));
  });

  it("a handicap ID: spaces, dots and front zeros aside; a cell that says nothing, or a spreadsheet figure, is blank", () => {
    expect(idKey("007 002")).toBe(idKey("7002"));
    expect(idKey("N/A")).toBe("");
    expect(idKey("none")).toBe("");
    expect(idKey("1.23E+11")).toBe("");
  });

  it("a member number: front zeros aside, never otherwise rewritten; all zeros is blank", () => {
    expect(numberKey("00042")).toBe("42");
    expect(numberKey("000")).toBe("");
    expect(numberKey("A-12")).not.toBe(numberKey("A12"));
  });
});

describe("two entries of one name (Add player, the entry list, an import's earlier lines)", () => {
  it("are one person while nothing tells them apart", () => {
    expect(sameEntrant({ name: "Zz Tom Hale", ghin: "", memberNumber: "" }, { name: "zz tom  HALE", ghin: "7001", memberNumber: "" })).toBe(true);
    expect(sameEntrant({ name: "Zz Tom Hale", ghin: "", memberNumber: "0042" }, { name: "Zz Tom Hale", ghin: "", memberNumber: "42" })).toBe(true);
  });

  it("are two people when a handicap ID or a member number differs (a father and a son)", () => {
    expect(sameEntrant({ name: "Zz Tom Hale", ghin: "7001", memberNumber: "" }, { name: "Zz Tom Hale", ghin: "7002", memberNumber: "" })).toBe(false);
    expect(sameEntrant({ name: "Zz Tom Hale", ghin: "", memberNumber: "41" }, { name: "Zz Tom Hale", ghin: "", memberNumber: "42" })).toBe(false);
  });

  it("are never one person by an ID alone when the names differ", () => {
    expect(sameEntrant({ name: "Zz Tom Hale", ghin: "7001", memberNumber: "" }, { name: "Zz Tim Hale", ghin: "7001", memberNumber: "" })).toBe(false);
  });
});

describe("a staff door: who this entrant is on the members list", () => {
  it("the one member of the name, by an email that agrees", () => {
    expect(whoIsEntering(says({ email: "zz-tom@example.invalid" }), [held("m1", { email: "zz-tom@example.invalid" })], "staff")).toEqual({ is: "member", id: "m1" });
  });

  it("the one member of the name, by the handicap ID alone", () => {
    expect(whoIsEntering(says({ ghin: "7001" }), [held("m1", { ghin: "7001" })], "staff")).toEqual({ is: "member", id: "m1" });
  });

  it("of two members of the name, the one whose handicap ID agrees — never the first the list gives", () => {
    const club = [held("father", { ghin: "7001" }), held("son", { ghin: "7002" })];
    expect(whoIsEntering(says({ ghin: "7002" }), club, "staff")).toEqual({ is: "member", id: "son" });
    expect(whoIsEntering(says({ ghin: "7001" }), club, "staff")).toEqual({ is: "member", id: "father" });
  });

  it("of two members of the name and nothing typed to choose between them: unsure, so neither is written", () => {
    expect(whoIsEntering(says(), [held("father"), held("son")], "staff")).toEqual({ is: "unsure" });
  });

  it("the son, typed with his own ID against a club holding only his father: not the father", () => {
    const who = whoIsEntering(says({ ghin: "7002" }), [held("father", { ghin: "7001" })], "staff");
    expect(who).not.toEqual({ is: "member", id: "father" });
  });

  it("an agreeing email and number with a differing ID holds only while the typed index is near the one held", () => {
    const club = [held("m1", { email: "zz-tom@example.invalid", memberNumber: "42", ghin: "7001", handicap: 10 })];
    const typed = { email: "zz-tom@example.invalid", memberNumber: "42", ghin: "7009" };
    expect(whoIsEntering(says({ ...typed, handicap: 12 }), club, "staff")).toEqual({ is: "member", id: "m1" });
    expect(whoIsEntering(says({ ...typed, handicap: 16.1 }), club, "staff")).toEqual({ is: "unsure" });
  });

  it("a member number alone does not settle a line whose index is nearer the other member of the name", () => {
    const club = [held("father", { memberNumber: "42", handicap: 10 }), held("son", { handicap: 19 })];
    expect(whoIsEntering(says({ memberNumber: "42", handicap: 20 }), club, "staff")).toEqual({ is: "unsure" });
  });

  it("a father and a son on one number: the email settles the father's line, and the other line is nobody's", () => {
    const club = [held("father", { email: "zz-dad@example.invalid", memberNumber: "101", handicap: 12.4 }), held("son", { memberNumber: "101", handicap: 20.1 })];
    expect(whoIsEntering(says({ email: "zz-dad@example.invalid", memberNumber: "101", handicap: 12.4 }), club, "staff")).toEqual({ is: "member", id: "father" });
    expect(whoIsEntering(says({ memberNumber: "101", handicap: 20.1 }), club, "staff")).toEqual({ is: "unsure" });
  });

  it("a member already filed by this press is never chosen twice", () => {
    expect(whoIsEntering(says({ ghin: "7001" }), [held("m1", { ghin: "7001" })], "staff", new Set(["m1"]))).toEqual({ is: "unsure" });
  });

  it("somebody new on a family's address is made without it; the same first name on it is left unsure", () => {
    // The first name is the name's first word (`firstName`, format.ts), so these names do not lead with the "Zz" mark:
    // led by it, every name here would share the first name "zz" and the first row could never be "new". Nothing here is
    // written to a database, so nothing needs the mark to be found and cleared.
    const club = [held("ann", { name: "Ann Hale", email: "zz-hales@example.invalid" })];
    expect(whoIsEntering(says({ name: "Ben Hale", email: "zz-hales@example.invalid" }), club, "staff")).toEqual({ is: "new", email: "" });
    expect(whoIsEntering(says({ name: "Ann Smith", email: "zz-hales@example.invalid" }), club, "staff")).toEqual({ is: "unsure" });
    expect(whoIsEntering(says({ name: "ANN  Smith", email: "ZZ-HALES@example.invalid" }), club, "staff")).toEqual({ is: "unsure" });
    expect(whoIsEntering(says({ name: "Ben Hale", email: "zz-ben@example.invalid" }), club, "staff")).toEqual({ is: "new", email: "zz-ben@example.invalid" });
  });
});

describe("the public door (the entry link): by the proved address only, never by the name", () => {
  const club = [held("m1", { email: "zz-tom@example.invalid" })];

  it("links the member who holds the address under the same name", () => {
    expect(whoIsEntering(says({ name: "zz tom hale", email: "ZZ-TOM@example.invalid" }), club, "public")).toEqual({ is: "member", id: "m1" });
  });

  it("never links somebody of another name who holds the address", () => {
    expect(whoIsEntering(says({ name: "Zz Tim Hale", email: "zz-tom@example.invalid" }), club, "public")).toEqual({ is: "unsure" });
  });

  it("makes a member of an address nobody holds, even where the name is a member's", () => {
    expect(whoIsEntering(says({ email: "zz-other@example.invalid" }), club, "public")).toEqual({ is: "new", email: "zz-other@example.invalid" });
  });

  it("finds nobody without an address", () => {
    expect(whoIsEntering(says(), club, "public")).toEqual({ is: "unsure" });
  });
});

describe("a withdrawn entry nothing is known of does not hold the name (Golf, 24 Dec, eleventh sheet, 3)", () => {
  const tom = { name: "Zz Tom Hale", ghin: "7001", memberNumber: "" };
  const gone = { status: "withdrawn", email: "", ghin: "", inMembers: false };

  it("withdrawn, filed under nobody, no handicap ID and no email: somebody with a handicap ID goes in beside it", () => {
    expect(leavesTheNameFree(tom, gone)).toBe(true);
  });

  it("controls: not for somebody with no handicap ID, and not where the entry is in the field, or an ID, an email or a member says who it is", () => {
    expect(leavesTheNameFree({ ...tom, ghin: "" }, gone)).toBe(false);
    expect(leavesTheNameFree({ ...tom, ghin: "N/A" }, gone)).toBe(false);
    for (const known of [{ status: "confirmed" }, { status: "waitlisted" }, { status: "disqualified" }, { ghin: "7001" }, { email: "zz-tom@example.invalid" }, { inMembers: true }]) {
      expect(leavesTheNameFree(tom, { ...gone, ...known }), JSON.stringify(known)).toBe(false);
    }
  });
});

describe("whether the one entered would still have his place, withdrawn and put back round one more entry", () => {
  const his = (over: Partial<Parameters<typeof keepsHisPlace>[0]>) => keepsHisPlace({ status: "confirmed", limit: 40, inField: 39, waitingMovesIn: 0, reserve: false, ...over });

  it("where there is room for one more, and always in an open field", () => {
    expect(his({})).toBe(true);
    expect(his({ limit: 0, inField: 200, waitingMovesIn: 5 })).toBe(true);
  });

  it("not in a full field, nor where somebody waiting would be moved in first", () => {
    expect(his({ inField: 40 })).toBe(false);
    expect(his({ waitingMovesIn: 1 })).toBe(false);
    expect(his({ inField: 38, waitingMovesIn: 1 })).toBe(true);
  });

  it("a reserve takes no place: a full field is no matter, one already over its limit is", () => {
    expect(his({ inField: 40, reserve: true })).toBe(true);
    expect(his({ inField: 41, reserve: true })).toBe(false);
  });

  it("only somebody in the field is kept as withdrawn: from the waiting list, or not yet approved, the entry goes", () => {
    expect([his({ status: "waitlisted" }), his({ status: "pending" })]).toEqual([false, false]);
  });
});

describe("the words a refusal says (Golf, 22 Dec, reworded 24 Dec, 4c)", () => {
  it("a name already in the field: what to give, and to whom", () => {
    expect(namesakeInFieldWords("Zz Tom Hale", "Zz Tom Hale", { ghin: "7001", ownGhin: "", memberNumber: "", email: "", inMembers: true }, { guest: false, ghin: "", underWay: false, keepsPlace: true })).toBe(
      "Zz Tom Hale is already in the field under that name. If this is a different Zz Tom Hale, add a handicap ID, then add them again.",
    );
    expect(namesakeInFieldWords("Zz Tom Hale", "Zz Tom Hale", { ghin: "", ownGhin: "", memberNumber: "", email: "", inMembers: true }, { guest: false, ghin: "", underWay: false, keepsPlace: true })).toMatch(/first put a handicap ID on the one already entered, in Members\. Then add this one with a handicap ID\.$/);
  });

  it("a handicap ID another member holds: the namesake is named as such, anybody else is not named", () => {
    expect(heldIdWords("7002", "Zz Tom Hale", "zz tom hale")).toMatch(/^7002 is the handicap ID of the other Zz Tom Hale on your members list, so it was not saved\./);
    const other = heldIdWords("7002", "Zz Tom Hale", "Zz Ann Hale");
    expect(other).toBe("7002 is the handicap ID of another member on your members list, so it was not saved.");
    expect(other).not.toMatch(/Ann/);
  });
});
