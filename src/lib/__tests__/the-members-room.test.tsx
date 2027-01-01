import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MouseEventHandler, ReactNode } from "react";

/** The club's side of the screen: every door knocked on, and the next refusal. */
const club = vi.hoisted(() => ({ doors: [] as unknown[][], refuse: [] as string[] }));

vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => "/roster",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out
vi.mock("@/components/RoomLink", () => ({
  default: (p: { href: string; children: ReactNode; "aria-expanded"?: boolean; onClick?: MouseEventHandler }) => (
    <a href={p.href} aria-expanded={p["aria-expanded"]} onClick={p.onClick}>{p.children}</a>
  ),
}));
vi.mock("@/components/ClubHandicapPanel", () => ({ ClubHandicapPanel: () => null })); // it has a test of its own
vi.mock("@/app/actions/roster", () => {
  const door = (name: string, yes: object = {}) => async (...sent: unknown[]) => {
    club.doors.push([name, ...sent]);
    const no = club.refuse.shift();
    return no ? { ok: false, error: no } : { ok: true, ...yes };
  };
  return {
    addMember: door("addMember"),
    updateMember: door("updateMember"),
    setMemberStatus: door("setMemberStatus"),
    deleteMember: door("deleteMember"),
    addMembersToEvent: door("addMembersToEvent", { added: 2, waitlisted: 0, skipped: 0, needPhone: [], noEmailYet: [], codesTurnedOn: false }),
    addFieldToRoster: door("addFieldToRoster", { added: 2, notAdded: [] }),
    importCsvMembers: door("importCsvMembers"),
  };
});

import { MembersRoom } from "@/components/club/MembersRoom";
import { RosterClient, type RosterRow } from "@/components/RosterClient";
import { BLOCKED_LINE } from "@/components/room/Dock";
import { NEW_ACT_MS } from "@/components/room/useJustChanged";
import { act, pressable, type Pressable } from "./pressable";
import { ALL_WELL, theClubAnswers } from "./the-press-check";

/**
 * THE MEMBERS ROOM (page 78), pressed as the secretary presses it: one press at the foot, the form and the history under the name
 * pressed, ticks a search cannot lose, and a bin that asks. The rows are section 6 of the page and the UI/UX Lead's decisions of
 * 1 Jan 2027, section 8. The same list with the room off is today's screen, and is asked for what it drew before.
 */
type Screen = Awaited<ReturnType<typeof pressable>>;
const EVENT = "zz Spring Medal";
const member = (name: string, more: Partial<RosterRow> = {}): RosterRow => ({
  id: name.toLowerCase().replace(/\W+/g, "-"), name, email: `${name.slice(3).toLowerCase()}@example.invalid`, phone: "", ghin: "", homeClub: "", gender: "", preferredTee: "",
  handicap: 12, handicapType: "index", handicapSource: "", memberNumber: "", status: "active", notes: "", entryCount: 0, inCasual: false, lastEvent: "", entered: false, entryStatus: "out", ...more,
} as RosterRow);
const ADA = member("zz Ada");
const BEN = member("zz Ben");
const CAL = member("zz Cal", { inCasual: true });
const DEE = member("zz Dee", { status: "inactive" });
const IN = ["zz Eve", "zz Fay", "zz Gus"].map((n) => member(n, { entered: true, entryStatus: "in", entryCount: 1, lastEvent: EVENT }));
const EVERYBODY = [ADA, BEN, CAL, DEE, ...IN];

type Given = Partial<Parameters<typeof MembersRoom>[0]>;
const given = (more: Given) => ({
  clubName: "zz Heath", bodyNumber: "GHIN number", eventName: EVENT, fieldLocked: null, history: { mode: null }, members: EVERYBODY, fieldSize: 3, unlinkedCount: 0, handicapPolicy: "club", indexesReadable: true, ...more,
}) as Parameters<typeof MembersRoom>[0];
const room = (more: Given = {}) => <MembersRoom {...given(more)} />;

