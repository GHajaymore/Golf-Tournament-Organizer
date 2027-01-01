import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

/** What each action answers, and what it was sent. */
const server = vi.hoisted(() => ({
  answers: {} as Record<string, unknown>,
  sent: [] as [string, ...unknown[]][],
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
              const answer = server.answers[key] ?? { ok: true };
              if (answer instanceof Error) throw answer;
              return answer;
            }
          : undefined,
    },
  ) as Record<string, unknown>;
}
vi.mock("@/app/actions/player-index", actionModule);
vi.mock("@/app/actions/tournament", actionModule);
// A plain link: `next/link` watches the window, and there is none here.
vi.mock("@/components/RoomLink", () => ({ default: ({ children, ...rest }: React.ComponentProps<"a">) => <a {...rest}>{children}</a> }));

import { FieldList, useFieldList, type FieldListInput } from "@/components/players/FieldList";
import { BLOCKED_LINE, Dock } from "@/components/room/Dock";
import { FIXED_WHILE_OPEN, RoomCard } from "@/components/room/RoomCard";
import type { RowMore } from "@/components/players/FieldRowMore";
import type { FieldPlayer } from "@/lib/domain/field-rows";
import { STAFF_HANDICAP_REFUSAL } from "@/lib/domain/registration-intake";
import { FORM_MAY_NOT_HAVE_SAVED } from "@/lib/domain/typed-box";
import { act, isShut, pressable, type Pressable } from "./pressable";
import { readSource, stripComments } from "./source";
import { unnamedControls } from "./unnamed-controls";

/**
 * THE ONE LIST OF PLAYERS, PRESSED (S3 of K7, piece E2; the UI/UX Lead's design of 27 Dec 2026). The hard cases, written before the
 * list was. A row opens in place through the room's one open row; its Save is the dock's; it asks the two doors the old screen asks
 * (`setPlayerIndex`, `updateSignup`), with what the box showed when the typing began, kept by `useSeenFigures().press`. What a row
 * says and the order of the rows is `domain/__tests__/field-rows.test.ts`. Nothing is laid out here: widths are the browser's.
 */

const player = (id: string, name: string, over: Partial<FieldPlayer> = {}): FieldPlayer => ({
  id,
  name,
  status: "confirmed",
  handicap: 12.4,
  handicapType: "18",
  handicapSource: "manual",
  seed: 0,
  email: "",
  teeId: null,
  inheritedTee: "",
  flight: "",
  standing: "member",
  ...over,
});
const TESS = player("tess", "Zz Tess Marlow", { email: "tess@example.invalid", flight: "Flight A" });
const UNA = player("una", "Zz Una Reid", { handicap: 20.1, teeId: "t-red" });
const FIELD = [TESS, UNA];
const NOTE = { id: "field", says: "The field was fixed when the first score came in.", wayOut: null };
const OPEN_DOORS = { index: null, edit: null };
const AFTER_THE_START = "Players' details are fixed once the tournament is live.";
const FINISHED = "The tournament is finished: the field is as it finished.";

/** What a row does in the Entries room beside its handicap and email, with every door open and nothing of it to choose. */
const MORE: RowMore = {
  eventName: "Zz Autumn Medal",
  archived: false,
  tees: null,
  flights: null,
  out: { label: "Withdraw", answer: "withdrawn", door: null, asks: (p) => `Withdraw ${p.name}?` },
  pending: { approve: null, decline: null, netEvent: true },
  ticks: null,
  turn: 0,
};

type Over = Partial<Omit<FieldListInput, "players">>;
function Room({ players, over, shown }: { players: readonly FieldPlayer[]; over: Over; shown: { all: number } }) {
  const field = useFieldList({
    players,
    tees: [
      { id: "t-white", name: "White" },
      { id: "t-red", name: "Red" },
    ],
    defaultTeeName: "White",
    seeded: false,
    showTees: true,
    showFlight: true,
    doors: OPEN_DOORS,
    may: { index: true, details: true },
    lockNote: "field",
    filter: null,
    onShowAll: () => void (shown.all += 1),
    ...over,
  });
  return (
    <RoomCard kicker="Set up · step 3 of 5" title="Entries" state="Open" saves={field.saves} lockNotes={[NOTE]} dock={<Dock line={{ says: "Entries close Fri 15 Jan" }} press={null} />}>
      <FieldList {...field.list} />
    </RoomCard>
  );
}

const NBSP = String.fromCharCode(160);
const read = (words: string) => words.split(NBSP).join(" ").replaceAll("&#x27;", "'").replaceAll("&amp;", "&");
const html = (players: readonly FieldPlayer[] = FIELD, over: Over = {}) => read(renderToStaticMarkup(<Room players={players} over={over} shown={{ all: 0 }} />));
const words = (markup: string) => markup.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");

