import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

/** What each action answers, and what it was sent. */
const server = vi.hoisted(() => ({
  answers: {} as Record<string, unknown>,
  sent: [] as [string, ...unknown[]][],
  /** While set, an action waits for it: a press whose answer has not come yet. */
  held: null as Promise<void> | null,
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()), // a press that fails asks it whether the throw is its own (press-in-words.ts)
}));
function actionModule() {
  return new Proxy(
    {},
    {
      has: () => true,
      get: (_t, key) =>
        typeof key === "string" && key !== "then"
          ? async (...args: unknown[]) => {
              server.sent.push([key, ...args]);
              if (server.held) await server.held;
              const answer = server.answers[key] ?? { ok: true };
              if (answer instanceof Error) throw answer;
              return answer;
            }
          : undefined,
    },
  ) as Record<string, unknown>;
}
vi.mock("@/app/actions/roster", actionModule);
vi.mock("@/app/actions/tournament", actionModule);
// A plain link: `next/link` watches the window, and there is none here.
vi.mock("@/components/RoomLink", () => ({ default: ({ children, ...rest }: React.ComponentProps<"a">) => <a {...rest}>{children}</a> }));

import { AddPlayers, useAddPlayers, type AddPlayersInput } from "@/components/players/AddPlayers";
import { BLOCKED_LINE, Dock } from "@/components/room/Dock";
import { FIXED_WHILE_OPEN, RoomCard, useRoom, type RowSave } from "@/components/room/RoomCard";
import { FIELD_FULL_NEW, type AddMember } from "@/lib/domain/add-players";
import { FIELD_CHANGES, type FieldDoors } from "@/lib/domain/field-change";
import { NOBODY_LEFT_TO_ADD, PRESS_IT_AGAIN, beforeSelectAll, wholeRosterChanged } from "@/lib/domain/roster-entry";
import { act, isShut, pressable, type Pressable } from "./pressable";
import { readSource, stripComments } from "./source";
import { unnamedControls } from "./unnamed-controls";

/**
 * "ADD PLAYERS" ON THE ENTRIES ROOM, PRESSED (S3 of K7, piece E3; the UI/UX Lead's design of 27 Dec 2026). The hard cases, written
 * before the fold was. One fold, three ways in; the whole roster is the dock's one press while nobody is in; ticked members and
 * "Add somebody new" are each a line of the room, so their Add is the dock's too, with Cancel beside it. It asks the three doors the
 * old screen asks (`addWholeRosterToEvent`, `addMembersToEvent`, `addSignup`) with the same payloads, each through `inWords`, so an
 * answer that never came is heard and never called added. The rules are `domain/__tests__/add-players.test.ts`. Nothing is laid out
 * here: widths are the browser's.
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
const AVERY = member("a", "Zz Avery Park", { memberNumber: "101" });
const BLAKE = member("b", "Zz Blake Moor", { email: "blake@example.invalid" });
const CLUB = [AVERY, BLAKE];
const OPEN_DOORS = Object.fromEntries(FIELD_CHANGES.map((change) => [change, null])) as FieldDoors;
const AFTER_THE_START = "Players are fixed once the first score is in. Make a committee correction to add somebody.";
const ADDED = { ok: true, added: 2, waitlisted: 0, skipped: 0, needContact: [], needPhone: [], noEmailYet: [], alreadyIn: 0, leftOut: [] };
const NOBODY = { ...ADDED, added: 0 };

type Over = Partial<AddPlayersInput>;
const BASE: AddPlayersInput = {
  eventName: "Winter Medal",
  clubName: "Zz Fellside Golf Club",
  members: CLUB,
  entered: 0,
  places: null,
  doors: OPEN_DOORS,
  may: { add: true },
  underWay: false,
  needsEmail: false,
  phoneRequired: false,
  handicapBody: { id: "ghin", label: "GHIN", prose: "GHIN", number: "GHIN number" },
  addFlight: null,
  flights: [],
  offerReserve: false,
  file: <p data-file-way="">The file way, as the room hands it in.</p>,
};
/** Another line of the room, holding a change nobody has saved. */
const OTHER: RowSave = { label: "Save player", dirty: true, onSave: () => {}, onCancel: () => {} };
function OpenOther() {
  const room = useRoom();
  return (
    <button type="button" onClick={() => room.openRow("other")}>
      Open another line
    </button>
  );
}
function Room({ over }: { over: Over }) {
  const add = useAddPlayers({ ...BASE, ...over });
  return (
    <RoomCard kicker="Set up · step 3 of 5" title="Entries" state="Open" saves={{ ...add.saves, other: OTHER }} dock={<Dock line={{ says: "Nobody has entered yet." }} press={add.dockPress} />}>
      <AddPlayers {...add.fold} />
      <OpenOther />
    </RoomCard>
  );
}

