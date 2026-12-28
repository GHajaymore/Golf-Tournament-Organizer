import { describe, expect, it } from "vitest";
import {
  ADD_AS_RESERVE,
  FIELD_FULL_NEW,
  NO_NEW_PLAYER,
  WAY_NAME,
  addButton,
  addPlayersHolds,
  cannotYet,
  changedUnderTheScreen,
  memberRow,
  membersButton,
  membersFound,
  newPlayerDoor,
  newPlayerSignup,
  playerAdded,
  tickedAnswer,
  toPick,
  typedNewPlayer,
  underTheForm,
  waysInOrder,
  wholeRoster,
  wholeRosterOffered,
  type AddMember,
  type NewPlayerBoxes,
} from "@/lib/domain/add-players";
import { STAFF_HANDICAP_REFUSAL } from "@/lib/domain/registration-intake";
import { WHOLE_ROSTER_AFTER_PUBLISH, wholeRosterChanged } from "@/lib/domain/roster-entry";

/**
 * "ADD PLAYERS" ON THE ENTRIES ROOM, AS RULES (S3 of K7, piece E3; the UI/UX Lead's design of 27 Dec 2026, sections 0.4, 0.7, 1 and 3).
 * The hard cases, written before the fold was: which way leads on which pointer, who the picker offers and what a row says of them,
 * when the whole roster is one press, what a search finds, and what "Add somebody new" sends. No rule here is new: each is the old
 * screen's (`RosterPicker`, `RegistrationClient`), said once so the fold and its tests read one answer. Every "never" has its
 * control beside it. Pressed, it is `add-players.test.tsx`.
 */

const member = (id: string, name: string, over: Partial<AddMember> = {}): AddMember => ({
  id,
  name,
  email: "",
  handicap: 12.4,
  handicapType: "18",
  memberNumber: "",
  entered: false,
  missing: null,
  leftOut: null,
  ...over,
});
const boxes = (over: Partial<NewPlayerBoxes> = {}): NewPlayerBoxes => ({ ...NO_NEW_PLAYER, ...over });
const OPEN = { add: null, bulk: null, "add-to-flight": null, reserve: null };
const AFTER_THE_START = "Players are fixed once the first score is in.";

describe("three ways in, in the order of the pointer", () => {
  it("a desk leads with the file after the members; a finger leads with somebody new; the members are first on both", () => {
    expect(waysInOrder("fine", true)).toEqual(["members", "file", "new"]);
    expect(waysInOrder("coarse", true)).toEqual(["members", "new", "file"]);
  });

  it("with no file way handed in there are two, and the closed line never promises a file", () => {
    expect(waysInOrder("fine", false)).toEqual(["members", "new"]);
    expect(waysInOrder("coarse", false)).toEqual(["members", "new"]);
    expect(addPlayersHolds(false)).not.toContain("file");
    // CONTROL: with one, it does.
    expect(addPlayersHolds(true)).toBe("From the club's members, somebody new, or a file");
  });

  it("the ways are called by the design's names, and 'somebody' is never 'someone'", () => {
    expect(WAY_NAME).toEqual({ members: "Club members", new: "Somebody new", file: "From a file" });
  });
});

