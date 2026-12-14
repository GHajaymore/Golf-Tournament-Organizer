import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { pressable } from "./pressable";
import { stripComments } from "./source";
import { declarationsOf, over, resolve, toHex } from "./token-contrast";
import { BLOCKED_LINE, Dock } from "@/components/room/Dock";
import { RoomCard, type Room, type RowSave } from "@/components/room/RoomCard";
import { RoomState } from "@/components/room/RoomState";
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
const STANDARD = { value: "White", source: "your club's standard" };
const QUESTION = "Which tees do your men play from?";
const noop = () => {};
const editor = (name: string) => (
  <>
    <input type="radio" data-editor={name} readOnly checked={false} aria-label="Blue" />
    <input type="radio" readOnly checked aria-label="White" />
  </>
);
const row = (over: Partial<SetupRowProps> = {}) => (
  <SetupRow id="tees" label="Tees" value="White" mark="default" dflt={STANDARD} question={QUESTION} editor={editor("tees")} onUseStandard={noop} {...over} />
);
const nameRow = row({ id: "name", label: "Name", value: "Zz Medal", mark: null, dflt: null, question: "What is the event called?", editor: editor("name"), onUseStandard: null });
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
});
const editors = () => drawn!.box.all().map((n) => n.getAttribute("data-editor")).filter((n) => n !== null);
const focused = () => drawn!.box.ownerDocument.activeElement;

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

  it("a row or a dock outside a room says so rather than drawing half of one", () => {
    expect(() => html(row())).toThrow(/outside a RoomCard/);
    expect(() => html(<Dock line={null} press={{ label: "x" }} />)).toThrow(/outside a RoomCard/);
  });

  it("fixed rows share one reason: a lock and 'Fixed' on each, the reason and the way out once under them", () => {
    const out = html(room(<>{row({ locked: true, mark: "required-before-launch" })}{row({ id: "name", label: "Name", locked: true })}</>, { lockNote: { says: "Fixed when you published.", wayOut: { says: "Make a committee correction", href: "/event#correction" } } }));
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
});

