import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { navForRole } from "../nav";
import { lifecycleNav } from "../nav-lifecycle";
import { shellNav } from "../nav-shell";
import { phoneNav, type PhoneNav } from "../nav-phone";
import { SCREEN_KEYS, docksShown } from "../domain/console-merges";
import { STATE_WORD } from "../domain/lifecycle-words";
import { shutTo } from "../domain/shut-doors";
import type { LifecycleTrack } from "../domain/lifecycle-track";
import type { TournamentFacts } from "../domain/tournament-status";
import type { Role } from "../roles";
import { trackOfFacts } from "../domain/__tests__/track-fixtures";
import { FAMILY_FIXTURES, completed, launched } from "../domain/__tests__/tournament-facts-fixtures";
import type { StepperPress } from "@/components/LifecycleStepper";
import type { PublishDialog } from "@/components/next/NowPress";
import { readSource } from "./source";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/registration", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/app/actions/auth", () => ({ signOutAction: async () => undefined, setPreviewAction: async () => undefined }));
vi.mock("@/lib/push-client", () => ({ releaseThisDevicesPush: async () => null }));

const { PhoneBar } = await import("@/components/shell/PhoneBar");
const { PhoneFoot } = await import("@/components/shell/PhoneFoot");
const { SheetBody } = await import("@/components/shell/MoreSheet");

/** Where a room says what is next itself with EVERY room shown. Each combination of rooms is walked in `the-frame-says-it-once.test.tsx`, phone and desktop. */
const DOCKED_ROOMS: readonly string[] = docksShown(new Set(SCREEN_KEYS));

/**
 * WHAT THE PHONE FRAME DRAWS (RD-16). Every event and club here is invented.
 *
 *   one bar     one level up, the event, its phase and its dates, each once
 *   one foot    the Now line only where there is something to press and nothing else says it; the tabs; More
 *   one mark    she is in one room, and one door is marked
 */

const EVENT = { name: "Quillstone Autumn Medal", dates: "28 to 29 November" };
const medal = (): TournamentFacts => ({ ...FAMILY_FIXTURES.stroke(), startOn: "2026-11-28", endOn: "2026-11-29" });
const setUp = trackOfFacts(medal(), { teesChosen: false })!;
/** Everything before Publish is done, so Publish is the job. */
const ready = trackOfFacts(medal())!;
const waiting = trackOfFacts(launched(medal()))!;
const live = trackOfFacts(launched(medal()), {}, "2026-11-28")!;
const done = trackOfFacts(completed(medal()))!;
const held: LifecycleTrack = { ...setUp, job: { ...setUp.job, enabled: false, refusal: "Nobody is entered yet.", wayOut: { says: "Open Entries", href: "/registration" } } };

const press: Omit<StepperPress, "shut"> = { mayPress: true, archived: null, homeShown: true, publish: null, previewMode: null };
/** As much of the publish dialog as its button reads: the dialog itself opens on a press, which nothing here makes. */
const dialog = { label: "Publish to players", enabled: true } as PublishDialog;
const who = (role: Role) => ({ name: "Wren Halloway", role, viewRole: role, organizer: "organizer" });

function navOf(track: LifecycleTrack | null, role: Role = "admin"): PhoneNav {
  const flat = navForRole(role, undefined, { hasTeamRound: true, isPlayerToo: true });
  const frame = shellNav(track ? lifecycleNav(flat, track, { merges: new Set(SCREEN_KEYS), role }) : flat, track, flat, role === "admin");
  return phoneNav(frame, track);
}
const bar = (track: LifecycleTrack, here: string, role: Role = "admin", event: { name: string; dates: string } | null = EVENT) =>
  renderToStaticMarkup(<PhoneBar brand={{ name: "Quillstone Links", logoUrl: "" }} event={event} track={track} canSwitch={role === "admin"} nav={navOf(track, role)} here={here} />);
const foot = (track: LifecycleTrack, here: string, role: Role = "admin", over: Partial<StepperPress> = {}, docked = DOCKED_ROOMS) =>
  renderToStaticMarkup(<PhoneFoot nav={navOf(track, role)} track={track} press={{ ...press, shut: shutTo(track, role), ...over }} who={who(role)} docked={docked} here={here} />);