const NBSP = String.fromCharCode(160);
const read = (words: string) => words.split(NBSP).join(" ").replaceAll("&#x27;", "'").replaceAll("&amp;", "&");
const html = (over: Over = {}) => read(renderToStaticMarkup(<Room over={over} />));

let card: Awaited<ReturnType<typeof pressable>>;
const open = async (over: Over = {}) => (card = await pressable(<Room over={over} />));
/** The page is drawn again with what the club holds now, as after any save on any desk. */
const drawnAgain = (over: Over = {}) => card.show(<Room over={over} />);
const answered = () => act(async () => {});
/** A press whose answer never comes asks the club before it says so: more than one turn. */
const settled = async () => {
  for (let i = 0; i < 6; i++) await answered();
};
const said = () => read(card.text());
const buttons = () => card.box.all().filter((n) => n.nodeName === "BUTTON");
const control = (name: string | RegExp) =>
  card.find(String(name), (n) => {
    // A press with an icon has a space before its words.
    const words = read(n.getAttribute("aria-label") ?? n.textContent).trim();
    return n.nodeName === "BUTTON" && (typeof name === "string" ? words === name : name.test(words));
  });
const press = (name: string | RegExp) => card.press(control(name));
const offered = (name: string | RegExp) => buttons().some((n) => (typeof name === "string" ? read(n.textContent).trim() === name : name.test(read(n.textContent).trim())));
const boxes = (kind: string) => card.box.all().filter((n) => n.nodeName === "INPUT" && n.props.type === kind);
/** A box, a radio or a tick by its own name and, for one of a group, its value. */
const named = (name: string, value?: string) =>
  card.find(`${name}${value === undefined ? "" : `=${value}`}`, (n) => (n.nodeName === "INPUT" || n.nodeName === "SELECT") && n.props.name === name && (value === undefined || n.props.value === value));
const has = (name: string) => card.box.all().some((n) => (n.nodeName === "INPUT" || n.nodeName === "SELECT") && n.props.name === name);
const type = (box: Pressable, value: string) => card.fire(box, "onChange", { target: { value } });
const pick = (name: string, value: string) => card.fire(named(name, value), "onChange");
const tick = (id: string) => card.fire(named("add-member", id), "onChange");
const ticked = () => boxes("checkbox").filter((n) => n.props.name === "add-member" && n.props.checked === true).map((n) => n.props.value);
const ways = () => boxes("radio").filter((n) => n.props.name === "add-way").map((n) => n.props.value);
const withRole = (role: string) => card.box.all().filter((n) => n.props.role === role && n.textContent.trim() !== "").map((n) => read(n.textContent).trim());
const names = () => server.sent.map(([action]) => action);
const WHOLE = "Add all 2 members to Winter Medal";
const lost = () => new TypeError("Failed to fetch");
/** A finger, or a mouse: what the browser says of the pointer. */
const pointer = (coarse: boolean) =>
  Object.defineProperty(globalThis, "matchMedia", {
    value: (query: string) => ({ matches: coarse && query === "(pointer: coarse)", addEventListener: () => {}, removeEventListener: () => {} }),
    configurable: true,
    writable: true,
  });

beforeEach(() => {
  server.answers = {};
  server.sent = [];
  server.held = null;
});
afterEach(() => {
  card?.close();
  Reflect.deleteProperty(globalThis, "matchMedia");
});

