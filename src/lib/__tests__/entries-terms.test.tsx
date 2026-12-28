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
              if (server.held) await server.held;
              const answer = server.answers[key] ?? { ok: true };
              if (answer instanceof Error) throw answer;
              return answer;
            }
          : undefined,
    },
  ) as Record<string, unknown>;
}
vi.mock("@/app/actions/tournament", actionModule);
vi.mock("@/app/actions/settings", actionModule);
vi.mock("@/app/actions/disqualify", actionModule);
// A plain link: `next/link` watches the window, and there is none here.
vi.mock("@/components/RoomLink", () => ({ default: ({ children, ...rest }: React.ComponentProps<"a">) => <a {...rest}>{children}</a> }));

import { EntriesCustomise, type EntriesCustomiseProps } from "@/components/players/EntriesCustomise";
import { EntriesFolds, type EntriesFoldsProps } from "@/components/players/EntriesFolds";
import { EntriesLine, useEntriesLine, type EntriesLineInput } from "@/components/players/EntriesLine";
import { Dock } from "@/components/room/Dock";
import { RoomCard } from "@/components/room/RoomCard";
import { ENTRIES_CLOSED, ENTRIES_CUSTOMISE_HOLDS } from "@/lib/domain/entries-terms";
import { FIELD_CHANGES, type FieldDoors } from "@/lib/domain/field-change";
import { act, isShut, pressable } from "./pressable";
import { readSource, stripComments } from "./source";

/**
 * THE ENTRIES LINE, CUSTOMISE AND THE THREE FOLDS ON THE ENTRIES ROOM, PRESSED (S3 of K7, piece E5; the UI/UX Lead's design of
 * 27 Dec 2026). The hard cases, written before the pieces were. Today's components are MOVED, not rewritten: the terms' boxes are
 * `EntryTermsCard`, the lists are `WithdrawnList`, `DisqualifyPanel` and `RecentChanges`. What is new is where they stand, the
 * Dock's "Close entries" (through `inWords`, so an answer that never came is never called closed) and the link's place. The words
 * and the rules of place are `domain/__tests__/entries-terms.test.ts`. Nothing is laid out here: widths are the browser's.
 */

const OPEN_DOORS = Object.fromEntries(FIELD_CHANGES.map((change) => [change, null])) as FieldDoors;
const LINE: EntriesLineInput = {
  event: {
    status: "draft",
    regOpens: "",
    regDeadline: "2027-01-15",
    capacity: 60,
    storedCapacity: 60,
    planLimit: null,
    registrationOpen: true,
    registrationOverride: null,
    registrationApproval: "auto",
    startOn: "2027-01-16",
    locale: "en-US",
    today: "2027-01-04",
  },
  confirmed: 38,
  doors: OPEN_DOORS,
  locked: false,
  isAdmin: true,
  archived: false,
  lockNote: null,
};
const CUSTOMISE: Omit<EntriesCustomiseProps, "entries"> = {
  nobodyIn: false,
  event: {
    name: "Zz Winter Medal",
    dates: "Sat 16 Jan",
    course: "Zz Links",
    city: "",
    organizationName: "Zz Golf Club",
    registrationToken: "zz-token",
    guestEntryOpen: false,
    requirePhone: false,
    inviteMessage: "",
    closeWords: "",
    startOn: "2027-01-16",
    regDeadline: "2027-01-15",
  },
  howIn: null,
  isAdmin: true,
  locked: false,
  archived: false,
};
const FOLDS: EntriesFoldsProps = {
  published: true,
  withdrawn: [
    { id: "w1", name: "Zz Avery Park" },
    { id: "w2", name: "Zz Maria-Magdalena Fitzgerald-Montgomery" },
  ],
  reinstateDoor: null,
  ruling: { field: [{ id: "p1", name: "Zz Blake Moor" }], disqualified: [], season: null },
  changes: [],
  locale: "en-US",
};
type Over = { line?: Partial<EntriesLineInput>; event?: Partial<EntriesLineInput["event"]>; customise?: Partial<EntriesCustomiseProps>; folds?: Partial<EntriesFoldsProps> };