let on: Screen;
/** Where the name pressed stands on the screen; nothing here is laid out, so the test says it. */
let stands: number[] = [];
const scrolled = vi.fn();
const answered = () => act(async () => void (await vi.advanceTimersByTimeAsync(1)));
const draw = async (screen: Parameters<typeof pressable>[0]) => {
  on = await pressable(screen);
  Object.assign(Object.getPrototypeOf(on.box), { getBoundingClientRect: () => ({ top: stands.shift() ?? 0 }) });
  await answered();
};
const press = async (n: Pressable) => {
  on.press(n);
  await answered();
};
const there = (is: (n: Pressable) => boolean) => on.box.all().filter((n) => n.nodeType === 1 && is(n));
const dock = () => on.find("the Dock", (n) => n.hasAttribute("data-dock"));
const inDock = (label: string) => dock().all().filter((n) => n.nodeName === "BUTTON" && n.textContent.trim() === label)[0];
const rowOf = (name: string) => on.find(`${name}'s row`, (n) => n.nodeName === "TR" && n.all().some((x) => x.getAttribute("aria-label") === `Select ${name}`));
const inRow = (name: string, title: string) => rowOf(name).all().filter((n) => n.nodeName === "BUTTON" && (n.getAttribute("title") === title || n.getAttribute("aria-label") === title))[0];
const nextRow = (name: string) => {
  const rows = there((n) => n.nodeName === "TR");
  return rows[rows.indexOf(rowOf(name)) + 1];
};
const box = (label: string) => {
  const tied = on.find(label, (n) => n.nodeName === "LABEL" && n.textContent === label).props.htmlFor;
  return on.find(`the ${label} box`, (n) => n.nodeName === "INPUT" && n.props.id === tied);
};
const type = (label: string, words: string) => on.fire(box(label), "onChange", { target: { value: words } });
const tick = (name: string) => on.fire(on.find(`Select ${name}`, (n) => n.getAttribute("aria-label") === `Select ${name}`), "onChange", { target: { checked: true } });
const search = (words: string) => on.fire(on.find("the search box", (n) => n.getAttribute("aria-label") === "Search members"), "onChange", { target: { value: words } });
const overASecond = () => act(async () => void (await vi.advanceTimersByTimeAsync(NEW_ACT_MS)));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  club.doors.length = 0;
  club.refuse.length = 0;
  stands = [];
  scrolled.mockClear();
  vi.stubGlobal("scrollBy", scrolled);
  theClubAnswers(ALL_WELL);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  on.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("one press, at the foot", () => {
  it("Add member opens the form with its Name box ready, is off until there is a name, and the form says who was added", async () => {
    await draw(room());
    expect(there((n) => n.hasAttribute("data-dock"))).toHaveLength(1);
    expect(there((n) => n.nodeName === "H1").map((n) => n.textContent)).toEqual(["Members"]);
    expect(on.text()).toContain(`6 active · 1 inactive · 3 of 3 in ${EVENT}`);
    await press(inDock("Add member"));
    expect(on.box.ownerDocument.activeElement).toBe(box("Name"));
    expect(inDock("Add member").props["aria-disabled"], "nothing to add yet").toBe(true);
    type("Name", "zz Hal");
    await press(inDock("Add member"));
    expect(club.doors.map((d) => d[0])).toEqual(["addMember"]);
    expect(dock().textContent).toContain("zz Hal added to the roster.");
  });

  it("a refused save stays open with what was typed, and says why over the press", async () => {
    await draw(room());
    await press(inDock("Add member"));
    type("Name", "zz Hal");
    club.refuse.push("zz Somebody with that email is already a member.");
    await press(inDock("Add member"));
    expect(dock().textContent).toContain("zz Somebody with that email is already a member.");
    expect(box("Name").props.value).toBe("zz Hal");
  });

  it("a name already on the list is said while it is typed, and an email settles it", async () => {
    await draw(room());
    await press(inDock("Add member"));
    type("Name", "ZZ ada ");
    const said = "ZZ ada is already on the list. Add an email if this is somebody else.";
    expect(on.text()).toContain(said);
    type("Email · optional, lets them sign in", "other@example.invalid");
    expect(on.text()).not.toContain(said);
  });
});