const sheet = (track: LifecycleTrack, at: string | null, here: string, role: Role = "admin") =>
  renderToStaticMarkup(<SheetBody title="t" groups={navOf(track, role).sheet} at={at} here={here} who={who(role)} go={() => undefined} leave={() => undefined} />);

const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const times = (html: string, text: string) => words(html).split(text).length - 1;
const LINE = 'class="sp-line"';

describe("the top bar", () => {
  it("says the event, its phase and its dates once each, in every room of every phase", () => {
    for (const track of [setUp, waiting, live, done]) {
      for (const here of ["/registration", "/entry", "/stages", "/dashboard"]) {
        const html = bar(track, here);
        expect(times(html, EVENT.name), here).toBe(1);
        expect(times(html, track.phaseWord), `${here}: ${track.phaseWord}`).toBe(1);
        expect(times(html, EVENT.dates), here).toBe(1);
      }
    }
  });

  it("goes one level up, and opens another event for an Organizer only", () => {
    const admin = bar(setUp, "/registration");
    expect(admin).toMatch(/<a[^>]*href="\/dashboard"[^>]*aria-label="Up to Home"|<a[^>]*aria-label="Up to Home"[^>]*href="\/dashboard"/);
    expect(admin).toMatch(/<a[^>]*href="\/tournaments"/);
    const theirs = bar(setUp, "/registration", "assistant");
    expect(theirs).toContain("Up to Home");
    expect(theirs, "an assistant is sent to a list that refuses them").not.toContain("/tournaments");
    expect(bar(setUp, "/dashboard", "assistant"), "there is nowhere up for an assistant").not.toContain("Up to");
  });

  it("on Home the page's own section says where the tournament is, and on the club's screens no event is named", () => {
    expect(bar(setUp, "/registration")).toContain('aria-label="Where this tournament is"');
    expect(bar(setUp, "/dashboard")).not.toContain("Where this tournament is");
    for (const here of ["/roster", "/organization", "/tournaments"]) {
      expect(bar(setUp, here), here).not.toContain(EVENT.name);
      expect(bar(setUp, here), here).toContain('aria-label="Club"');
    }
    expect(bar(setUp, "/tournaments"), "Events is the top").not.toContain("Up to");
  });
});

describe("the Now line", () => {
  it("is one row with one press, and says the job's own words", () => {
    const html = foot(live, "/registration");
    expect(html.split(LINE)).toHaveLength(2);
    expect(html.match(/data-now-press=/g)).toHaveLength(1);
    expect(times(html, live.job.text), live.job.text).toBe(1);
    expect(html).toMatch(/<a[^>]*href="\/entry"/);
  });

  it("is not drawn where the screen says it itself, on the club's screens, in the job's own room, or with nothing to press", () => {
    expect(foot(setUp, "/registration"), "CONTROL: a job to do in another room").toContain(LINE);
    for (const here of ["/dashboard", ...DOCKED_ROOMS, "/roster", "/organization"]) expect(foot(setUp, here), here).not.toContain(LINE);
    // A job done in ANOTHER room, so only the dock can be what silences it.
    expect(live.job.door, "CONTROL").toEqual({ kind: "go", href: "/entry" });
    expect(foot(live, "/event"), "two things say what is next").not.toContain(LINE);
    // And a press Home does draw (Publish), so only Home's own Now box can be what silences it there.
    expect(ready.job.door, "CONTROL").toEqual({ kind: "press", act: "publish" });
    expect(foot(ready, "/registration", "admin", { publish: dialog }), "CONTROL: Publish is on the line in a room").toContain(LINE);
    expect(foot(ready, "/dashboard", "admin", { publish: dialog }), "Publish is on Home twice").not.toContain(LINE);
    // Score entry says it in its own foot (S8); in a room with none, the job's own room is silent all the same.
    expect(foot(live, "/entry", "admin", {}, []), "the job is done here").not.toContain(LINE);
    expect(waiting.job.quiet, "CONTROL: a wait").toBe(true);
    expect(foot(waiting, "/registration"), "a wait has nothing to press").not.toContain(LINE);
    expect(foot(done, "/registration"), "a finished event asks for nothing").not.toContain(LINE);
    expect(foot(live, "/registration", "admin", { archived: "This event is archived." }), "a read-only archive").not.toContain(LINE);
    expect(foot(live, "/registration", "admin", { mayPress: false })).not.toContain(LINE);
  });

  it("never sends a person to a room that refuses them", () => {
    expect(foot(setUp, "/registration"), "CONTROL: the Organizer is sent to Event details").toMatch(/<a[^>]*href="\/event"/);
    const theirs = foot(setUp, "/registration", "assistant");
    expect(theirs).not.toContain('href="/event"');
    expect(theirs).not.toContain(LINE);
    // What they may do, they are asked to.
    expect(foot(live, "/registration", "assistant")).toContain(LINE);
  });

  it("a refused job reads Needs you, with its reason and its one way out, and no press", () => {
    const html = foot(held, "/foursomes");
    expect(html).toContain('data-state="held"');
    expect(words(html)).toContain(STATE_WORD.held);
    expect(words(html)).toContain("Nobody is entered yet.");
    expect(html).toContain("Open Entries");
    expect(html).not.toContain("data-now-press");
    expect(foot(held, "/registration"), "the way out is this room").not.toContain(LINE);
  });
});