describe("the fold", () => {
  it("is open when nobody is in, on the club's members, and its press says it is open", async () => {
    await open();
    expect(control(/^Add players/).props["aria-expanded"]).toBe(true);
    expect(named("add-way", "members").props.checked).toBe(true);
    expect(ticked()).toEqual([]);
    expect(boxes("checkbox").filter((n) => n.props.name === "add-member")).toHaveLength(2);
  });

  it("is closed once somebody is in: it says what it holds and draws none of it; a press opens it", async () => {
    await open({ entered: 3 });
    expect(control(/^Add players/).props["aria-expanded"]).toBe(false);
    expect(said()).toContain("From the club's members, somebody new, or a file");
    expect(ways()).toEqual([]);
    press(/^Add players/);
    expect(ways()).toHaveLength(3);
  });

  it("stays as it was left when somebody goes in while it is open: the next names are still under the thumb", async () => {
    await open();
    drawnAgain({ entered: 1, members: [{ ...AVERY, entered: true }, BLAKE] });
    expect(control(/^Add players/).props["aria-expanded"]).toBe(true);
  });

  it("THREE WAYS IN POINTER ORDER: a mouse has the file second, a finger has somebody new second; never by the device's name", async () => {
    pointer(false);
    await open();
    expect(ways()).toEqual(["members", "file", "new"]);
    card.close();
    pointer(true);
    await open();
    expect(ways()).toEqual(["members", "new", "file"]);
    // The server cannot know the pointer: it draws a desk's order, and the browser puts it right.
    expect(html().indexOf("From a file")).toBeLessThan(html().indexOf("Somebody new"));
  });

  it("draws the way that is chosen and no other, and the file way is the room's own", async () => {
    await open();
    expect(has("new-name")).toBe(false);
    pick("add-way", "file");
    expect(said()).toContain("The file way, as the room hands it in.");
    expect(boxes("checkbox")).toHaveLength(0);
    pick("add-way", "new");
    expect(has("new-name")).toBe(true);
    expect(said()).not.toContain("The file way, as the room hands it in.");
  });

  it("with no file way handed in, there are two ways and no word of a file", async () => {
    await open({ file: undefined });
    expect(ways()).toEqual(["members", "new"]);
    expect(said()).not.toContain("file");
  });

  it("A HELPER WHO MAY NOT ADD sees no fold, no way in and no press in the dock", async () => {
    await open({ may: { add: false } });
    expect(offered(/^Add players/)).toBe(false);
    expect(offered(WHOLE)).toBe(false);
    expect(ways()).toEqual([]);
    card.close();
    // CONTROL: the same room for somebody who may.
    await open();
    expect(offered(/^Add players/)).toBe(true);
    expect(offered(WHOLE)).toBe(true);
  });

  it("no button here is filled: the one primary is the dock's", () => {
    const src = stripComments(readSource("src/components/players/AddPlayers.tsx"));
    expect(src, "CONTROL: the file is read").toContain("r-press");
    expect(src).not.toMatch(/btn-primary|c-primary/);
    expect(src).not.toMatch(/someone/i);
  });

  it("every box, tick and choice has a name, on every way", async () => {
    expect(unnamedControls(html())).toEqual([]);
    await open({ addFlight: "offered", flights: [{ id: "f-a", label: "Flight A" }] });
    pick("add-way", "new");
    const drawn = boxes("text").length + boxes("email").length + boxes("tel").length;
    expect(drawn, "CONTROL: the form is drawn").toBeGreaterThan(4);
    for (const n of card.box.all().filter((b) => (b.nodeName === "INPUT" && b.props.type !== "radio") || b.nodeName === "SELECT")) {
      expect(n.props.id ?? n.props["aria-label"], `a box named ${String(n.props.name)} has no id for its caption`).toBeTruthy();
    }
  });
});

