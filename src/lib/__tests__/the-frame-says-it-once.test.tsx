import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { navForRole } from "../nav";
import { lifecycleNav } from "../nav-lifecycle";
import { shellNav, type ShellRow, type ShellState } from "../nav-shell";
import { phoneNav } from "../nav-phone";
import { NO_MERGES, ROOMS, SCREEN_KEYS, docksShown, roomOf, type ScreenKey } from "../domain/console-merges";
import { shutTo } from "../domain/shut-doors";
import type { Role } from "../roles";
import { STATE_WORD } from "../domain/lifecycle-words";
import type { LifecycleTrack } from "../domain/lifecycle-track";
import type { TournamentFacts } from "../domain/tournament-status";
import { trackOfFacts } from "../domain/__tests__/track-fixtures";
import { FAMILY_FIXTURES, completed, launched } from "../domain/__tests__/tournament-facts-fixtures";
import { KEEPS_SIDEBAR, clubScreens, framed, keepsSidebar, roomSaysNext } from "../shell-here";
import { WHOLE_TREE_SWEEP_TIMEOUT, readSource, stripComments } from "./source";
// A plain .mjs helper shared with next.config.mjs, which cannot import TypeScript.
import { leaderboardRule, readSwitch } from "../../../scripts/leaderboard-rewrite.mjs";

const address = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/stages", useSearchParams: () => new URLSearchParams(address.search) }));
vi.mock("@/app/actions/auth", () => ({ signOutAction: async () => undefined, setPreviewAction: async () => undefined }));
vi.mock("@/lib/push-client", () => ({ releaseThisDevicesPush: async () => null }));

const { ConsoleFrame } = await import("@/components/shell/ConsoleFrame");
const { StopMark } = await import("@/components/shell/StopMark");
const { EventRail } = await import("@/components/shell/EventRail");
const { TopBar } = await import("@/components/shell/TopBar");
const { PhoneFoot } = await import("@/components/shell/PhoneFoot");

/** Where a room says what is next itself with EVERY room shown: what the older rows of this file draw the frame with. */
const DOCKED_ROOMS: readonly string[] = docksShown(new Set(SCREEN_KEYS));

/**
 * WHAT THE DESKTOP FRAME DRAWS (RD-15). Every event and club here is invented.
 *
 *   one bar, one rail, one place for notices, and on any other address the sidebar it was handed
 *   said once: the phase, the count and the Now are each on the page one time
 *   a state is a shape and a word, never a colour
 */

const medal = (o: Partial<TournamentFacts> = {}): TournamentFacts => ({ ...FAMILY_FIXTURES.stroke(), startOn: "2026-11-28", endOn: "2026-11-29", ...o });
const press = { mayPress: true, archived: null, homeShown: true, publish: null, previewMode: null, shut: [] };

function draw(track: LifecycleTrack, here: string, over: { canSwitch?: boolean; name?: string; keeps?: Record<string, string>; docked?: readonly string[] } = {}): string {
  const flat = navForRole("admin", undefined, { hasTeamRound: true, isPlayerToo: true });
  const nav = shellNav(lifecycleNav(flat, track, { merges: new Set(SCREEN_KEYS), role: "admin" }), track, flat, true);
  return renderToStaticMarkup(
    <ConsoleFrame
      here={here}
      keeps={over.keeps}
      old={<aside>the old sidebar</aside>}
      bar={{ brand: { name: "Quillstone Links", logoUrl: "" }, club: nav.club, help: nav.help, account: { rows: nav.menu, name: "Wren Halloway", initials: "WH", role: "admin", viewRole: "admin", organizer: "organizer" } }}
      rail={{ event: { name: over.name ?? "Quillstone Autumn Medal", dates: "28 to 29 November" }, canSwitch: over.canSwitch ?? true, nav, track, press, docked: over.docked ?? DOCKED_ROOMS }}
    />,
  );
}

/** With no event open (no track): the bar alone, as the layout draws it for the club's own screens. */
function drawNoEvent(here: string, keeps?: Record<string, string>): string {
  const flat = navForRole("admin", undefined, {});
  const nav = shellNav(flat, null, flat, true);
  return renderToStaticMarkup(
    <ConsoleFrame
      here={here}
      keeps={keeps}
      old={<aside>the old sidebar</aside>}
      bar={{ brand: { name: "Quillstone Links", logoUrl: "" }, club: nav.club, help: nav.help, account: { rows: nav.menu, name: "Wren Halloway", initials: "WH", role: "admin", viewRole: "admin", organizer: "organizer" } }}
      rail={null}
    />,
  );
}
/** A page's words, without its tags. */
const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
const times = (html: string, text: string) => words(html).split(text).length - 1;

const setUp = trackOfFacts(medal())!;
const live = trackOfFacts(launched(medal()))!;
const done = trackOfFacts(completed(medal()))!;

/** A page's address, from where it lives: route groups are not in it. */
const addressOf = (file: string) => file.replace(/^src\/app\/\(app\)/, "").replace(/\/page\.tsx$/, "").replace(/\/\([^/]+\)/g, "") || "/";
/** Every address of the console: `[id]` stands for a made-up value. */
const consoleAddresses = (files: string[] = walk("src/app/(app)")) =>
  files
    .filter((f) => f.endsWith("/page.tsx"))
    .map((f) => addressOf(f).replace(/\[[^\]]+\]/g, "zz-x"));