describe("the tabs and More", () => {
  it("three rooms and More, in one nav, with one of them marked as here", () => {
    const html = foot(live, "/leaderboard");
    expect(html.match(/<nav/g)).toHaveLength(1);
    expect(html.match(/<a[^>]*class="sp-tab"/g)).toHaveLength(3);
    expect(html).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*aria-expanded="false"/);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-current="page"[^>]*>(?:(?!<\/a>).)*Leaderboard/);
  });

  it("a shut sheet puts no second link to a room in the page, and an open one is a dialog with a name", () => {
    const html = foot(live, "/leaderboard");
    expect(html, "the sheet's rooms are drawn while it is shut").not.toContain("sp-row");
    expect(html).toMatch(/<dialog[^>]*aria-labelledby=/);
    const open = sheet(live, "registration", "/registration");
    expect(open).toMatch(/<h2[^>]*id="t"[^>]*>\s*More\s*<\/h2>/);
    expect(open).toMatch(/<button[^>]*aria-label="Close"/);
  });

  it("the sheet marks one row, says a stop's state in a word, and holds the account and Sign out", () => {
    const html = sheet(live, "registration", "/registration");
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/<a[^>]*aria-current="page"[^>]*>Entries<\/a>/);
    expect(html.match(/class="sp-word"/g)?.length ?? 0, "no stop says its state").toBeGreaterThan(0);
    for (const id of [...html.matchAll(/aria-describedby="([^"]+)"/g)].map((m) => m[1])) expect(html.split(`id="${id}"`), id).toHaveLength(2);
    expect(html).toMatch(/<a[^>]*href="\/account"/);
    expect(words(html)).toContain("Sign out");
  });

  it("Viewing as is an Organizer's alone", () => {
    expect(words(sheet(live, null, "/stages"))).toContain("Viewing as");
    expect(words(sheet(live, null, "/stages", "assistant"))).not.toContain("Viewing as");
  });
});