describe("club members", () => {
  it("NOBODY ON THE ROSTER: says so, offers 'Import members', and the dock has no press for a roster that is not there", async () => {
    await open({ members: [] });
    expect(said(), "a club's first field comes from its file, so that way is the one drawn").toContain("The file way, as the room hands it in.");
    pick("add-way", "members");
    expect(said()).toContain("The roster is empty.");
    expect(offered(/Import members/)).toBe(true);
    expect(offered(/^Add all/)).toBe(false);
    expect(boxes("checkbox")).toHaveLength(0);
    expect(boxes("search")).toHaveLength(0);
  });

  it("NOBODY ON THE ROSTER, BY TOUCH: starts on one player by hand, and stays there when that player makes the roster one long", async () => {
    pointer(true);
    await open({ members: [] });
    expect(named("add-way", "new").props.checked).toBe(true);
    expect(has("new-name")).toBe(true);
    drawnAgain({ entered: 1, members: [{ ...AVERY, entered: true }] });
    expect(named("add-way", "new").props.checked).toBe(true);
  });

  it("EVERYBODY ALREADY ENTERED: nobody is left to tick, it says so, and never that there are no members", async () => {
    await open({ entered: 2, members: CLUB.map((m) => ({ ...m, entered: true })) });
    press(/^Add players/);
    expect(said()).toContain(NOBODY_LEFT_TO_ADD);
    expect(said()).not.toContain("The roster is empty.");
    expect(boxes("checkbox")).toHaveLength(0);
  });

  it("TWO MEMBERS OF ONE NAME: two rows told apart by their numbers; the one press leaves both out and names them before it is pressed", async () => {
    const father = member("t1", "Zz Tom Hale", { memberNumber: "101", leftOut: "twin" });
    const son = member("t2", "Zz Tom Hale", { memberNumber: "102", leftOut: "twin" });
    await open({ members: [AVERY, BLAKE, father, son] });
    expect(said()).toContain("#101");
    expect(said()).toContain("#102");
    expect(said()).toContain("Same name as another member on the roster, and no email to tell them apart: Zz Tom Hale, Zz Tom Hale");
    press(WHOLE);
    await settled();
    expect(server.sent).toEqual([["addWholeRosterToEvent", ["a", "b"]]]);
  });

  it("and once somebody is in, 'Select all' would put both in: it is said first", async () => {
    const father = member("t1", "Zz Tom Hale", { memberNumber: "101", leftOut: "twin" });
    const son = member("t2", "Zz Tom Hale", { memberNumber: "102", leftOut: "twin" });
    await open({ entered: 1, members: [{ ...AVERY, entered: true }, BLAKE, father, son] });
    press(/^Add players/);
    expect(said()).toContain(beforeSelectAll(2));
    // CONTROL: while the one press is offered it leaves them out itself, and the line is not drawn.
    card.close();
    await open({ members: [AVERY, BLAKE, father, son] });
    expect(said()).not.toContain(beforeSelectAll(2));
  });

  it("A MEMBER WITH NO HANDICAP is ticked like anybody, and the row says 'No handicap', never 0.0", async () => {
    await open({ members: [AVERY, member("n", "Zz Noor Finch", { handicap: 0, handicapSource: "none" })] });
    expect(said()).toContain("No handicap");
    expect(said()).not.toContain("0.0");
    tick("n");
    expect(ticked()).toEqual(["n"]);
  });

  it("ticks are a line of the room: the dock counts them, Add sends WHO, says how many went in, and the ticks go", async () => {
    server.answers.addMembersToEvent = ADDED;
    await open();
    tick("a");
    expect(offered("Add 1 member to Winter Medal")).toBe(true);
    expect(offered(WHOLE), "two filled buttons").toBe(false);
    tick("b");
    press("Add 2 members to Winter Medal");
    await settled();
    expect(server.sent).toEqual([["addMembersToEvent", ["a", "b"]]]);
    expect(withRole("status").join(" ")).toContain("Added 2.");
    expect(ticked()).toEqual([]);
    expect(offered("Cancel")).toBe(false);
  });

  it("Cancel takes the ticks off and sends nothing", async () => {
    await open();
    tick("a");
    press("Cancel");
    expect(ticked()).toEqual([]);
    expect(server.sent).toEqual([]);
  });

  it("A SAVE REFUSED: the club's sentence is an alert over the button, the ticks stay, and nobody is called added", async () => {
    server.answers.addMembersToEvent = { ...NOBODY, ok: false, error: AFTER_THE_START };
    await open();
    tick("a");
    press("Add 1 member to Winter Medal");
    await settled();
    expect(withRole("alert")).toEqual([AFTER_THE_START]);
    expect(ticked()).toEqual(["a"]);
    expect(said()).not.toContain("Added");
  });

  it("A SAVE WITH NO ANSWER: nobody can tell, it says pressing again is safe, and the ticks stay to be pressed again", async () => {
    server.answers.addMembersToEvent = lost();
    await open();
    tick("a");
    press("Add 1 member to Winter Medal");
    await settled();
    expect(withRole("alert")).toEqual([PRESS_IT_AGAIN]);
    expect(said()).not.toContain("Added");
    expect(ticked()).toEqual(["a"]);
    server.answers.addMembersToEvent = { ...ADDED, added: 0, skipped: 1 };
    server.sent = [];
    press("Add 1 member to Winter Medal");
    await settled();
    // It had gone in: the second press enters nobody twice, and says where they are.
    expect(server.sent).toEqual([["addMembersToEvent", ["a"]]]);
    expect(withRole("alert")).toEqual(["Added 0 · 1 already in the field."]);
  });

  it("THE FIELD FULL: the ones who wait are said, and waiting is entered", async () => {
    server.answers.addMembersToEvent = { ...ADDED, added: 0, waitlisted: 2 };
    await open({ places: 0, entered: 60, members: CLUB });
    press(/^Add players/);
    tick("a");
    tick("b");
    press("Add 2 members to Winter Medal");
    await settled();
    expect(withRole("status").join(" ")).toContain("Added 0 · 2 waitlisted.");
    expect(withRole("alert")).toEqual([]);
  });

  it("a tick is not taken while another line holds a change nobody has saved: the dock says so", async () => {
    await open();
    press("Open another line");
    tick("a");
    expect(ticked()).toEqual([]);
    expect(said()).toContain(BLOCKED_LINE);
  });

  it("A SEARCH OVER 200: all 200 can be ticked, a search finds one, and 'Select all matching' ticks only what was found", async () => {
    const club = Array.from({ length: 200 }, (_, i) => member(`m${i}`, `Zz Member ${String(i).padStart(3, "0")}`));
    await open({ members: club });
    expect(boxes("checkbox").filter((n) => n.props.name === "add-member")).toHaveLength(200);
    type(named("find-member"), "member 117");
    expect(boxes("checkbox").filter((n) => n.props.name === "add-member").map((n) => n.props.value)).toEqual(["m117"]);
    card.fire(named("add-all-found"), "onChange");
    expect(ticked()).toEqual(["m117"]);
    expect(offered("Add 1 member to Winter Medal")).toBe(true);
    type(named("find-member"), "nobody of that name");
    expect(said()).toContain("No members match that search.");
    // What was ticked is still ticked, though the search hides it: the dock still counts it.
    expect(offered("Add 1 member to Winter Medal")).toBe(true);
  });

  it("A NAME OF 40 LETTERS is on the page whole, and nothing in the sheet may cut it or scroll sideways", () => {
    const long = "Zz Maria-Magdalena Fitzgerald-Montgomery";
    expect(html({ members: [member("l", long), AVERY] })).toContain(`>${long}<`);
    const sheet = stripComments(readSource("src/components/players/add-players.css"));
    expect(sheet, "CONTROL: the sheet is read").toContain(".a-name");
    expect(sheet).not.toMatch(/text-overflow|white-space:\s*nowrap|line-clamp|overflow-x:\s*(auto|scroll)/);
    expect(sheet).toMatch(/\.a-name\s*\{[^}]*overflow-wrap:\s*anywhere/);
  });
});

