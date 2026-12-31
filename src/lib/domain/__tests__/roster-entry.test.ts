import { describe, it, expect } from "vitest";
import {
  afterWholeRoster,
  asTheButtonShowed,
  beforeSelectAll,
  beforeWholeRoster,
  enteredIn,
  leftOutLines,
  notInTheField,
  planWholeRoster,
  rowWhy,
  sharesAName,
  shownToGoIn,
  wholeRosterButton,
  wholeRosterChanged,
  WHOLE_ROSTER_AFTER_PUBLISH,
  type FieldEntry,
  type LeftOutWhy,
  type RosterPerson,
} from "../roster-entry";

/**
 * THE WHOLE ROSTER IN ONE PRESS: WHO GOES IN, AND WHO IS LEFT OUT WITH THE REASON (20 Dec 2026).
 *
 * The screen counts from this plan and the server writes from it. The rows themselves, the waiting list, the lock and who may
 * press are `the-whole-roster-in-one-press.audit.test.ts`; the press as the secretary is `e2e/whole-roster-in-one-press.spec.ts`.
 */
const person = (id: string, over: Partial<RosterPerson> = {}): RosterPerson => ({
  id, name: `Zz ${id}`, email: `zz.${id}@example.invalid`, phone: "", ghin: "", memberNumber: "", handicapSource: "manual", entries: [], ...over,
});
const entry = (over: Partial<FieldEntry>): FieldEntry => ({ memberId: null, name: "Zz somebody", email: "", status: "confirmed", ghin: "", ownGhin: "", memberNumber: "", ...over });
const NONE = { phone: false };
const why = (m: RosterPerson, field: FieldEntry[], needs = NONE): LeftOutWhy | "goes in" | "already in" => {
  const plan = planWholeRoster([m], field, needs);
  return plan.take.length ? "goes in" : plan.alreadyIn ? "already in" : plan.leftOut[0].why;
};