let card: Awaited<ReturnType<typeof pressable>>;
let shown = { all: 0 };
const open = async (players: readonly FieldPlayer[] = FIELD, over: Over = {}) => (card = await pressable(<Room players={players} over={over} shown={shown} />));
/** The page is drawn again with what the club holds now, as after any save on any desk. */
const drawnAgain = (players: readonly FieldPlayer[], over: Over = {}) => card.show(<Room players={players} over={over} shown={shown} />);
const answered = () => act(async () => {});
/** A press whose answer never comes asks the club before it says so: more than one turn. */
const settled = async () => {
  for (let i = 0; i < 6; i++) await answered();
};
const control = (name: string | RegExp) =>
  card.find(String(name), (n) => {
    const said = read(n.getAttribute("aria-label") ?? n.textContent);
    return n.nodeName === "BUTTON" && (typeof name === "string" ? said === name : name.test(said));
  });
const press = (name: string | RegExp) => card.press(control(name));
const offered = (name: string) => card.box.all().some((n) => n.nodeName === "BUTTON" && read(n.getAttribute("aria-label") ?? n.textContent) === name);
const boxNamed = (name: string) => card.find(name, (n) => (n.nodeName === "INPUT" || n.nodeName === "SELECT") && n.getAttribute("aria-label") === name);
const hasBox = (name: string) => card.box.all().some((n) => (n.nodeName === "INPUT" || n.nodeName === "SELECT") && n.getAttribute("aria-label") === name);
const type = (box: Pressable, value: string) => card.fire(box, "onChange", { target: { value } });
const said = () => read(card.text());
const lineOf = (id: string) => card.find(`the row of ${id}`, (n) => n.getAttribute("data-field-row") === id);
const rowsDrawn = () => card.box.all().filter((n) => n.getAttribute("data-field-row") !== null).map((n) => n.getAttribute("data-field-row"));
const editors = () => card.box.all().filter((n) => String(n.props.className ?? "") === "r-editor").length;
const withRole = (role: string) => card.box.all().filter((n) => n.props.role === role && n.textContent.trim() !== "").map((n) => read(n.textContent).trim());
const names = () => server.sent.map(([action]) => action);
const HCP = "Handicap for Zz Tess Marlow";
const KIND = "Handicap index for Zz Tess Marlow — 9-hole or 18-hole";
const EMAIL = "Email for Zz Tess Marlow";
const SEEN_TESS = { handicap: 12.4, handicapType: "18" };

beforeEach(() => {
  server.answers = {};
  server.sent = [];
  shown = { all: 0 };
});
afterEach(() => card?.close());

describe("on arrival: one list, every figure under its heading, nothing open", () => {
  it("AT A DESK the headings are #, Player, Hcp, Tees, Flight, and every row's cells are in that order", () => {
    const out = html();
    const head = [...out.slice(out.indexOf("data-field-head"), out.indexOf("data-field-row=")).matchAll(/role="columnheader"[^>]*data-col="([a-z]+)"/g)].map((m) => m[1]);
    expect(head).toEqual(["num", "player", "hcp", "tees", "flight", "press"]);
    const rows = out.split("data-field-row=").slice(1);
    expect(rows).toHaveLength(2);
    for (const row of rows) expect([...row.matchAll(/role="cell"[^>]*data-col="([a-z]+)"/g)].map((m) => m[1])).toEqual(head);
    expect(words(out)).toContain("#|Player|Hcp|Tees|Flight|");
    expect(words(out), "the second line a phone reads, then the three cells a desk does").toContain("|1|Zz Tess Marlow|12.4 · White · Flight A|12.4|White|Flight A|Change|");
    expect(words(out)).toContain("|2|Zz Una Reid|20.1 · Red|20.1|Red|");
  });

  it("an event with no tees to choose and no flights has neither heading nor cell", () => {
    const out = html(FIELD, { showTees: false, showFlight: false });
    expect(out).not.toContain('data-col="tees"');
    expect(out).not.toContain('data-col="flight"');
    expect(words(out)).toContain("#|Player|Hcp|");
  });

  it("nothing is open, no button is filled, and every control has a name", () => {
    const out = html();
    expect(out).not.toContain("r-editor");
    expect(out, "a filled button in the list").not.toContain("c-primary");
    expect(out, "the old screen's filled button").not.toContain("btn-primary");
    expect(unnamedControls(out)).toEqual([]);
    expect(out.match(/aria-label="Change Zz Tess Marlow"/g)).toHaveLength(1);
  });

  it("the count over the list is true, and is said calmly", async () => {
    await open();
    expect(withRole("status")).toContain("2 players");
    card.close();
    await open([TESS]);
    expect(withRole("status")).toContain("1 player");
  });

  it("an empty field draws no heading and no row: the room says nobody has entered", () => {
    const out = html([]);
    expect(out).not.toContain("data-field-head");
    expect(out).not.toContain("data-field-row");
  });
});

