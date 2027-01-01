import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readSource } from "./source";
import { PLAYER_FRAME, playerFrameShown } from "../domain/console-merges";
import { FORGET_ME_ON_THIS_PHONE } from "../domain/guest-waiting-words";
import { standingWords, type Switcher } from "../domain/tournament-switcher";
import { PLAYER_FRAME_CSS } from "@/components/player-frame-sheet";

/** The address the bar is drawn at: a tab's own screen has no Back, a screen one level down has. */
const now = vi.hoisted(() => ({ path: "/me" }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: () => {}, refresh: () => {} }), usePathname: () => now.path, useSearchParams: () => new URLSearchParams("") }));
vi.mock("@/app/actions/auth", () => ({ enterTournament: async () => undefined, signOutAction: async () => undefined }));
vi.mock("@/app/actions/player-link", () => ({ choosePlayerView: async () => {}, forgetThisPhone: async () => {} }));
vi.mock("@/lib/push-client", () => ({ releaseThisDevicesPush: async () => "", thisDevicesPushEndpoint: async () => "" }));

const { PlayerBar } = await import("@/components/PlayerBar");
const { TournamentSwitcher } = await import("@/components/TournamentSwitcher");
const { PlayerSignOut } = await import("@/components/PlayerSignOut");
const { GuestForget } = await import("@/components/GuestLinkControls");

/**
 * THE PLAYER'S NEW FRAME (page 83, build A): ONE BAR, AND THE NAME OPENS ONTO THE WAY OUT.
 *
 * What the server's own markup can prove is here; what only a browser can (nothing over anything at 320, Back, print, landscape) is
 * `e2e/player-frame.spec.ts`. The frame is behind one switch, off: the first block holds that with it off nothing of the frame is
 * drawn or sent, so every player screen is today's.
 */

const LAYOUT = "src/app/(player)/layout.tsx";
const LONG = "zz Heath Park Autumn Medal and Greensomes Weekend for Members and Their Guests 2027"; // over 80 letters
const ORGANIZERS_SIDE = "Go to the organizer’s side";

const entry = (eventId: string, name: string) => ({ eventId, name, note: "You’re in" });
const member: Switcher = { current: { ...entry("zz-e1", LONG), watching: false, waiting: false, awaiting: false }, others: [entry("zz-e2", "zz Spring Cup"), entry("zz-e3", "zz Winter League")] };
const guest: Switcher = { current: null, others: [] };

const bar = (switcher: Switcher, staffSide: string | null, leave: "sign-out" | "forget") =>
  renderToStaticMarkup(
    <PlayerBar switcher={switcher} name="zz Guest Day" brand={null} staffSide={staffSide} messages={<span>Messages</span>}>
      {leave === "forget" ? <GuestForget /> : <PlayerSignOut name="zz Member" />}
    </PlayerBar>,
  );

