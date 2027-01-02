import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { SettingsTabs, SettingsTabPanel } from "@/components/SettingsTabs";
import type { SettingsSection } from "@/components/SettingsNav";
import { pressable, type Pressable } from "./pressable";
import { orgProfile, staffLineState } from "@/lib/domain/org-profile";
import { readSource } from "./source";

/**
 * THE CLUB SETTINGS ROOM IS SEVEN LINES, AND EACH IS HER OWN TO OPEN (2 Jan 2027; behind the room's switch).
 *
 * With `folds` the sections are not tabs: each is one shut line that says what is set now. A press opens it and shuts no other. The
 * one that waits for her arrives open and says so, a link that names one (`/organization#plan`) opens it as the page wakes, and after
 * that only a press moves a line: a save that brings a new answer from the club neither opens nor shuts anything under her hand.
 * Without `folds` it is the row of tabs, as it was (the CONTROL). What it looks like at 320 wide is `e2e/club-settings-room.spec.ts`.
 */
const SECTIONS: SettingsSection[] = [
  { id: "identity", label: "Name & branding", state: "Golf club, Leeds" },
  { id: "plan", label: "Plan", state: "Society" },
  { id: "access", label: "Staff & access", state: "3 on the club's staff" },
];
const room = (sections: SettingsSection[] = SECTIONS, folds = true) => (
  <SettingsTabs sections={sections} label="Club settings sections" folds={folds}>
    {sections.map((s) => (
      <SettingsTabPanel key={s.id} id={s.id}>
        <p>{`inside ${s.id}`}</p>
      </SettingsTabPanel>
    ))}
  </SettingsTabs>
);
const waiting = (id: string, state: string) => SECTIONS.map((s) => (s.id === id ? { ...s, state, needsYou: true } : s));

let on: Awaited<ReturnType<typeof pressable>>;
const draw = async (page: Parameters<typeof pressable>[0]) => void (on = await pressable(page));
const line = (id: string): Pressable => on.find(`the line of ${id}`, (n) => n.nodeName === "BUTTON" && n.props["aria-controls"] === `${id}-body`);
const isOpen = (id: string): boolean => {
  const body = on.find(`what is inside ${id}`, (n) => n.props.id === `${id}-body`);
  const said = line(id).props["aria-expanded"] === true;
  // The line and what is under it never disagree: a line that says open over a hidden fold is a fault of its own.
  expect(body.props.hidden === true, `${id}: the line says ${said ? "open" : "shut"} and the fold is the other`).toBe(!said);
  return said;
};
const open = () => SECTIONS.map((s) => s.id).filter(isOpen);
const at = (hash: string) => vi.stubGlobal("location", { hash, pathname: "/organization", search: "" });

afterEach(() => {
  on?.close();
  vi.unstubAllGlobals();
});