describe("the marks: words, never a colour alone", () => {
  it("NO HANDICAP: the row is lit and says 'No handicap'; a scratch golfer is neither", () => {
    const out = html([player("n", "Zz Nan Owes", { handicap: 0, handicapSource: "none" }), player("s", "Zz Sam Scratch", { handicap: 0 })]);
    const [nan, sam] = out.split("data-field-row=").slice(1);
    expect(nan).toContain("is-lit");
    expect(words(nan)).toContain("|No handicap|");
    expect(words(nan), "the stored 0 printed as a figure").not.toContain("|0|");
    expect(sam).not.toContain("is-lit");
    expect(words(sam)).toContain("|0|");
    expect(words(sam)).not.toContain("No handicap");
  });

  it("PENDING: a ring and 'Pending approval', no Change, and Accept and Decline under it", () => {
    const out = html([player("p", "Zz Pia Asks", { status: "pending" }), TESS], { more: MORE });
    const [pia, tess] = out.split("data-field-row=").slice(1);
    expect(pia).toContain("is-ringed");
    expect(words(pia)).toContain("|Pending approval|");
    expect(pia).not.toContain('aria-label="Change Zz Pia Asks"');
    expect(words(pia)).toContain("|Accept| Zz Pia Asks|Decline| Zz Pia Asks|");
    // CONTROL: a confirmed row has its Change, no ring, and nothing in its place.
    expect(tess).not.toContain("is-ringed");
    expect(tess).toContain('aria-label="Change Zz Tess Marlow"');
    expect(words(tess)).not.toContain("Accept");
  });

  it("WITHDRAWN and DISQUALIFIED say so and are not changed from here; WAITLISTED says so and is", () => {
    const out = html([player("w", "Zz Walt Out", { status: "withdrawn" }), player("d", "Zz Dan Ruled", { status: "disqualified" }), player("q", "Zz Dee Queue", { status: "waitlisted" })]);
    expect(words(out)).toContain("|Zz Walt Out|Withdrawn|");
    expect(words(out)).toContain("|Zz Dan Ruled|Disqualified|");
    expect(words(out)).toContain("|Zz Dee Queue|Waitlisted|");
    expect(out).not.toContain('aria-label="Change Zz Walt Out"');
    expect(out).not.toContain('aria-label="Change Zz Dan Ruled"');
    expect(out, "CONTROL").toContain('aria-label="Change Zz Dee Queue"');
  });

  it("A GUEST is tagged, and the editor holds no email box: a guest's entry holds none", async () => {
    await open([player("g", "Zz Gil Guest", { standing: "guest" }), TESS]);
    expect(said()).toContain("Zz Gil GuestGuest");
    press("Change Zz Gil Guest");
    expect(hasBox("Handicap for Zz Gil Guest"), "CONTROL: the editor is open").toBe(true);
    expect(card.box.all().some((n) => n.nodeName === "INPUT" && n.props.type === "email")).toBe(false);
    press("Cancel");
    // CONTROL: a member's editor has it.
    press("Change Zz Tess Marlow");
    expect(hasBox(EMAIL)).toBe(true);
  });

  it("A NAME OF 40 LETTERS is on the page whole, and nothing in the sheet may cut it", () => {
    const long = "Zz Maria-Magdalena Fitzgerald-Montgomery";
    expect(html([player("m", long)])).toContain(`>${long}<`);
    const sheet = stripComments(readSource("src/components/players/entries.css"));
    expect(sheet, "CONTROL: the sheet is read").toContain(".f-name");
    expect(sheet).not.toMatch(/text-overflow|white-space:\s*nowrap|line-clamp|overflow-x:\s*(auto|scroll)/);
    expect(sheet).toMatch(/\.f-name\s*\{[^}]*overflow-wrap:\s*anywhere/);
  });

  it("TWO PLAYERS OF ONE NAME are two rows, and each Change is told from the other", async () => {
    await open([player("a", "Zz Tess Marlow", { handicap: 9 }), player("b", "Zz Tess Marlow", { handicap: 20 })]);
    expect(rowsDrawn()).toEqual(["a", "b"]);
    press("Change Zz Tess Marlow, number 2");
    expect(editors()).toBe(1);
    expect(lineOf("b").props.className).toContain("is-open");
    expect(lineOf("a").props.className, "the other of that name opened").not.toContain("is-open");
  });

  it("THE SEEDED ORDER: the rows are in seed order and the first cell is the seed", () => {
    const out = html([player("a", "Zz Abe Inn", { seed: 2 }), player("c", "Zz Cara Lowe", { seed: 1 })], { seeded: true });
    expect(words(out)).toMatch(/\|1\|Zz Cara Lowe\|.*\|2\|Zz Abe Inn\|/);
    // CONTROL: unseeded, by name.
    expect(words(html([player("a", "Zz Abe Inn", { seed: 2 }), player("c", "Zz Cara Lowe", { seed: 1 })]))).toMatch(/\|1\|Zz Abe Inn\|.*\|2\|Zz Cara Lowe\|/);
  });
});