/** The sheet's promises to the Back button, read from source: a browser walks them in `phone-frame.spec.ts`. */
describe("the phone's Back button shuts More", () => {
  const src = readSource("src/components/shell/MoreSheet.tsx");
  it("opening adds one entry, Back takes it, every other way out gives it back, and a room takes its place", () => {
    expect(src.match(/history\.pushState\(/g)).toHaveLength(1);
    expect(src).toMatch(/addEventListener\("popstate", back\)/);
    expect(src).toMatch(/removeEventListener\("popstate", back\)/);
    const links = src.match(/<Link [^>]*>/g) ?? [];
    expect(links.length, "CONTROL: the sheet's links were read").toBeGreaterThanOrEqual(2);
    expect(src.match(/<Link [^\n]*\breplace\b/g) ?? [], "a link that would leave the open sheet's entry behind").toHaveLength((src.match(/<Link /g) ?? []).length);
    expect(src).toMatch(/\.showModal\(\)/);
  });
});

describe("with every room still building, nothing changes for anybody", () => {
  it("the phone's frame is asked of the desktop's, and without it the old bar and the old tabs are drawn", () => {
    const layout = readSource("src/app/(app)/layout.tsx");
    expect(layout).toMatch(/const phone = frame \? phoneNav\(session\.openEventDeleted \? clubOnly\(frame\) : frame, trackDrawn\) : null;/);
    expect(layout).toMatch(/\{phone \? \(\s*<PhoneBarLazy[\s\S]*?\) : \(\s*<MobileTopBar always=\{casualShell\} \/>\s*\)\}/);
    expect(layout).toMatch(/\(phone \? \(\s*<PhoneFootLazy[\s\S]*?\) : \(\s*<MobileTabBar/);
    for (const part of ["<PhoneBarLazy", "<PhoneFootLazy", "<MobileTopBar", "<MobileTabBar"]) expect(layout.split(part), part).toHaveLength(2);
  });
});

describe("its sheet of styles", () => {
  const css = readSource("src/components/shell/phone.css");
  const QUESTION = "@media screen and (max-width: 820px)";

  it("every rule is for a phone and belongs to the frame: nothing in it can touch the desktop or the old shell", () => {
    const outside = css.replace(/@media screen and \(max-width: 820px\)(?: and \([a-z-]+: [a-z-]+\))? \{(?:[^{}]*\{[^{}]*\})*\s*\}/g, "").replace(/@keyframes sp-rise \{(?:[^{}]*\{[^{}]*\})*\s*\}/, "").trim();
    expect(outside, "a rule outside the phone's question").toBe("");
    expect(css.split(QUESTION).length, "CONTROL").toBeGreaterThan(1);
    const selectors = [...css.replace(/@keyframes sp-rise[\s\S]*$/, "").matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap((m) => m[1].split(/,(?![^(]*\))/)).map((s) => s.trim()).filter((s) => s && !s.startsWith("@"));
    expect(selectors.length, "CONTROL").toBeGreaterThan(40);
    expect(selectors.filter((s) => !/\.sp-/.test(s))).toEqual([]);
    // The width that hides the desktop's bar and rail is this one: there is no width with two frames, or with none.
    expect(readSource("src/app/globals.css")).toMatch(/@media \(max-width: 820px\) \{\s*\.app-sidebar \{\s*display: none !important;/);
  });

  it("the old strip, the event bar and Home's chip stand aside wherever the foot is drawn, and Home keeps its track", () => {
    const hide = css.slice(0, css.indexOf(".sp-top,"));
    for (const gone of [".ls-folded", ".ls-head .ls-chip"]) expect(hide, gone).toContain(`#club-theme:has(> .sp-foot) ${gone}`);
    expect(hide).toMatch(/\.ls-chip \{\s*display: none;\s*\}/);
    expect(hide, "the event bar sets its own display").toMatch(/#club-theme:has\(> \.sp-foot\) \.event-context-bar \{\s*display: none !important;\s*\}/);
    expect(hide).not.toMatch(/\.ls-(track|every|now|lock)\b/);
    // The foot is the layout's own child, or none of this is asked.
    expect(readSource("src/components/shell/PhoneFoot.tsx")).toContain('className="sp-foot mobile-only no-print sh-frame"');
  });

  it("the publish box is mounted where the club's colours are set, by the one piece of code every press calls", () => {
    const src = readSource("src/components/next/NowPress.tsx");
    expect(src.match(/createPortal\(/g)).toHaveLength(1);
    expect(src.match(/: <PanelLoading \/>,\s*themed\(\),\s*\)/g)).toHaveLength(1);
    expect(src).toContain('document.getElementById("club-theme") ?? document.body');
    expect(readSource("src/app/(app)/layout.tsx")).toContain('id="club-theme"');
  });

  it("dims nothing, names no colour of its own, writes nothing under 13px, and moves only for those who let it", () => {
    expect(css).not.toMatch(/:\s*[^;{}]*#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\bopacity:/);
    const sizes = [...css.matchAll(/font-size:\s*(\d+)px/g)].map((m) => Number(m[1]));
    expect(sizes.length, "CONTROL").toBeGreaterThan(5);
    expect(sizes.filter((s) => s < 13)).toEqual([]);
    expect(css.match(/animation:/g)).toHaveLength(1);
    expect(css).toMatch(/\(prefers-reduced-motion: no-preference\) \{\s*\.sp-sheet\[open\] \{\s*animation:/);
    expect(css).not.toMatch(/\btransition:/);
  });
});