describe("who one press puts in", () => {
  it("everybody nobody has decided anything about, in the order they were given", () => {
    const plan = planWholeRoster([person("a"), person("b", { email: "" }), person("c")], [], NONE);
    expect(plan.take.map((m) => m.id)).toEqual(["a", "b", "c"]);
    expect(plan).toMatchObject({ alreadyIn: 0, leftOut: [] });
  });

  it("in the field or on its waiting list is already in, by the member link or by their own email", () => {
    const m = person("a");
    expect(why(m, [entry({ memberId: "a" })])).toBe("already in");
    expect(why(m, [entry({ memberId: "a", status: "waitlisted" })])).toBe("already in");
    expect(why(m, [entry({ name: " ZZ A ", email: "ZZ.A@example.invalid" })])).toBe("already in");
  });

  it("a decision somebody has made, or still has to make, is left alone", () => {
    const m = person("a");
    expect(why(m, [entry({ memberId: "a", status: "pending" })])).toBe("waiting");
    expect(why(m, [entry({ memberId: "a", status: "withdrawn" })])).toBe("withdrawn");
    expect(why(m, [entry({ memberId: "a", status: "disqualified" })])).toBe("disqualified");
    // Withdrew, then entered again: they are in.
    expect(why(m, [entry({ memberId: "a", status: "withdrawn" }), entry({ memberId: "a" })])).toBe("already in");
  });

  it("never a second entry for an address", () => {
    const m = person("a");
    expect(why(m, [entry({ memberId: "b", email: m.email })]), "somebody else's entry is on this address").toBe("same-email");
    expect(why(m, [entry({ name: "Zz other", email: m.email })])).toBe("same-email");
  });

  it("never a second entry for a name, where EITHER side has no email to tell them apart (product ruling, 20 Dec)", () => {
    const m = person("a");
    const noEmail = person("a", { email: "" });
    expect(why(noEmail, [entry({ name: "zz a", email: "somebody@example.invalid" })]), "the member has none").toBe("same-name");
    expect(why(m, [entry({ name: " ZZ A " })]), "the entry has none: typed before the club had a roster").toBe("same-name");
    expect(why(noEmail, [entry({ name: "Zz a" })]), "neither has one").toBe("same-name");
    // The club holds two records of one person, and the entry is linked to the other one: still the same name, and nothing to tell them apart.
    expect(why(m, [entry({ memberId: "typed", name: "Zz a" })]), "the entry is another record's own").toBe("same-name");
    // CONTROL: both have an email and they differ, so they are two people, linked or not.
    expect(why(m, [entry({ name: "Zz a", email: "other@example.invalid" })])).toBe("goes in");
    expect(why(m, [entry({ memberId: "b", name: "Zz a", email: "other@example.invalid" })])).toBe("goes in");
    // CONTROL: another name with no email decides nothing.
    expect(why(m, [entry({ name: "Zz b" })])).toBe("goes in");
  });

  it("one name is one name however it is written, and a handicap ID or member number that differs makes two people (the Entries doors' rule, 24 Dec)", () => {
    const jose = person("a", { name: "Zz José Núñez", email: "" });
    const typed = (over: Partial<FieldEntry> = {}) => entry({ name: "zz  jose nunez ", ...over });
    expect(why(jose, [typed()]), "accents, capitals and spaces aside").toBe("same-name");
    // A father and a son of one name, and no email on either: the ID or the number tells them apart, and he goes in.
    expect(why({ ...jose, ghin: "7001" }, [typed({ ghin: "7002" })])).toBe("goes in");
    expect(why({ ...jose, memberNumber: "41" }, [typed({ memberNumber: "42" })])).toBe("goes in");
    // The same ID on the entry itself is him. CONTROL: lent by its member, or the same number, or one side with none, it tells nobody apart.
    expect(why({ ...jose, ghin: "7001" }, [typed({ ghin: "007 001", ownGhin: "007 001" })])).toBe("already in");
    expect(why({ ...jose, ghin: "7001" }, [typed({ ghin: "007 001" })])).toBe("same-name");
    expect(why({ ...jose, memberNumber: "41" }, [typed({ memberNumber: "041" })])).toBe("same-name");
    expect(why({ ...jose, ghin: "7001" }, [typed()])).toBe("same-name");
    // On one address, and with another ID: not his own entry, and never a second one for the address.
    expect(why({ ...jose, email: "zz.jose@example.invalid", ghin: "7001" }, [typed({ email: "zz.jose@example.invalid", ghin: "7002" })])).toBe("same-email");
    expect(why({ ...jose, email: "zz.jose@example.invalid" }, [typed({ email: "zz.jose@example.invalid" })])).toBe("already in");
  });

  it("a withdrawn entry of the name still leaves the member to a tick: one press decides nothing", () => {
    expect(why(person("a", { ghin: "7001" }), [entry({ name: "Zz a", status: "withdrawn" })])).toBe("same-name");
  });

  it("of one name on the roster, everybody a handicap ID or member number tells apart goes in, and nobody else", () => {
    const sorted = (people: RosterPerson[]) => {
      const plan = planWholeRoster(people, [], NONE);
      return { take: plan.take.map((m) => m.id), leftOut: plan.leftOut.map((l) => [l.id, l.why]) };
    };
    const twin = (id: string, over: Partial<RosterPerson> = {}) => person(id, { name: "Zz Twin", email: "", ...over });
    expect(sorted([twin("father", { ghin: "7001" }), twin("son", { ghin: "7002" })])).toEqual({ take: ["father", "son"], leftOut: [] });
    expect(sorted([twin("father", { memberNumber: "41" }), twin("son", { memberNumber: "42" })])).toEqual({ take: ["father", "son"], leftOut: [] });
    // One has an email: the other goes too where his ID differs, and not where he has none.
    expect(sorted([twin("son", { ghin: "7002" }), twin("listed", { email: "zz.twin@example.invalid", ghin: "7001" })])).toEqual({ take: ["son", "listed"], leftOut: [] });
    expect(sorted([twin("son"), twin("listed", { email: "zz.twin@example.invalid", ghin: "7001" })])).toEqual({ take: ["listed"], leftOut: [["son", "twin"]] });
    // A third with nothing on him could be either of the two, and is named. Written another way, it is the same name.
    expect(sorted([twin("father", { ghin: "7001" }), twin("son", { ghin: "7002" }), twin("third", { name: "ZZ  twin" })])).toEqual({
      take: ["father", "son"],
      leftOut: [["third", "twin"]],
    });
  });

  it("two records of one name on the roster are never both put in, unless each has an email; the one with the email goes", () => {
    const sorted = (people: RosterPerson[]) => {
      const plan = planWholeRoster(people, [], NONE);
      return { take: plan.take.map((m) => m.id), leftOut: plan.leftOut.map((l) => [l.id, l.why]) };
    };
    const same = (id: string, email: string) => person(id, { name: "Zz twin", email });
    expect(sorted([same("typed", ""), same("listed", "zz.twin@example.invalid"), person("c")])).toEqual({ take: ["listed", "c"], leftOut: [["typed", "twin"]] });
    expect(sorted([same("first", ""), same("second", "")])).toEqual({ take: ["first"], leftOut: [["second", "twin"]] });
    // CONTROL: an email each, so two people.
    expect(sorted([same("one", "zz.one@example.invalid"), same("two", "zz.two@example.invalid")])).toEqual({ take: ["one", "two"], leftOut: [] });
  });

  it("of two records of one name with no email, the one with an index goes; with nothing between them, the first", () => {
    const sorted = (people: RosterPerson[]) => {
      const plan = planWholeRoster(people, [], NONE);
      return { take: plan.take.map((m) => m.id), leftOut: plan.leftOut.map((l) => [l.id, l.why]) };
    };
    const noEmail = (id: string, handicapSource: string) => person(id, { name: "Zz twin", email: "", handicapSource });
    expect(sorted([noEmail("first", "none"), noEmail("second", "manual")]), "she would play off nothing").toEqual({ take: ["second"], leftOut: [["first", "twin"]] });
    expect(sorted([noEmail("first", "manual"), noEmail("second", "none")])).toEqual({ take: ["first"], leftOut: [["second", "twin"]] });
    expect(sorted([noEmail("first", "none"), noEmail("second", "none"), noEmail("third", "none")])).toEqual({ take: ["first"], leftOut: [["second", "twin"], ["third", "twin"]] });
    // CONTROL: an email still comes first, index or not, since it is how they sign in.
    expect(sorted([noEmail("first", "manual"), person("listed", { name: "Zz twin", handicapSource: "none" })])).toEqual({ take: ["listed"], leftOut: [["first", "twin"]] });
  });

  it("a person who has only ever been a guest is left to a tick; one who has played as a member too goes in", () => {
    expect(why(person("a", { entries: [{ standing: "guest" }, { standing: "guest" }] }), [])).toBe("guest");
    expect(why(person("a", { entries: [{ standing: "guest" }, { standing: "member" }] }), [])).toBe("goes in");
    expect(why(person("a", { entries: [] }), [])).toBe("goes in");
  });

  it("a missing mobile counts only where this tournament asks for one", () => {
    expect(why(person("a"), [], { phone: true })).toBe("mobile");
    expect(why(person("a", { phone: "07700 900111" }), [], { phone: true })).toBe("goes in");
    expect(why(person("a"), [])).toBe("goes in");
  });

  it("loses nobody: everybody given is put in, already in, or named", () => {
    const people = ["a", "b", "c", "d"].map((id) => person(id));
    const plan = planWholeRoster(people, [entry({ memberId: "a" }), entry({ memberId: "b", status: "withdrawn" })], NONE);
    expect(plan.take.length + plan.alreadyIn + plan.leftOut.length).toBe(people.length);
    expect(plan.leftOut).toEqual([{ id: "b", name: "Zz b", why: "withdrawn" }]);
  });
});