describe("the whole roster, in the dock", () => {
  it("one press while nobody is in: it says how many before, sends WHO in the roster's order, and says how many went in", async () => {
    server.answers.addWholeRosterToEvent = ADDED;
    await open();
    expect(said()).toContain("One press puts 2 members in the field. Nobody is sent a message.");
    press(WHOLE);
    await settled();
    expect(server.sent).toEqual([["addWholeRosterToEvent", ["a", "b"]]]);
    expect(withRole("status").join(" ")).toContain("Added 2 members to the field.");
    expect(withRole("alert")).toEqual([]);
  });

  it("is not the dock's press once somebody is in, nor after the list is shut by publishing", async () => {
    await open({ entered: 1 });
    expect(offered(WHOLE)).toBe(false);
    card.close();
    await open({ doors: { ...OPEN_DOORS, bulk: "A list is not added once the tournament is published." } });
    expect(offered(WHOLE)).toBe(false);
    // The ticks are a day-of act and stay.
    expect(boxes("checkbox").filter((n) => n.props.name === "add-member")).toHaveLength(2);
  });

  it("THE WHOLE ROSTER PRESSED TWICE before its answer is sent once, and says 'Adding…' meanwhile", async () => {
    let answer = () => {};
    server.held = new Promise<void>((done) => (answer = done));
    server.answers.addWholeRosterToEvent = ADDED;
    await open();
    press(WHOLE);
    await answered();
    expect(offered("Adding…")).toBe(true);
    press("Adding…");
    await answered();
    expect(names()).toEqual(["addWholeRosterToEvent"]);
    answer();
    await settled();
    expect(names()).toEqual(["addWholeRosterToEvent"]);
  });

  it("two presses that land before the screen is drawn again are one: the button they both pressed said nothing was out", async () => {
    server.answers.addWholeRosterToEvent = ADDED;
    await open();
    // The handler as it was drawn, pressed twice in one turn: neither press has seen "Adding…".
    const asDrawn = control(WHOLE).props.onClick;
    act(() => {
      asDrawn?.({});
      asDrawn?.({});
    });
    await settled();
    expect(names()).toEqual(["addWholeRosterToEvent"]);
  });

  it("and pressed again after it answered, on a screen not yet drawn again: the club says nobody was added, as a refusal and never a tick", async () => {
    server.answers.addWholeRosterToEvent = ADDED;
    await open();
    press(WHOLE);
    await settled();
    server.answers.addWholeRosterToEvent = { ...NOBODY, alreadyIn: 2 };
    press(WHOLE);
    await settled();
    expect(names()).toEqual(["addWholeRosterToEvent", "addWholeRosterToEvent"]);
    expect(withRole("alert")).toEqual(["Nobody was added. Everybody who can go in is already in."]);
    expect(withRole("status").join(" ")).not.toContain("Added 2 members");
  });

  it("A SAVE WITH NO ANSWER: it cannot tell whether they went in, says pressing again is safe, and never says they were added", async () => {
    server.answers.addWholeRosterToEvent = lost();
    await open();
    press(WHOLE);
    await settled();
    expect(withRole("alert")).toEqual([PRESS_IT_AGAIN]);
    expect(said()).not.toContain("Added");
    expect(offered(WHOLE), "the press is still there to press again").toBe(true);
  });

  it("A SAVE REFUSED: the club's own sentence, over the button", async () => {
    server.answers.addWholeRosterToEvent = { ...NOBODY, ok: false, error: AFTER_THE_START };
    await open();
    press(WHOLE);
    await settled();
    expect(withRole("alert")).toEqual([AFTER_THE_START]);
  });

  it("the roster changed under the screen: said calmly beside the list, never as an alert, and the fold is open on it", async () => {
    server.answers.addWholeRosterToEvent = { ...NOBODY, ok: false, error: wholeRosterChanged(3) };
    await open();
    pick("add-way", "new");
    press(WHOLE);
    await settled();
    expect(withRole("alert")).toEqual([]);
    expect(withRole("status")).toContain(wholeRosterChanged(3));
    expect(named("add-way", "members").props.checked).toBe(true);
  });

  it("who the press left out is named under its answer, each with the reason", async () => {
    server.answers.addWholeRosterToEvent = { ...ADDED, leftOut: [{ name: "Zz Mina Roe", why: "mobile" }] };
    await open();
    press(WHOLE);
    await settled();
    expect(said()).toContain("Not added");
    expect(said()).toContain("Needs a mobile number, which this tournament asks for: Zz Mina Roe");
  });
});