describe("200 players and a search", () => {
  const twoHundred = Array.from({ length: 200 }, (_, i) => player(`p${i}`, `Zz Player ${String((i * 37) % 200).padStart(3, "0")}`));
  const search = () => card.find("the search box", (n) => n.nodeName === "INPUT" && n.props.type === "search");

  it("all 200 are drawn, no paging; a named player is on the screen in two actions: type, press", async () => {
    await open(twoHundred);
    expect(rowsDrawn()).toHaveLength(200);
    expect(withRole("status")).toContain("200 players");
    type(search(), "player 137");
    expect(rowsDrawn()).toEqual(["p101"]);
    expect(withRole("status"), "the count over the list").toContain("Showing 1 of 200");
    press("Change Zz Player 137");
    expect(hasBox("Handicap for Zz Player 137")).toBe(true);
  });

  it("'Show all' puts all 200 back, empties the box and tells the room to drop its filter", async () => {
    await open(twoHundred);
    type(search(), "player 137");
    press("Show all");
    expect(rowsDrawn()).toHaveLength(200);
    expect(search().props.value).toBe("");
    expect(shown.all).toBe(1);
    expect(offered("Show all"), "offered with nothing to undo").toBe(false);
  });

  it("a search that finds nobody says what was typed, and the way back", async () => {
    await open(twoHundred);
    type(search(), "Quill");
    expect(rowsDrawn()).toEqual([]);
    expect(said()).toContain("Nobody matches Quill.");
    expect(offered("Show all")).toBe(true);
  });

  it("the room's filter narrows the list, the count says so, and a search is inside it", async () => {
    await open([...twoHundred.slice(0, 20), player("w", "Zz Player Wait", { status: "waitlisted" })], { filter: "waitlisted" });
    expect(rowsDrawn()).toEqual(["w"]);
    expect(withRole("status")).toContain("Showing 1 of 21");
    expect(offered("Show all")).toBe(true);
  });

  it("a row somebody has open stays on the screen when a search would leave it out: what is typed in it is never hidden", async () => {
    await open(twoHundred);
    press("Change Zz Player 137");
    type(boxNamed("Handicap for Zz Player 137"), "9.8");
    type(search(), "player 002");
    expect(rowsDrawn().sort()).toEqual(["p101", twoHundred.find((p) => p.name === "Zz Player 002")!.id].sort());
    expect(boxNamed("Handicap for Zz Player 137").props.value).toBe("9.8");
  });

  it("under thirteen players there is no search box; from thirteen there is, with a name", async () => {
    expect(html(twoHundred.slice(0, 12))).not.toContain('type="search"');
    const out = html(twoHundred.slice(0, 13));
    expect(out).toContain('type="search"');
    expect(unnamedControls(out)).toEqual([]);
  });
});

