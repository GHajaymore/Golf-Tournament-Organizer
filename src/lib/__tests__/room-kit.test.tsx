import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { act, pressable } from "./pressable";
import { HOME_CSS } from "@/components/home/home-sheet";
import { stripComments } from "./source";
import { declarationsOf, over, resolve, toHex } from "./token-contrast";
import { Choice, Tick } from "@/components/room/Choice";
import { Customise } from "@/components/room/Customise";
import { BLOCKED_LINE, Dock } from "@/components/room/Dock";
import { CHANGE_LOST, CHANGE_UNSURE, FIXED_WHILE_OPEN, RoomCard, RoomWithNoRows, type Room, type RowSave } from "@/components/room/RoomCard";
import { RoomState } from "@/components/room/RoomState";
import { NEW_ACT_MS } from "@/components/room/useJustChanged";
import { SetupRow, rowStateOf, type SetupRowProps } from "@/components/room/SetupRow";
import { MARK_WORDS } from "@/components/setup/SetupField";
import { LookKit } from "@/app/styleguide/LookKit";
import { SETUP_FIELDS, markOf, type FieldKey } from "../domain/setup-field";
import type { TournamentStatus } from "../domain/tournament-status";
import { DARK_GROUND, LIGHT_GROUND, SECONDARY_PRESETS, THEME_PRESETS, cardCss, contrastRatio, themeCss, type ClubTheme } from "../themes";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("") }));

/**
 * THE LOOK KIT (RD-03): the parts every redesigned set-up room is made of. One test per state, the card's one open row, the
 * one primary, and every pair of colours it draws at 4.5:1 for every club on both grounds. What is as wide as what is a
 * browser's question, asked by the first room that mounts the card.
 */

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const STANDARD = { value: "White", source: "your standard for this course" };
const QUESTION = "Which tees do your men play from?";
const noop = () => {};
const editor = (name: string) => (
  <>
    <input type="radio" data-editor={name} readOnly checked={false} aria-label="Blue" />
    <input type="radio" readOnly checked aria-label="White" />
  </>
);
const row = (over: Partial<SetupRowProps> = {}) => {
  const props = { id: "tees", label: "Tees", value: "White", mark: "default", dflt: STANDARD, asks: true, question: QUESTION, editor: editor("tees"), onUseStandard: noop, standardSays: "Your standard is White", ...over };
  return <SetupRow {...(props as SetupRowProps)} />;
};
const nameRow = row({ id: "name", label: "Name", value: "Zz Medal", mark: null, dflt: null, asks: false, question: "What is the event called?", editor: editor("name"), onUseStandard: null });
const save = (over: Partial<RowSave> = {}): RowSave => ({ label: "Save tees", dirty: false, onSave: noop, onCancel: noop, ...over });
const room = (children: React.ReactNode, over: Partial<React.ComponentProps<typeof RoomCard>> = {}) => (
  <RoomCard kicker="Set up · step 1 of 5" title="Event details" state="Now" saves={{ tees: save(), name: save({ label: "Save the name" }) }} {...over}>
    {children}
  </RoomCard>
);
/** The words a person reads, tags aside. */
const words = (markup: string) => markup.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|").replaceAll("&#x27;", "'");
const NEXT = { lead: "Next:", says: "add your players." };

let drawn: Awaited<ReturnType<typeof pressable>> | null = null;
afterEach(() => {
  drawn?.close();
  drawn = null;
  vi.useRealTimers();
});
const editors = () => drawn!.box.all().map((n) => n.getAttribute("data-editor")).filter((n) => n !== null);
const focused = () => drawn!.box.ownerDocument.activeElement;
const rowOf = (id: string) => drawn!.find(`the ${id} row`, (n) => n.getAttribute("data-setup-row") === id);

describe("RoomCard: the band and the rows", () => {
  it("says where the room stands, the room as the h1, and the state word; it wears the look itself", () => {
    const out = html(room(<p>row</p>));
    expect(out).toMatch(/^<div data-look="card"/);
    expect(out.match(/data-look/g)).toHaveLength(1);
    expect(out).toContain('<p class="c-club">Set up · step 1 of 5</p><h1 class="c-title">Event details</h1>');
    expect(out).toMatch(/class="c-right">[^/]*Now/);
  });

  it("Done has its tick beside the word, and no state draws no right-hand item", () => {
    expect(html(room(null, { state: "Done" }))).toMatch(/c-right"><svg[\s\S]*i-bold-check[\s\S]*Done/);
    expect(html(room(null, { state: null }))).not.toContain("c-right");
  });

  // 4a (UI/UX Lead, 28 Dec 2026): the title's own Change is gone. A title that is an answer is its box, in the heading, always open.
  it("the title may be a box: it stands in the heading, and no press of the room's stands beside it", () => {
    const out = html(room(null, { state: null, title: <input aria-label="Name" defaultValue="Zz Medal" /> }));
    expect(out).toMatch(/<h1 class="c-title"><input aria-label="Name" value="Zz Medal"\/><\/h1>/);
    expect(out, "a press stands beside the title").not.toContain("c-right");
    expect(out).not.toContain("r-press");
  });

  it("on a page with an h1 of its own the room is an h2", () => {
    expect(html(room(null, { level: 2 }))).toContain('<h2 class="c-title">Event details</h2>');
  });

  it("a row or a dock outside a room says so rather than drawing half of one", () => {
    expect(() => html(row())).toThrow(/outside a RoomCard/);
    expect(() => html(<Dock line={null} press={{ label: "x" }} />)).toThrow(/outside a RoomCard/);
  });

  const PUBLISHED = { id: "published", says: "Fixed when you published.", wayOut: { says: "Make a committee correction", href: "/event#correction" } };

  it("fixed rows share their reason: a lock and 'Fixed' on each, the reason and the way out once under them", () => {
    const out = html(room(<>{row({ locked: "published", mark: "required-before-launch" })}{row({ id: "name", label: "Name", locked: "published" })}</>, { lockNotes: [PUBLISHED] }));
    expect(out.match(/data-row-state="locked"/g)).toHaveLength(2);
    expect(out.match(/i-regular-lock/g)).toHaveLength(3);
    expect(words(out).split("Fixed when you published.")).toHaveLength(2);
    expect(out).toMatch(/<a class="r-press" href="\/event#correction">Make a committee correction<\/a>/);
    const note = /class="r-fixed" aria-describedby="([^"]+)"/.exec(out)![1];
    expect(out, "the reason a screen reader is sent to is not there").toContain(`<div id="${note}"><div class="r-state is-locked"`);
    expect(out).not.toContain("<button");
    expect(out).not.toContain("data-mark");
    expect(out).not.toMatch(/To do|Setup locked/);
  });

  it("two reasons: each row points at its own, and a correction is a press the room answers", async () => {
    const correct = vi.fn();
    const notes = [{ ...PUBLISHED, wayOut: { says: "Make a committee correction", onPress: correct } }, { id: "scores", says: "Fixed because scores are in.", wayOut: null }];
    const el = room(<>{row({ id: "name", label: "Name", locked: "published" })}{row({ locked: "scores" })}{row({ id: "odd", locked: "nobody wrote this note" })}</>, { lockNotes: notes });
    const out = html(el);
    const reasonOf = (id: string) => {
      const note = new RegExp(`data-setup-row="${id}"[\\s\\S]*?class="r-fixed"(?: aria-describedby="([^"]+)")?`).exec(out)![1];
      return note === undefined ? null : words(out.slice(out.indexOf(`id="${note}"`))).split("|").find((w) => w.startsWith("Fixed ")) ?? "a note that is not there";
    };
    expect(reasonOf("name")).toBe("Fixed when you published.");
    expect(reasonOf("tees")).toBe("Fixed because scores are in.");
    expect(reasonOf("odd"), "a row points at a note that is not on the card").toBeNull();
    drawn = await pressable(el);
    drawn.press(drawn.button("Make a committee correction"));
    expect(correct).toHaveBeenCalledTimes(1);
  });
});

