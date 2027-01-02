import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** What each action answers, and what it was sent. */
const server = vi.hoisted(() => ({ answers: {} as Record<string, unknown>, sent: [] as [string, ...unknown[]][] }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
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
vi.mock("@/app/actions/courses", actionModule);
vi.mock("@/app/actions/disqualify", actionModule);
vi.mock("@/app/actions/player-index", actionModule);
vi.mock("@/app/actions/player-link", actionModule);
vi.mock("@/app/actions/player-link-slips", actionModule);
vi.mock("@/app/actions/report-settings", actionModule);
vi.mock("@/app/actions/roster", actionModule);
vi.mock("@/app/actions/settings", actionModule);
vi.mock("@/app/actions/tournament", actionModule);
// A plain link: `next/link` watches the window, and there is none here.
vi.mock("@/components/RoomLink", () => ({ default: ({ children, ...rest }: React.ComponentProps<"a">) => <a {...rest}>{children}</a> }));
// It measures the page, and this one is not laid out.
vi.mock("@/lib/bring-into-view", async (original) => ({ ...(await original<typeof import("@/lib/bring-into-view")>()), bringIntoView: () => {} }));

import { EntriesRoom, type EntriesRoomFacts } from "@/components/players/EntriesRoom";
import { FIELD_CHANGES, type FieldDoors } from "@/lib/domain/field-change";
import { act, pressable } from "./pressable";

/**
 * THE ENTRIES ROOM, PRESSED (K7; the UI/UX Lead's page 80, 1 Jan 2027): what the whole room does that no piece of it does alone.
 * The list, Add players, the Entries line and the folds have their own files. The one rule over all of it: NOTHING THAT CAN CHANGE
 * WHILE SOMEBODY IS PRESSING STANDS ABOVE WHAT THEY PRESS, so an answered row keeps its place and a notice comes to the Dock.
 */
type Props = Parameters<typeof EntriesRoom>[0];
type Entry = Props["confirmed"][number];
const OPEN = Object.fromEntries(FIELD_CHANGES.map((c) => [c, null])) as FieldDoors;
const entry = (id: string, name: string, over: Partial<Entry> = {}): Entry => ({ id, name, handicap: 12.4, handicapType: "18", handicapSource: "manual", seed: 0, email: `${id}@example.invalid`, phone: "", teeId: null, standing: "member", ...over });
const TESS = entry("tess", "Zz Tess Marlow");
const UNA = entry("una", "Zz Una Reid", { handicap: 20.1 });
const PIA = entry("pia", "Zz Pia Asks");
const QUIN = entry("quin", "Zz Quin Asks");
const GIL = { ...entry("gil", "Zz Gil Guest", { email: "", standing: "guest", handicap: 0, handicapSource: "none" }), asked: { at: "10:14", by: "Zz Tess Marlow", gave: "" } };

const ROOM: EntriesRoomFacts = {
  kicker: "Set up · step 2 of 5",
  dock: { line: { lead: "Next:", says: "make the tee times." }, press: { label: "Open Tee times", href: "/foursomes" } },
  archived: null,
  seeded: false,
  guests: [],
  howIn: null,
  folds: { published: false, withdrawn: [], reinstateDoor: null, ruling: null, changes: [], locale: "en-US" },
  strokes: null,
};
const SCREEN: Omit<Props, "room"> = {
  event: {
    name: "Zz Autumn Medal",
    capacity: 60,
    storedCapacity: 60,
    planLimit: null,
    status: "draft",
    regDeadline: "2027-01-15",
    regOpens: "",
    registrationOverride: null,
    inviteMessage: "",
    organizationName: "Zz Golf Club",
    dates: "Sat 16 Jan",
    course: "Zz Links",
    city: "",
    registrationOpen: true,
    registrationApproval: "approve",
    requirePhone: false,
    registrationToken: "zz-token",
    guestEntryOpen: false,
    closeWords: "15 Jan",
    startOn: "2027-01-16",
    locale: "en-US",
    today: "2027-01-04",
  },
  confirmed: [TESS, UNA],
  waitlist: [],
  pendingEntries: [],
  teesDoor: null,
  doors: OPEN,
  locked: false,
  isAdmin: true,
  roster: [],
};
const screen = (over: Partial<Props> = {}, room: Partial<EntriesRoomFacts> = {}) => <EntriesRoom {...SCREEN} {...over} room={{ ...ROOM, ...room }} />;

let card: Awaited<ReturnType<typeof pressable>>;
const open = async (over: Partial<Props> = {}, room: Partial<EntriesRoomFacts> = {}) => (card = await pressable(screen(over, room)));
const answered = async () => {
  for (let i = 0; i < 6; i++) await act(async () => {});
};
const control = (name: string) => card.find(name, (n) => n.nodeName === "BUTTON" && (n.getAttribute("aria-label") ?? n.textContent) === name);
const press = async (name: string) => {
  card.press(control(name));
  await answered();
};
const offered = (name: string) => card.box.all().some((n) => n.nodeName === "BUTTON" && (n.getAttribute("aria-label") ?? n.textContent) === name);
const rowsDrawn = () => card.box.all().filter((n) => n.getAttribute("data-field-row") !== null).map((n) => n.getAttribute("data-field-row"));
const row = (id: string) => card.find(`the row of ${id}`, (n) => n.getAttribute("data-field-row") === id).textContent;
const dock = () => card.find("the dock", (n) => n.getAttribute("data-dock") !== null).textContent;
const sent = (action: string) => server.sent.filter(([a]) => a === action).map(([, ...args]) => args);

beforeEach(() => {
  server.answers = {};
  server.sent = [];
  // The Dock takes nothing for a second after its press becomes another act, and a page nothing for a moment after it is drawn.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("location", { origin: "" });
  vi.stubGlobal("confirm", () => true);
});
afterEach(() => {
  card?.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the whole room", () => {
  it("is one card, one list and one Dock, which says the event's own job where the room has none of its own", async () => {
    await open();
    expect(rowsDrawn()).toEqual(["tess", "una"]);
    expect(card.text()).toContain("2 of 60");
    expect(dock()).toContain("make the tee times.");
    expect(card.box.all().filter((n) => n.getAttribute("data-dock") !== null)).toHaveLength(1);
  });

  it("NOBODY IN, AND NO ROSTER TO ADD FROM: the Dock opens entries in one press, as a new club's first event needs; refused, it says why", async () => {
    const shut = { event: { ...SCREEN.event, registrationOpen: false, registrationToken: "" }, confirmed: [] };
    await open(shut);
    expect(dock()).toContain("Nobody has entered yet.");
    server.answers.setEntriesOpen = { ok: false, error: "Zz not now." };
    await press("Open entries");
    expect(sent("setEntriesOpen")).toEqual([[true]]);
    expect(dock()).toContain("Zz not now.");
    expect(dock()).toContain("Open entries");
    card.close();
    // CONTROL: with somebody in, the Dock has the event's own job and the line keeps its Change.
    await open({ ...shut, confirmed: [TESS] });
    expect(dock()).not.toContain("Open entries");
  });

  it("is drawn from nothing while its facts are not there", async () => {
    card = await pressable(<EntriesRoom {...SCREEN} room={null} />);
    expect(card.text()).toBe("");
  });

  it("a figure shows its own rows, and pressed again shows everybody", async () => {
    await open({ pendingEntries: [PIA] });
    const pending = () => card.find("Pending", (n) => n.getAttribute("data-figure") === "pending");
    card.press(pending());
    await answered();
    expect(rowsDrawn()).toEqual(["pia"]);
    expect(pending().getAttribute("aria-pressed")).toBe("true");
    card.press(pending());
    await answered();
    expect(rowsDrawn()).toHaveLength(3);
  });
});

describe("an entry awaiting approval", () => {
  it("is the Dock's job before the event's; accepted, its row says so and keeps its place, and the next row's press does not move", async () => {
    await open({ pendingEntries: [PIA, QUIN] });
    expect(dock()).toContain("2 entries are waiting for you.");
    const before = rowsDrawn();
    await press("Accept Zz Pia Asks");
    expect(sent("approveSignup")).toEqual([["pia", undefined]]);
    card.show(screen({ confirmed: [TESS, UNA, PIA], pendingEntries: [QUIN] }));
    await answered();
    expect(rowsDrawn(), "the list moved under the next tap").toEqual(before);
    expect(row("pia")).toContain("Accepted, in the field");
    expect(offered("Accept Zz Pia Asks"), "accepted twice").toBe(false);
    expect(offered("Accept Zz Quin Asks"), "CONTROL: the next still waits").toBe(true);
  });

  it("refused, the reason is under that row, and both presses are still there", async () => {
    server.answers.approveSignup = { ok: false, error: "The field is closed." };
    await open({ pendingEntries: [PIA] });
    await press("Accept Zz Pia Asks");
    expect(row("pia")).toContain("The field is closed.");
    expect(offered("Decline Zz Pia Asks")).toBe(true);
  });

  it("A GUEST IN A NET EVENT: Accept waits for the committee's figure, and sends it", async () => {
    await open({ netEvent: true }, { guests: [GIL] });
    await press("Accept Zz Gil Guest");
    expect(sent("approveSignup"), "a guest was accepted into a net event with no figure").toEqual([]);
    const box = card.find("the figure", (n) => n.nodeName === "INPUT" && n.props.maxLength === 12);
    card.fire(box, "onChange", { target: { value: "18" } });
    await press("Accept Zz Gil Guest");
    expect(sent("approveSignup")).toEqual([["gil", 18]]);
  });

  it("A GUEST'S FIGURE CORRECTED WHILE THE ENTRY WAITS is the one Accept sends; one being typed is left as it is", async () => {
    const gave = (figure: string) => ({ guests: [{ ...GIL, asked: { ...GIL.asked, gave: figure } }] });
    await open({ netEvent: true }, gave("24"));
    const box = () => card.find("the figure", (n) => n.nodeName === "INPUT" && n.props.maxLength === 12);
    expect(box().props.value, "CONTROL: it starts as the guest gave it").toBe("24");
    card.show(screen({ netEvent: true }, gave("18.0")));
    expect(box().props.value, "Accept would put the old figure back").toBe("18.0");
    card.fire(box(), "onChange", { target: { value: "17" } });
    card.show(screen({ netEvent: true }, gave("16")));
    expect(box().props.value, "a figure being typed was taken away").toBe("17");
  });
});

describe("leaving the field", () => {
  it("one player: the question is under the press, which becomes Keep, so a second tap answers no; yes keeps the row with its words", async () => {
    await open();
    await press("Change Zz Una Reid");
    await press("Remove Zz Una Reid");
    expect(offered("Keep Zz Una Reid")).toBe(true);
    await press("Keep Zz Una Reid");
    expect(sent("removeSignup")).toEqual([]);
    await press("Remove Zz Una Reid");
    await press("Remove");
    expect(sent("removeSignup")).toEqual([["una"]]);
    card.show(screen({ confirmed: [TESS] }));
    await answered();
    expect(rowsDrawn()).toEqual(["tess", "una"]);
    expect(row("una")).toContain("Removed");
    expect(offered("Change Zz Una Reid")).toBe(false);
    card.show(screen());
    await answered();
    expect(row("una"), "put back since, and still called removed").not.toContain("Removed");
    expect(offered("Change Zz Una Reid")).toBe(true);
  });

  it("several: the Dock counts who is ticked, takes no press for nobody, and sends them together", async () => {
    server.answers.removeSignups = { deleted: 2, withdrawn: 0 };
    await open();
    await press("Remove several");
    expect(dock()).toContain("Tick who is to be removed.");
    for (const name of ["Zz Tess Marlow", "Zz Una Reid"]) {
      card.fire(card.find(name, (n) => n.nodeName === "INPUT" && n.getAttribute("aria-label") === `Remove ${name}`), "onChange", { target: { checked: true } });
      await answered();
    }
    await act(async () => void vi.advanceTimersByTime(2000));
    await press("Remove 2 players");
    expect(sent("removeSignups")).toEqual([[["tess", "una"]]]);
    expect(card.text()).toContain("2 removed.");
  });
});

describe("what is owed", () => {
  it("a notice put right says Done in its own place; one that comes after opening is said by the Dock and pushes nothing down", async () => {
    await open({ unplacedFlag: "Zz Una Reid is in no flight." });
    const notices = () => card.box.all().filter((n) => n.getAttribute("data-notice") !== null).map((n) => n.textContent.trim());
    expect(notices()).toHaveLength(1);
    card.show(screen({ unplacedFlag: "" }, { strokes: { text: "Zz Una Reid has no handicap for a net round.", link: true } }));
    await answered();
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toContain("Done");
    expect(dock()).toContain("has no handicap for a net round.");
  });

  it("a lapsed club's event reads only: no Change, no Accept, no way in, and why, once", async () => {
    await open({ pendingEntries: [PIA] }, { archived: "Zz Golf Club's plan has ended, so this event is read only.", dock: { line: null, press: null } });
    expect(offered("Change Zz Tess Marlow")).toBe(false);
    expect(offered("Accept Zz Pia Asks")).toBe(false);
    expect(offered("Remove several")).toBe(false);
    expect(card.text()).toContain("so this event is read only.");
  });
});