describe("one bar and one rail, on every console screen", () => {
  it("any screen has the bar and the rail, whichever room it belongs to: /print, /series and /guide too", () => {
    for (const here of ["/print", "/series", "/guide", "/guide/steps", "/registration", "/leaderboard"]) {
      const html = draw(setUp, here);
      expect(html, here).not.toContain("the old sidebar");
      expect(html.match(/<header/g), here).toHaveLength(1);
      expect(html.match(/<aside/g), here).toHaveLength(1);
      // Both are the console's sidebar to the phone and to paper, which hide it (`globals.css`).
      expect(html.match(/class="app-sidebar no-print sh-frame/g), here).toHaveLength(2);
    }
  });

  it("no event open: the bar stands alone, with the club's rooms and no rail", () => {
    const html = drawNoEvent("/tournaments");
    expect(html).not.toContain("the old sidebar");
    expect(html.match(/<header/g)).toHaveLength(1);
    expect(html).not.toContain("<aside");
    expect(html.match(/sh-top-link/g)?.length ?? 0, "the club's rooms are in the bar").toBeGreaterThan(0);
  });

  it("EVERY page of the console is framed, or is named in KEEPS_SIDEBAR with its reason (no page flips between frames)", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const pages = consoleAddresses();
    expect(pages.length, "CONTROL: the pages were found").toBeGreaterThan(30);
    expect(consoleAddresses([...walk("src/app/(app)"), "src/app/(app)/zz-made-up/page.tsx"]), "CONTROL: a made-up directory is an address").toContain("/zz-made-up");
    const unframed = (keeps: Record<string, string>) => pages.filter((a) => draw(setUp, a, { keeps }).includes("the old sidebar"));
    // The sweep: nobody keeps the sidebar, so nobody is missing the frame. The list only shrinks (RD-36 deletes it).
    expect(unframed(KEEPS_SIDEBAR).filter((a) => !framed(Object.keys(KEEPS_SIDEBAR), a)), "a page was left with the old sidebar, and is not named in KEEPS_SIDEBAR").toEqual([]);
    expect(Object.keys(KEEPS_SIDEBAR), "the list only shrinks: name an address here only with its reason, and in this test").toEqual([]);
    for (const [address, reason] of Object.entries(KEEPS_SIDEBAR)) {
      expect(reason.length, address).toBeGreaterThan(10);
      expect(pages.some((a) => framed([address], a)), `${address} is no page of the console`).toBe(true);
    }
    // CONTROL: a page named in the list is seen as unframed, and so is a made-up one.
    expect(unframed({ "/series": "kept for the test" })).toContain("/series");
    expect(keepsSidebar("/zz-made-up", { "/zz-made-up": "kept for the test" })).toBe(true);
    expect(keepsSidebar("/zz-made-ups", { "/zz-made-up": "kept for the test" })).toBe(false);
  });

  it("a row whose link carries a query is marked as here, and a club room with no door is not drawn as an empty link", () => {
    const row = (key: string, label: string, href: string | null): ShellRow => ({ key, label, href, icon: null, room: true, beneath: false, folded: false, stop: null });
    const rail = renderToStaticMarkup(
      <EventRail event={{ name: "Quillstone Autumn Medal", dates: "" }} canSwitch={false} nav={{ home: null, groups: [{ key: "play", title: "Play", rows: [row("zz-round", "Zz round", "/stages?round=2")] }], more: [] }} track={setUp} press={press} docked={[]} here="/stages" />,
    );
    expect(rail).toMatch(/<a[^>]*aria-current="page"[^>]*>Zz round<\/a>/);
    const bar = renderToStaticMarkup(
      <TopBar
        club={{ label: "Club", rows: [row("zz-open", "Zz Open", "/tournaments"), row("zz-shut", "Zz Shut", null)] }}
        help={null}
        account={{ rows: [], name: "Wren Halloway", initials: "WH", role: "admin", viewRole: "admin", organizer: "organizer" }}
        here="/tournaments"
      />,
    );
    expect(bar).toMatch(/<a[^>]*href="\/tournaments"[^>]*>Zz Open<\/a>/);
    expect(bar, "a room with no door is drawn as a link to nowhere").not.toContain("Zz Shut");
  });

  it("two rooms on one address are told apart by the view she is on, as on the phone: the board, and its Bracket", () => {
    const row = (key: string, label: string, href: string): ShellRow => ({ key, label, href, icon: null, room: true, beneath: false, folded: false, stop: null });
    const nav = { home: null, groups: [{ key: "play" as const, title: "Play", rows: [row("leaderboard", "Leaderboard", "/leaderboard"), row("bracket", "Bracket", "/leaderboard?view=bracket")] }], more: [] };
    const marked = () => {
      const html = renderToStaticMarkup(<EventRail event={{ name: "Quillstone Autumn Medal", dates: "" }} canSwitch={false} nav={nav} track={setUp} press={press} docked={[]} here="/leaderboard" />);
      return [...html.matchAll(/<a[^>]*aria-current="page"[^>]*>([^<]*)<\/a>/g)].map((m) => m[1]);
    };
    expect(marked()).toEqual(["Leaderboard"]);
    address.search = "view=bracket";
    try {
      expect(marked()).toEqual(["Bracket"]);
    } finally {
      address.search = "";
    }
  });

  it("Courses while it is a part of Event details does not make Event details a club screen", () => {
    expect(clubScreens([{ href: "/event#courses" }, { href: "/roster" }, { href: null }, { href: "/series?from=zz" }])).toEqual(["/roster", "/series"]);
  });

  it("a place on one of the event's rooms lights nothing in the bar: Courses, while it is a part of Event details", () => {
    const row = (key: string, label: string, href: string): ShellRow => ({ key, label, href, icon: null, room: true, beneath: false, folded: false, stop: null });
    const bar = (here: string, courses: string) =>
      renderToStaticMarkup(
        <TopBar
          brand={null}
          club={{ label: "Club", rows: [row("tournaments", "Events", "/tournaments"), row("courses", "Courses", courses)] }}
          help={null}
          account={{ rows: [row("access", "Helpers", "/organization#access")], name: "Wren Halloway", initials: "WH", role: "admin", viewRole: "admin", organizer: "organizer" }}
          here={here}
        />,
      );
    const marked = (html: string) => [...html.matchAll(/<a[^>]*aria-current="page"[^>]*>([^<]*)/g)].map((m) => m[1].trim());
    expect(marked(bar("/event", "/event#courses")), "Event details is said to be Courses").toEqual([]);
    expect(marked(bar("/organization", "/event#courses")), "Club settings is said to be Helpers").toEqual([]);
    // CONTROL: a room of their own is marked.
    expect(marked(bar("/courses", "/courses"))).toEqual(["Courses"]);
    expect(marked(bar("/tournaments", "/event#courses"))).toEqual(["Events"]);
  });

  it("an address that keeps the sidebar is handed it, untouched", () => {
    expect(draw(setUp, "/print", { keeps: { "/print": "kept for the test" } })).toBe("<aside>the old sidebar</aside>");
    expect(drawNoEvent("/series", { "/series": "kept for the test" })).toBe("<aside>the old sidebar</aside>");
  });

  it("one room is marked as here, and it is this one", () => {
    const html = draw(setUp, "/registration");
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/<a[^>]*aria-current="page"[^>]*>Entries<\/a>/);
    expect(draw(setUp, "/tournaments").match(/aria-current="page"/g)).toHaveLength(1);
  });

  it("a row's link is its name alone, and its state is its description", () => {
    const html = draw(setUp, "/registration");
    for (const id of [...html.matchAll(/aria-describedby="([^"]+)"/g)].map((m) => m[1])) expect(html.split(`id="${id}"`), id).toHaveLength(2);
    expect(html).toMatch(/>Event details<\/a><span id="[^"]+" class="sh-says"><span class="sh-word">/);
  });
});

describe("said once", () => {
  const rooms = ["/registration", "/entry", "/stages"];
  it("the phase, the count and the event's name are each in the frame one time", () => {
    for (const track of [setUp, live, done]) {
      for (const here of rooms) {
        const html = draw(track, here);
        expect(times(html, track.countWords), `${here}: the count`).toBe(1);
        expect(times(html, "Quillstone Autumn Medal"), `${here}: the event`).toBe(1);
        expect(html.match(/class="sh-phase"/g), `${here}: the phase`).toHaveLength(1);
        expect(html.match(/aria-label="Where this tournament is"/g), here).toHaveLength(1);
      }
    }
  });

  it("the Now's line is in the Now block and is not repeated on its row", () => {
    for (const track of [setUp, live]) {
      // A room with no foot of its own.
      const html = draw(track, "/leaderboard", { docked: [] });
      expect(track.job.text.length, "CONTROL: there is a line to say").toBeGreaterThan(0);
      expect(times(html, track.job.text), track.job.text).toBe(1);
      expect(html.match(/<li[^>]*aria-current="step"/g)).toHaveLength(1);
    }
  });

  it("Home and a room with its own foot say what is next themselves: the rail has no Now block there, and keeps the mark", () => {
    expect(DOCKED_ROOMS, "CONTROL: Home is one of them").toContain("/dashboard");
    for (const here of DOCKED_ROOMS) {
      const html = draw(setUp, here);
      expect(html, here).not.toContain('class="sh-now"');
      expect(html.match(/<li[^>]*aria-current="step"/g), here).toHaveLength(1);
    }
    expect(draw(setUp, "/money"), "CONTROL").toContain('class="sh-now"');
    // On Home the page's own section holds that name, so the rail's does not.
    expect(draw(setUp, "/dashboard")).not.toContain("Where this tournament is");
  });

  it("a finished event has no Now at all", () => {
    expect(draw(done, "/reports")).not.toMatch(/class="sh-now"|aria-current="step"/);
  });

  it("the sheet takes away what the frame says: the event bar, the strip, and Home's own track", () => {
    const css = readSource("src/components/shell/shell.css");
    const rule = css.slice(0, css.indexOf("display: none"));
    for (const gone of [".ls-folded", ".ls-head", ".ls-track", ".ls-every"]) expect(rule, gone).toContain(`#club-theme:has(> .sh-bar) ${gone}`);
    // THE EVENT BAR sets `display: flex` on its own element (EventContextBar), and an inline style beats any sheet: only !important
    // takes it away. (14 Dec: the list above drew the rule and the bar stayed, 115px down.) It is in no list, on its own.
    expect(css, "the event bar is hidden with !important, on its own rule").toMatch(/#club-theme:has\(> \.sh-bar\) \.event-context-bar \{\s*display: none !important;\s*\}/);
    expect(rule, "the event bar is not in the list a plain display: none ends").not.toContain(".event-context-bar");
    expect(readSource("src/components/EventContextBar.tsx"), "CONTROL: the bar still sets its own display").toMatch(/className="event-context-bar"[\s\S]*?display: "flex"/);
    // The Home box keeps what the rail does not say.
    expect(rule).not.toMatch(/> \.sh-bar\) \.ls-(now|lock)\b/);
  });

  it("no room is sent a second Now: every console page that draws a Dock is named to the frame", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const pages = walk("src/app/(app)").filter((f) => f.endsWith("/page.tsx"));
    const docked = pages.filter((p) => [...reachedFrom(p)].some((f) => f.endsWith(".tsx") && /<Dock[\s/>]/.test(stripComments(readFileSync(join(process.cwd(), f), "utf8")))));
    expect(pages.length, "CONTROL: the pages were found").toBeGreaterThan(20);
    expect(docked.length, "CONTROL: a Dock was found").toBeGreaterThan(0);
    // The redesigned board is a folder of its own, answered at the board's address by the one rewrite.
    const moved = leaderboardRule(readSwitch());
    const address = (folder: string) => (folder === moved.destination ? moved.source : folder);
    expect(docked.map((p) => address(p.slice("src/app/(app)".length, -"/page.tsx".length))).sort(), "name the address on its room's own line in ROOMS (`docks`, src/lib/domain/console-merges.ts)").toEqual(SCREEN_KEYS.flatMap((k) => [...ROOMS[k].docks]).sort());
  });
});