describe("SetupRow: one test per state", () => {
  it("standard: the answer with its source under it, one Change, and no way back to where it already is", () => {
    const out = html(room(row({ answer: "White for men, Red for women", detail: "A round that has started keeps its tees" })));
    expect(out).toContain('data-row-state="standard"');
    expect(words(out)).toContain("|White for men, Red for women|Your standard for this course. A round that has started keeps its tees|");
    expect(out).toContain('aria-label="Change Tees"');
    expect(words(out)).not.toContain("Use the standard");
    expect(words(out)).not.toContain(QUESTION);
  });

  it("changed: says so, names the standard, and hands the press the room so it can save at once", async () => {
    const back = vi.fn((r: Room) => r.saved("Tees saved for this event."));
    const el = room(row({ value: "Yellow", mark: null, onUseStandard: back }));
    const out = html(el);
    expect(out).toContain('data-row-state="changed"');
    expect(words(out)).toContain("|Yellow|Changed for this event|");
    expect(words(out)).toContain("|Your standard is White|Use the standard|");
    drawn = await pressable(el);
    drawn.press(drawn.button("Use the standard for Tees"));
    expect(back).toHaveBeenCalledTimes(1);
    expect(drawn.text()).toContain("Tees saved for this event.");
    expect(focused(), "the press is gone and the keyboard with it").toBe(drawn.button("Change Tees"));
  });

  it("the standard is said as a person reads it, never as it is stored", () => {
    const out = words(html(room(row({ value: "t-9f3", answer: "Yellow", mark: null, dflt: { value: "t-1c8", source: "your standard for this course" } }))));
    expect(out).toContain("|Your standard is White|");
    expect(out).not.toMatch(/t-1c8|t-9f3/);
  });

  it("answered: an answer with nothing proposed has no source and no way back", () => {
    const out = html(room(nameRow));
    expect(out).toContain('data-row-state="answered"');
    expect(out).not.toContain("r-source");
    expect(words(out)).not.toContain("Use the standard");
  });

  it("asks: lit, one plain question, nothing chosen, and no 'Required' under it: the green, the question and the dock already say so", () => {
    const out = html(room(row({ value: "", mark: "required-before-launch", dflt: null, onUseStandard: null })));
    expect(out).toContain('class="r-line is-asking"');
    expect(out).toContain('data-row-state="asks"');
    expect(words(out)).toContain(`|${QUESTION}|Choose|`);
    expect(words(out)).not.toContain(MARK_WORDS["required-before-launch"]);
    // Not lit, the same mark still says what launch waits for.
    expect(words(html(room(row({ value: "", mark: "required-before-launch", dflt: null, asks: false, question: "Where do you meet?" }))))).toContain(MARK_WORDS["required-before-launch"]);
  });

  it("unset: an answer nobody is waiting for is not lit, though its editor has a heading", () => {
    const out = html(room(row({ value: "", mark: null, dflt: null, asks: false, question: "Where do you meet?" })));
    expect(out).toContain('data-row-state="unset"');
    expect(words(out)).toContain("|Not set|");
    expect(out).not.toContain("is-asking");
  });

  it("fixed with no answer says Not set, not a blank line", () => {
    expect(words(html(room(row({ value: "", locked: "published" }))))).toContain("|Tees|Not set|");
  });

  it("a row changed in another room has a link with its own word and no editor", () => {
    const out = html(room(row({ id: "cards", label: "Cards", editor: null, press: { word: "Change", href: "/event?open=scores" } })));
    expect(out).toMatch(/<a class="r-press" aria-label="Change Cards" href="\/event\?open=scores">Change<\/a>/);
    expect(out).not.toContain("<button");
    // A press that names its own thing is heard as it reads, never "Add tees Tees".
    expect(html(room(row({ editor: null, press: { word: "Add tees", href: "/courses" } })))).toMatch(/<a class="r-press" href="\/courses">Add tees<\/a>/);
    expect(html(room(row({ locked: "published", press: { word: "Change", href: "/event" } }))), "a fixed row still offers a way to change it").not.toContain("<a ");
  });

  it("an explanation says it opens and closes, so an archived event leaves it alone", async () => {
    drawn = await pressable(room(row({ id: "ties", label: "Ties", value: "Countback", question: undefined, editor: <p>Last 9, 6 and 3.</p>, press: { word: "Details", reads: true } }), { saves: {} }));
    expect(drawn.button("Details Ties").getAttribute("aria-expanded")).toBe("false");
    drawn.press(drawn.button("Details Ties"));
    expect(drawn.text()).toContain("Last 9, 6 and 3.");
    expect(drawn.text(), "the answer is still there over its explanation").toContain("Countback");
    expect(drawn.button("Close Ties").getAttribute("aria-expanded")).toBe("true");
    drawn.press(drawn.button("Close Ties"));
    expect(drawn.text()).not.toContain("Last 9, 6 and 3.");
    expect(focused()).toBe(drawn.button("Details Ties"));
  });

  it("an open row with nothing to save can be closed without a keyboard; one that asks, or one the dock closes, has no second way", () => {
    const at = { arriveOpen: { row: "tees", focus: false } };
    expect(html(room(row(), { ...at, saves: {} }))).toContain('aria-label="Close Tees"');
    expect(html(room(row(), at))).not.toContain("Close Tees");
    expect(html(room(row({ value: "", dflt: null }), { ...at, saves: {} }))).not.toContain("Close Tees");
  });

  it("a row whose answer is not changed here has no Change: a press that opens nothing is a broken promise", () => {
    expect(html(room(row({ editor: null })))).not.toContain("<button");
  });

  it("draws the shape markOf answers, for every field and every value: it is not a second rule", () => {
    const st = { step: "setting-up", setup: { steps: [] }, rounds: [] } as unknown as TournamentStatus;
    for (const field of Object.keys(SETUP_FIELDS) as FieldKey[]) {
      for (const value of ["White", "Yellow"]) {
        for (const dflt of [STANDARD, null]) {
          const mark = markOf(field, st, value, dflt);
          expect(rowStateOf(value, mark, dflt, true, false) === "standard", `${field} ${value}`).toBe(mark === "default");
        }
      }
    }
    // Launch refuses it although it equals the proposal: still the standard answer, with the machine's mark on it.
    expect(rowStateOf("White", "required-before-launch", STANDARD, true, false)).toBe("standard");
  });
});