describe("the form and the history stand under the name pressed", () => {
  it("Edit opens under its own row, and the name pressed is kept where it was on the screen", async () => {
    await draw(room());
    stands = [300, 740];
    await press(inRow("zz Ben", "Edit"));
    expect(nextRow("zz Ben").textContent).toContain("Edit member");
    expect(there((n) => n.textContent === "Edit member" && n.nodeName === "SPAN")).toHaveLength(1);
    expect(scrolled.mock.calls).toEqual([[0, 440]]);
    expect(on.box.ownerDocument.activeElement).toBe(box("Name"));
    expect(inDock("Save changes")).toBeTruthy();
  });

  it("another Edit closes a form nothing was typed in; one that holds a change stays, and the Dock says what to do", async () => {
    await draw(room());
    await press(inRow("zz Ada", "Edit"));
    await press(inRow("zz Ben", "Edit"));
    expect(box("Name").props.value).toBe("zz Ben");
    type("Name", "zz Benedict");
    await press(inRow("zz Ada", "Edit"));
    expect(box("Name").props.value, "what was typed was written over").toBe("zz Benedict");
    expect(dock().textContent).toContain(BLOCKED_LINE);
    await press(inDock("Cancel"));
    expect(dock().textContent).not.toContain(BLOCKED_LINE);
    await press(inRow("zz Ada", "Edit"));
    expect(box("Name").props.value).toBe("zz Ada");
    expect(club.doors).toEqual([]);
  });

  it("the history opens under the name, which then closes it; somebody the list does not show has it above the list", async () => {
    const historyOf = (m: RosterRow) => ({ id: m.id, body: <p>zz what they played</p> });
    await draw(room({ historyOf: historyOf(ADA) }));
    expect(nextRow("zz Ada").textContent).toContain("zz what they played");
    const name = rowOf("zz Ada").all().find((n) => n.nodeName === "A")!;
    expect([name.props.href, name.props["aria-expanded"]]).toEqual(["/roster", true]);
    expect(rowOf("zz Ben").all().find((n) => n.nodeName === "A")!.props.href).toBe("/roster?member=zz-ben#history");
    on.show(room({ historyOf: historyOf(DEE) }));
    await answered();
    expect(there((n) => n.getAttribute("aria-label") === "Select zz Dee"), "CONTROL: an inactive member is not in the list").toEqual([]);
    const all = on.box.all();
    const at = all.findIndex((n) => n.getAttribute?.("aria-label") === "zz Dee: history");
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(all.findIndex((n) => n.nodeName === "TABLE"));
  });
});

describe("ticks", () => {
  it("says how many are ticked, how many a search hides, and who is in already; the press adds them all the same", async () => {
    await draw(room());
    for (const m of [ADA, BEN, ...IN]) tick(m.name);
    expect(dock().textContent).toContain(`5 selected. 3 already in ${EVENT}.`);
    search("ada");
    expect(dock().textContent).toContain(`5 selected, 4 not shown. 3 already in ${EVENT}.`);
    await press(inDock(`Add 2 to ${EVENT}`));
    expect(club.doors).toEqual([["addMembersToEvent", ["zz-ada", "zz-ben"]]]);
    expect(dock().textContent).toContain(`2 added to ${EVENT}.`);
  });

  it("an event that takes nobody draws the press off with its reason, and with no event open a tick changes nothing", async () => {
    await draw(room({ fieldLocked: "zz This event is archived." }));
    tick("zz Ada");
    expect(inDock(`Add 1 to ${EVENT}`).props["aria-disabled"]).toBe("true");
    expect(dock().textContent).toContain("zz This event is archived.");
    on.close();
    await draw(room({ eventName: "", fieldSize: 0 }));
    tick("zz Ada");
    expect(dock().textContent).toBe("Add member");
  });
});