function Room({ over }: { over: Over }) {
  const line = useEntriesLine({ ...LINE, ...over.line, event: { ...LINE.event, ...over.event } });
  return (
    <RoomCard kicker="Set up · step 3 of 5" title="Entries" state={line.entries.open ? "Open" : "Closed"} saves={{}} dock={<Dock line={{ says: line.job ?? "Entries close Fri 15 Jan" }} press={line.job ? line.closePress : null} />}>
      <EntriesLine {...line.line} />
      <EntriesCustomise {...CUSTOMISE} {...over.customise} entries={line.entries} />
      <EntriesFolds {...FOLDS} {...over.folds} />
    </RoomCard>
  );
}

const NBSP = String.fromCharCode(160);
const read = (words: string) => words.split(NBSP).join(" ").replaceAll("&#x27;", "'").replaceAll("&amp;", "&");
const html = (over: Over = {}) => read(renderToStaticMarkup(<Room over={over} />));

let card: Awaited<ReturnType<typeof pressable>>;
const open = async (over: Over = {}) => (card = await pressable(<Room over={over} />));
const drawnAgain = (over: Over = {}) => card.show(<Room over={over} />);
const answered = () => act(async () => {});
const settled = async () => {
  for (let i = 0; i < 6; i++) await answered();
};
const said = () => read(card.text());
const buttons = () => card.box.all().filter((n) => n.nodeName === "BUTTON");
// A press with an icon has a space before its words.
const nameOf = (n: { getAttribute: (name: string) => string | null; textContent: string }) => read(n.getAttribute("aria-label") ?? n.textContent).trim();
const control = (name: string) => card.find(name, (n) => n.nodeName === "BUTTON" && nameOf(n) === name);
const offered = (name: string) => buttons().some((n) => nameOf(n) === name);
const press = (name: string) => card.press(control(name));
/** The fold's own line, by its title: its words also hold what is inside. */
const fold = (title: string) => card.find(title, (n) => n.nodeName === "BUTTON" && n.props["aria-expanded"] !== undefined && read(n.textContent).trim().startsWith(title));
const withRole = (role: string) => card.box.all().filter((n) => n.props.role === role && n.textContent.trim() !== "").map((n) => read(n.textContent).trim());
const links = () => card.box.all().filter((n) => n.nodeName === "INPUT" && n.props.readOnly === true).map((n) => String(n.props.value));
const names = () => server.sent.map(([action]) => action);
const lost = () => new TypeError("Failed to fetch");
const NO_DAY = { event: { regDeadline: "" } };

beforeEach(() => {
  // The page's own address, which the sign-up link is written on. The test's window has none, and an empty one keeps the link as it is stored.
  vi.stubGlobal("location", { origin: "" });
  server.answers = {};
  server.sent = [];
  server.held = null;
});
afterEach(() => {
  card?.close();
  vi.unstubAllGlobals();
});