describe("one row open at a time", () => {
  it("opens nothing on arrival; opening a second row closes the first", async () => {
    drawn = await pressable(room(<>{row()}{nameRow}</>));
    expect(editors()).toEqual([]);
    drawn.press(drawn.button("Change Tees"));
    expect(editors()).toEqual(["tees"]);
    expect(drawn.text(), "the question takes the answer's place").toContain(QUESTION);
    expect(() => drawn!.button("Change Tees"), "Change is not drawn on the open row").toThrow();
    drawn.press(drawn.button("Change Name"));
    expect(editors(), "two editors are open").toEqual(["name"]);
  });

  it("a row holding a change nobody has saved stays open, and the dock says so", async () => {
    drawn = await pressable(room(<>{row()}{nameRow}</>, { saves: { tees: save({ dirty: true }), name: save() }, dock: <Dock line={NEXT} press={null} /> }));
    drawn.press(drawn.button("Change Tees"));
    expect(drawn.text()).not.toContain(BLOCKED_LINE);
    drawn.press(drawn.button("Change Name"));
    expect(editors(), "the unsaved change was lost").toEqual(["tees"]);
    expect(drawn.text()).toContain(BLOCKED_LINE);
    drawn.press(drawn.button("Cancel"));
    drawn.press(drawn.button("Change Name"));
    expect(editors()).toEqual(["name"]);
  });

  it("takes the keyboard to the chosen answer, and back to Change when the row closes", async () => {
    drawn = await pressable(room(<>{row()}{nameRow}</>, { dock: <Dock line={NEXT} press={null} /> }));
    drawn.press(drawn.button("Change Tees"));
    expect(focused()?.getAttribute("aria-label")).toBe("White");
    const tees = focused();
    drawn.press(drawn.button("Change Name"));
    expect(focused()?.getAttribute("aria-label"), "the first row took the focus back from the second").toBe("White");
    expect(focused()).not.toBe(tees);
    drawn.press(drawn.button("Cancel"));
    expect(focused()).toBe(drawn.button("Change Name"));
  });

  it("Esc is Cancel: the stored answer is put back and the row closes", async () => {
    const cancel = vi.fn();
    drawn = await pressable(room(row(), { saves: { tees: save({ dirty: true, onCancel: cancel }) } }));
    drawn.press(drawn.button("Change Tees"));
    drawn.fire(rowOf("tees"), "onKeyDown", { key: "Escape", defaultPrevented: true });
    expect(cancel, "Esc closed a list in the editor and the row with it").not.toHaveBeenCalled();
    drawn.fire(rowOf("tees"), "onKeyDown", { key: "Escape", defaultPrevented: false });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(editors()).toEqual([]);
  });

  it("a row another room sent the person to is open and focused; a question open on arrival leaves the focus alone", async () => {
    drawn = await pressable(room(row(), { arriveOpen: { row: "tees", focus: true } }));
    expect(editors()).toEqual(["tees"]);
    expect(focused()?.getAttribute("aria-label")).toBe("White");
    drawn.close();
    drawn = await pressable(room(row({ value: "", dflt: null, mark: null }), { arriveOpen: { row: "tees", focus: false } }));
    expect(editors()).toEqual(["tees"]);
    expect(focused()).toBeNull();
  });

  it("asked for again while it is open, a row takes the keyboard back: the create's press with no tees chosen", async () => {
    const dock = <Dock line={{ says: "One question left: the tees." }} press={{ label: "Create tournament", onPress: (r) => r.openRow("tees") }} />;
    const sets = <><Choice name="set" label={QUESTION} value="" options={[{ value: "Blue", says: "Blue" }, { value: "White", says: "White" }]} onPick={noop} across={3} /><Tick checked onPick={noop}>Use these for every new event</Tick></>;
    drawn = await pressable(room(row({ value: "", dflt: null, editor: sets }), { saves: {}, arriveOpen: { row: "tees", focus: false }, dock }));
    expect(drawn.text(), "the open question took the create's press away").toContain("One question left: the tees.");
    drawn.press(drawn.button("Create tournament"));
    expect(focused()?.props.value, "the keyboard went to the ticked box and not to the first set").toBe("Blue");
    expect(focused()?.props.type).toBe("radio");
  });
});

describe("no press loses another row's change", () => {
  const standing = (back: (r: Room) => void, saves: Record<string, RowSave>) =>
    room(<>{row({ value: "Yellow", mark: null, onUseStandard: back })}{nameRow}</>, { saves, dock: <Dock line={NEXT} press={null} /> });

  it("'Use the standard' waits while another row holds an unsaved change", async () => {
    const back = vi.fn((r: Room) => r.saved("Tees saved for this event."));
    drawn = await pressable(standing(back, { tees: save(), name: save({ label: "Save the name", dirty: true }) }));
    drawn.press(drawn.button("Change Name"));
    drawn.press(drawn.button("Use the standard for Tees"));
    expect(editors(), "the name's unsaved change was lost").toEqual(["name"]);
    expect(back, "it saved the tees under a blocked card").not.toHaveBeenCalled();
    expect(drawn.text()).toContain(BLOCKED_LINE);
  });

  it("with nothing unsaved it closes the other row and the keyboard goes to this one's Change", async () => {
    drawn = await pressable(standing((r) => r.saved("Tees saved for this event."), { tees: save(), name: save() }));
    drawn.press(drawn.button("Change Name"));
    drawn.press(drawn.button("Use the standard for Tees"));
    expect(editors()).toEqual([]);
    expect(focused()).toBe(drawn.button("Change Tees"));
  });

  it("a save that answers late closes no row opened since", async () => {
    let answer = noop;
    const later = (r: Room) => { answer = () => r.saved("Tees saved for this event."); };
    drawn = await pressable(standing(later, { tees: save({ onSave: later }), name: save({ label: "Save the name", dirty: true }) }));
    drawn.press(drawn.button("Use the standard for Tees"));
    drawn.press(drawn.button("Change Name"));
    act(() => answer());
    expect(editors(), "the standard's answer closed the name, with its unsaved change").toEqual(["name"]);
    expect(drawn.text()).toContain("Tees saved for this event.");
    drawn.press(drawn.button("Cancel"));
    drawn.press(drawn.button("Change Tees"));
    drawn.press(drawn.button("Save tees"));
    drawn.press(drawn.button("Change Name"));
    act(() => answer());
    expect(editors(), "the tees' answer closed the name").toEqual(["name"]);
  });

  it("nor one that was open and clean at the press, and holds a change by the time the answer comes", async () => {
    let answer = noop;
    const later = (r: Room) => { answer = () => r.saved("Tees saved for this event."); };
    drawn = await pressable(standing(later, { tees: save(), name: save() }));
    drawn.press(drawn.button("Change Name"));
    drawn.press(drawn.button("Use the standard for Tees"));
    drawn.press(drawn.button("Change Name"));
    drawn.show(standing(later, { tees: save(), name: save({ label: "Save the name", dirty: true }) }));
    act(() => answer());
    expect(editors(), "the change typed while it saved was lost").toEqual(["name"]);
  });
});

describe("a line becomes fixed while it is open", () => {
  const why = { lockNotes: [{ id: "published", says: "Fixed when you published.", wayOut: null }] };
  const dock = <Dock line={NEXT} press={{ label: "Add players", onPress: noop }} />;
  const publish = (saves: Record<string, RowSave>) => drawn!.show(room(<>{nameRow}{row({ locked: "published" })}</>, { saves, dock, ...why }));

  it("with a change in it: the editor goes, the dock has no Save, both things are said, and the stored answer is put back", async () => {
    const cancel = vi.fn();
    const saves = { tees: save({ dirty: true, onCancel: cancel }) };
    drawn = await pressable(room(<>{nameRow}{row()}</>, { saves, dock }));
    drawn.press(drawn.button("Change Tees"));
    expect(drawn.button("Save tees"), "CONTROL: the dock held its Save before").toBeTruthy();

    publish(saves);
    expect(editors()).toEqual([]);
    expect(() => drawn!.button("Save tees"), "the dock still offers Save for a line nobody can change").toThrow("0 of");
    expect(() => drawn!.button("Cancel")).toThrow("0 of");
    expect(drawn.text(), "the room's own press did not come back").toContain("Add players");
    expect(drawn.text()).toContain(`${FIXED_WHILE_OPEN} ${CHANGE_LOST}`);
    expect(drawn.text()).toContain("Fixed when you published.");
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(focused()?.getAttribute("role"), "the keyboard was left on a box that is gone").toBe("status");
    // Said with the lock of a fixed line, never with the tick of a save.
    expect(drawn.find("what was said", (n) => n.getAttribute("data-fixed-while-open") !== null).textContent).toContain(FIXED_WHILE_OPEN);

    drawn.press(drawn.button("Change Name"));
    expect(drawn.text(), "it is said once, until the next press").not.toContain(FIXED_WHILE_OPEN);
  });

  it("a change that was sent and never answered is not said to be lost: the club may hold it", async () => {
    const saves = { tees: save({ dirty: true, unsure: true }) };
    drawn = await pressable(room(<>{nameRow}{row()}</>, { saves, dock }));
    drawn.press(drawn.button("Change Tees"));
    publish(saves);
    expect(drawn.text()).toContain(`${FIXED_WHILE_OPEN} ${CHANGE_UNSURE}`);
    expect(drawn.text()).not.toContain(CHANGE_LOST);
  });

  it("with nothing chosen nothing was lost, and it does not say so", async () => {
    const saves = { tees: save() };
    drawn = await pressable(room(<>{nameRow}{row()}</>, { saves, dock }));
    drawn.press(drawn.button("Change Tees"));
    publish(saves);
    expect(drawn.text()).toContain(FIXED_WHILE_OPEN);
    expect(drawn.text()).not.toContain(CHANGE_LOST);
  });

  it("a line nobody had open is fixed without a word, and one open beside it stays as it is", async () => {
    const saves = { tees: save(), name: save({ label: "Save the name", dirty: true }) };
    drawn = await pressable(room(<>{nameRow}{row()}</>, { saves, dock }));
    drawn.press(drawn.button("Change Name"));
    publish(saves);
    expect(editors()).toEqual(["name"]);
    expect(drawn.button("Save the name")).toBeTruthy();
    expect(drawn.text()).not.toContain(FIXED_WHILE_OPEN);
    drawn.close();
    // Nor one that another room asked for, and that was fixed before the card was drawn.
    drawn = await pressable(room(row({ locked: "published" }), { saves, dock, arriveOpen: { row: "tees", focus: true }, ...why }));
    expect(drawn.text()).not.toContain(FIXED_WHILE_OPEN);
    expect(drawn.text()).toContain("Add players");
  });
});