describe("add somebody new", () => {
  const someNew = async (over: Over = {}) => {
    await open(over);
    pick("add-way", "new");
  };

  it("has its eleven lines, and typing in it opens the room's line: the dock's Add with Cancel beside it", async () => {
    await someNew({ addFlight: "offered", flights: [{ id: "f-a", label: "Flight A" }] });
    for (const box of ["new-name", "new-standing", "new-email", "new-phone", "new-source", "new-handicap", "new-ghin", "new-kind", "new-club", "new-flight"]) {
      expect(card.box.all().some((n) => n.props.name === box), `no ${box}`).toBe(true);
    }
    // The eleventh is folded until somebody needs it.
    expect(has("new-body")).toBe(false);
    press("Visitor from another country?");
    expect(has("new-body")).toBe(true);
    expect(offered("Add to field")).toBe(false);
    type(named("new-name"), "Zz Tess Marlow");
    expect(offered("Add to field")).toBe(true);
    expect(offered("Cancel")).toBe(true);
    expect(offered(WHOLE), "two filled buttons").toBe(false);
  });

  it("sends the old screen's payload, says who was added, empties the boxes and closes the line", async () => {
    await someNew();
    type(named("new-name"), "Zz Tess Marlow");
    type(named("new-email"), "tess@example.invalid");
    type(named("new-handicap"), "12.4");
    press("Add to field");
    await settled();
    expect(server.sent).toEqual([
      [
        "addSignup",
        {
          name: "Zz Tess Marlow",
          handicap: 12.4,
          standing: "member",
          email: "tess@example.invalid",
          phone: "",
          ghin: "",
          handicapBodyId: "",
          homeClub: "",
          handicapSource: "manual",
          handicapType: "18",
          flightId: undefined,
          reserve: undefined,
        },
      ],
    ]);
    expect(withRole("status").join(" ")).toContain("Zz Tess Marlow added.");
    expect(named("new-name").props.value).toBe("");
    expect(offered("Cancel")).toBe(false);
  });

  it("under way it is a late entry, and what the club says is left to do is said with it", async () => {
    server.answers.addSignup = { ok: true, said: "Give them a tee time on Tee times." };
    await someNew({ underWay: true });
    type(named("new-name"), "Zz Tess Marlow");
    press("Add late entry");
    await settled();
    expect(withRole("status").join(" ")).toContain("Zz Tess Marlow added. Give them a tee time on Tee times.");
  });

  it("no name is refused where it was pressed, and nothing is sent", async () => {
    await someNew();
    type(named("new-club"), "Zz Links");
    press("Add to field");
    await settled();
    expect(withRole("alert")).toEqual(["Enter a player name."]);
    expect(server.sent).toEqual([]);
  });

  it("A NEW NAME THAT IS ALREADY ENTERED, or THAT IS A MEMBER: the club's own sentence as an alert; what was typed stays typed and the line stays open", async () => {
    const already = "Zz Tess Marlow is already in the field with that email.";
    server.answers.addSignup = { ok: false, error: already };
    await someNew();
    type(named("new-name"), "Zz Tess Marlow");
    type(named("new-email"), "tess@example.invalid");
    press("Add to field");
    await settled();
    expect(withRole("alert")).toEqual([already]);
    expect(named("new-name").props.value).toBe("Zz Tess Marlow");
    expect(named("new-email").props.value).toBe("tess@example.invalid");
    expect(offered("Add to field")).toBe(true);
    expect(said()).not.toContain("Marlow added.");
    // Typing again takes the refusal away: it was about what was there before.
    type(named("new-email"), "tess2@example.invalid");
    expect(withRole("alert")).toEqual([]);
  });

  it("A SAVE WITH NO ANSWER: it may have gone through, says so, is never called added, and what was typed stays", async () => {
    server.answers.addSignup = lost();
    await someNew();
    type(named("new-name"), "Zz Tess Marlow");
    press("Add to field");
    await settled();
    expect(withRole("alert").join(" ")).toContain("we cannot tell whether this went through");
    expect(said()).not.toContain("Marlow added.");
    expect(named("new-name").props.value).toBe("Zz Tess Marlow");
    expect(offered("Add to field")).toBe(true);
  });

  it("the boxes are shut while the add is out, and it is sent once however often Enter is pressed", async () => {
    let answer = () => {};
    server.held = new Promise<void>((done) => (answer = done));
    await someNew();
    type(named("new-name"), "Zz Tess Marlow");
    press("Add to field");
    await answered();
    expect(isShut(named("new-name"))).toBe(true);
    expect(offered("Adding…")).toBe(true);
    press("Adding…");
    await answered();
    answer();
    await settled();
    expect(names()).toEqual(["addSignup"]);
  });

  it("SOMEBODY TYPING WHEN THE PAGE IS DRAWN AGAIN keeps every letter, the line and its Add", async () => {
    await someNew();
    type(named("new-name"), "Zz Tess Mar");
    pick("new-standing", "guest");
    drawnAgain({ entered: 4, members: [{ ...AVERY, entered: true }, BLAKE], places: 12 });
    expect(named("new-name").props.value).toBe("Zz Tess Mar");
    expect(named("new-standing", "guest").props.checked).toBe(true);
    expect(offered("Add to field")).toBe(true);
    expect(control(/^Add players/).props["aria-expanded"]).toBe(true);
  });

  it("a way is not left, and the fold is not folded, over a name nobody has added: the dock says so", async () => {
    await someNew();
    type(named("new-name"), "Zz Tess Marlow");
    pick("add-way", "members");
    expect(named("add-way", "new").props.checked).toBe(true);
    expect(said()).toContain(BLOCKED_LINE);
    press(/^Add players/);
    expect(control(/^Add players/).props["aria-expanded"]).toBe(true);
    // CONTROL: cancelled, both are free again.
    press("Cancel");
    pick("add-way", "members");
    expect(named("add-way", "members").props.checked).toBe(true);
  });

  it("a guest is asked for no email and no mobile, and is sent with neither", async () => {
    await someNew();
    type(named("new-name"), "Zz Gil Ash");
    type(named("new-email"), "gil@example.invalid");
    pick("new-standing", "guest");
    expect(has("new-email")).toBe(false);
    expect(has("new-phone")).toBe(false);
    press("Add to field");
    await settled();
    expect(server.sent[0][1]).toMatchObject({ name: "Zz Gil Ash", standing: "guest", email: "", phone: "" });
  });

  it("THE FIELD FULL: said before the press that a new name goes to the waiting list; with places left it is not", async () => {
    await open({ places: 0, entered: 60 });
    press(/^Add players/);
    pick("add-way", "new");
    expect(said()).toContain(FIELD_FULL_NEW);
    card.close();
    await someNew({ places: 3 });
    expect(said()).not.toContain(FIELD_FULL_NEW);
  });

  it("ENTRIES CLOSED OR THE FIELD LOCKED AFTER THE START: no box and no tick is offered, the rule's sentence stands in their place, and the dock has no press", async () => {
    await open({ doors: { ...OPEN_DOORS, add: AFTER_THE_START, bulk: AFTER_THE_START } });
    expect(offered(WHOLE)).toBe(false);
    expect(boxes("checkbox")).toHaveLength(0);
    expect(said()).toContain(AFTER_THE_START);
    pick("add-way", "new");
    expect(has("new-name")).toBe(false);
    expect(said()).toContain(AFTER_THE_START);
    // Nothing was pressed, so nothing is an alert.
    expect(withRole("alert")).toEqual([]);
  });

  it("locked while somebody is typing a name: the boxes go, the dock has no Add, and it is said that the line was fixed", async () => {
    await someNew();
    type(named("new-name"), "Zz Tess Marlow");
    drawnAgain({ doors: { ...OPEN_DOORS, add: AFTER_THE_START, bulk: AFTER_THE_START } });
    await answered();
    expect(has("new-name")).toBe(false);
    expect(offered("Add to field")).toBe(false);
    expect(said()).toContain(FIXED_WHILE_OPEN);
    expect(server.sent).toEqual([]);
  });

  it("and locked with nothing open: not a word is said about a line nobody had", async () => {
    await someNew();
    drawnAgain({ doors: { ...OPEN_DOORS, add: AFTER_THE_START, bulk: AFTER_THE_START } });
    await answered();
    expect(said()).not.toContain(FIXED_WHILE_OPEN);
  });

  it("a launched round robin: the entry needs its flight, the door asked is the flight's, and the flight goes with the entry", async () => {
    const flights = [{ id: "f-a", label: "Flight A", tee: "White" }];
    await someNew({ underWay: true, addFlight: "required", flights, doors: { ...OPEN_DOORS, add: AFTER_THE_START } });
    type(named("new-name"), "Zz Tess Marlow");
    press("Add late entry");
    await settled();
    expect(withRole("alert")).toEqual([AFTER_THE_START]);
    expect(server.sent).toEqual([]);
    type(named("new-flight"), "f-a");
    press("Add late entry");
    await settled();
    expect(server.sent[0][1]).toMatchObject({ name: "Zz Tess Marlow", flightId: "f-a" });
  });

  it("a knockout whose draw is made takes a reserve: offered only there, never filled, and sent as one", async () => {
    await someNew();
    expect(offered("Add as a reserve")).toBe(false);
    card.close();
    await someNew({ offerReserve: true });
    type(named("new-name"), "Zz Rae Holt");
    press("Add as a reserve");
    await settled();
    expect(server.sent[0][1]).toMatchObject({ name: "Zz Rae Holt", reserve: true });
    // CONTROL: its door shut, it is not offered.
    card.close();
    await someNew({ offerReserve: true, doors: { ...OPEN_DOORS, reserve: "The draw is not made yet." } });
    expect(offered("Add as a reserve")).toBe(false);
  });
});