describe("a row opens in place, one at a time, and its Save is the dock's", () => {
  it("Change opens the row's boxes under it, with what the club holds; the dock is Cancel and 'Save player'", async () => {
    await open();
    press("Change Zz Tess Marlow");
    expect(editors()).toBe(1);
    expect([boxNamed(HCP).props.value, boxNamed(KIND).props.value, boxNamed(EMAIL).props.value]).toEqual(["12.4", "18", "tess@example.invalid"]);
    expect(offered("Save player")).toBe(true);
    expect(offered("Cancel")).toBe(true);
    expect(card.box.all().filter((n) => String(n.props.className ?? "") === "c-primary"), "one filled button, the dock's").toHaveLength(1);
    expect(unnamedControls(read(renderToStaticMarkup(<Room players={FIELD} over={{}} shown={shown} />)))).toEqual([]);
  });

  it("a second row opens only when the first holds nothing unsaved; then the dock says to save or cancel", async () => {
    await open();
    press("Change Zz Tess Marlow");
    press("Change Zz Una Reid");
    expect(lineOf("una").props.className, "CONTROL: a clean row gives way").toContain("is-open");
    type(boxNamed("Handicap for Zz Una Reid"), "18.0");
    press("Change Zz Tess Marlow");
    expect(lineOf("tess").props.className).not.toContain("is-open");
    expect(said()).toContain(BLOCKED_LINE);
  });

  it("the handicap: one press of setPlayerIndex, with the figure and the kind the box showed when the typing began", async () => {
    await open();
    press("Change Zz Tess Marlow");
    type(boxNamed(HCP), "9.8");
    press("Save player");
    await answered();
    expect(server.sent).toEqual([["setPlayerIndex", "tess", { index: 9.8, kind: "18", saw: SEEN_TESS, expectedFrom: 12.4, expectedKind: "18", alsoMember: false, reason: "" }]]);
    expect(said()).toContain("Zz Tess Marlow saved.");
    expect(editors(), "the row closes").toBe(0);
  });

  it("the kind alone: the figure on file, said to be the other kind, through the same door", async () => {
    await open();
    press("Change Zz Tess Marlow");
    type(boxNamed(KIND), "9");
    press("Save player");
    await answered();
    expect(server.sent).toEqual([["setPlayerIndex", "tess", { index: 12.4, kind: "9", saw: SEEN_TESS, expectedFrom: 12.4, expectedKind: "18", alsoMember: false, reason: "" }]]);
  });

  it("a plus handicap is read as a golfer writes it", async () => {
    await open();
    press("Change Zz Tess Marlow");
    type(boxNamed(HCP), "+2.4");
    press("Save player");
    await answered();
    expect((server.sent[0][2] as { index: number }).index).toBe(-2.4);
  });

  it("the email: one press of updateSignup, trimmed, with the address the box showed; the handicap nobody touched is not sent", async () => {
    await open();
    press("Change Zz Tess Marlow");
    type(boxNamed(EMAIL), "  tess.m@example.invalid ");
    press("Save player");
    await answered();
    expect(server.sent).toEqual([["updateSignup", "tess", { email: "tess.m@example.invalid", saw: { email: "tess@example.invalid" } }]]);
  });

  it("both changed: the handicap's door, then the entry's, and one 'saved'", async () => {
    await open();
    press("Change Zz Tess Marlow");
    type(boxNamed(HCP), "9.8");
    type(boxNamed(EMAIL), "tess.m@example.invalid");
    press("Save player");
    await settled();
    expect(names()).toEqual(["setPlayerIndex", "updateSignup"]);
    expect(said().split("Zz Tess Marlow saved.")).toHaveLength(2);
  });

  it("NOTHING CHANGED sends nothing and says nothing was saved; a box typed back to what it showed is not a change", async () => {
    await open();
    press("Change Zz Tess Marlow");
    type(boxNamed(HCP), "9.8");
    type(boxNamed(HCP), "12.4");
    press("Save player");
    await answered();
    expect(server.sent).toEqual([]);
    expect(said(), "called saved").not.toContain("Marlow saved.");
    expect(editors()).toBe(0);
  });

  it("a figure that is not a handicap is refused in the organizer's words, at the press, and nothing is sent; an emptied box saves nothing", async () => {
    await open();
    press("Change Zz Tess Marlow");
    type(boxNamed(HCP), "twelve");
    press("Save player");
    await answered();
    expect(server.sent).toEqual([]);
    expect(withRole("alert").join(" ")).toContain(STAFF_HANDICAP_REFUSAL["not-a-number"]);
    expect(boxNamed(HCP).props.value, "what was typed stays typed").toBe("twelve");
    type(boxNamed(HCP), "  ");
    press("Save player");
    await answered();
    expect(server.sent, "a blank is no claim, and never a scratch handicap").toEqual([]);
  });

  it("NO HANDICAP: a figure typed goes through the handicap's door; a kind chosen with no figure is a detail of the entry", async () => {
    const nan = player("n", "Zz Nan Owes", { handicap: 0, handicapSource: "none" });
    await open([nan, TESS]);
    press("Change Zz Nan Owes");
    expect(boxNamed("Handicap for Zz Nan Owes").props.value, "the stored 0 in the box").toBe("");
    type(boxNamed("Handicap for Zz Nan Owes"), "14.2");
    press("Save player");
    await answered();
    expect(server.sent).toEqual([["setPlayerIndex", "n", { index: 14.2, kind: "18", saw: { handicap: 0, handicapType: "18" }, expectedFrom: 0, expectedKind: "18", alsoMember: false, reason: "" }]]);
    server.sent = [];
    press("Change Zz Nan Owes");
    type(boxNamed("Handicap index for Zz Nan Owes — 9-hole or 18-hole"), "9");
    press("Save player");
    await answered();
    expect(server.sent).toEqual([["updateSignup", "n", { handicapType: "9", saw: { handicap: 0, handicapType: "18" } }]]);
  });

  it("Cancel puts the boxes back, sends nothing, and forgets what was seen: the next change starts from what the row shows then", async () => {
    await open();
    press("Change Zz Tess Marlow");
    type(boxNamed(HCP), "9.8");
    press("Cancel");
    expect(editors()).toBe(0);
    drawnAgain([{ ...TESS, handicap: 15 }, UNA]);
    press("Change Zz Tess Marlow");
    expect(boxNamed(HCP).props.value).toBe("15");
    type(boxNamed(HCP), "9.8");
    press("Save player");
    await answered();
    expect(server.sent[0][2]).toMatchObject({ saw: { handicap: 15, handicapType: "18" }, expectedFrom: 15 });
  });
});