/**
 * WHAT IS NEXT IS SAID ONCE, WHICHEVER ROOMS ARE ON (28 Dec 2026). The frame's Now stood aside by ADDRESS, so a room switched off
 * alone was drawn old, with no Dock, inside a frame that said nothing: what is next was said nowhere. It stands aside by the room's
 * STATE now (`docksShown`, handed down by the layout). Every combination that can ship is walked, on the desktop and the phone, as
 * the Organizer and as a helper with fewer screens.
 *
 * WHICH PAGE DRAWS A DOCK UNDER WHICH KEY is written here BY HAND, from the pages, and each page is held to it; `ROOMS` is then held
 * to this table, so the declaration and the pages cannot drift apart. A room that gains a Dock adds one line there and one here.
 */
describe("a player's phone is sent none of the rooms", () => {
  it("the player's board and the public one reach no file of the kit or of the board's room", () => {
    const kit = (entry: string) => [...reachedFrom(entry)].filter((f) => /^src\/components\/(room|boards)\//.test(f));
    for (const page of ["src/app/(player)/me/board/page.tsx", "src/app/live/[token]/page.tsx"]) expect(kit(page), page).toEqual([]);
    expect(kit("src/app/(app)/leaderboard/views/page.tsx").length, "CONTROL: the board's room is seen").toBeGreaterThan(5);
  });
});

describe("what is next is said once, whichever rooms are on", () => {
  const FOUR: readonly ScreenKey[] = ["home", "event", "rounds", "events"];
  const without = (k: ScreenKey): readonly ScreenKey[] => FOUR.filter((x) => x !== k);
  const SHIPS: ReadonlyArray<[string, readonly ScreenKey[]]> = [
    ["the four on", FOUR],
    ["the four, Home off", without("home")],
    ["the four, Event details off", without("event")],
    ["the four, Rounds off", without("rounds")],
    ["the four, Events off", without("events")],
    ["the four with Entries and Tee times", [...FOUR, "players", "teeTimes"]],
    ["all fifteen", SCREEN_KEYS],
  ];
  /** By hand, from the pages: the key each page asks before it draws the card whose foot is its Dock. */
  const DOCK_ASKS: ReadonlyMap<string, ScreenKey> = new Map<string, ScreenKey>([
    ["/event", "event"],
    ["/stages", "rounds"],
    ["/tournaments", "events"],
    ["/entry", "scoreEntry"],
    ["/messages", "messages"],
    ["/roster", "members"],
    ["/leaderboard", "leaderboard"],
    ["/reports", "results"],
    ["/registration", "players"],
    ["/grouping", "players"],
    ["/foursomes", "teeTimes"],
    ["/prizes", "prizes"],
    ["/courses", "courses"],
  ]);
  /** Home's page draws a Dock too. Nothing is asked of it here: the frame is quiet on Home in either look, and Home's own box says what is next. */
  const HOME = "/dashboard";
  const dockSays = (shown: ReadonlySet<ScreenKey>, here: string): boolean => {
    const asks = DOCK_ASKS.get(here);
    return asks !== undefined && shown.has(asks);
  };
  /** The day of play: the job is Score entry, a room both roles may open, and none of the addresses walked. */
  const day = trackOfFacts(launched(medal()), {}, "2026-11-28")!;
  const flatFor = (role: Role) => navForRole(role, undefined, { hasTeamRound: true, isPlayerToo: true });
  /** Does the FRAME say what is next here: the rail's Now block on the desktop, the foot's Now line on the phone. */
  const frameSays = (device: "desktop" | "phone", shown: ReadonlySet<ScreenKey>, here: string, role: Role = "admin", docked: readonly string[] = docksShown(shown)): boolean => {
    const flat = flatFor(role);
    const nav = shellNav(lifecycleNav(flat, day, { merges: shown, role }), day, flat, role === "admin");
    const pressed = { ...press, homeShown: shown.has("home"), shut: shutTo(day, role) };
    const who = { name: "Wren Halloway", role, viewRole: role, organizer: "organizer" };
    if (device === "phone") return renderToStaticMarkup(<PhoneFoot nav={phoneNav(nav, day)} track={day} press={pressed} who={who} docked={docked} here={here} />).includes('class="sp-line"');
    return renderToStaticMarkup(
      <ConsoleFrame
        here={here}
        old={null}
        bar={{ brand: { name: "Quillstone Links", logoUrl: "" }, club: nav.club, help: nav.help, account: { rows: nav.menu, initials: "WH", ...who } }}
        rail={{ event: { name: "Quillstone Autumn Medal", dates: "28 to 29 November" }, canSwitch: role === "admin", nav, track: day, press: pressed, docked }}
      />,
    ).includes('class="sh-now"');
  };
  /** The event's rooms walked: two with a Dock, three without, a page in no room, and a page under each docked room. */
  const WALKED = ["/event", "/stages", "/registration", "/foursomes", "/leaderboard", "/print", "/event/zz-x", "/stages/zz-x"];
  const DEVICES = ["desktop", "phone"] as const;

  it("CONTROL: the fixture has a job to say, in a room that is none of those walked, and /print is in no room", () => {
    expect(day.job.door).toEqual({ kind: "go", href: "/entry" });
    expect(WALKED).not.toContain("/entry");
    expect(roomOf("/print")).toBeNull();
    expect(roomOf("/event")).toBe("event");
  });

  it("all off: nothing is handed to stand aside (and no frame is drawn at all: the layout's own row, below)", () => {
    expect(docksShown(NO_MERGES)).toEqual([]);
    expect(docksShown(new Set<ScreenKey>())).toEqual([]);
  });

  it("each combination hands down the Docks of the rooms that are on, and of no other", () => {
    const byHand: Record<string, string[]> = {
      "the four on": ["/dashboard", "/event", "/stages", "/tournaments"],
      "the four, Home off": ["/event", "/stages", "/tournaments"],
      "the four, Event details off": ["/dashboard", "/stages", "/tournaments"],
      "the four, Rounds off": ["/dashboard", "/event", "/tournaments"],
      "the four, Events off": ["/dashboard", "/event", "/stages"],
    };
    for (const [name, keys] of SHIPS) {
      const shown = new Set(keys);
      const handed = [...docksShown(shown)].sort();
      if (byHand[name]) expect(handed, name).toEqual(byHand[name]);
      // Every row, the later ones included: exactly the pages whose own key is on.
      expect(handed, name).toEqual([...(shown.has("home") ? [HOME] : []), ...[...DOCK_ASKS.keys()].filter((a) => dockSays(shown, a))].sort());
    }
    expect(Object.keys(byHand).every((n) => SHIPS.some(([name]) => name === n)), "CONTROL: every hand row is a combination walked").toBe(true);
  });

  for (const [name, keys] of SHIPS) {
    const shown: ReadonlySet<ScreenKey> = new Set(keys);
    for (const device of DEVICES) {
      it(`${name}, ${device}: in every room of the event what is next is said exactly once, by the room's Dock or by the frame`, () => {
        for (const role of ["admin", "assistant"] as const) {
          // A helper is refused Event details, so is never on it.
          for (const here of WALKED.filter((a) => role === "admin" || !a.startsWith("/event"))) {
            const said = { dock: dockSays(shown, here), frame: frameSays(device, shown, here, role) };
            expect(Number(said.dock) + Number(said.frame), `${here} as ${role}: ${JSON.stringify(said)}`).toBe(1);
          }
        }
      });

      it(`${name}, ${device}: Home and the club's own screens are never the frame's to say`, () => {
        for (const here of [HOME, "/tournaments", "/roster", "/organization"]) expect(frameSays(device, shown, here), here).toBe(false);
        expect(frameSays(device, shown, "/money"), "CONTROL: a room of the event").toBe(true);
      });
    }
  }

  it("a room switched off alone keeps the frame's Now, and the rooms still on keep theirs in the Dock", () => {
    for (const device of DEVICES) {
      const roundsOff = new Set(without("rounds"));
      expect([frameSays(device, roundsOff, "/stages"), frameSays(device, roundsOff, "/event")], `${device}: Rounds off`).toEqual([true, false]);
      const eventOff = new Set(without("event"));
      expect([frameSays(device, eventOff, "/stages"), frameSays(device, eventOff, "/event")], `${device}: Event details off`).toEqual([false, true]);
      const on = new Set(FOUR);
      expect([frameSays(device, on, "/stages"), frameSays(device, on, "/event")], `${device}: the four on`).toEqual([false, false]);
      // A helper, who has fewer screens, is told the same on the one of the two they may open.
      expect([frameSays(device, roundsOff, "/stages", "assistant"), frameSays(device, on, "/stages", "assistant")], `${device}: a helper`).toEqual([true, false]);
    }
  });

  it("a query is no part of the address, and a page under a room is not the room", () => {
    address.search = "round=2&open=tees";
    try {
      for (const device of DEVICES) {
        expect(frameSays(device, new Set(FOUR), "/stages"), `${device}: Rounds on, with a query`).toBe(false);
        expect(frameSays(device, new Set(without("rounds")), "/stages"), `${device}: Rounds off, with a query`).toBe(true);
      }
    } finally {
      address.search = "";
    }
    for (const device of DEVICES) {
      // No page under a docked room draws a Dock (the sweep above finds every page that does), so the frame says it there.
      expect([frameSays(device, new Set(FOUR), "/event/zz-x"), frameSays(device, new Set(FOUR), "/stages/zz-x")], device).toEqual([true, true]);
      expect(frameSays(device, new Set(FOUR), "/stages"), `${device}: CONTROL, the room itself`).toBe(false);
    }
    expect([roomSaysNext("/stages", ["/stages"]), roomSaysNext("/stages/zz-x", ["/stages"]), roomSaysNext("/stage", ["/stages"]), roomSaysNext(null, ["/stages"])]).toEqual([true, false, false, false]);
  });

  it("CONTROL: the two faults the rule is there for are seen by these rows", () => {
    const roundsOff = new Set(without("rounds"));
    const byAddress = ["/tournaments", "/event", "/stages", "/dashboard"];
    for (const device of DEVICES) {
      // The list kept by address: Rounds is off, its old screen has no Dock, and the frame stood aside all the same. Nobody says it.
      expect(Number(dockSays(roundsOff, "/stages")) + Number(frameSays(device, roundsOff, "/stages", "admin", byAddress)), `${device}: said nowhere`).toBe(0);
      // And nothing handed down: the room's Dock and the frame both say it.
      expect(Number(dockSays(new Set(FOUR), "/stages")) + Number(frameSays(device, new Set(FOUR), "/stages", "admin", [])), `${device}: said twice`).toBe(2);
    }
  });

  it("a room that gains a Dock names its address on its own line, and that line is enough", () => {
    // Winners & money, as it will declare it: a made-up table with that ONE line changed, and nothing else touched.
    const later = { ...ROOMS, money: { ...ROOMS.money, docks: ["/money"] } };
    const six = new Set<ScreenKey>([...FOUR, "players", "money"]);
    expect(docksShown(new Set<ScreenKey>(["money"]), later)).toEqual(["/money"]);
    expect(docksShown(new Set(FOUR), later), "off, it hands nothing").not.toContain("/money");
    for (const device of DEVICES) {
      expect(frameSays(device, six, "/money", "admin", docksShown(six, later)), `${device}: Winners & money on, with its Dock`).toBe(false);
      expect(frameSays(device, new Set(FOUR), "/money", "admin", docksShown(new Set(FOUR), later)), `${device}: Winners & money off`).toBe(true);
      // Another address of a room whose other pages have one (Entries, Flights) draws no Dock, so the frame still says it there.
      expect(frameSays(device, six, "/teams", "admin", docksShown(six, later)), `${device}: Teams`).toBe(true);
      expect(frameSays(device, six, "/grouping", "admin", docksShown(six, later)), `${device}: Flights, whose room has the Dock`).toBe(false);
      expect(frameSays(device, six, "/money"), `${device}: CONTROL, today's table`).toBe(true);
    }
  });

  it("the declaration is the pages' own: each docked page draws its card under the key it is named under, and under no other", () => {
    for (const k of SCREEN_KEYS) {
      const byHand = [...(k === "home" ? [HOME] : []), ...[...DOCK_ASKS].filter(([, key]) => key === k).map(([a]) => a)];
      expect([...ROOMS[k].docks].sort(), k).toEqual(byHand.sort());
    }
    const event = readSource("src/app/(app)/event/page.tsx");
    expect(event).toMatch(/const eventShown = shown\.has\("event"\);/);
    expect(event).toMatch(/if \(eventShown\) \{[\s\S]*?<EventDetails\s/);
    expect(event.match(/<EventDetails\s/g), "Event details' card is drawn in one place").toHaveLength(1);
    expect(event.indexOf("if (eventShown) {"), "and that place is under its key").toBeLessThan(event.indexOf("<EventDetails"));
    const rounds = readSource("src/app/(app)/stages/page.tsx");
    expect(rounds).toMatch(/const newScreen = shown\.has\("rounds"\) && told !== null;/);
    expect(rounds).toMatch(/const cardExtras: RoundsCardExtras \| null = newScreen && told\s/);
    expect(rounds).toMatch(/if \(cardExtras\) \{[\s\S]*?<RoundsCard\s/);
    expect(rounds.match(/<RoundsCard\s/g), "Rounds' card is drawn in one place").toHaveLength(1);
    const messages = readSource("src/app/(app)/messages/page.tsx");
    expect(messages).toMatch(/if \(announcementsPlace\(shown\.has\("messages"\)\) !== "messages"\) \{/);
    expect(messages.match(/<MessagesRoom\s/g), "the Messages room is drawn in one place").toHaveLength(1);
    expect(messages.indexOf("announcementsPlace(shown.has"), "and that place is after its key was asked").toBeLessThan(messages.indexOf("<MessagesRoom"));
    const roster = readSource("src/app/(app)/roster/page.tsx");
    expect(roster).toMatch(/const historyHere = \(await screensShownFor\(session\)\)\.has\("members"\);/);
    expect(roster).toMatch(/const List = historyHere \? MembersRoom : RosterClient;/);
    expect(roster.match(/\bMembersRoom\b/g), "the Members room is imported, and named under its key, and nowhere else").toHaveLength(3);
    expect(readSource("src/app/(app)/tournaments/page.tsx")).toMatch(/\(await screensShownFor\(session\)\)\.has\("events"\) \? \(\s*<CreateEvent\s/);
    // Score entry: the card under the round, or its foot alone, and nothing at all while its key is off.
    const entry = readSource("src/app/(app)/entry/page.tsx");
    const draws = entry.slice(entry.indexOf("const closingFor"), entry.indexOf("if (scoringNeedsCourse && !courseKnown)"));
    expect(draws).toMatch(/=> \{\s*if \(!shown\.has\("scoreEntry"\) \|\| !isStaff \|\| casualRound\) return null;/);
    expect(draws.match(/<CheckCards\s/g), "the card, and the foot alone").toHaveLength(2);
    expect(entry.match(/<CheckCards\s/g), "and nowhere else").toHaveLength(2);
    const entries = readSource("src/app/(app)/registration/page.tsx");
    expect(entries).toMatch(/const room = [^;]*playersRoomFor\(/);
    expect(entries).toMatch(/const Screen = room \? EntriesRoom : RegistrationClient;/);
    expect(entries.match(/EntriesRoom\b(?!Facts)/g), "the Entries room is drawn in one place: its import, and that choice").toHaveLength(3);
    const flightsPage = readSource("src/app/(app)/grouping/page.tsx");
    expect(flightsPage).toMatch(/const room = await playersRoomFor\(session\);/);
    expect(flightsPage).toMatch(/if \(room\) \{[\s\S]*?<FlightsRoom\s/);
    expect(flightsPage.match(/<FlightsRoom\s/g), "the Flights room is drawn in one place").toHaveLength(1);
    const teeTimes = readSource("src/app/(app)/foursomes/page.tsx");
    expect(teeTimes).toMatch(/if \(shown\.has\("teeTimes"\) && stage && told && plan\?\.built\) \{/);
    expect(teeTimes.match(/<TeeTimesScreen\s/g), "the Tee times room is drawn in one place").toHaveLength(1);
    expect(teeTimes.indexOf('if (shown.has("teeTimes")'), "and that place is under its key").toBeLessThan(teeTimes.indexOf("<TeeTimesScreen"));
    const prizes = readSource("src/app/(app)/prizes/page.tsx");
    expect(prizes).toMatch(/const newScreen = shown\.has\("prizes"\);/);
    expect(prizes).toMatch(/\{newScreen \? \(\s*<PrizesRoom\s/);
    expect(prizes.match(/<PrizesRoom\s/g), "the Prizes room is drawn in one place").toHaveLength(1);
    // The one rule, in its two halves, and no list of addresses in the browser's file.
    const here = readSource("src/lib/shell-here.ts");
    expect(here).not.toMatch(/DOCKED_ROOMS|"\/stages"|"\/event"/);
    expect(here).toMatch(/export function roomSaysNext\(pathname: string \| null, docked: readonly string\[\]\): boolean \{/);
    const layout = readSource("src/app/(app)/layout.tsx");
    expect(layout).toMatch(/const docked = docksShown\(merges\);/);
    expect(layout).toMatch(/track: trackDrawn, press, docked \} : null\}/);
    expect(layout).toMatch(/<PhoneFootLazy [^\n]* docked=\{docked\} \/>/);
    expect(layout.match(/mergesShown\(/g), "no second read of the switch").toHaveLength(1);
  });
});

describe("what the rail says on a row with nothing to do, and on the club's own screens", () => {
  const nowRow = (html: string) => html.match(/<li[^>]*aria-current="step"[\s\S]*?<\/li>/)?.[0] ?? "";
  it("Locked, Not used and Optional are the word alone; To do, Needs you and Done keep their line", () => {
    // One row of every state, each with a reason of its own, drawn by the rail itself: what a track happens to hold is not what is asked here.
    const every: ShellState[] = ["done", "now", "held", "todo", "optional", "not-used", "locked"];
    const stopRow = (state: ShellState): ShellRow => ({ key: `zz-${state}`, label: `Zz ${state}`, href: `/zz-${state}`, icon: null, room: true, beneath: false, folded: false, stop: { state, word: STATE_WORD[state], reason: `zz reason of ${state}`, now: false, required: true } });
    const html = renderToStaticMarkup(
      <EventRail event={{ name: "Quillstone Autumn Medal", dates: "" }} canSwitch={false} nav={{ home: null, groups: [{ key: "play", title: "Play", rows: every.map(stopRow) }], more: [] }} track={setUp} press={press} docked={[]} here="/registration" />,
    );
    const rows = (states: string[]) => [...html.matchAll(/<li[^>]*data-state="([a-z-]+)"[\s\S]*?<\/li>/g)].filter((m) => states.includes(m[1])).map((m) => m[0]);
    const alone = rows(["locked", "not-used", "optional"]);
    expect(alone.length, "CONTROL: rows of those states were drawn").toBeGreaterThan(0);
    for (const li of alone) expect(li).not.toContain("sh-why");
    expect(rows(["todo", "held", "done", "now"]).filter((li) => li.includes("sh-why")).length, "CONTROL: a row of another state keeps its line").toBeGreaterThan(0);
  });
  it("a real event with an optional stop left undone: its row is the word alone, from the machine's own track to the drawn rail", () => {
    // The money answer is the one thing a medal may leave: the prizes stop is optional, undone, and has a reason of its own.
    const track = trackOfFacts(medal({ moneyAnswered: false }))!;
    const optional = track.steps.filter((s) => s.state === "optional");
    expect(optional.length, "CONTROL: the machine left an optional stop undone").toBeGreaterThan(0);
    expect(optional.every((s) => s.reason.length > 0), "CONTROL: it has a reason to leave out").toBe(true);
    const html = draw(track, "/registration");
    const rows = [...html.matchAll(/<li[^>]*data-state="optional"[\s\S]*?<\/li>/g)].map((m) => m[0]);
    expect(rows.length, "the rail drew no optional row").toBeGreaterThan(0);
    for (const li of rows) expect(li).not.toContain("sh-why");
  });
  it("on the club's own screens the rail has no green box and its marks and rows stay; on Events it has no Switch event", () => {
    for (const here of ["/roster", "/series", "/organization"]) {
      const html = draw(setUp, here);
      expect(html, here).not.toContain('class="sh-now"');
      expect(html, here).toContain("aria-current=\"step\"");
      expect(html, here).toContain("Switch event");
    }
    expect(draw(setUp, "/tournaments"), "Events").not.toContain("Switch event");
    expect(nowRow(draw(setUp, "/members")), "the way back stays").toContain("sh-row");
    expect(draw(setUp, "/money"), "CONTROL: an event room with no Dock keeps its green box").toContain('class="sh-now"');
  });
  it("on the club's own screens the whole frame says where she is once, in the bar, and the rail marks no row", () => {
    const marks = (html: string) => {
      const bar = html.match(/<header[\s\S]*?<\/header>/)?.[0] ?? "";
      const rail = html.match(/<aside[^>]*sh-rail[\s\S]*?<\/aside>/)?.[0] ?? "";
      return { all: html.match(/aria-current="page"/g)?.length ?? 0, bar: bar.match(/aria-current="page"/g)?.length ?? 0, rail: rail.match(/aria-current="page"/g)?.length ?? 0 };
    };
    for (const here of ["/roster", "/series", "/organization"]) {
      expect(marks(draw(setUp, here)), here).toEqual({ all: 1, bar: 1, rail: 0 });
    }
    expect(marks(draw(setUp, "/registration")), "CONTROL: an event room is marked in the rail").toEqual({ all: 1, bar: 0, rail: 1 });
  });
});

describe("a state is a shape and a word", () => {
  it("every state's mark differs from every other with the colour left out", () => {
    const states: ShellState[] = ["done", "now", "held", "todo", "optional", "not-used", "locked"];
    expect(Object.keys(STATE_WORD).sort()).toEqual([...states].sort());
    const css = readSource("src/components/shell/shell.css");
    /** What draws the mark besides its colour: the symbol in it, and the shape rules of its state. */
    const shape = (s: ShellState) => {
      const html = renderToStaticMarkup(<StopMark state={s} required />).replace(`data-state="${s}"`, "");
      const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].includes(`.sh-mark[data-state="${s}"]`));
      const own = rules.map((m) => `${m[1].includes("::after") ? "after " : ""}${m[2].split(";").map((d) => d.trim()).filter((d) => /^(content|width|height|border-style|outline|border-radius)/.test(d)).join(";")}`);
      const fill = rules.some((m) => !m[1].includes("::after") && /background: var\(--color-text\)/.test(m[2])) ? "filled" : "";
      return `${html}|${own.sort().join("|")}|${fill}`;
    };
    const shapes = states.map(shape);
    expect(new Set(shapes).size, shapes.join("\n")).toBe(states.length);
    expect(new Set(states.map((s) => STATE_WORD[s])).size).toBe(states.length);
  });

  it("required and optional are two shapes", () => {
    expect(renderToStaticMarkup(<StopMark state="todo" required />)).not.toBe(renderToStaticMarkup(<StopMark state="todo" required={false} />));
    expect(readSource("src/components/shell/shell.css")).toMatch(/\.sh-mark\[data-required\] \{\s*border-radius: 4px;/);
  });

  it("the sheet dims nothing, and names no colour of its own", () => {
    const css = readSource("src/components/shell/shell.css");
    expect(css).not.toMatch(/:\s*[^;{}]*#[0-9a-f]{3,8}\b/i);
    expect([...css.matchAll(/opacity:\s*([\d.]+)/g)].map((m) => m[1])).toEqual([]);
  });
});

describe("one place for notices", () => {
  it("every notice is at the top of the page, in one run, and the strip that stood among them is gone with the frame", () => {
    const layout = readSource("src/app/(app)/layout.tsx");
    const main = layout.slice(layout.indexOf("<main"), layout.indexOf("{children}</ArchiveReadOnly>"));
    const order = ["<DeniedNotice", "<ArchiveBanner", "{paymentDue && (", "<ConsolePlayStatus", "<BackToTheRound", "<LifecycleStepperLazy", "<PublishedLine", "<ClubClockAdopter", "<ArchiveReadOnly"];
    const at = order.map((o) => main.indexOf(o));
    expect(at.every((i) => i >= 0), order.filter((_, i) => at[i] < 0).join()).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // Nothing but these stands between the frame and the room, and none of them is drawn anywhere else in the shell.
    for (const o of order) expect(layout.split(o), o).toHaveLength(2);
  });
});

describe("with every room still building, nothing changes for anybody", () => {
  const layout = readSource("src/app/(app)/layout.tsx");
  it("the frame is asked of the rooms' own switch, and without it the layout draws the sidebar alone", () => {
    // Once any room is shown the frame is the console's: every screen but a casual round's and a player's, and bar-only with no event.
    expect(layout).toMatch(/const frame = merges\.size > 0 && !casualShell && session\.viewRole !== "player" \? shellNav\(sections, trackDrawn, flatSections, session\.viewRole === "admin"\) : null;/);
    expect(layout).toMatch(/\(frame \? \(\s*<ConsoleFrameLazy[\s\S]*?\) : \(\s*sidebar\s*\)\)/);
    expect(layout).toMatch(/rail=\{trackDrawn && event \? \{/);
    // No address list is worked out on the server any more: which screens keep the sidebar is `KEEPS_SIDEBAR`, asked in the browser.
    expect(layout).not.toMatch(/framePaths|paths=\{/);
    expect(layout).toContain(`(frame ? cardCss(theme, "#club-theme .sh-frame") : "")`);
  });
  it("every rule of its sheet is for a screen wider than a phone and belongs to the frame", () => {
    const css = readSource("src/components/shell/shell.css");
    const outside = css.replace(/@media screen and \(min-width: \d+px\)(?: and \((?:max-width|min-height): \d+px\))? \{(?:[^{}]*\{[^{}]*\})*\s*\}/g, "").trim();
    expect(outside, "a rule outside the desktop question").toBe("");
    const selectors = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap((m) => m[1].split(/,(?![^(]*\))/)).map((s) => s.trim()).filter((s) => s && !s.startsWith("@"));
    expect(selectors.length, "CONTROL").toBeGreaterThan(40);
    expect(selectors.filter((s) => !/\.sh-/.test(s))).toEqual([]);
  });
});

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(join(process.cwd(), dir))) {
    const p = `${dir}/${n}`;
    if (statSync(join(process.cwd(), p)).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/** Every file a page reaches through its own imports, lazy ones included. */
function reachedFrom(entry: string): Set<string> {
  const seen = new Set<string>();
  const go = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    if (file.endsWith(".css")) return;
    for (const m of stripComments(readFileSync(join(process.cwd(), file), "utf8")).matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
      const at = m[1].startsWith("@/") ? `src/${m[1].slice(2)}` : m[1].startsWith(".") ? posix.join(posix.dirname(file), m[1]) : null;
      const found = at && [at, `${at}.tsx`, `${at}.ts`, `${at}/index.ts`, `${at}/index.tsx`].find((p) => /\.(tsx?|css)$/.test(p) && existsSync(join(process.cwd(), p)));
      if (found) go(found);
    }
  };
  go(entry);
  return seen;
}