describe("the picker: who is offered, and what a row says", () => {
  it("EVERYBODY ALREADY ENTERED: nobody is offered", () => {
    expect(toPick([member("a", "Zz Avery Park", { entered: true }), member("b", "Zz Blake Moor", { entered: true })])).toEqual([]);
    // CONTROL: one who is not in is offered.
    expect(toPick([member("a", "Zz Avery Park", { entered: true }), member("b", "Zz Blake Moor")]).map((m) => m.id)).toEqual(["b"]);
  });

  it("TWO MEMBERS OF ONE NAME: each row carries its member number and says to tick only a different person", () => {
    const son = memberRow(member("s", "Zz Tom Hale", { memberNumber: "102", leftOut: "twin" }));
    expect(son.number).toBe("#102");
    expect(son.why).toBe("Same name as another member on the roster. Tick only if this is a different person.");
    expect(son.stops).toBe(false);
    // CONTROL: a member with a name of their own says nothing under it.
    expect(memberRow(member("a", "Zz Avery Park")).why).toBe("");
  });

  it("A MEMBER WITH NO HANDICAP reads 'No handicap', never a scratch figure, where the page says nobody claimed one", () => {
    expect(memberRow(member("n", "Zz Noor Finch", { handicap: 0, handicapSource: "none" })).figure).toBe("No handicap");
    // CONTROL: a scratch golfer is 0.0, and a nine-hole index says so once.
    expect(memberRow(member("z", "Zz Zed Lowe", { handicap: 0, handicapSource: "manual" })).figure).toBe("0.0");
    expect(memberRow(member("q", "Zz Quinn Wade", { handicap: 6.2, handicapType: "9" })).figure).toBe("6.2 (9)");
  });

  it("a member the tournament cannot take yet says why on the row, in place of any other line", () => {
    const row = memberRow(member("m", "Zz Mina Roe", { missing: "mobile", leftOut: "mobile" }));
    expect(row.why).toBe("Needs a mobile number");
    expect(row.stops).toBe(true);
    expect(cannotYet(2, 2)).toBe("None of these members can be entered yet");
    expect(cannotYet(1, 3)).toBe("1 of these members can't be entered yet");
    expect(cannotYet(0, 3)).toBe("");
  });

  it("A SEARCH OVER 200 finds by name, by email and by member number, whatever the case, and an empty search is everybody", () => {
    const club = Array.from({ length: 200 }, (_, i) =>
      member(`m${i}`, `Zz Member ${String(i).padStart(3, "0")}`, { email: `m${i}@example.invalid`, memberNumber: String(1000 + i) }),
    );
    expect(membersFound(club, "")).toHaveLength(200);
    expect(membersFound(club, "   ")).toHaveLength(200);
    expect(membersFound(club, "member 117").map((m) => m.id)).toEqual(["m117"]);
    expect(membersFound(club, "M42@EXAMPLE").map((m) => m.id)).toEqual(["m42"]);
    expect(membersFound(club, "1199").map((m) => m.id)).toEqual(["m199"]);
    // In the roster's own order, never sorted again.
    expect(membersFound(club, "member 19").map((m) => m.id)).toEqual(["m19", "m190", "m191", "m192", "m193", "m194", "m195", "m196", "m197", "m198", "m199"]);
    expect(membersFound(club, "nobody of that name")).toEqual([]);
  });

  it("A NAME OF 40 LETTERS is whole in the row and on the button", () => {
    const long = "Zz Maria-Magdalena Fitzgerald-Montgomery";
    expect(long).toHaveLength(40);
    expect(membersFound([member("l", long)], "montgomery")[0].name).toBe(long);
    expect(membersButton(1, `${long} Memorial Trophy`)).toBe(`Add 1 member to ${long} Memorial Trophy`);
  });

  it("the button counts the ticks, and with none it is the old screen's 'Add to <event>'", () => {
    expect(membersButton(0, "Winter Medal")).toBe("Add to Winter Medal");
    expect(membersButton(3, "Winter Medal")).toBe("Add 3 members to Winter Medal");
  });
});

describe("the whole roster in one press", () => {
  const club = [
    member("a", "Zz Avery Park"),
    member("b", "Zz Blake Moor"),
    member("t1", "Zz Tom Hale", { leftOut: "twin" }),
    member("t2", "Zz Tom Hale", { leftOut: "twin" }),
    member("in", "Zz Casey Lund", { entered: true }),
  ];

  it("sends WHO, in the roster's order: everybody who can go in, never the two of one name, never somebody who is in", () => {
    const plan = wholeRoster(club);
    expect(plan.ids).toEqual(["a", "b"]);
    expect(plan.staysOut).toEqual([
      { name: "Zz Tom Hale", why: "twin" },
      { name: "Zz Tom Hale", why: "twin" },
    ]);
    expect(plan.alreadyIn).toBe(1);
  });

  it("is the dock's press only while NOBODY is in, the add and the list doors are open, and it is this person's to press", () => {
    const ids = ["a", "b"];
    expect(wholeRosterOffered({ ids, entered: 0, may: true, doors: OPEN })).toBe(true);
    expect(wholeRosterOffered({ ids, entered: 1, may: true, doors: OPEN }), "somebody is in").toBe(false);
    expect(wholeRosterOffered({ ids, entered: 0, may: false, doors: OPEN }), "a helper who may not add").toBe(false);
    expect(wholeRosterOffered({ ids, entered: 0, may: true, doors: { ...OPEN, add: AFTER_THE_START } }), "the field is fixed").toBe(false);
    expect(wholeRosterOffered({ ids, entered: 0, may: true, doors: { ...OPEN, bulk: "A list is not added after publishing." } }), "published").toBe(false);
  });

  it("NOBODY ON THE ROSTER, or one member alone, is no press: one member is a tick", () => {
    expect(wholeRosterOffered({ ids: [], entered: 0, may: true, doors: OPEN })).toBe(false);
    expect(wholeRosterOffered({ ids: ["a"], entered: 0, may: true, doors: OPEN })).toBe(false);
  });
});