describe("while a save is out, refused, or never answered", () => {
  it("A LINE'S BOXES ARE SHUT while its save is out, and open again when it is answered no", async () => {
    let answer = (_: unknown) => {};
    server.answers.setPlayerIndex = new Promise((r) => (answer = r));
    await open();
    press("Change Zz Tess Marlow");
    type(boxNamed(HCP), "9.8");
    const boxes = () => [boxNamed(HCP), boxNamed(KIND), boxNamed(EMAIL)].map(isShut);
    expect(boxes(), "CONTROL").toEqual([false, false, false]);
    press("Save player");
    await answered();
    expect(names(), "CONTROL: it is out").toEqual(["setPlayerIndex"]);
    expect(boxes()).toEqual([true, true, true]);
    expect(said()).toContain("Saving…");
    answer({ ok: false, error: "A handicap index runs from +10 to 54." });
    await answered();
    expect(boxes()).toEqual([false, false, false]);
  });

  it("A SAVE REFUSED: the club's sentence at the press, announced; what was typed stays typed, the row stays open, nothing is called saved", async () => {
    server.answers.setPlayerIndex = { ok: false, error: FINISHED };
    await open();
    press("Change Zz Tess Marlow");
    type(boxNamed(HCP), "9.8");
    press("Save player");
    await answered();
    expect(withRole("alert").join(" ")).toContain(FINISHED);
    expect(boxNamed(HCP).props.value).toBe("9.8");
    expect(editors()).toBe(1);
    expect(said(), "called saved").not.toContain("Marlow saved.");
    // The next change of the box takes the refusal away: it was about the figure before it.
    type(boxNamed(HCP), "9.9");
    expect(said()).not.toContain(FINISHED);
  });

  it("the handicap saved and the email refused: only the email is still owed, and a second Save sends it alone", async () => {
    server.answers.updateSignup = { ok: false, error: "Zz Una Reid is already entered with that email." };
    await open();
    press("Change Zz Tess Marlow");
    type(boxNamed(HCP), "9.8");
    type(boxNamed(EMAIL), "una@example.invalid");
    press("Save player");
    await settled();
    expect(names()).toEqual(["setPlayerIndex", "updateSignup"]);
    expect(withRole("alert").join(" ")).toContain("already entered with that email");
    expect(editors()).toBe(1);
    drawnAgain([{ ...TESS, handicap: 9.8 }, UNA]);
    server.sent = [];
    server.answers = {};
    press("Save player");
    await settled();
    expect(names()).toEqual(["updateSignup"]);
  });

  it("A SAVE WITH NO ANSWER: it may not have saved, says so, and is never called saved; pressed again it says both figures the club may hold", async () => {
    server.answers.setPlayerIndex = new Error("Failed to fetch");
    await open();
    press("Change Zz Tess Marlow");
    type(boxNamed(HCP), "9.8");
    press("Save player");
    await settled();
    expect(said()).toContain(FORM_MAY_NOT_HAVE_SAVED);
    expect(said(), "called saved").not.toContain("Marlow saved.");
    expect(editors()).toBe(1);
    expect(boxNamed(HCP).props.value).toBe("9.8");
    // The club did store it, and the page is drawn again with it: the row still owes an answer, so Save is still there and still sends.
    drawnAgain([{ ...TESS, handicap: 9.8 }, UNA]);
    expect(offered("Save player")).toBe(true);
    server.answers = {};
    server.sent = [];
    press("Save player");
    await settled();
    expect(names()).toEqual(["setPlayerIndex"]);
    expect((server.sent[0][2] as { saw: unknown }).saw, "the figure sent, then the figure seen").toEqual([{ handicap: 9.8, handicapType: "18" }, SEEN_TESS]);
    expect(said()).toContain("Zz Tess Marlow saved.");
    // CONTROL: answered at once, one figure is said as seen (the first test of the handicap, above).
  });
});