describe("Club settings as lines, in the room", () => {
  it("every section is one shut line that says what is set now, and there is no row of tabs", async () => {
    // A tab's panel watches what is inside it: given here, so that tabs drawn in the room are told as tabs.
    vi.stubGlobal("MutationObserver", class { observe() {} disconnect() {} });
    // And the row of tabs reads the address as it wakes (which section a link named) and may write it back: an address that names
    // no section, and a history that takes the write. The lines read the same address and open nothing for it.
    at("");
    vi.stubGlobal("history", { replaceState() {} });
    await draw(room());
    const tabs = on.box.all().filter((n) => n.props.role === "tab" || n.props.role === "tablist");
    expect(tabs.length, "the room draws a row of tabs where its lines should be").toBe(0);
    expect(open()).toEqual([]);
    for (const s of SECTIONS) {
      expect(line(s.id).textContent).toContain(s.label);
      expect(line(s.id).textContent).toContain(s.state);
      expect(line(s.id).textContent).not.toContain("Needs you");
      expect(line(s.id).props["data-fold-ready"], `${s.id}: the line never says it has settled`).toBe("true");
    }
    // Nothing is taken out of the page: a draft typed in a shut line is still there.
    for (const s of SECTIONS) expect(on.text()).toContain(`inside ${s.id}`);
  });

  it("a press opens a line and shuts no other; pressed again it shuts, and the other stays", async () => {
    await draw(room());
    on.press(line("identity"));
    expect(open()).toEqual(["identity"]);
    on.press(line("access"));
    expect(open(), "opening one line shut another").toEqual(["identity", "access"]);
    on.press(line("identity"));
    expect(open()).toEqual(["access"]);
  });

  it("the line that waits for her arrives open and says so; the others arrive shut", async () => {
    await draw(room(waiting("access", "2 asked to join")));
    expect(open()).toEqual(["access"]);
    expect(line("access").textContent).toContain("Needs you");
    expect(line("access").textContent).toContain("2 asked to join");
    expect(line("plan").textContent).not.toContain("Needs you");
  });

  it("a link that names a line opens that one as the page wakes, and no other", async () => {
    at("#plan");
    await draw(room());
    expect(open()).toEqual(["plan"]);
  });

  it("a link that names nothing on this page opens nothing", async () => {
    at("#nowhere");
    await draw(room());
    expect(open()).toEqual([]);
  });

  it("the link opens it once: shut by her, it stays shut when the club's next answer is drawn", async () => {
    at("#plan");
    await draw(room());
    on.press(line("plan"));
    expect(open()).toEqual([]);
    on.show(room(SECTIONS.map((s) => ({ ...s }))));
    expect(open(), "the link opened the line again over her press").toEqual([]);
  });

  it("a new answer from the club changes what a line says and moves none of them", async () => {
    await draw(room());
    on.press(line("identity"));
    on.show(room(waiting("access", "1 asked to join")));
    expect(open(), "somebody asked to join, and a line opened or shut under her hand").toEqual(["identity"]);
    expect(line("access").textContent).toContain("Needs you");
    expect(line("access").textContent).toContain("1 asked to join");
  });
});

describe("what the Staff & access line says", () => {
  it("the staff count is in the outfit's own word: only a club is told of the club's staff", () => {
    expect(staffLineState(0, 0, 3, orgProfile("club").noun)).toBe("3 on the club's staff");
    expect(staffLineState(0, 0, 1, orgProfile("community", null, "society").noun)).toBe("1 on the society's staff");
    const others = [orgProfile("community", null, "society"), orgProfile("community", null, "league"), orgProfile("community", null, "association"), orgProfile("personal")];
    expect(others.map((o) => o.noun)).toEqual(["society", "league", "association", "group"]);
    for (const { noun } of others) {
      const says = staffLineState(0, 0, 2, noun);
      expect(says).toBe(`2 on the ${noun}'s staff`);
      expect(says, noun).not.toContain("club");
    }
  });

  it("what waits for her is said first: somebody who asked, then a same-name notice, then the count", () => {
    expect(staffLineState(2, 0, 3, "club")).toBe("2 asked to join");
    expect(staffLineState(1, 2, 3, "club")).toBe("1 asked to join");
    expect(staffLineState(0, 1, 3, "club"), "a notice waits, the line is marked Needs you, and it does not say what waits").toBe("Same name nearby");
    expect(staffLineState(0, 0, 3, "club")).toBe("3 on the club's staff");
  });

  it("the page asks it, with the outfit's word, and marks the line when either waits", () => {
    const page = readSource("src", "app", "(app)", "organization", "page.tsx");
    expect(page).toContain("state: staffLineState(asks.length, namesakes.length, standing.staffSeats.current, outfit.noun), needsYou: asks.length + namesakes.length > 0");
  });
});

describe("CONTROL: with the room off, Club settings is the row of tabs", () => {
  it("draws a tab for each section and no line that opens", () => {
    const html = renderToString(room(SECTIONS, false));
    expect(html).toContain('role="tablist"');
    expect(html.match(/role="tab"/g)).toHaveLength(SECTIONS.length);
    expect(html).not.toContain("club-room");
    expect(html).not.toContain("aria-expanded");
    // And the states are the room's: a tab says its name only.
    expect(html).not.toContain("Golf club, Leeds");
  });

  it("the room draws the same sections without the tabs, as the server sends them", () => {
    const html = renderToString(room());
    expect(html).toContain('class="club-room"');
    expect(html).not.toContain('role="tab');
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(SECTIONS.length);
  });
});