describe("the sheet", () => {
  const sheet = stripComments(readSource("src/components/players/add-players.css"));
  const selectors = [...sheet.matchAll(/(^|[{}])\s*([^{}@]+)\{/g)].flatMap((m) => m[2].split(",").map((s) => s.trim())).filter((s) => s !== "" && !/^(from|to|\d+%)$/.test(s));

  it("every rule is inside the card's look, and every colour is a token", () => {
    expect(selectors.length, "CONTROL: the rules are read").toBeGreaterThan(10);
    expect(selectors.filter((s) => !s.startsWith('[data-look="card"]'))).toEqual([]);
    expect(sheet.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g) ?? []).toEqual([]);
  });

  it("a member's row is 48 high, a box 48, a quiet press 44; nothing is dimmed, and no words are under 13 px", () => {
    expect(sheet).toMatch(/\.a-member\s*\{[^}]*min-height:\s*48px/);
    expect(sheet).toMatch(/\.a-box (?:input|select)[^{]*\{[^}]*min-height:\s*48px/);
    expect(sheet).toMatch(/\.a-fold-press\s*\{[^}]*min-height:\s*48px/);
    expect(sheet).not.toMatch(/opacity\s*:/);
    const sizes = [...sheet.matchAll(/font-size:\s*([\d.]+)px/g)].map((m) => Number(m[1]));
    expect(sizes.length, "CONTROL").toBeGreaterThan(3);
    expect(sizes.filter((n) => n < 13)).toEqual([]);
  });

  it("the two-across boxes come with the card's width, never the screen's, and the members' list scrolls down, never sideways", () => {
    expect(sheet).toMatch(/@container \(min-width: 520px\)/);
    expect(sheet).not.toMatch(/@media \((min|max)-width/);
    expect(sheet).toMatch(/\.a-members\s*\{[^}]*overflow-y:\s*auto/);
  });
});