describe("SetupRow: one test per state", () => {
  it("standard: the answer with its source under it, one Change, and no way back to where it already is", () => {
    const out = html(room(row({ answer: "White for men, Red for women", detail: "Open until the first score" })));
    expect(out).toContain('data-row-state="standard"');
    expect(words(out)).toContain("|White for men, Red for women|Your club's standard. Open until the first score|");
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
    expect(words(out)).toContain("|Your club's standard is White|Use the standard|");
    drawn = await pressable(el);
    drawn.press(drawn.button("Use the standard for Tees"));
    expect(back).toHaveBeenCalledTimes(1);
    expect(drawn.text()).toContain("Tees saved for this event.");
  });

  it("answered: an answer with nothing proposed has no source and no way back", () => {
    const out = html(room(nameRow));
    expect(out).toContain('data-row-state="answered"');
    expect(out).not.toContain("r-source");
    expect(words(out)).not.toContain("Use the standard");
  });

  it("asks: lit, one plain question, nothing chosen, and the machine's word when launch waits for it", () => {
    const out = html(room(row({ value: "", mark: "required-before-launch", dflt: null, onUseStandard: null })));
    expect(out).toContain('class="r-line is-asking"');
    expect(out).toContain('data-row-state="asks"');
    expect(words(out)).toContain(`|${QUESTION}|${MARK_WORDS["required-before-launch"]}|Choose|`);
  });

  it("unset: an answer nobody is waiting for is not lit", () => {
    const out = html(room(row({ value: "", mark: null, dflt: null, question: undefined })));
    expect(out).toContain('data-row-state="unset"');
    expect(words(out)).toContain("|Not set|");
    expect(out).not.toContain("is-asking");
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
    drawn.fire(drawn.find("the row", (n) => n.getAttribute("data-setup-row") === "tees"), "onKeyDown", { key: "Escape" });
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
});

/** Filled buttons in one drawn room. A refused one counts: it is the same button, drawn off. */
const primariesIn = (markup: string) => (markup.match(/class="(?:[^"]* )?(?:c-primary|btn-primary)(?: [^"]*)?"/g) ?? []).length;

describe("Dock: one primary and one line", () => {
  it("holds the press handed in; the open row's Save takes its place with Cancel beside it, and saying it is saved closes the row", async () => {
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

  it("goes somewhere as a link", () => {
    expect(html(room(null, { dock: <Dock line={null} press={{ label: "Go to Entries", href: "/registration" }} /> }))).toMatch(/<a class="c-primary" href="\/registration">Go to Entries</);
  });

  it("only waiting for a day: the line with its clock, and no filled button", () => {
    const out = html(room(null, { dock: <Dock line={{ says: "Round 1 tees off Sat 19 Dec.", waiting: true }} press={null} /> }));
    expect(out).toMatch(/r-dock-line"><svg[\s\S]*i-regular-clock[\s\S]*Round 1 tees off Sat 19 Dec\./);
    expect(primariesIn(out)).toBe(0);
  });

  it("saving: the progressive words, not pressed twice, and Cancel is off too", () => {
    const out = html(room(row(), { arriveOpen: { row: "tees", focus: false }, saves: { tees: save({ busy: "Saving…", dirty: true }) }, dock: <Dock line={null} press={null} /> }));
    expect(out).toMatch(/<button[^>]*class="c-primary"[^>]*disabled=""[^>]*aria-busy="true"[^>]*>Saving…</);
    expect(out).toMatch(/<button[^>]*class="r-second"[^>]*disabled=""[^>]*>Cancel</);
  });

  it("not saved: the machine's sentence, word for word, as an alert over the buttons; the row stays open", () => {
    const problem = "The White tees are no longer on this course. Choose the tees.";
    const out = html(room(row(), { arriveOpen: { row: "tees", focus: false }, saves: { tees: save({ problem, dirty: true }) }, dock: <Dock line={null} press={null} /> }));
    expect(out).toMatch(/data-dock=""><div class="r-state is-refused"[^>]*role="alert"/);
    expect(words(out)).toContain(`|${problem}|`);
    expect(out.indexOf(problem)).toBeLessThan(out.indexOf("Save tees"));
    expect(out).toContain("data-editor");
  });

  it("refused: the button stays, drawn off and focusable, with the machine's sentence and the way out", () => {
    const out = html(room(null, { dock: <Dock line={null} press={{ label: "Publish to players", refused: { reason: "The tees are not chosen yet.", wayOut: { says: "Choose the tees", href: "/event" } } }} /> }));
    expect(out).toMatch(/<button[^>]*aria-disabled="true"[^>]*>\s*Publish to players/);
    expect(out).toContain("The tees are not chosen yet.");
    expect(out).toMatch(/href="\/event"[^>]*>Choose the tees</);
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

/** Files that mount a room, or are one of its parts, and draw a filled button of their own. */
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

const CSS = ["src/components/card/card.css", "src/components/room/room.css"].map((f) => stripComments(readFileSync(join(process.cwd(), f), "utf8"))).join("\n");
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
  it("a phone: the label 82 wide with the answer beside it, rows of 64, answers of 16, sources of 13.5, targets of 44", () => {
    expect(decl(" .r-row")["grid-template-columns"]).toBe("82px minmax(0, 1fr) auto");
    expect(decl(" .r-row")["min-height"]).toBe("64px");
    expect(decl(" .r-said")["font-size"]).toBe("16px");
    expect(decl(" .r-source")["font-size"]).toBe("13.5px");
    expect(decl(" .r-press")["min-height"]).toBe("44px");
    expect(decl(" .r-press")["min-width"]).toBe("44px");
    expect(decl(" .r-dock .c-primary")["min-height"]).toBe("54px");
    expect(decl(".r-room")["max-width"]).toBe("760px");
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

  it("every flexible child can shrink", () => {
    for (const s of [".r-room", " .r-line", " .r-row > .c-lab", " .r-said", " .r-standard", " .r-standard > span", " .r-editor", " .r-editor > *", " .r-state", " .r-state-words", " .r-dock", " .r-foot", " .r-dock-line", " .r-two", " .r-dock .c-primary"]) {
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
const DOCK = "dock on a phone";
const PAIRS: Array<{ words: string; on: string }> = [
  { words: " .c-club", on: " .c-band" },
  { words: " .c-band", on: " .c-band" },
  ...[".r-room", " .c-lab", " .r-source", " .r-mark", " .r-changed", " .r-standard", " .r-press", " .r-fixed", " .r-saved > svg", " .r-state.is-refused > svg"].map((words) => ({ words, on: CARD })),
  ...[".r-room", " .r-line.is-open .r-row > .c-lab", " .r-mark", " .r-source"].map((words) => ({ words, on: OPEN })),
  ...[ASKS, `${ASKS} > .c-lab`].map((words) => ({ words, on: ASKS })),
  { words: " .c-primary", on: " .c-primary" },
  { words: " .r-second", on: " .r-second" },
  { words: " .r-dock .refused-action .btn", on: " .r-dock .refused-action .btn" },
  // The dock stands on the page on a phone and on the card on a desktop.
  ...[DOCK, CARD].flatMap((on) => [".r-room", " .r-dock-line b", " .r-dock .refused-action p", " .r-state.is-refused > svg"].map((words) => ({ words, on }))),
];
/** The grouped rules, which `declarationsOf` reads by their last selector only, and the dock's phone ground. */
const BACKGROUND = (on: string) => (on === DOCK ? "var(--color-bg)" : decl(on).background);
const ASKED = /\.is-asking \.r-row > \.c-lab,[^{]*\{\s*color: ([^;]+);/.exec(CSS)![1];
const COLOUR = (w: string) => (w === `${ASKS} > .c-lab` ? ASKED : decl(w).color);

/** The tokens a theme sends a room, per ground. */
function sent(theme: ClubTheme): Record<string, string> {
  const read = (css: string) => Object.fromEntries([...css.matchAll(/(--color-[a-z0-9-]+):([^;}]+)/g)].map((m) => [m[1], m[2]]));
  return { ...read(themeCss(theme, "#x")), ...read(cardCss(theme, "#x")) };
}

function faint(theme: ClubTheme, floor = 4.5): string[] {
  const vars = { ...sent(theme), "--color-rule": "transparent" };
  const bad: string[] = [];
  for (const p of PAIRS) {
    const ground = over(resolve(BACKGROUND(p.on), vars), resolve("var(--color-surface)", vars));
    const ink = over(resolve(COLOUR(p.words), vars), ground);
    const ratio = contrastRatio(toHex(ink), toHex(ground));
    if (ratio < floor) bad.push(`${theme.accentKey}${theme.accentHex} / ${theme.secondaryKey} ${theme.appearance}:${p.words} on${p.on} ${ratio.toFixed(2)}`);
  }
  return bad;
}

describe("4.5:1 for every club on both grounds", () => {
  const GROUNDS = [DARK_GROUND.key, LIGHT_GROUND.key];

  it("every preset pair", () => {
    const bad: string[] = [];
    for (const appearance of GROUNDS) {
      for (const a of THEME_PRESETS) for (const b of SECONDARY_PRESETS) bad.push(...faint({ accentKey: a.key, accentHex: "", secondaryKey: b.key, secondaryHex: "", appearance }));
    }
    expect(bad.slice(0, 8)).toEqual([]);
  });

  it("every typed hue, pale and strong", () => {
    const bad: string[] = [];
    const hexes = [0x00, 0x40, 0x80, 0xc0, 0xff];
    for (const appearance of GROUNDS) {
      for (const r of hexes) for (const g of hexes) for (const b of hexes) {
        const accentHex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
        bad.push(...faint({ accentKey: "custom", accentHex, secondaryKey: "optic", secondaryHex: "", appearance }));
      }
    }
    expect(bad.slice(0, 8)).toEqual([]);
  });

  it("(control) the measure can fail: no club's card is 16:1 throughout", () => {
    expect(faint({ accentKey: "violet", accentHex: "", secondaryKey: "optic", secondaryHex: "", appearance: "dark" }, 16).length).toBeGreaterThan(5);
  });

  it("the band's flag rule is seen on every club's band: 3:1, a line and not words", () => {
    for (const a of THEME_PRESETS) {
      const vars = sent({ accentKey: a.key, accentHex: "", secondaryKey: "optic", secondaryHex: "", appearance: "light" });
      expect(contrastRatio(vars["--color-band-rule"], vars["--color-band"]), a.key).toBeGreaterThanOrEqual(3);
    }
  });

  it("no rule of the kit fades words: a refused press is off by its edge and its sentence", () => {
    const faded = [...CSS.matchAll(/opacity:\s*([\d.]+)/g)].map((m) => Number(m[1])).filter((v) => v !== 1);
    expect(faded).toEqual([]);
    expect(decl(" .r-dock .refused-action .btn").opacity).toBe("1");
  });
});