describe("the Entries line", () => {
  it("says whether entries are open and until when, where the day came from and the field, with one Change", () => {
    const out = html();
    expect(out).toContain("Open until");
    expect(out).toContain("The day before the first day · field of 60");
    expect(out).toContain('aria-label="Change Entries"');
    expect(out, "the boxes are drawn only while the line is open").not.toContain("Entries close</label>");
  });

  it("Change opens today's three boxes and the one open-or-close button, and nothing is sent by opening", async () => {
    await open();
    press("Change Entries");
    expect(said()).toContain("Entries open");
    expect(said()).toContain("Entries close");
    expect(said()).toContain("Places");
    expect(offered("Close entries")).toBe(true);
    expect(server.sent).toEqual([]);
  });

  it("THE CLOSING DAY IS TODAY AT THE CLUB: the line says open, on the day it was told and no other", () => {
    expect(html({ event: { today: "2027-01-15" } })).toContain("Open until");
    const after = html({ event: { today: "2027-01-16" } });
    expect(after, "CONTROL: the day after, at the club").not.toContain("Open until");
    expect(after).toContain("Reopen entries to take more.");
  });

  it("A CLOSING DAY SOMEBODY ELSE CHANGED WHILE THE BOXES WERE OPEN: the box and the line show the day the club holds", async () => {
    await open();
    press("Change Entries");
    const closes = () => card.box.all().filter((n) => n.nodeName === "INPUT" && n.props.type === "date").map((n) => n.props.value);
    expect(closes()).toEqual(["", "2027-01-15"]);
    drawnAgain({ event: { regDeadline: "2027-01-12" } });
    expect(closes()).toEqual(["", "2027-01-12"]);
    expect(said(), "nobody typed here, so nothing is owed and nothing is refused").not.toContain("Save or cancel this line first.");
    expect(withRole("alert")).toEqual([]);
  });

  it("A HELPER keeps the press her role may make (open or close) and the boxes say why they are shut", async () => {
    await open({ line: { isAdmin: false } });
    press("Change Entries");
    expect(offered("Close entries")).toBe(true);
    expect(said()).toContain("Only an organizer can change the entry terms.");
    const dates = card.box.all().filter((n) => n.nodeName === "INPUT" && n.props.type === "date");
    expect(dates.length).toBe(2);
    expect(dates.every(isShut)).toBe(true);
  });

  it("A FINISHED TOURNAMENT, and an archived one, draw no Change and no press in the dock", async () => {
    await open({ line: { locked: true }, event: { status: "completed", today: "2027-01-20" } });
    expect(offered("Change Entries")).toBe(false);
    expect(offered("Close entries")).toBe(false);
    expect(said()).toContain("This tournament has finished.");
    card.close();
    await open({ ...NO_DAY, line: { archived: true } });
    expect(offered("Change Entries")).toBe(false);
    expect(offered("Close entries")).toBe(false);
  });
});

describe("Close entries, the dock's press when no day will close them", () => {
  it("(control) while a closing day is ahead the dock has no press", async () => {
    await open();
    expect(offered("Close entries")).toBe(false);
  });

  it("pressed: the door is asked to close, once, and the room says so", async () => {
    await open(NO_DAY);
    expect(said()).toContain("Entries are open with no closing date.");
    press("Close entries");
    await settled();
    expect(server.sent).toEqual([["setEntriesOpen", false]]);
    expect(said()).toContain(ENTRIES_CLOSED);
    expect(withRole("alert")).toEqual([]);
  });

  it("PRESSED TWICE in one turn is one press", async () => {
    let answer = () => {};
    server.held = new Promise<void>((done) => (answer = done));
    await open(NO_DAY);
    const button = control("Close entries");
    act(() => {
      button.props.onClick?.({ currentTarget: button });
      button.props.onClick?.({ currentTarget: button });
    });
    await answered();
    expect(names()).toEqual(["setEntriesOpen"]);
    answer();
    await settled();
    expect(names()).toEqual(["setEntriesOpen"]);
  });

  it("REFUSED: the door's sentence is over the press, as an alert, and nothing says closed", async () => {
    server.answers.setEntriesOpen = { ok: false, error: "That was not a clear open or close. Reload the page and try again." };
    await open(NO_DAY);
    press("Close entries");
    await settled();
    expect(withRole("alert").join(" ")).toContain("That was not a clear open or close. Reload the page and try again.");
    expect(said()).not.toContain(ENTRIES_CLOSED);
    expect(offered("Close entries"), "it can be pressed again").toBe(true);
  });

  it("NO ANSWER: it is never called closed, something is said as an alert, and the press is still there", async () => {
    server.answers.setEntriesOpen = lost();
    await open(NO_DAY);
    press("Close entries");
    await settled();
    expect(said()).not.toContain(ENTRIES_CLOSED);
    expect(withRole("alert").length).toBe(1);
    expect(offered("Close entries")).toBe(true);
    // And the next press is heard: the words of the last one are not left standing over its answer.
    server.answers.setEntriesOpen = { ok: true };
    press("Close entries");
    await settled();
    expect(withRole("alert")).toEqual([]);
    expect(said()).toContain(ENTRIES_CLOSED);
  });
});