describe("Customise: the one disclosure", () => {
  const HOLDS = "Days, courses, other tees, scores, leaderboard";
  const more = (over: Partial<React.ComponentProps<typeof Customise>> = {}) => (
    <Customise title="Customize this event" holds={HOLDS} opened="All at the standard." changed={0} rows={["name"]} {...over}>
      {nameRow}
    </Customise>
  );
  const press = () => drawn!.button(/^Customize this event/);

  it("closed on arrival, says what it holds and how many are changed, and draws none of it", () => {
    const out = html(room(<>{row()}{more({ changed: 1 })}</>));
    expect(words(out)).toContain(`|Customize this event|${HOLDS} · 1 changed|`);
    expect(out).toMatch(/class="r-more-press" aria-expanded="false" aria-controls="([^"]+)"[\s\S]*<div id="\1" class="r-more-rows" hidden=""><\/div>/);
    expect(words(html(room(more())))).not.toContain("changed");
  });

  it("open over a changed row it does not say 'All at the standard': it counts the changes", async () => {
    drawn = await pressable(room(more({ changed: 1 }), { dock: <Dock line={NEXT} press={null} /> }));
    drawn.press(press());
    expect(drawn.text()).toContain("1 changed");
    expect(drawn.text()).not.toContain("All at the standard.");
  });

  it("opens on a press and stays open when a row inside it closes; folds on the next", async () => {
    drawn = await pressable(room(more(), { dock: <Dock line={NEXT} press={null} /> }));
    drawn.press(press());
    expect(press().getAttribute("aria-expanded")).toBe("true");
    expect(drawn.text()).toContain("All at the standard.");
    expect(drawn.text()).not.toContain(HOLDS);
    drawn.press(drawn.button("Change Name"));
    drawn.press(drawn.button("Cancel"));
    expect(press().getAttribute("aria-expanded")).toBe("true");
    drawn.press(press());
    expect(press().getAttribute("aria-expanded")).toBe("false");
    expect(() => rowOf("name")).toThrow();
  });

  it("is open when another room sent the person to a row inside it, and not for a row outside it", () => {
    const at = (id: string) => html(room(<>{row()}{more()}</>, { arriveOpen: { row: id, focus: true } }));
    expect(at("name")).toContain('class="r-more-press" aria-expanded="true"');
    expect(at("name")).toContain('data-editor="name"');
    expect(at("tees")).toContain('class="r-more-press" aria-expanded="false"');
  });

  it("does not fold over an unsaved row: it stays, and the dock says so; a row with nothing unsaved is closed with it", async () => {
    const arrive = { arriveOpen: { row: "name", focus: false }, dock: <Dock line={NEXT} press={null} /> };
    drawn = await pressable(room(more(), { ...arrive, saves: { name: save({ dirty: true }) } }));
    drawn.press(press());
    expect(editors(), "the unsaved change was folded away").toEqual(["name"]);
    expect(drawn.text()).toContain(BLOCKED_LINE);
    // The refused fold is not remembered: cancelling the row afterwards does not fold it behind the person.
    drawn.press(drawn.button("Cancel"));
    expect(press().getAttribute("aria-expanded"), "it folded by itself when the row was cancelled").toBe("true");
    drawn.close();
    drawn = await pressable(room(more(), { ...arrive, saves: { name: save() } }));
    drawn.press(press());
    expect(press().getAttribute("aria-expanded")).toBe("false");
    expect(drawn.text(), "the row is shut too, so the dock is the room's again").toContain("add your players.");
  });

  it("an unsaved row outside it does not hold it", async () => {
    drawn = await pressable(room(<>{row()}{more()}</>, { saves: { tees: save({ dirty: true }) } }));
    drawn.press(press());
    drawn.press(drawn.button("Change Tees"));
    drawn.press(press());
    expect(press().getAttribute("aria-expanded")).toBe("false");
    expect(editors()).toEqual(["tees"]);
  });
});

describe("Choice: one answer out of a few", () => {
  const SETS = [{ value: "b", says: "Blue", note: "72.9 / 132" }, { value: "w", says: "White", standard: true }];
  const inputs = (markup: string) => markup.match(/<input[^>]*>/g) ?? [];

  it("a named group of radios, each inside its own label, the standard said in words, and only the answer chosen", () => {
    const out = html(<Choice name="set" label={QUESTION} value="w" options={SETS} onPick={noop} across={3} />);
    expect(out).toContain(`<div class="r-choice across-3" role="radiogroup" aria-label="${QUESTION}">`);
    expect(out.match(/<label class="r-option"><input type="radio" name="set"/g)).toHaveLength(2);
    expect(words(out)).toContain("|Blue|72.9 / 132|White · standard|");
    expect(inputs(out).map((i) => i.includes("checked"))).toEqual([false, true]);
  });

  it("chooses nothing when nothing is answered, not even the standard", () => {
    expect(inputs(html(<Choice name="set" label={QUESTION} value="" options={SETS} onPick={noop} across={1} />)).some((i) => i.includes("checked"))).toBe(false);
  });

  it("hands back the value that was picked, and the tick whether it is on", async () => {
    const pick = vi.fn();
    const tick = vi.fn();
    drawn = await pressable(<><Choice name="set" label={QUESTION} value="" options={SETS} onPick={pick} across={2} /><Tick checked={false} onPick={tick}>Every new event</Tick></>);
    drawn.fire(drawn.find("White", (n) => n.props.value === "w"), "onChange");
    expect(pick).toHaveBeenCalledWith("w");
    drawn.fire(drawn.find("the tick", (n) => n.props.type === "checkbox"), "onChange", { target: { checked: true } });
    expect(tick).toHaveBeenCalledWith(true);
  });
});

/** Filled buttons in one drawn room. A refused one counts: it is the same button, drawn off. */
const primariesIn = (markup: string) => (markup.match(/class="(?:[^"]* )?(?:c-primary|btn-primary)(?: [^"]*)?"/g) ?? []).length;