describe("the frame has one switch, off, read on the server", () => {
  it("is building: drawn at the rooms' preview address, and never in production", () => {
    expect(PLAYER_FRAME).toBe("building");
    for (const deployment of ["production", "preview", undefined]) {
      expect(playerFrameShown("", deployment), `${deployment}: no address`).toBe(false);
      expect(playerFrameShown("?stepper=1", deployment), `${deployment}: half the address`).toBe(false);
      expect(playerFrameShown("?build=1", deployment), `${deployment}: the other half`).toBe(false);
    }
    expect(playerFrameShown("?stepper=1&build=1", "preview")).toBe(true);
    expect(playerFrameShown("?stepper=1&build=1", undefined)).toBe(true);
    expect(playerFrameShown("?stepper=1&build=1", "production")).toBe(false);
  });

  it("switched on, it is everybody's, with no address", () => {
    expect(playerFrameShown("", "production", "on")).toBe(true);
    expect(playerFrameShown("", "preview", "on")).toBe(true);
  });

  it("with it off the layout draws today's screen: each part of the frame stands behind the switch", () => {
    const layout = readSource(LAYOUT);
    expect(layout).toContain('const frame = playerFrameShown((await headers()).get("x-search") ?? "");');
    expect(layout).toContain('className={frame ? "pf" : undefined}');
    expect(layout).toContain('+ (frame ? PLAYER_FRAME_CSS : "")');
    expect(layout).toContain("{!frame && <TournamentSwitcher switcher={switcher} />}");
    expect(layout).toContain("{!frame && <PlaySuspendedBanner status={playStatusOf(gateEvent)} organizer={organizer} />}");
    expect(layout).toMatch(/\{frame \? \(\s*<PlayerBar [^>]*>\s*\{leave\}\s*<\/PlayerBar>\s*\) : \(\s*<header/);
    // Once each, so neither the bar nor its sheet has a second way onto a screen; and the line in the frame is the only other one.
    expect(layout.split("<PlayerBar ").length - 1).toBe(1);
    expect(layout.split("PLAYER_FRAME_CSS").length - 1, "the import and the one use").toBe(2);
    expect(layout).toMatch(/\{frame && \(\s*<div className="no-print pf-held">\s*<PlaySuspendedBanner /);
    expect(layout.split("<PlaySuspendedBanner ").length - 1).toBe(2);
  });

  it("today's strip is drawn without one of the frame's classes", () => {
    const strip = renderToStaticMarkup(<TournamentSwitcher switcher={member} />);
    expect(strip, "CONTROL: the strip drew").toContain("zz Spring Cup");
    expect(strip).not.toContain("pf-");
    expect(strip).toContain("Switch");
  });

  it("every rule of the sheet starts at the class the switch sets, and every colour is a token", () => {
    const rules = PLAYER_FRAME_CSS.split("\n").map((l) => l.trim()).filter((l) => l !== "" && l !== "}" && !l.startsWith("@media"));
    expect(rules.length, "CONTROL: the sheet has its rules").toBeGreaterThan(20);
    for (const rule of rules) expect(rule.startsWith("#player-theme.pf "), rule).toBe(true);
    expect(PLAYER_FRAME_CSS).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  });
});

describe("the bar: the name opens, and Sign out is the last thing in it", () => {
  it("a name of over 80 letters is there whole, in the one place the sheet keeps to two lines", () => {
    expect(LONG.length).toBeGreaterThan(80);
    const html = bar(member, null, "sign-out");
    expect(html).toContain(`<span class="pf-name"><strong>${LONG}</strong></span>`);
    expect(PLAYER_FRAME_CSS).toMatch(/\.pf-name strong \{[^}]*overflow-wrap: anywhere;[^}]*-webkit-line-clamp: 2;[^}]*overflow: hidden;/);
    expect(PLAYER_FRAME_CSS).toMatch(/\.pf-bar > nav \{[^}]*min-width: 0;/);
  });

  it("opens with no script: a details, with the other events under their own words", () => {
    const html = bar(member, null, "sign-out");
    expect(html).toMatch(/<nav aria-label="Tournament"><details><summary>/);
    const menu = html.slice(html.indexOf('class="pf-menu"'));
    expect(menu.indexOf("Your other events")).toBeGreaterThan(-1);
    expect(menu.indexOf("zz Spring Cup")).toBeGreaterThan(menu.indexOf("Your other events"));
    expect(menu.indexOf("zz Winter League")).toBeGreaterThan(menu.indexOf("zz Spring Cup"));
    expect(menu.split("<form").length - 1, "one plain form an event").toBe(2);
  });

  it("the organizer's side is there for staff and for nobody else", () => {
    const staff = bar(member, ORGANIZERS_SIDE, "sign-out");
    expect(staff).toContain(ORGANIZERS_SIDE);
    expect(staff).toContain('href="/dashboard"');
    const player = bar(member, null, "sign-out");
    expect(player).not.toContain("/dashboard");
    expect(player).not.toContain("organizer");
    // And the layout hands the words only to somebody looking as staff.
    expect(readSource(LAYOUT)).toContain('const viewsAsStaff = session.viewRole === "admin" || session.viewRole === "assistant";');
    expect(readSource(LAYOUT)).toContain("staffSide={viewsAsStaff ? `Go to the ${organizer}’s side` : null}");
  });

  it("Sign out is last: after the other events and the organizer's side, and nothing to press follows it", () => {
    const html = bar(member, ORGANIZERS_SIDE, "sign-out");
    const signOut = html.indexOf('aria-label="Sign out"');
    expect(signOut).toBeGreaterThan(html.indexOf("zz Winter League"));
    expect(signOut).toBeGreaterThan(html.indexOf(ORGANIZERS_SIDE));
    expect(html.slice(0, signOut)).toMatch(/<div class="pf-leave"><button [^>]*$/);
    const after = html.slice(signOut);
    expect(after.slice(0, after.indexOf("</details>"))).not.toMatch(/<(a|button|form|summary) /);
    // Its word is the sheet's (the button is today's icon), and it stands 24 clear of the rest.
    expect(PLAYER_FRAME_CSS).toContain('.pf-leave button[aria-label="Sign out"]::after { content: "Sign out"; }');
    expect(PLAYER_FRAME_CSS).toMatch(/\.pf-leave \{[^}]*margin-top: 24px;/);
  });

  it("a guest has no other events: the event's own name, the caret, and Forget me on this phone", () => {
    const html = bar(guest, null, "forget");
    expect(html).toContain('<span class="pf-name"><strong>zz Guest Day</strong></span>');
    expect(html).not.toContain("Your other events");
    expect(html).not.toContain("<form");
    expect(html).not.toContain('aria-label="Sign out"');
    expect(html).toMatch(/<summary>.*<svg[^>]*>.*<\/summary>/s);
    const menu = html.slice(html.indexOf('class="pf-menu"'));
    expect(menu).toContain(FORGET_ME_ON_THIS_PHONE);
  });

  it("says who is only watching or waiting under the name, in today's words", () => {
    const withState = (over: Partial<NonNullable<Switcher["current"]>>) => bar({ current: { ...member.current!, ...over }, others: [] }, null, "sign-out");
    expect(withState({ watching: true })).toContain("<small>Watching · read-only</small>");
    expect(withState({ waiting: true })).toContain("<small>Waiting list</small>");
    expect(withState({ waiting: true, awaiting: true })).toContain("<small>Awaiting approval</small>");
    expect(withState({})).not.toContain("<small>");
  });

  it("the strip's pill and the bar's line are one function's words, written in neither", () => {
    const standing = (over: Partial<NonNullable<Switcher["current"]>>) => ({ ...member.current!, ...over });
    expect(standingWords(null)).toBe("");
    expect(standingWords(standing({}))).toBe("");
    expect(standingWords(standing({ watching: true }))).toBe("Watching · read-only");
    expect(standingWords(standing({ waiting: true }))).toBe("Waiting list");
    expect(standingWords(standing({ waiting: true, awaiting: true }))).toBe("Awaiting approval");
    for (const file of ["src/components/PlayerBar.tsx", "src/components/TournamentSwitcher.tsx"]) {
      expect(readSource(file), file).toContain("standingWords(current)");
      expect(readSource(file), `${file} writes the words itself`).not.toMatch(/"(Awaiting approval|Waiting list|Watching · read-only)"/);
    }
    const strip = (over: Partial<NonNullable<Switcher["current"]>>) => renderToStaticMarkup(<TournamentSwitcher switcher={{ current: standing(over), others: [] }} />);
    expect(strip({ waiting: true, awaiting: true })).toContain("Awaiting approval");
    expect(strip({ waiting: true })).toContain("Waiting list");
    expect(strip({ watching: true })).toContain("Watching · read-only");
    expect(strip({}), "somebody playing in it has no pill").not.toMatch(/Watching|Waiting|Awaiting/);
  });

  it("open, the menu is shut by a tap anywhere: the name's own cover lies under the menu, and the bar rises over the tabs and the suspended line", () => {
    expect(PLAYER_FRAME_CSS).toContain('.pf-bar details[open] > summary::before { content: ""; position: fixed; inset: 0; z-index: 1; }');
    const z = (rule: RegExp) => Number(rule.exec(PLAYER_FRAME_CSS)?.[1] ?? Number.NaN);
    expect(z(/\.pf-menu \{[^}]*z-index: (\d+);/), "the menu is not over its own cover").toBeGreaterThan(1);
    const open = z(/\.pf-bar:has\(details\[open\]\) \{ z-index: (\d+); \}/);
    expect(open, "the cover is under the suspended line").toBeGreaterThan(z(/\.pf-held \{[^}]*z-index: (\d+);/));
    expect(readSource("src/components/PlayTabs.tsx"), "CONTROL: the tabs stand at 30").toContain("zIndex: 30,");
    expect(open, "the cover is under the tabs").toBeGreaterThan(30);
    // Sign out's question is drawn on the page's body, over the bar, so the cover never takes its presses.
    expect(readSource("src/components/PlayerSignOut.tsx")).toMatch(/createPortal\([\s\S]*document\.body,/);
  });

  it("one level down, Back is drawn in the mark's place; on a tab's own screen the mark stands alone", () => {
    now.path = "/me/messages";
    const deeper = bar(member, null, "sign-out");
    now.path = "/me";
    const root = bar(member, null, "sign-out");
    const markOf = (html: string) => html.slice(html.indexOf('class="pf-mark"'), html.indexOf("<nav "));
    expect(markOf(deeper)).toMatch(/<a [^>]*href="\/me"[^>]*>.*Back<\/a>/s);
    expect(markOf(root)).not.toContain("<a ");
    expect(markOf(root)).toContain("<svg");
    expect(PLAYER_FRAME_CSS).toContain(".pf-mark:has(> a) > :not(a) { display: none; }");
  });
});