describe("Customise, and the public link's place", () => {
  it("is closed on arrival and says what it holds; with somebody in, the link is inside it and not on the page", async () => {
    await open();
    expect(said()).toContain(ENTRIES_CUSTOMISE_HOLDS);
    expect(links()).toEqual([]);
    expect(said()).not.toContain("Invite players");
  });

  it("NOBODY IN AND ENTRIES OPEN: the link stands above Customise, with its Copy, and no press was needed", async () => {
    await open({ customise: { nobodyIn: true } });
    expect(links()).toEqual(["/register/zz-token"]);
    expect(offered("Copy link")).toBe(true);
    expect(said()).not.toContain("Invite players");
  });

  it("NOBODY IN AND ENTRIES CLOSED: the link is not above; it waits inside Customise", async () => {
    await open({ customise: { nobodyIn: true }, event: { registrationOverride: true } });
    expect(links()).toEqual([]);
  });

  it("opened, it holds the link once, the poster, the mobile switch and Invite players; every button inside is outlined", async () => {
    await open({ customise: { nobodyIn: true } });
    card.press(fold("Custom"));
    expect(links(), "the link is on the page once, wherever it stands").toEqual(["/register/zz-token"]);
    expect(said()).toContain("Require a mobile number");
    expect(said()).toContain("Invite players");
    expect(offered("WhatsApp")).toBe(true);
    const filled = buttons().filter((n) => /btn-primary|c-primary/.test(String(n.props.className ?? "")) && !isShut(n));
    expect(filled.map(nameOf)).toEqual([]);
  });

  it("with no link yet, Invite players says why nothing can be sent and its presses are off", async () => {
    await open({ customise: { event: { ...CUSTOMISE.event, registrationToken: null } }, event: { registrationOpen: false } });
    card.press(fold("Custom"));
    expect(said()).toContain("Open entries first");
    expect(isShut(control("WhatsApp"))).toBe(true);
  });

  it("the mobile switch refused: the door's sentence beside it, as an alert", async () => {
    server.answers.setRequirePhone = { ok: false, error: "The field is locked." };
    await open();
    card.press(fold("Custom"));
    const tick = card.find("the mobile switch", (n) => n.nodeName === "INPUT" && n.props.type === "checkbox" && n.props.name === "require-mobile");
    card.fire(tick, "onChange", { target: { checked: true } });
    await settled();
    expect(server.sent).toEqual([["setRequirePhone", true]]);
    expect(withRole("alert")).toEqual(["The field is locked."]);
  });
});