describe("the bin", () => {
  it("asks on a line of its own and becomes Keep, so a second tap removes nobody; the yes removes them and says so", async () => {
    await draw(room());
    await press(inRow("zz Ada", "Remove zz Ada from the roster"));
    expect(club.doors, "the first press removed somebody").toEqual([]);
    expect(nextRow("zz Ada").textContent).toContain("Remove zz Ada? Their handicap, numbers and notes go too.");
    await press(inRow("zz Ada", "Keep zz Ada"));
    expect(there((n) => n.textContent === "Remove zz Ada" && n.nodeName === "BUTTON")).toEqual([]);
    await press(inRow("zz Ada", "Remove zz Ada from the roster"));
    await press(on.button("Remove zz Ada"));
    expect(club.doors).toEqual([["deleteMember", "zz-ada"]]);
    expect(dock().textContent).toContain("zz Ada is removed.");
  });

  it("is off, and says why, for somebody who has played or is in a casual round; and it is the last press of the row", async () => {
    await draw(room());
    expect(inRow("zz Cal", "Cannot remove zz Cal — they are in a casual round. Set them inactive instead.").disabled).toBe(true);
    expect(inRow("zz Eve", "Cannot remove zz Eve — they have played in 1 tournament. Set them inactive instead.").disabled).toBe(true);
    const row = rowOf("zz Ada").all().filter((n) => n.nodeName === "BUTTON");
    expect(row.map((n) => n.getAttribute("title") ?? n.getAttribute("aria-label"))).toEqual(["Edit", "Handicap record for zz Ada", "Set inactive", "Remove zz Ada from the roster"]);
  });

  it("when a row leaves the list, the one that comes up in its place takes no press for a second", async () => {
    await draw(room());
    const table = () => on.find("the table", (n) => n.nodeName === "TABLE");
    const stopped = () => {
      const stop = vi.fn();
      on.fire(table(), "onClickCapture", { preventDefault: () => {}, stopPropagation: stop });
      return stop.mock.calls.length === 1;
    };
    expect([stopped(), table().props["aria-disabled"]]).toEqual([false, undefined]);
    on.show(room({ members: EVERYBODY.filter((m) => m !== ADA) }));
    expect([stopped(), table().props["aria-disabled"]]).toEqual([true, true]);
    await overASecond();
    expect([stopped(), table().props["aria-disabled"]]).toEqual([false, undefined]);
  });
});

describe("the field press", () => {
  it("answers in its own place, and not in the Dock", async () => {
    await draw(room({ unlinkedCount: 2, fieldSize: 5 }));
    await press(on.button(/Add 2 to the roster/));
    on.show(room({ unlinkedCount: 0, fieldSize: 5 }));
    await answered();
    expect(on.text()).toContain("2 added to the roster from the field.");
    expect(dock().textContent).toBe("Add member");
  });
});

describe("with the room off", () => {
  it("is today's list: no Dock, its own heading, tiles and Add member, and seven columns", async () => {
    await draw(<RosterClient {...given({})} />);
    expect(there((n) => n.hasAttribute("data-dock") || n.hasAttribute("data-members-screen"))).toEqual([]);
    expect(there((n) => n.nodeName === "TH")).toHaveLength(7);
    expect(on.text()).toContain("available for any tournament");
    on.button(/Add member/);
    await press(inRow("zz Ada", "Edit"));
    expect(there((n) => n.textContent.trim() === "Save changes" && n.nodeName === "BUTTON")).toHaveLength(1);
    expect(scrolled).not.toHaveBeenCalled();
  });
});