/**
 * ONE PRESS NEVER DOES MORE THAN IT SAID (the code review of 25 Dec 2026, F1). The button showed four people; what the club works out
 * under its lock has to be those four, in that order. A number is a summary of them, and two different lists share one.
 */
describe("the people the button showed, and nobody else", () => {
  const shown = ["ann", "bea", "cat", "dee"];
  const now = (...ids: string[]) => ids.map((id) => person(id));

  it("the same four in the same order go in; one swapped, one more, one fewer or another order do not", () => {
    expect(asTheButtonShowed(now("ann", "bea", "cat", "dee"), shown)).toBe(true);
    const table: [string, string[]][] = [
      ["one made inactive and another added: four again", ["ann", "bea", "cat", "eve"]],
      ["one swapped in the middle", ["ann", "abe", "cat", "dee"]],
      ["one more", ["ann", "bea", "cat", "dee", "eve"]],
      ["one fewer", ["ann", "bea", "cat"]],
      ["the same four, and the last place is another person's", ["ann", "bea", "dee", "cat"]],
    ];
    for (const [what, ids] of table) expect(asTheButtonShowed(now(...ids), shown), what).toBe(false);
  });

  it("reads what a page sent: a list of records' ids, of any length, and nothing else", () => {
    expect(shownToGoIn(shown)).toEqual(shown);
    const long = Array.from({ length: 1200 }, (_x, i) => `m${i}`);
    expect(shownToGoIn(long)).toEqual(long);
    expect(shownToGoIn(["x".repeat(64)])).toHaveLength(1);
    for (const bad of [[], [""], ["ann", ""], ["ann", 4], [null], [["ann"]], ["x".repeat(65)], "ann", 4, null, undefined, {}, { length: 1, 0: "ann" }]) {
      expect(shownToGoIn(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe("the ticks' own question, already in the field or not", () => {
  it("is asked by the link and by the email, and a blank email matches nobody", () => {
    const isIn = enteredIn([entry({ memberId: "a" }), entry({ email: "Zz.B@example.invalid" }), entry({ email: "" })]);
    expect([person("a"), person("b"), person("c"), person("d", { email: "" })].map(isIn)).toEqual([true, true, false, false]);
  });

  it("and by the name with the handicap ID on the entry itself, as one press is: never the name alone, the ID alone, or an ID its member lends it", () => {
    const tom = person("a", { name: "Zz Tom", email: "", ghin: "7001" });
    const on = (over: Partial<FieldEntry>) => {
      const field = [entry({ name: "zz TOM", ...over })];
      return [enteredIn(field)(tom), why(tom, field)];
    };
    expect(on({ ghin: "7001", ownGhin: "007-001" })).toEqual([true, "already in"]);
    expect(on({ ghin: "7001", ownGhin: "7001", email: "zz.new@example.invalid", memberId: "b" })).toEqual([true, "already in"]);
    expect(on({ ghin: "7001", ownGhin: "7001", status: "withdrawn" })).toEqual([true, "withdrawn"]);
    expect(on({ ghin: "7001" })).toEqual([false, "same-name"]);
    expect(on({})).toEqual([false, "same-name"]);
    expect(on({ name: "Zz Pat", ghin: "7001", ownGhin: "7001" })).toEqual([false, "goes in"]);
    expect(on({ ghin: "7002", ownGhin: "7002" })).toEqual([false, "goes in"]);
    expect(enteredIn([entry({ name: "Zz Tom" })])({ ...tom, ghin: "N/A" }), "a blank is no ID").toBe(false);
  });
});

describe("what the card says", () => {
  it("before the press: how many, where they go, and that nobody is told", () => {
    expect(wholeRosterButton(8, "Spring Medal")).toBe("Add all 8 members to Spring Medal");
    expect(beforeWholeRoster(8, null, 0)).toBe("One press puts 8 members in the field. Nobody is sent a message.");
    expect(beforeWholeRoster(8, 8, 3)).toBe("One press puts 8 members in the field. 3 are already in. Nobody is sent a message.");
    expect(beforeWholeRoster(8, 5, 1)).toBe(
      "One press puts 5 members in the field and 3 on the waiting list, in name order. 1 is already in. Nobody is sent a message.",
    );
    // A field already over its limit has no places, never a negative number of them.
    expect(beforeWholeRoster(8, -2, 0)).toBe("The field is full, so one press puts 8 members on the waiting list. Nobody is sent a message.");
  });

  it("after it: what the server counted", () => {
    const leftOut = [{ name: "Zz a", why: "withdrawn" as const }];
    expect(afterWholeRoster({ added: 8, waitlisted: 0, alreadyIn: 0, leftOut: [] })).toBe("Added 8 members to the field.");
    expect(afterWholeRoster({ added: 8, waitlisted: 3, alreadyIn: 2, leftOut })).toBe("Added 5 members to the field and 3 to the waiting list. 2 are already in.");
    expect(afterWholeRoster({ added: 1, waitlisted: 1, alreadyIn: 0, leftOut: [] })).toBe("Added 1 member to the waiting list. The field is full.");
    expect(afterWholeRoster({ added: 0, waitlisted: 0, alreadyIn: 8, leftOut })).toBe("Nobody was added. Everybody who can go in is already in.");
    // Nobody is in, so it never says they are: the reasons are drawn under it, or the roster has been emptied.
    expect(afterWholeRoster({ added: 0, waitlisted: 0, alreadyIn: 0, leftOut })).toBe("Nobody was added. None of the members can go in, for the reasons below.");
    expect(afterWholeRoster({ added: 0, waitlisted: 0, alreadyIn: 0, leftOut: [] })).toBe("Nobody was added. The roster has no active members now.");
    expect(wholeRosterChanged(7)).toContain("Nobody was added");
    expect(wholeRosterChanged(7)).toContain("It is 7 members now");
  });

  it("a field of 10 with 8 in it and 5 to go in: two in the field, three wait, in name order", () => {
    expect(beforeWholeRoster(5, 2, 8)).toBe(
      "One press puts 2 members in the field and 3 on the waiting list, in name order. 8 are already in. Nobody is sent a message.",
    );
  });

  it("pressed after it was published, it says nothing happened and what to do instead", () => {
    expect(WHOLE_ROSTER_AFTER_PUBLISH).toBe("Nobody was added. This tournament is published now, so tick the players who are joining, then add them.");
  });

  it("the row she ticks: what to check first, for a name that is used twice or a person who has only been a guest", () => {
    const every: LeftOutWhy[] = ["waiting", "withdrawn", "disqualified", "same-email", "same-name", "twin", "guest", "mobile"];
    expect(Object.fromEntries(every.filter((w) => rowWhy(w)).map((w) => [w, rowWhy(w)]))).toEqual({
      "same-name": "Same name as somebody already entered. Tick only if this is a different person.",
      twin: "Same name as another member on the roster. Tick only if this is a different person.",
      guest: "Has only played here as a guest. Tick if they are playing.",
    });
    expect(rowWhy(null)).toBe("");
    expect(every.filter(sharesAName), "a guest alone is not a second entry").toEqual(["same-name", "twin"]);
  });

  it("before everybody is ticked at once, and when nobody is left to tick: one person, and more", () => {
    expect(beforeSelectAll(1)).toBe("1 of these members shares a name with somebody else. Check the row before you select all.");
    expect(beforeSelectAll(3)).toBe("3 of these members share a name with somebody else. Check their rows before you select all.");
    expect(notInTheField(1)).toBe("1 is not in the field. See who, and why");
    expect(notInTheField(2)).toBe("2 are not in the field. See who, and why");
  });

  it("names everybody left out, one line for each reason", () => {
    const lines = leftOutLines([
      { name: "Zz a", why: "mobile" },
      { name: "Zz b", why: "waiting" },
      { name: "Zz c", why: "mobile" },
    ]);
    expect(lines.map((l) => [l.why, l.names])).toEqual([["waiting", "Zz b"], ["mobile", "Zz a, Zz c"]]);
    expect(lines[0].words).toBe("Waiting for approval");
    expect(leftOutLines([{ name: "Zz a", why: "same-name" }])[0].words).toContain("Same name as somebody already entered");
    expect(leftOutLines([])).toEqual([]);
  });
});