describe("the three folds after publishing", () => {
  it("BEFORE PUBLISHING there are none", async () => {
    await open({ folds: { published: false } });
    expect(said()).not.toContain("Withdrawn");
    expect(said()).not.toContain("Committee ruling");
    expect(said()).not.toContain("Recent changes to the field");
  });

  it("after: three folds, closed, each saying what it is, and SEVERAL WITHDRAWN are counted", async () => {
    await open();
    expect(fold("Withdrawn (2)").props["aria-expanded"]).toBe(false);
    expect(fold("Committee ruling").props["aria-expanded"]).toBe(false);
    expect(fold("Recent changes to the field").props["aria-expanded"]).toBe(false);
    expect(offered("Put back")).toBe(false);
  });

  it("NOBODY WITHDRAWN: no empty fold; ONE withdrawn: one", async () => {
    await open({ folds: { withdrawn: [] } });
    expect(said()).not.toContain("Withdrawn");
    card.close();
    await open({ folds: { withdrawn: [FOLDS.withdrawn[0]] } });
    expect(fold("Withdrawn (1)").props["aria-expanded"]).toBe(false);
  });

  it("opened, Withdrawn holds every name whole and a Put back each", async () => {
    await open();
    card.press(fold("Withdrawn (2)"));
    expect(said()).toContain("Zz Maria-Magdalena Fitzgerald-Montgomery");
    expect(buttons().filter((n) => nameOf(n) === "Put back").length).toBe(2);
  });

  it("PUT BACK REFUSED: the door's sentence with the name, as an alert, and the player is still listed", async () => {
    server.answers.reinstateWithdrawn = { ok: false, error: "The tournament is completed." };
    await open({ folds: { withdrawn: [FOLDS.withdrawn[0]] } });
    card.press(fold("Withdrawn (1)"));
    press("Put back");
    await settled();
    expect(server.sent).toEqual([["reinstateWithdrawn", "w1"]]);
    expect(withRole("alert")).toEqual(["Zz Avery Park: The tournament is completed."]);
    expect(offered("Put back")).toBe(true);
  });

  it("the last one put back while the fold is open: what Put back did is still said", async () => {
    server.answers.reinstateWithdrawn = { ok: true, said: "Zz Avery Park is back in the field." };
    await open({ folds: { withdrawn: [FOLDS.withdrawn[0]] } });
    card.press(fold("Withdrawn (1)"));
    press("Put back");
    await settled();
    drawnAgain({ folds: { withdrawn: [] } });
    expect(said()).toContain("Zz Avery Park is back in the field.");
  });

  it("a shut door is said under the list and Put back is off", async () => {
    await open({ folds: { reinstateDoor: "The tournament is completed, so nobody can be put back." } });
    card.press(fold("Withdrawn (2)"));
    expect(said()).toContain("The tournament is completed, so nobody can be put back.");
    expect(buttons().filter((n) => nameOf(n) === "Put back").every(isShut)).toBe(true);
  });

  it("Recent changes says when there are none yet", async () => {
    await open();
    card.press(fold("Recent changes to the field"));
    expect(said()).toContain("No entries or withdrawals recorded yet.");
  });
});

describe("the sheet, and what these files may not do", () => {
  const sheet = stripComments(readSource("src/components/players/entries-terms.css"));
  const selectors = [...sheet.matchAll(/(^|[{}])\s*([^{}@]+)\{/g)].flatMap((m) => m[2].split(",").map((s) => s.trim())).filter((s) => s !== "");
  const FILES = ["EntriesLine", "EntriesCustomise", "EntriesFolds", "PublicLink", "InvitePlayers"].map((name) => `src/components/players/${name}.tsx`);

  it("every selector is the card's own, every colour a token, a fold's line is a finger high and nothing cuts a name", () => {
    expect(selectors.length).toBeGreaterThan(3);
    expect(selectors.filter((s) => !s.startsWith('[data-look="card"]'))).toEqual([]);
    expect(sheet.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g) ?? []).toEqual([]);
    expect(sheet).toMatch(/\.e-fold-press\s*\{[^}]*min-height:\s*48px/);
    expect(sheet).not.toMatch(/opacity\s*:|text-overflow|white-space:\s*nowrap|line-clamp|overflow-x:\s*(auto|scroll)/);
    expect(sheet).not.toMatch(/@media \((min|max)-width/);
    expect([...sheet.matchAll(/font-size:\s*([\d.]+)px/g)].map((m) => Number(m[1])).filter((px) => px < 13)).toEqual([]);
  });

  it("no button of these files is filled, none imports the old screen, and the sheet is kept in the build", () => {
    for (const file of FILES) {
      const src = stripComments(readSource(file));
      expect(src, file).not.toMatch(/btn-primary|c-primary/);
      expect(src, file).not.toContain("RegistrationClient");
      expect(src, file).not.toMatch(/\bsomeone\b/i);
    }
    expect(readSource("package.json")).toContain('"src/components/players/EntriesLine.tsx"');
  });
});
