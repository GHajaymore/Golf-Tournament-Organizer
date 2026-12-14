import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { pressable } from "./pressable";
import { stripComments } from "./source";
import { declarationsOf, over, resolve, toHex } from "./token-contrast";
import { Dock } from "@/components/room/Dock";
import { RoomCard } from "@/components/room/RoomCard";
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
const noop = () => {};
const row = (over: Partial<SetupRowProps> = {}) => (
  <SetupRow id="tees" label="Tees" value="White" mark="default" dflt={STANDARD} editor={<i data-editor="tees" />} onUseStandard={noop} {...over} />
);
const room = (children: React.ReactNode, dock?: React.ReactNode, state: string | null = "Now") => (
  <RoomCard event="Zz December Medal" stage="Set up" title="Event details" state={state} dock={dock}>
    {children}
  </RoomCard>
);
/** The words a person reads, tags aside. */
const words = (markup: string) => markup.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|").replaceAll("&#x27;", "'");

let drawn: Awaited<ReturnType<typeof pressable>> | null = null;
afterEach(() => {
  drawn?.close();
  drawn = null;
});

describe("RoomCard: the band and the rows", () => {
  it("says the event and its part, the room as the h1, and the state word; it wears the look itself", () => {
    const out = html(room(<p>row</p>));
    expect(out).toMatch(/^<div data-look="card"/);
    expect(out.match(/data-look/g)).toHaveLength(1);
    expect(words(out)).toContain("Zz December Medal| · Set up|");
    expect(out).toMatch(/<h1 class="c-title">Event details<\/h1>/);
    expect(out).toMatch(/class="c-right">[^/]*Now/);
  });

  it("Done has its tick beside the word, and no state draws no right-hand item", () => {
    expect(html(room(null, undefined, "Done"))).toMatch(/c-right"><svg[\s\S]*i-bold-check[\s\S]*Done/);
    expect(html(room(null, undefined, null))).not.toContain("c-right");
  });

  it("a row or a dock outside a room says so rather than drawing half of one", () => {
    expect(() => html(row())).toThrow(/outside a RoomCard/);
    expect(() => html(<Dock line={null} press={{ label: "x" }} />)).toThrow(/outside a RoomCard/);
  });
});

describe("SetupRow: one test per state", () => {
  it("standard: the answer with its source on the row, one Change, and no way back to where it already is", () => {
    const out = html(room(row()));
    expect(out).toContain('data-row-state="standard"');
    expect(words(out)).toContain("|White| · your club's standard|");
    expect(out).toContain('aria-label="Change Tees"');
    expect(out).not.toContain("Use the standard");
    expect(out).not.toContain("Changed for this event");
  });

  it("changed: says so on the row and offers the standard, which is handed back by the press", async () => {
    const back = vi.fn();
    const el = room(row({ value: "Yellow", mark: null, onUseStandard: back }));
    const out = html(el);
    expect(out).toContain('data-row-state="changed"');
    expect(words(out)).toContain("|Yellow| · Changed for this event|");
    expect(words(out)).not.toContain("your club's standard");
    drawn = await pressable(el);
    drawn.press(drawn.button("Use the standard for Tees: White"));
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("answered: an answer with nothing proposed has no source and no way back", () => {
    const out = html(room(row({ value: "Zz Medal", mark: null, dflt: null, onUseStandard: null })));
    expect(out).toContain('data-row-state="answered"');
    expect(out).not.toContain("r-source");
    expect(out).not.toContain("Use the standard");
  });

  it("asks: one plain question, nothing chosen, and the machine's word when launch waits for it", () => {
    const out = html(room(row({ value: "", mark: "required-before-launch", dflt: null, ask: "Which tees do your men play from?", onUseStandard: null })));
    expect(out).toContain('data-row-state="asks"');
    expect(words(out)).toContain("Which tees do your men play from?");
    expect(words(out)).toContain(MARK_WORDS["required-before-launch"]);
    expect(out).toContain('aria-label="Choose Tees"');
    expect(out).not.toContain("r-answer");
  });

  it("locked: a lock, the reason and the way out where the press was; no Change, no mark, never 'To do'", () => {
    const out = html(room(row({ mark: "required-before-launch", locked: { reason: "Fixed at publish", wayOut: { says: "Committee correction", href: "/event#correction" } } })));
    expect(out).toContain('data-row-state="locked"');
    expect(out).toContain("i-regular-lock");
    expect(words(out)).toContain("|White|");
    expect(words(out)).toContain("|Fixed at publish|");
    expect(out).toMatch(/<a class="r-link" href="\/event#correction">Committee correction<\/a>/);
    expect(out).not.toContain("<button");
    expect(out).not.toContain("data-mark");
    expect(out).not.toMatch(/To do|Setup locked/);
  });

  it("a row whose answer is not changed here has no Change", () => {
    expect(html(room(row({ editor: null })))).not.toContain("<button");
  });

  it("draws the shape markOf answers, for every field and every value: it is not a second rule", () => {
    const st = { step: "setting-up", setup: { steps: [] }, rounds: [] } as unknown as TournamentStatus;
    for (const field of Object.keys(SETUP_FIELDS) as FieldKey[]) {
      for (const value of ["White", "Yellow"]) {
        for (const dflt of [STANDARD, null]) {
          const mark = markOf(field, st, value, dflt);
          expect(rowStateOf(value, mark, dflt, false) === "standard", `${field} ${value}`).toBe(mark === "default");
        }
      }
    }
    // Launch refuses it although it equals the proposal: still the standard answer, with the machine's mark on it.
    expect(rowStateOf("White", "required-before-launch", STANDARD, false)).toBe("standard");
  });
});

describe("one row open at a time", () => {
  const two = room(
    <>
      {row()}
      {row({ id: "name", label: "Name", value: "Zz Medal", mark: null, dflt: null, editor: <i data-editor="name" /> })}
    </>,
  );
  const editors = () => drawn!.box.all().filter((n) => n.getAttribute("data-editor") !== null).map((n) => n.getAttribute("data-editor"));

  it("opens nothing on arrival; opening a second row closes the first", async () => {
    drawn = await pressable(two);
    expect(editors()).toEqual([]);
    drawn.press(drawn.button("Change Tees"));
    expect(editors()).toEqual(["tees"]);
    drawn.press(drawn.button("Change Name"));
    expect(editors(), "two editors are open").toEqual(["name"]);
    expect(drawn.button("Change Tees").getAttribute("aria-expanded")).toBe("false");
    expect(drawn.button("Close Name").getAttribute("aria-expanded")).toBe("true");
    drawn.press(drawn.button("Close Name"));
    expect(editors()).toEqual([]);
  });

  it("takes the keyboard into the editor, and back to Change when it closes", async () => {
    drawn = await pressable(two);
    const focused = () => drawn!.box.ownerDocument.activeElement;
    drawn.press(drawn.button("Change Tees"));
    expect(focused()?.getAttribute("role")).toBe("group");
    drawn.press(drawn.button("Change Name"));
    expect(focused()?.getAttribute("aria-label"), "the first row took the focus back from the second").toBe("Name");
    drawn.press(drawn.button("Close Name"));
    expect(focused()).toBe(drawn.button("Change Name"));
  });
});

/** Filled buttons in one drawn room. A refused one counts: it is the same button, drawn off. */
const primariesIn = (markup: string) => (markup.match(/class="(?:[^"]* )?(?:c-primary|btn-primary)(?: [^"]*)?"/g) ?? []).length;

describe("Dock: one primary and one line", () => {
  const line = { says: "Now · Entries", href: "/registration" };

  it("holds the room's press; the open row's save takes its place, and closes the row", async () => {
    const save = vi.fn();
    const press = vi.fn();
    drawn = await pressable(
      room(row(), <Dock line={{ says: "Now · Event details", href: null }} press={{ label: "Publish to players", onPress: press }} saves={{ tees: { label: "Save the tees", onPress: (r) => (save(), r.close()) } }} />),
    );
    drawn.press(drawn.button("Change Tees"));
    expect(() => drawn!.button("Publish to players")).toThrow();
    drawn.press(drawn.button("Save the tees"));
    expect(save).toHaveBeenCalledTimes(1);
    expect(press).not.toHaveBeenCalled();
    drawn.press(drawn.button("Publish to players"));
    expect(press).toHaveBeenCalledTimes(1);
  });

  it("is a link when the press goes somewhere, and the line is one unless this is that place", () => {
    expect(html(room(null, <Dock line={line} press={{ label: "Go", href: "/x" }} />))).toMatch(/<a class="ln" href="\/registration">Now · Entries<\/a><a class="c-primary" href="\/x">/);
    expect(html(room(null, <Dock line={{ says: "Now", href: null }} press={null} />))).toContain('<p class="ln">Now</p>');
  });

  it("at work: the progressive words, and it cannot be pressed twice", () => {
    expect(html(room(null, <Dock line={null} press={{ label: "Save", busy: "Saving…" }} />))).toMatch(/<button[^>]*class="c-primary"[^>]*disabled=""[^>]*aria-busy="true"[^>]*>Saving…</);
  });

  it("refused: the button stays, drawn off and focusable, with the machine's sentence and the way out", () => {
    const out = html(room(null, <Dock line={null} press={{ label: "Publish to players", refused: { reason: "The tees are not chosen yet.", wayOut: { says: "Choose the tees", href: "/event" } } }} />));
    expect(out).toMatch(/<button[^>]*aria-disabled="true"[^>]*>\s*Publish to players/);
    expect(out).toContain("The tees are not chosen yet.");
    expect(out).toMatch(/href="\/event"[^>]*>Choose the tees</);
  });

  it("with nothing to say and nothing to press it is not drawn", () => {
    expect(html(room(null, <Dock line={null} press={null} />))).not.toContain("data-dock");
  });

  it("two primary buttons in one room fail: every room of the styleguide has one at most", () => {
    const rooms = html(<LookKit ground="dark" />).split('data-look="card"').slice(1);
    expect(rooms.length, "the styleguide draws no rooms").toBeGreaterThanOrEqual(7);
    expect(rooms.map(primariesIn).filter((n) => n > 1)).toEqual([]);
    expect(rooms.map(primariesIn).filter((n) => n === 1).length).toBeGreaterThanOrEqual(3);
    // The control: a second one, whoever drew it, is counted.
    const two = html(room(<button className="btn btn-primary">Save</button>, <Dock line={null} press={{ label: "Publish" }} />));
    expect(primariesIn(two)).toBe(2);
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

  it("waiting: for a day it has a clock; for the app it has bars, says it is busy and never spins", () => {
    const day = html(<RoomState kind="waiting" says="Waits for entries to close Thu 10 Dec." />);
    expect(day).toContain("i-regular-clock");
    expect(day).toContain('role="status"');
    expect(day).not.toContain("aria-busy");
    const app = html(<RoomState kind="waiting" says="Loading…" loading />);
    expect(app).toContain('aria-busy="true"');
    expect(app).toContain('class="r-bars" aria-hidden="true"');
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

describe("the measures", () => {
  it("110px for the label with the answer beside it, 16px answers, 44px targets, 760px at most", () => {
    expect(decl(" .r-row")["grid-template-columns"]).toBe("110px minmax(0, 1fr) auto");
    expect(decl(" .r-said")["font-size"]).toBe("16px");
    expect(decl(" .r-link")["min-height"]).toBe("44px");
    expect(decl(" .r-link")["min-width"]).toBe("44px");
    expect(decl(".r-room")["max-width"]).toBe("760px");
  });

  it("the label goes above the answer at 320 and stays beside it at 375", () => {
    // The card is the screen less 14px each side (`.app-main`): 292 at 320, 347 at 375.
    const at = CSS.match(/@container \(max-width: (\d+)px\) \{\s*\[data-look="card"\] \.r-row \{\s*grid-template-columns: minmax\(0, 1fr\) auto;/);
    expect(at, "no rule puts the label above the answer").not.toBeNull();
    expect(Number(at![1])).toBeGreaterThanOrEqual(320 - 28);
    expect(Number(at![1])).toBeLessThan(375 - 28);
  });

  it("every flexible child can shrink", () => {
    for (const s of [".r-room", " .r-event", " .r-row > .c-lab", " .r-said", " .r-editor", " .r-editor > *", " .r-state", " .r-state-words", " .r-dock .ln"]) {
      expect(decl(s)["min-width"], s).toBe("0");
    }
  });
});

/**
 * EVERY PAIR THE KIT DRAWS, for every main colour, every second colour and every hue, on both grounds. The colours are read
 * from the stylesheets as they are sent, and worked by `token-contrast.ts`, a route the stylesheet does not take.
 */
const PAIRS: Array<{ words: string; on: string }> = [
  { words: " .c-club", on: " .c-band" },
  { words: " .c-band", on: " .c-band" },
  { words: " .c-lab", on: " .c-card" },
  { words: " .r-row.is-open > .c-lab", on: " .c-card" },
  { words: ".r-room", on: " .c-card" },
  { words: " .r-source", on: " .c-card" },
  { words: " .r-mark", on: " .c-card" },
  { words: " .r-link", on: " .c-card" },
  { words: " .r-state.is-waiting", on: " .c-card" },
  { words: " .r-said .r-state", on: " .c-card" },
  { words: " .r-state.is-refused > svg", on: " .c-card" },
  { words: " .c-primary", on: " .c-primary" },
  { words: " .r-dock .refused-action .btn", on: " .r-dock .refused-action .btn" },
  // The dock stands on the page on a phone and on the card on a desktop.
  ...[" .c-dock", " .c-card"].flatMap((on) => [" .c-dock .ln", " .c-dock a.ln", " .r-dock .refused-action p"].map((words) => ({ words, on }))),
];

/** The tokens a theme sends a room, per ground. */
function sent(theme: ClubTheme): Record<string, string> {
  const read = (css: string) => Object.fromEntries([...css.matchAll(/(--color-[a-z0-9-]+):([^;}]+)/g)].map((m) => [m[1], m[2]]));
  return { ...read(themeCss(theme, "#x")), ...read(cardCss(theme, "#x")) };
}

function faint(theme: ClubTheme, floor = 4.5): string[] {
  const vars = { ...sent(theme), "--color-rule": "transparent" };
  const bad: string[] = [];
  for (const p of PAIRS) {
    const ground = over(resolve(decl(p.on).background, vars), resolve("var(--color-surface)", vars));
    const ink = over(resolve(decl(p.words).color, vars), ground);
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

  it("no rule of the kit fades words: a refused press is off by its edge and its sentence", () => {
    const faded = [...CSS.matchAll(/opacity:\s*([\d.]+)/g)].map((m) => Number(m[1])).filter((v) => v !== 1);
    expect(faded).toEqual([]);
    expect(decl(" .r-dock .refused-action .btn").opacity).toBe("1");
  });
});