describe("Dock: one primary and one line", () => {
  it("holds the press handed in; the open row's Save takes its place with Cancel beside it, and saying it is saved closes the row", async () => {
    vi.useFakeTimers();
    const press = vi.fn();
    const saves = { tees: save({ onSave: (r) => r.saved("Tees saved for this event.") }) };
    drawn = await pressable(room(row(), { saves, dock: <Dock line={NEXT} press={{ label: "Publish to players", onPress: press }} /> }));
    expect(drawn.text()).toContain("Next: add your players.");
    drawn.press(drawn.button("Change Tees"));
    expect(() => drawn!.button("Publish to players")).toThrow();
    expect(drawn.text()).not.toContain("add your players.");
    drawn.press(drawn.button("Save tees"));
    expect(editors()).toEqual([]);
    const status = drawn.box.all().filter((n) => n.getAttribute("role") === "status").map((n) => n.textContent.trim());
    expect(status).toContain("Tees saved for this event.");
    drawn.press(drawn.button("Publish to players"));
    expect(press).toHaveBeenCalledTimes(1);
    drawn.press(drawn.button("Change Tees"));
    expect(drawn.text(), "the saved line outlived the next press").not.toContain("Tees saved for this event.");
  });

  describe("a press that becomes another act takes nothing for one second", () => {
    beforeEach(() => void vi.useFakeTimers());
    /** A tap as a finger makes it, whether or not the button is ready for it. */
    const tap = (n: ReturnType<typeof rowOf>) => drawn!.fire(n, "onClick");
    const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
    const off = (n: ReturnType<typeof rowOf>) => n.props["aria-disabled"];
    const saves = { tees: save({ onSave: (r) => r.saved("Tees saved for this event.") }) };

    it("two taps on Save tees save the tees and do not publish; a second later one tap does", async () => {
      const publish = vi.fn();
      drawn = await pressable(room(row(), { saves, dock: <Dock line={NEXT} press={{ label: "Publish to players", onPress: publish }} /> }));
      expect(off(drawn.button("Publish to players")), "held as it was first drawn").toBeUndefined();
      tap(drawn.button("Change Tees"));
      expect(off(drawn.button("Save tees")), "the Save of a line just opened was held").toBeUndefined();
      tap(drawn.button("Save tees"));
      tap(drawn.button("Publish to players"));
      expect(publish, "the second tap of Save published the event").not.toHaveBeenCalled();
      expect(off(drawn.button("Publish to players"))).toBe(true);
      expect(drawn.button("Publish to players").props.disabled, "a disabled button loses the keyboard").toBeUndefined();
      wait(NEW_ACT_MS - 1);
      tap(drawn.button("Publish to players"));
      expect(publish).not.toHaveBeenCalled();
      wait(1);
      tap(drawn.button("Publish to players"));
      expect(publish).toHaveBeenCalledTimes(1);
    });

    it("with an outlined press beside it too: a second tap does not fall on what has just come there", async () => {
      const yes = vi.fn();
      const dock = (press: { label: string; onPress: () => void } | null) => room(row(), { dock: <Dock line={null} press={press} second={<button type="button">Keep</button>} /> });
      drawn = await pressable(dock(null));
      drawn.show(dock({ label: "Reopen the card", onPress: yes }));
      tap(drawn.button("Reopen the card"));
      expect(yes, "a second tap answered yes").not.toHaveBeenCalled();
      wait(NEW_ACT_MS);
      tap(drawn.button("Reopen the card"));
      expect(yes).toHaveBeenCalledTimes(1);
    });

    it("another label is another act, unless the press says it is the same one", async () => {
      const drop = vi.fn();
      const dock = (label: string, act?: string) => room(row(), { dock: <Dock line={null} press={{ label, act, onPress: drop }} /> });
      drawn = await pressable(dock("Remove 2 players", "remove"));
      drawn.show(dock("Remove 3 players", "remove"));
      tap(drawn.button("Remove 3 players"));
      expect(drop, "a count that moved held the press").toHaveBeenCalledTimes(1);
      drawn.show(dock("Close entries"));
      tap(drawn.button("Close entries"));
      expect(drop).toHaveBeenCalledTimes(1);
    });
  });

  it("goes somewhere as a link", () => {
    expect(html(room(null, { dock: <Dock line={null} press={{ label: "Go to Entries", href: "/registration" }} /> }))).toMatch(/<a class="c-primary" href="\/registration">Go to Entries</);
  });

  it("only waiting for a day: the line with its clock, and no filled button", () => {
    const out = html(room(null, { dock: <Dock line={{ says: "Round 1 tees off Sat 19 Dec.", waiting: true }} press={null} /> }));
    expect(out).toMatch(/r-dock-line"><svg[\s\S]*i-regular-clock[\s\S]*Round 1 tees off Sat 19 Dec\./);
    expect(primariesIn(out)).toBe(0);
  });

  it("saving: the progressive words, not pressed twice, the keyboard is not lost, and Cancel is off too", async () => {
    const onSave = vi.fn();
    const el = room(row(), { arriveOpen: { row: "tees", focus: false }, saves: { tees: save({ busy: "Saving…", dirty: true, onSave }) }, dock: <Dock line={null} press={null} /> });
    const out = html(el);
    expect(out).toMatch(/<button[^>]*class="c-primary"[^>]*aria-disabled="true"[^>]*aria-busy="true"[^>]*>Saving…</);
    expect(/<button[^>]*class="c-primary"[^>]*>/.exec(out)![0], "a disabled button drops the keyboard, and a save that fails leaves it nowhere").not.toContain("disabled=\"\"");
    expect(out).toMatch(/<button[^>]*class="r-second"[^>]*disabled=""[^>]*>Cancel</);
    drawn = await pressable(el);
    drawn.press(drawn.button("Saving…"));
    expect(onSave, "it was saved twice").not.toHaveBeenCalled();
  });

  it("the room's own press, refused by the server, says why over the button; an open row's Save does not repeat it", () => {
    const dock = <Dock line={null} press={{ label: "Create tournament", problem: "Choose the tees, or Decide later." }} />;
    const out = html(room(row(), { dock }));
    expect(out).toMatch(/data-dock=""><div class="r-state is-refused"[^>]*role="alert"/);
    expect(out.indexOf("Choose the tees, or Decide later.")).toBeLessThan(out.indexOf("Create tournament"));
    expect(html(room(row(), { dock, arriveOpen: { row: "tees", focus: false } }))).not.toContain("Decide later");
  });

  it("a refusal is the one thing said: the dock's line steps aside for it", () => {
    const both = <Dock line={{ says: "One question left: the tees." }} press={{ label: "Create tournament", problem: "Choose the tees, or Decide later." }} />;
    expect(html(room(row(), { dock: both }))).not.toContain("One question left");
    expect(html(room(row(), { dock: <Dock line={{ says: "One question left: the tees." }} press={{ label: "Create tournament" }} /> }))).toContain("One question left");
  });

  it("refused: the button stays, drawn off and focusable, with the machine's sentence and the way out", () => {
    const out = html(room(null, { dock: <Dock line={null} press={{ label: "Publish to players", refused: { reason: "The tees are not chosen yet.", wayOut: { says: "Choose the tees", href: "/event" } } }} /> }));
    expect(out).toMatch(/<button[^>]*aria-disabled="true"[^>]*>\s*Publish to players/);
    expect(out).toContain("The tees are not chosen yet.");
    expect(out).toMatch(/href="\/event"[^>]*>Choose the tees</);
  });

  it("the outlined presses handed in are drawn before the filled one, and not while a row is open (Home's Dock)", async () => {
    const SECOND = <button type="button" className="r-second">See entries</button>;
    const out = html(room(null, { dock: <Dock line={null} press={{ label: "Go to Entries", href: "/registration" }} second={SECOND} /> }));
    expect(out).toMatch(/<div class="r-two"><button type="button" class="r-second">See entries<\/button><a class="c-primary" href="\/registration">Go to Entries<\/a><\/div>/);
    expect(primariesIn(out)).toBe(1);
    // Outlined presses alone still make a dock; with none handed in the markup is what it was.
    expect(html(room(null, { dock: <Dock line={null} press={null} second={SECOND} /> }))).toMatch(/<div class="r-two"><button type="button" class="r-second">See entries<\/button><\/div>/);
    const plain = html(room(null, { dock: <Dock line={null} press={{ label: "Go to Entries", href: "/registration" }} /> }));
    expect(plain).not.toContain("r-two");
    expect(html(room(null, { dock: <Dock line={null} press={{ label: "Go to Entries", href: "/registration" }} second={null} /> }))).toBe(plain);
    // A row open: its Save and Cancel, and nothing of the second.
    drawn = await pressable(room(row(), { saves: { tees: save() }, dock: <Dock line={null} press={null} second={SECOND} /> }));
    expect(drawn.text()).toContain("See entries");
    drawn.press(drawn.button("Change Tees"));
    expect(drawn.text()).not.toContain("See entries");
  });

  it("a room with no rows lets a Dock stand, and adds no element; a Dock with no room still throws", () => {
    const out = html(<RoomWithNoRows><Dock line={null} press={{ label: "Go to Entries", href: "/registration" }} /></RoomWithNoRows>);
    expect(out).toMatch(/^<div class="r-dock" data-dock="">/);
    expect(out).toContain('<a class="c-primary" href="/registration">Go to Entries</a>');
    expect(() => html(<Dock line={null} press={{ label: "x" }} />)).toThrow(/outside a RoomCard/);
  });

  it("with nothing to say and nothing to press it is not drawn", () => {
    expect(html(room(null, { dock: <Dock line={null} press={null} /> }))).not.toContain("data-dock");
  });

  it("two primary buttons in one room fail: every room of the styleguide has one at most", () => {
    const rooms = html(<LookKit ground="dark" />).split('data-look="card"').slice(1);
    expect(rooms.length, "the styleguide draws no rooms").toBeGreaterThanOrEqual(10);
    expect(rooms.map(primariesIn).filter((n) => n > 1)).toEqual([]);
    expect(rooms.map(primariesIn).filter((n) => n === 1).length).toBeGreaterThanOrEqual(6);
    // The control: a second one, whoever drew it, is counted.
    const two = html(room(<button className="btn btn-primary">Save</button>, { dock: <Dock line={null} press={{ label: "Publish" }} /> }));
    expect(primariesIn(two)).toBe(2);
  });

  it("every state is on the styleguide, on both grounds", () => {
    for (const ground of ["dark", "light"] as const) {
      const out = html(<LookKit ground={ground} />);
      expect(out).toContain(`id="kit-${ground}"`);
      for (const s of ["standard", "changed", "answered", "asks", "unset", "locked"]) expect(out, s).toContain(`data-row-state="${s}"`);
      for (const s of ["empty", "waiting", "refused", "locked"]) expect(out, s).toContain(`data-room-state="${s}"`);
    }
  });
});

/**
 * Files that mount a room, or are one of its parts, and draw a filled button of their own. It reads only the file that writes
 * `<RoomCard`: a room whose body is another file's is not seen here. Counting the buttons on the built screen, in the browser,
 * is the real check (acceptance line 2), and each room's own spec makes it.
 */
function secondPrimaries(files: Array<[string, string]>): string[] {
  return files
    .filter(([f, src]) => src.includes("<RoomCard") || f.startsWith("src/components/room/"))
    .filter(([f, src]) => /\b(?:c-primary|btn-primary)\b/.test(src) && f !== "src/components/room/Dock.tsx")
    .map(([f]) => f);
}

function sources(dir: string, out: Array<[string, string]> = []): Array<[string, string]> {
  for (const e of readdirSync(join(process.cwd(), dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name !== "__tests__") sources(rel, out);
    } else if (e.name.endsWith(".tsx")) out.push([rel, stripComments(readFileSync(join(process.cwd(), rel), "utf8"))]);
  }
  return out;
}

describe("the primary is the dock's", () => {
  it("no file that mounts a room draws a filled button of its own", () => {
    const files = sources("src");
    expect(files.some(([, src]) => src.includes("<RoomCard")), "the sweep found no room").toBe(true);
    expect(secondPrimaries(files)).toEqual([]);
  });

  it("(control) it names a room that does", () => {
    expect(secondPrimaries([["src/x.tsx", '<RoomCard><button className="btn btn-primary">Save</button></RoomCard>']])).toEqual(["src/x.tsx"]);
  });
});

describe("RoomState: one test per kind", () => {
  it("empty: the sentence, and nothing else", () => {
    const out = html(<RoomState kind="empty" says="No entries yet." />);
    expect(words(out)).toBe("|No entries yet.|");
    expect(out).not.toContain("<svg");
    expect(out).not.toContain("role=");
  });

  it("waiting: for a day it has a clock; for the app it has four blank lines, says it is busy and never spins", () => {
    const day = html(<RoomState kind="waiting" says="Waits for entries to close Fri 18 Dec." />);
    expect(day).toContain("i-regular-clock");
    expect(day).toContain('role="status"');
    expect(day).not.toContain("aria-busy");
    const app = html(<RoomState kind="waiting" says="Loading…" loading />);
    expect(app).toContain('role="status" aria-busy="true"><span class="sr-only">Loading…</span>');
    expect(app.match(/<i aria-hidden="true">/g)).toHaveLength(4);
  });

  it("refused: an alert with the sentence word for word, then the way out", () => {
    const out = html(<RoomState kind="refused" says="Round 1 has no course." wayOut={{ says: "Choose the course", href: "/event" }} />);
    expect(out).toContain('role="alert"');
    expect(out).toContain("i-regular-warning-circle");
    expect(words(out)).toContain("|Round 1 has no course.|Choose the course|");
  });

  it("locked: a lock, the reason and the way out", () => {
    const out = html(<RoomState kind="locked" says="Fixed at publish." wayOut={{ says: "Committee correction", href: "/event" }} />);
    expect(out).toContain("i-regular-lock");
    expect(words(out)).toContain("|Fixed at publish.|Committee correction|");
  });
});

/* ── The look ─────────────────────────────────────────────────────────────── */

const SHEETS = ["src/components/card/card.css", "src/components/room/room.css"].map((f) => stripComments(readFileSync(join(process.cwd(), f), "utf8"))).join("\n");
/** A rule for several selectors, written once for each: `declarationsOf` reads one selector a rule. */
const CSS = SHEETS.replace(/([^{};]+)\{([^{}]*)\}/g, (rule, list: string, body: string) => (list.trim().startsWith("@") ? rule : list.split(",").map((s) => `\n${s.trim()} {${body}}`).join("")));
const LOOK = '[data-look="card"]';
/** The rules at every width, the @media and @container ones set aside. */
const PLAIN = CSS.replace(/@(?:media|container)[^{]*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, "");
const decl = (selector: string) => declarationsOf(PLAIN, `${LOOK}${selector}`);

/** What one container query sets for one selector. */
const inside = (query: string, selector: string) => {
  const at = CSS.lastIndexOf(`@container (${query})`);
  if (at < 0) throw new Error(`no @container (${query})`);
  const body = CSS.slice(at + `@container (${query}) {`.length);
  const next = body.indexOf("@container");
  return declarationsOf(next < 0 ? body : body.slice(0, next), `${LOOK}${selector}`);
};

describe("the measures (RD-01, section 2)", () => {
  it("Decide later is offered: a quiet last option, the full width, no box, 44 high at every width", () => {
    const out = html(<Choice name="set" label={QUESTION} value="later" options={[{ value: "Blue", says: "Blue" }, { value: "later", says: "Decide later", quiet: true }]} onPick={noop} across={3} />);
    expect(out).toMatch(/<label class="r-option is-quiet"><input[^>]*checked/);
    expect(out).toContain("Decide later");
    expect(decl(" .r-option.is-quiet")["grid-column"]).toBe("1 / -1");
    expect(decl(" .r-option.is-quiet")["min-height"]).toBe("44px");
    expect(decl(" .r-option.is-quiet")["box-shadow"]).toBe("none");
    expect(decl(" .r-option.is-quiet:has(input:checked)")["box-shadow"]).toBe("none");
    expect(inside("min-width: 560px", " .r-choice > .r-option.is-quiet")["min-height"]).toBe("44px");
  });

  it("an icon is sized by its font, because the Icon sets its own width and height inline", () => {
    for (const s of [" .r-state > svg", " .r-more-press > svg", " .r-dock-line > svg"]) expect(decl(s)["font-size"], s).toBe("20px");
    for (const s of [" .r-fixed > svg", " .r-saved > svg", " .c-band > .c-right svg"]) expect(decl(s)["font-size"], s).toBe("16px");
    for (const s of [" .r-state > svg", " .r-more-press > svg", " .r-dock-line > svg"]) expect(decl(s).width, s).toBeUndefined();
  });

  it("a refused button is in the body face, its reason is 14.5, and the way out is in the link colour", () => {
    expect(decl(" .r-dock .refused-action .btn")["font-family"]).toBe("inherit");
    expect(decl(" .r-dock .refused-action p")["font-size"]).toBe("14.5px !important");
    expect(decl(" .r-dock .refused-action a").color).toBe("var(--color-link) !important");
  });

  it("a phone: the label 82 wide with the answer beside it, rows of 64, answers of 16, sources of 13.5, targets of 44", () => {
    expect(decl(" .r-row")["grid-template-columns"]).toBe("minmax(82px, min-content) minmax(0, 1fr) auto");
    expect(decl(" .r-row")["min-height"]).toBe("64px");
    expect(decl(" .r-standard .r-press").padding).toBe("0 8px 0 0");
    expect(decl(" .r-said")["font-size"]).toBe("16px");
    expect(decl(" .r-source")["font-size"]).toBe("13.5px");
    expect(decl(" .r-row > .c-lab")["font-size"], "the console's type floor is 13").toBe("13px");
    expect(decl(" .r-press")["min-height"]).toBe("44px");
    expect(decl(" .r-press")["min-width"]).toBe("44px");
    expect(decl(" .r-dock .c-primary")["min-height"]).toBe("54px");
    expect(decl(".r-room")["max-width"]).toBe("760px");
  });

  it("Home's card on the console: every label is 13 too, nothing of its own is smaller, and the card's own size stays elsewhere", () => {
    const plain = HOME_CSS.replace(/@(?:media|container|supports)[^{]*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, "");
    const home = (selector: string) => declarationsOf(plain, `${LOOK} .h-home${selector}`);
    expect(home(" .c-lab")["font-size"], "the console's type floor is 13").toBe("13px");
    const sizes = [...HOME_CSS.matchAll(/font-size: ([\d.]+)px/g)].map((m) => Number(m[1]));
    expect(sizes.length, "CONTROL: Home's sheet sets sizes").toBeGreaterThan(10);
    expect(Math.min(...sizes)).toBe(13);
    // So they fit: two facts across on a phone, and a total's cell is never narrower than its label on one line.
    expect(HOME_CSS.replace(/\s+/g, " ")).toContain('@container (max-width: 479px) { [data-look="card"] .h-home .c-facts { grid-template-columns: repeat(2, minmax(0, 1fr)); }');
    expect(home(" .c-tot .c-lab")["white-space"]).toBe("nowrap");
    expect(home(" .c-tot")["grid-template-columns"]).toBe("minmax(min-content, 1.35fr) minmax(min-content, 1fr) minmax(min-content, 1fr)");
    expect(decl(" .c-lab")["font-size"], "CONTROL: a card that is not on the console keeps its own").toBe("11.5px");
  });

  it("a press is underlined: it is not read as one more answer", () => {
    expect(decl(" .r-press")["text-decoration"]).toBe("underline");
  });

  it("the title's Change takes no height of the band, and stands over the rows' own", () => {
    expect(decl(" .c-band .r-press").margin).toBe("-12px -10px -10px 0");
    expect(inside("min-width: 560px", " .c-band .r-press")["margin-right"]).toBe("-8px");
  });

  it("on a phone the dock stands over the tab bar, or at the foot where a door says it has none", () => {
    const from = CSS.lastIndexOf("@media (max-width: 820px)");
    const desk = CSS.indexOf("@media (min-width: 821px)", from);
    expect(desk, "the desk's own foot does not follow the phone's").toBeGreaterThan(from);
    const phone = CSS.slice(from, desk);
    expect(declarationsOf(phone, `${LOOK} .r-dock`).bottom).toBe("var(--r-tabs, calc(80px + env(safe-area-inset-bottom, 0px)))");
    expect(declarationsOf(phone, `${LOOK}.r-room`)["margin-bottom"]).toBe("env(safe-area-inset-bottom, 0px)");
    // The cover reaches past the tab bar's 59, so no half line of the card shows in a slit between the two.
    expect(declarationsOf(phone, `${LOOK} .r-dock`)["box-shadow"]).toBe("0 24px 0 var(--color-bg)");
  });

  it("a desk: the label 108 wide, rows of 66, answers of 17", () => {
    expect(inside("min-width: 560px", " .r-row")["grid-template-columns"]).toBe("108px minmax(0, 1fr) auto");
    expect(inside("min-width: 560px", " .r-said")["font-size"]).toBe("17px");
  });

  it("the label goes above the answer at 320 and stays beside it at 375", () => {
    // The card is the screen less 14px each side (`.app-main`): 292 at 320, 347 at 375.
    const at = CSS.match(/@container \(max-width: (\d+)px\) \{\s*\[data-look="card"\] \.r-row \{\s*grid-template-columns: minmax\(0, 1fr\) auto;/);
    expect(at, "no rule puts the label above the answer").not.toBeNull();
    expect(Number(at![1])).toBeGreaterThanOrEqual(320 - 28);
    expect(Number(at![1])).toBeLessThan(375 - 28);
  });

  it("an option is 52 high and the whole of it is the target; two stay side by side on a phone and stack at 320; three only at a desk", () => {
    expect(decl(" .r-option")["min-height"]).toBe("52px");
    expect(decl(" .r-tick")["min-height"]).toBe("44px");
    expect(decl(" .r-choice")["grid-template-columns"]).toBeUndefined();
    expect(decl(" .r-choice.across-2")["grid-template-columns"]).toBe("repeat(2, minmax(0, 1fr))");
    expect(inside("max-width: 340px", " .r-choice.across-2")["grid-template-columns"]).toBe("minmax(0, 1fr)");
    expect(inside("min-width: 560px", " .r-choice.across-3")["grid-template-columns"]).toBe("repeat(3, minmax(0, 1fr))");
    expect(inside("min-width: 560px", " .r-choice.across-3 > .r-option")["min-height"]).toBe("76px");
    expect(decl(" .r-more-press")["min-height"]).toBe("60px");
    expect(inside("min-width: 560px", " .r-more-press")["min-height"]).toBe("66px");
  });

  it("the dock's line is heard when it arrives: empty, it is out of sight and not taken away", () => {
    const empty = decl(" .r-dock-line:empty");
    expect(empty.display).toBeUndefined();
    expect([empty.position, empty.width, empty.height, empty.overflow]).toEqual(["absolute", "1px", "1px", "hidden"]);
    const out = html(room(row(), { arriveOpen: { row: "tees", focus: false }, dock: <Dock line={NEXT} press={null} /> }));
    expect(out).toContain('<p class="r-dock-line" role="status"></p>');
  });

  it("on paper there is no dock and no space held for one", () => {
    const print = CSS.slice(CSS.indexOf("@media print"));
    expect(declarationsOf(print, `${LOOK} .r-dock`).display).toBe("none");
    expect(declarationsOf(print, `${LOOK}.r-room`)["min-height"]).toBe("0");
  });

  it("not saved: the machine's sentence, word for word, as an alert over the buttons; the row stays open", () => {
    const problem = "The White tees are no longer on this course. Choose the tees.";
    const out = html(room(row(), { arriveOpen: { row: "tees", focus: false }, saves: { tees: save({ problem, dirty: true }) }, dock: <Dock line={null} press={null} /> }));
    expect(out).toMatch(/data-dock=""><div class="r-state is-refused"[^>]*role="alert"/);
    expect(words(out)).toContain(`|${problem}|`);
    expect(out.indexOf(problem)).toBeLessThan(out.indexOf("Save tees"));
    expect(out).toContain("data-editor");
  });

  it("every flexible child can shrink", () => {
    for (const s of [" .r-choice", " .r-tick", " .r-option-words", " .r-more", " .r-more-press", " .r-more-words", " .r-more-rows", ".r-room", " .r-line", " .r-row > .c-lab", " .r-said", " .r-standard", " .r-standard > span", " .r-editor", " .r-editor > *", " .r-state", " .r-state-words", " .r-dock", " .r-foot", " .r-dock-line", " .r-two", " .r-dock .c-primary"]) {
      expect(decl(s)["min-width"], s).toBe("0");
    }
  });
});

/**
 * EVERY PAIR THE KIT DRAWS, for every main colour, every second colour and every hue, on both grounds. The colours are read
 * from the stylesheets as they are sent, and worked by `token-contrast.ts`, a route the stylesheet does not take.
 */
const CARD = " .c-card";
const OPEN = " .r-line.is-open";
const ASKS = " .r-line.is-asking .r-row";
const OPTION = " .r-option";
const DOCK = "dock on a phone";
const PAIRS: Array<{ words: string; on: string }> = [
  { words: " .c-club", on: " .c-band" },
  { words: " .c-band", on: " .c-band" },
  { words: " .c-band .r-press", on: " .c-band" },
  ...[".r-room", " .c-lab", " .r-source", " .r-mark", " .r-changed", " .r-standard", " .r-press", " .r-fixed", " .r-saved > svg", " .r-state.is-refused > svg"].map((words) => ({ words, on: CARD })),
  ...[".r-room", " .r-line.is-open .r-row > .c-lab", " .r-mark", " .r-source"].map((words) => ({ words, on: OPEN })),
  ...[ASKS, `${ASKS} > .c-lab`, `${ASKS} .r-mark`, `${ASKS} .r-press`].map((words) => ({ words, on: ASKS })),
  ...[".r-room", " .r-option-note"].map((words) => ({ words, on: OPTION })),
  ...[" .r-more-press", " .r-more-holds", " .r-more-press > svg"].map((words) => ({ words, on: " .r-more-press" })),
  { words: " .c-primary", on: " .c-primary" },
  { words: " .r-second", on: " .r-second" },
  { words: " .r-dock .refused-action .btn", on: " .r-dock .refused-action .btn" },
  // The dock stands on the page on a phone and on the card on a desktop.
  ...[DOCK, CARD].flatMap((on) => [".r-room", " .r-dock-line b", " .r-dock .refused-action p", " .r-state.is-refused > svg"].map((words) => ({ words, on }))),
];
const BACKGROUND = (on: string) => (on === DOCK ? "var(--color-bg)" : decl(on).background);

/** The tokens a theme sends a room, per ground. */
function sent(theme: ClubTheme): Record<string, string> {
  const read = (css: string) => Object.fromEntries([...css.matchAll(/(--color-[a-z0-9-]+):([^;}]+)/g)].map((m) => [m[1], m[2]]));
  return { ...read(themeCss(theme, "#x")), ...read(cardCss(theme, "#x")) };
}

/** The focus ring where it is drawn: every ground a press can stand on. */
const ringOf = (selector: string) => decl(selector).outline.replace(/^\S+ \S+ /, "");
const LIT_RING = " .r-line.is-asking .r-row .r-press:focus-visible";
const RINGS: Array<{ words: string; on: string; ink: string }> = [
  ...[CARD, OPEN, DOCK].map((on) => ({ words: " .r-press", on, ink: ringOf(on === DOCK ? " .r-dock :focus-visible" : " .r-press:focus-visible") })),
  { words: " .c-band .r-press", on: " .c-band", ink: decl(" .c-band .r-press:focus-visible")["outline-color"] },
  { words: " .r-option", on: OPEN, ink: ringOf(" .r-tick:has(input:focus-visible)") },
  { words: " .r-more-press", on: " .r-more-press", ink: ringOf(" .r-more-press:focus-visible") },
  { words: LIT_RING, on: ASKS, ink: decl(LIT_RING)["outline-color"] },
];

function faint(theme: ClubTheme, floor = 4.5, pairs: Array<{ words: string; on: string; ink?: string }> = PAIRS): string[] {
  const vars = { ...sent(theme), "--color-rule": "transparent" };
  const bad: string[] = [];
  for (const p of pairs) {
    const ground = over(resolve(BACKGROUND(p.on), vars), resolve("var(--color-surface)", vars));
    const ink = over(resolve(p.ink ?? decl(p.words).color, vars), ground);
    const ratio = contrastRatio(toHex(ink), toHex(ground));
    if (ratio < floor) bad.push(`${theme.accentKey}${theme.accentHex} / ${theme.secondaryKey} ${theme.appearance}:${p.words} on${p.on} ${ratio.toFixed(2)}`);
  }
  return bad;
}

describe("4.5:1 for every club on both grounds", () => {
  const GROUNDS = [DARK_GROUND.key, LIGHT_GROUND.key];
  const LEVELS = [0x00, 0x40, 0x80, 0xc0, 0xff];
  const TYPED = LEVELS.flatMap((r) => LEVELS.flatMap((g) => LEVELS.map((b) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`)));
  const typed = (accentHex: string, appearance: ClubTheme["appearance"]): ClubTheme => ({ accentKey: "custom", accentHex, secondaryKey: "optic", secondaryHex: "", appearance });

  it("every preset pair", () => {
    const bad: string[] = [];
    for (const appearance of GROUNDS) {
      for (const a of THEME_PRESETS) for (const b of SECONDARY_PRESETS) bad.push(...faint({ accentKey: a.key, accentHex: "", secondaryKey: b.key, secondaryHex: "", appearance }));
    }
    expect(bad.slice(0, 8)).toEqual([]);
  });

  it("every typed hue, pale and strong", () => {
    const bad = GROUNDS.flatMap((appearance) => TYPED.flatMap((accentHex) => faint(typed(accentHex, appearance))));
    expect(bad.slice(0, 8)).toEqual([]);
  });

  it("the focus ring is seen on everything it is drawn on, the lit row too: 3:1, every preset and every typed hue", () => {
    const presets = THEME_PRESETS.map((a) => ({ accentKey: a.key, accentHex: "", secondaryKey: "optic", secondaryHex: "" }));
    const bad = GROUNDS.flatMap((appearance) => [...presets.map((t) => ({ ...t, appearance })), ...TYPED.map((hex) => typed(hex, appearance))].flatMap((t) => faint(t, 3, RINGS)));
    expect(bad.slice(0, 8)).toEqual([]);
  });

  it("(control) the measure can fail: no club's card is 16:1 throughout", () => {
    expect(faint({ accentKey: "violet", accentHex: "", secondaryKey: "optic", secondaryHex: "", appearance: "dark" }, 16).length).toBeGreaterThan(5);
  });

  it("the band's flag rule is seen on every club's band: 3:1, a line and not words", () => {
    const presets: ClubTheme[] = THEME_PRESETS.map((a) => ({ accentKey: a.key, accentHex: "", secondaryKey: "optic", secondaryHex: "", appearance: "light" }));
    for (const theme of [...presets, ...TYPED.map((hex) => typed(hex, "light"))]) {
      const vars = sent(theme);
      expect(contrastRatio(vars["--color-band-rule"], vars["--color-band"]), theme.accentKey + theme.accentHex).toBeGreaterThanOrEqual(3);
    }
  });

  it("no rule of the kit fades words: a refused press is off by its edge and its sentence", () => {
    const faded = [...CSS.matchAll(/opacity:\s*([\d.]+)/g)].map((m) => Number(m[1])).filter((v) => v !== 1);
    expect(faded).toEqual([]);
    expect(decl(" .r-dock .refused-action .btn").opacity).toBe("1");
  });
});