describe("another desk, and the list drawn again", () => {
  const ELSEWHERE = "Zz Tess Marlow's index was changed to 15 meanwhile. Look again before saving.";

  it("AN ENTRY CHANGED AT ANOTHER DESK WHILE ITS ROW IS OPEN: a box nobody typed in shows the new figure, and sends nothing", async () => {
    await open();
    press("Change Zz Tess Marlow");
    drawnAgain([{ ...TESS, handicap: 15, email: "t.marlow@example.invalid" }, UNA]);
    expect([boxNamed(HCP).props.value, boxNamed(EMAIL).props.value]).toEqual(["15", "t.marlow@example.invalid"]);
    press("Save player");
    await answered();
    expect(server.sent).toEqual([]);
  });

  it("typed over a figure another desk has changed: the club's words are calm, beside the box, never an alert; then Save is judged afresh", async () => {
    server.answers.setPlayerIndex = { ok: false, error: ELSEWHERE, changed: { handicap: 15, handicapType: "18" } };
    await open();
    press("Change Zz Tess Marlow");
    type(boxNamed(HCP), "9.8");
    press("Save player");
    await answered();
    expect(withRole("status")).toContain(ELSEWHERE);
    expect(withRole("alert").join(" "), "said as a refusal").not.toContain("meanwhile");
    expect(lineOf("tess").textContent, "the words are in the row they are about").toContain(ELSEWHERE);
    expect(boxNamed(HCP).props.value).toBe("9.8");
    expect(editors()).toBe(1);
    // The person has now seen 15: the same press again says so, and only that.
    drawnAgain([{ ...TESS, handicap: 15 }, UNA]);
    server.answers = {};
    server.sent = [];
    press("Save player");
    await answered();
    expect(server.sent[0][2]).toMatchObject({ index: 9.8, saw: { handicap: 15, handicapType: "18" }, expectedFrom: 15, expectedKind: "18" });
    // CONTROL: any other refusal is an alert (the test of a save refused, above).
  });

  it("SOMEBODY TYPING IN ONE ROW WHEN THE LIST IS DRAWN AGAIN: what is typed stays, and what was seen is what the box showed when the typing began", async () => {
    await open();
    press("Change Zz Tess Marlow");
    type(boxNamed(HCP), "9.8");
    // Another desk saves 15 for her, adds a player above her and changes Una: the whole list is new.
    drawnAgain([player("abe", "Zz Abe Inn"), { ...TESS, handicap: 15 }, { ...UNA, handicap: 3 }]);
    expect(rowsDrawn(), "a new entry pushed the rows down under a finger").toEqual(["tess", "una", "abe"]);
    expect(boxNamed(HCP).props.value, "the box was drawn over").toBe("9.8");
    expect(lineOf("tess").props.className).toContain("is-open");
    press("Save player");
    await answered();
    expect(server.sent[0][2], "the figure the page brought in was sent as seen: it would be written over unseen").toMatchObject({ saw: SEEN_TESS, expectedFrom: 12.4, expectedKind: "18" });
    // CONTROL: the row's own cell, which nobody is typing in, does show the new figure.
    expect(lineOf("una").textContent).toContain("3");
  });

  it("a player taken out at another desk while their row is open: the row keeps its place and says so, and the dock offers no Save for nobody", async () => {
    await open();
    press("Change Zz Tess Marlow");
    drawnAgain([UNA]);
    expect(rowsDrawn()).toEqual(["tess", "una"]);
    expect(lineOf("tess").textContent).toContain("Not in the field now");
    expect(hasBox(HCP), "a player who is not in the field is still being changed").toBe(false);
    expect(offered("Save player")).toBe(false);
    press("Change Zz Una Reid");
    expect(lineOf("una").props.className, "the row that went still held the room").toContain("is-open");
  });
});