describe("what ticked members' answer says", () => {
  const none = { added: 0, waitlisted: 0, skipped: 0, needPhone: [] as string[] };

  it("entered: how many, and the ticks go", () => {
    expect(tickedAnswer({ ...none, added: 3 })).toEqual({ says: "Added 3.", entered: true, keepTicks: false });
  });

  it("THE FIELD FULL: the ones who wait are counted, and waiting is still entered", () => {
    expect(tickedAnswer({ ...none, added: 1, waitlisted: 2 })).toEqual({ says: "Added 1 · 2 waitlisted.", entered: true, keepTicks: false });
    expect(tickedAnswer({ ...none, waitlisted: 2 }).entered).toBe(true);
  });

  it("nobody entered is never called entered: already in the field says so; no mobile names them, says what to do, and keeps the ticks", () => {
    expect(tickedAnswer({ ...none, skipped: 2 })).toEqual({ says: "Added 0 · 2 already in the field.", entered: false, keepTicks: false });
    const refused = tickedAnswer({ ...none, needPhone: ["Zz Mina Roe"] });
    expect(refused.says).toBe("Added 0 · no mobile for Zz Mina Roe — not entered · add their details under Manage members, then pick them again.");
    expect(refused.entered).toBe(false);
    expect(refused.keepTicks).toBe(true);
    // CONTROL: where somebody did go in, the ticks go, and nothing is said about picking again.
    const part = tickedAnswer({ ...none, added: 1, needPhone: ["Zz Mina Roe"] });
    expect(part.keepTicks).toBe(false);
    expect(part.says).not.toContain("pick them again");
  });
});

describe("words that say it changed elsewhere are calm", () => {
  it("the roster or the entries moved under the screen: calm; a door that is shut, or nothing said, is not", () => {
    expect(changedUnderTheScreen(wholeRosterChanged(3))).toBe(true);
    expect(changedUnderTheScreen("Zz Tess Marlow's index was changed to 9.8 meanwhile. Look again before saving.")).toBe(true);
    // CONTROL: a refusal is an alert.
    expect(changedUnderTheScreen(WHOLE_ROSTER_AFTER_PUBLISH)).toBe(false);
    expect(changedUnderTheScreen(AFTER_THE_START)).toBe(false);
    expect(changedUnderTheScreen(undefined)).toBe(false);
  });
});

describe("'Add somebody new': what the form sends", () => {
  const asked = { reserve: false, flightOffered: false };

  it("sends the old screen's payload, box for box", () => {
    const made = newPlayerSignup(
      boxes({ name: "Zz Tess Marlow", email: "tess@example.invalid", phone: "+1 555 0100", source: "ghin", handicap: "12.4", ghin: "1234567", kind: "9", homeClub: "Zz Links" }),
      asked,
    );
    expect(made).toEqual({
      ok: true,
      input: {
        name: "Zz Tess Marlow",
        handicap: 12.4,
        standing: "member",
        email: "tess@example.invalid",
        phone: "+1 555 0100",
        ghin: "1234567",
        handicapBodyId: "",
        homeClub: "Zz Links",
        handicapSource: "ghin",
        handicapType: "9",
        flightId: undefined,
        reserve: undefined,
      },
    });
  });

  it("an empty handicap box is NO handicap, never a scratch golfer", () => {
    const made = newPlayerSignup(boxes({ name: "Zz Noor Finch" }), asked);
    expect(made.ok && Number.isNaN(made.input.handicap)).toBe(true);
    // CONTROL: a typed 0 is a claim, and a plus handicap is better than scratch.
    const scratch = newPlayerSignup(boxes({ name: "Zz Zed Lowe", handicap: "0" }), asked);
    expect(scratch.ok && scratch.input.handicap).toBe(0);
    const plus = newPlayerSignup(boxes({ name: "Zz Pat Yeo", handicap: "+2.4" }), asked);
    expect(plus.ok && plus.input.handicap).toBe(-2.4);
  });

  it("a guest is sent with no email and no mobile, whatever was typed before the switch", () => {
    const made = newPlayerSignup(boxes({ name: "Zz Gil Ash", standing: "guest", email: "gil@example.invalid", phone: "+1 555 0101" }), asked);
    expect(made.ok && [made.input.standing, made.input.email, made.input.phone]).toEqual(["guest", "", ""]);
  });

  it("no name, or a handicap that is not one, is refused before anything is sent, in the organizer's words", () => {
    expect(newPlayerSignup(boxes({ name: "   " }), asked)).toEqual({ ok: false, says: "Enter a player name." });
    expect(newPlayerSignup(boxes({ name: "Zz Tess Marlow", handicap: "twelve" }), asked)).toEqual({ ok: false, says: STAFF_HANDICAP_REFUSAL["not-a-number"] });
    expect(newPlayerSignup(boxes({ name: "Zz Tess Marlow", handicap: "99" }), asked)).toEqual({ ok: false, says: STAFF_HANDICAP_REFUSAL["out-of-range"] });
  });

  it("a flight goes with the entry only where one is offered; a reserve goes with none", () => {
    const withFlight = boxes({ name: "Zz Tess Marlow", flightId: "f-a" });
    const offered = newPlayerSignup(withFlight, { reserve: false, flightOffered: true });
    expect(offered.ok && offered.input.flightId).toBe("f-a");
    const notOffered = newPlayerSignup(withFlight, { reserve: false, flightOffered: false });
    expect(notOffered.ok && notOffered.input.flightId).toBeUndefined();
    const reserve = newPlayerSignup(withFlight, { reserve: true, flightOffered: true });
    expect(reserve.ok && [reserve.input.flightId, reserve.input.reserve]).toEqual([undefined, true]);
  });

  it("the door asked is the flight's once a flight is chosen, as the action asks it", () => {
    const doors = { ...OPEN, add: AFTER_THE_START };
    expect(newPlayerDoor(doors, "required", "")).toBe(AFTER_THE_START);
    expect(newPlayerDoor(doors, "required", "f-a")).toBeNull();
    // CONTROL: where no flight is offered, a flight id left in the boxes opens nothing.
    expect(newPlayerDoor(doors, null, "f-a")).toBe(AFTER_THE_START);
  });

  it("nothing typed is nothing to lose; any box typed in is", () => {
    expect(typedNewPlayer(NO_NEW_PLAYER)).toBe(false);
    expect(typedNewPlayer(boxes({ visitorOpen: true })), "opening the visitor's line types nothing").toBe(false);
    expect(typedNewPlayer(boxes({ name: "Z" }))).toBe(true);
    expect(typedNewPlayer(boxes({ standing: "guest" }))).toBe(true);
    expect(typedNewPlayer(boxes({ homeClub: "Zz Links" }))).toBe(true);
  });

  it("the words: the button by whether the event is under way, and what is said after", () => {
    expect(addButton(false)).toBe("Add to field");
    expect(addButton(true)).toBe("Add late entry");
    expect(ADD_AS_RESERVE).toBe("Add as a reserve");
    expect(playerAdded("Zz Tess Marlow", undefined)).toBe("Zz Tess Marlow added.");
    expect(playerAdded("  Zz Tess Marlow ", "Give them a tee time on Tee times.")).toBe("Zz Tess Marlow added. Give them a tee time on Tee times.");
  });

  it("THE FIELD FULL: it is said before the press that a new name goes to the waiting list; with a place left, or no limit, it is not", () => {
    expect(underTheForm({ source: "manual", bodyProse: "GHIN", places: 0 })).toContain(FIELD_FULL_NEW);
    expect(FIELD_FULL_NEW).toBe("The field is full, so a new name goes to the waiting list.");
    expect(underTheForm({ source: "manual", bodyProse: "GHIN", places: 1 })).not.toContain(FIELD_FULL_NEW);
    expect(underTheForm({ source: "manual", bodyProse: "GHIN", places: null })).not.toContain(FIELD_FULL_NEW);
    // The body's index is typed, and the form says so in the body's own name.
    expect(underTheForm({ source: "ghin", bodyProse: "Golf Ireland", places: null })).toEqual([
      "Indexes aren't read from Golf Ireland automatically yet — type this player's index as Golf Ireland shows it.",
    ]);
  });
});