describe("who may change what", () => {
  it("A HELPER WHO MAY NOT CHANGE A HANDICAP has no handicap box: the figure reads; what she may change is still a box, and is all that is sent", async () => {
    await open(FIELD, { may: { index: false, details: true } });
    press("Change Zz Tess Marlow");
    expect([hasBox(HCP), hasBox(KIND), hasBox(EMAIL)]).toEqual([false, false, true]);
    expect(lineOf("tess").textContent).toContain("12.4");
    type(boxNamed(EMAIL), "tess.m@example.invalid");
    press("Save player");
    await answered();
    expect(names()).toEqual(["updateSignup"]);
    card.close();
    // CONTROL: an organizer has all three (the first test of the open row, above). A helper who may change nothing has no Change at
    // all, and no lock either: nothing is fixed, it is only not hers.
    const out = html(FIELD, { may: { index: false, details: false } });
    expect(out).not.toContain("Change Zz Tess Marlow");
    expect(out).not.toContain("Fixed");
    await open();
    expect(offered("Change Zz Tess Marlow")).toBe(true);
  });

  it("A LOCKED FIELD AFTER THE START: the details are fixed and say why in the rule's own sentence; the handicap is still a box, for the committee", async () => {
    await open(FIELD, { doors: { index: null, edit: AFTER_THE_START } });
    press("Change Zz Tess Marlow");
    expect([hasBox(HCP), hasBox(KIND), hasBox(EMAIL)]).toEqual([true, true, false]);
    expect(lineOf("tess").textContent).toContain(AFTER_THE_START);
    expect(lineOf("tess").textContent, "the address still reads").toContain("tess@example.invalid");
    type(boxNamed(HCP), "9.8");
    press("Save player");
    await answered();
    expect(names()).toEqual(["setPlayerIndex"]);
  });

  it("a finished event: every row says Fixed with a lock, points at the card's one note, and has no Change", () => {
    const out = html(FIELD, { doors: { index: FINISHED, edit: FINISHED } });
    expect(out).not.toContain('aria-label="Change');
    expect(words(out).split("|Fixed|")).toHaveLength(3);
    const note = /class="r-fixed" aria-describedby="([^"]+)"/.exec(out)?.[1];
    expect(note, "a Fixed that points at nothing").toBeTruthy();
    expect(out).toContain(`id="${note}"`);
    expect(words(out).split(NOTE.says), "the reason, once").toHaveLength(2);
    // CONTROL: an open field has no lock on a row.
    expect(words(html())).not.toContain("|Fixed|");
  });

  it("fixed under the person who has a row open: the editor goes, the dock has no Save, and the card says so", async () => {
    await open();
    press("Change Zz Tess Marlow");
    type(boxNamed(HCP), "9.8");
    drawnAgain(FIELD, { doors: { index: FINISHED, edit: FINISHED } });
    expect(editors()).toBe(0);
    expect(offered("Save player")).toBe(false);
    expect(said()).toContain(FIXED_WHILE_OPEN);
  });
});

describe("the sheet", () => {
  const sheet = stripComments(readSource("src/components/players/entries.css"));
  const selectors = [...sheet.matchAll(/(^|[{}])\s*([^{}@]+)\{/g)].flatMap((m) => m[2].split(",").map((s) => s.trim())).filter((s) => s !== "" && !/^(from|to|\d+%)$/.test(s));

  it("every rule is inside the card's look, and every colour is a token", () => {
    expect(selectors.length, "CONTROL: the rules are read").toBeGreaterThan(15);
    expect(selectors.filter((s) => !s.startsWith('[data-look="card"]'))).toEqual([]);
    expect(sheet.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g) ?? []).toEqual([]);
  });

  it("a row is 64 high as two lines and 52 as columns, its press 48 by 48 under a finger; nothing is dimmed, and no words are under 13 px", () => {
    expect(sheet).toMatch(/\.f-row\s*\{[^}]*min-height:\s*64px/);
    expect(sheet).toMatch(/@container \(min-width: 520px\)\s*\{[^@]*\.f-row\s*\{[^}]*min-height:\s*52px/);
    expect(sheet).toMatch(/@media \(pointer: coarse\)\s*\{[^@]*\.f-row \.r-press[^{]*\{[^}]*min-height:\s*48px[^}]*min-width:\s*48px/);
    expect(sheet).not.toMatch(/opacity\s*:/);
    const sizes = [...sheet.matchAll(/font-size:\s*([\d.]+)px/g)].map((m) => Number(m[1]));
    expect(sizes.length, "CONTROL").toBeGreaterThan(3);
    expect(sizes.filter((n) => n < 13)).toEqual([]);
  });

  it("the headings and the columns come with the card's width, never the screen's: a narrow column at a desk is a phone", () => {
    expect(sheet).toMatch(/@container \(min-width: 520px\)/);
    expect(sheet).not.toMatch(/@media \((min|max)-width/);
    // One of the two is drawn, never both: the second line under 520, the cells from it.
    expect(sheet).toMatch(/\.f-fact\s*\{[^}]*display:\s*none/);
    expect(sheet).toMatch(/@container \(min-width: 520px\)\s*\{[^@]*\.f-line2\s*\{[^}]*display:\s*none/);
    expect(sheet).toMatch(/@container \(min-width: 520px\)\s*\{[^@]*\.f-fact\s*\{[^}]*display:\s*block/);
  });
});
