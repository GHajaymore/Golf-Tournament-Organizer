import { describe, it, expect, vi } from "vitest";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readSource, readVerbatim } from "./source";
import { CLUB_HOME, clubHomeShown } from "../domain/console-merges";
import { orgSetupState, type OrgSetupState } from "../domain/org-setup";
import { OPEN_EVENT_DELETED_LINE } from "../domain/deleted-words";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/choose", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/app/actions/auth", () => ({ signOutAction: async () => undefined }));
vi.mock("@/lib/push-client", () => ({ thisDevicesPushEndpoint: async () => "" }));

const { ClubHome, SignOut } = await import("@/components/ClubHome");
const { OrgSetupChecklist } = await import("@/components/OrgSetupChecklist");

/**
 * THE CLUB HOME IN THE NEW LOOK (page 87, `/choose`): WHAT IT SHOWS IN EACH STATE, AND THAT IT IS BEHIND ITS SWITCH.
 *
 * What the server's own markup can prove is here; what only a browser can (a row opens its own event, two quick taps, the menu
 * over the page, 320) is `e2e/club-home-calm.spec.ts`. The page hands the screen today's own parts, so they are stood in for here
 * by marked pieces: what is held is WHERE each stands, in which state, and what is never drawn.
 */

const PAGE = "src/app/choose/page.tsx";
const SCREEN = "src/components/ClubHome.tsx";
const SHEET = "src/components/club-home.css";

const GREETING = { title: "zz Pick a tournament", line: "zz Four to choose from." };
const LIST = <div data-zz="list">zz the rows</div>;
const CREATE = <div data-zz="create">zz the create</div>;
const LINE = "“zz Heath Medal” was deleted.";

/** A club with work left, and one with none: read from the rule, never typed here. */
const owing = orgSetupState({ kind: "club", named: false, hasCourse: false, memberCount: 0, eventCount: 1, moneyAnswered: false });
const settled: OrgSetupState = { ...owing, ready: true };

/** The screen's markup, without the marks React leaves between two pieces of text. */
const draw = (over: { count?: number; setup?: OrgSetupState | null; notices?: ReactNode } = {}) =>
  renderToStaticMarkup(<ClubHome greeting={GREETING} name="zz Ann" notices={over.notices ?? null} setup={over.setup ?? null} count={over.count ?? 0} list={LIST} create={CREATE} />).replace(/<!--.*?-->/g, "");

/** A page's words, without its tags or React's own marks between two pieces of text. */
const words = (html: string) => html.replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
/** Where a piece stands in the markup; -1 when it is not drawn. */
const at = (html: string, piece: string) => html.indexOf(piece);
const inOrder = (html: string, pieces: string[]) => {
  const places = pieces.map((p) => at(html, p));
  expect(places.every((p) => p >= 0), `not all drawn: ${pieces.map((p, i) => `${p} at ${places[i]}`).join(", ")}`).toBe(true);
  expect(places, `out of order: ${pieces.join(" | ")}`).toEqual([...places].sort((a, b) => a - b));
};
const forms = (html: string) => html.match(/<form[\s\S]*?<\/form>/g) ?? [];

describe("the club home has one switch, off, read on the server", () => {
  it("is building: drawn at the rooms' preview address, and never in production", () => {
    expect(CLUB_HOME).toBe("building");
    for (const deployment of ["production", "preview", undefined]) {
      expect(clubHomeShown("", deployment), `${deployment}: no address`).toBe(false);
      expect(clubHomeShown("?stepper=1", deployment), `${deployment}: half the address`).toBe(false);
      expect(clubHomeShown("?build=1", deployment), `${deployment}: the other half`).toBe(false);
      expect(clubHomeShown("?stay=1", deployment), `${deployment}: the list's own word`).toBe(false);
    }
    expect(clubHomeShown("?stay=1&stepper=1&build=1", "preview")).toBe(true);
    expect(clubHomeShown("?stepper=1&build=1", undefined)).toBe(true);
    expect(clubHomeShown("?stepper=1&build=1", "production")).toBe(false);
  });

  it("switched on, it is everybody's, with no address", () => {
    expect(clubHomeShown("", "production", "on")).toBe(true);
    expect(clubHomeShown("", "preview", "on")).toBe(true);
  });

  it("the page asks the switch once, before today's screen, and today's screen is still written whole beneath it", () => {
    const page = readSource(PAGE);
    const asked = 'if (clubHomeShown((await headers()).get("x-search") ?? "")) return <ClubHome ';
    expect(page.split(asked).length - 1, "the one line that draws the new look").toBe(1);
    expect(page.split("<ClubHome ").length - 1).toBe(1);
    const today = page.slice(page.indexOf("return (", page.indexOf(asked))).replace(/\r\n/g, "\n");
    expect(today, "today's <main> is not the next thing drawn").toMatch(/^return \(\s*<main\s+style=\{\{/);
    // Today's own parts, each still in today's return: the glow, the kicker, the list of club steps open, the casual round's card.
    for (const piece of ['"radial-gradient(1100px 650px at 85% -140px, var(--color-accent-900), transparent 62%), "', '<div className="page-kicker">', '<Lockup size={LOGO_SIZE.md} />', "<RoundGoneOnPhone />", '<OrgSetupChecklist state={setup} currentPath="/choose" />', "See your events", "Just playing a round?", "<RoundCodeDoor />"]) {
      expect(today, `today's screen lost: ${piece}`).toContain(piece);
    }
    // The parts both looks draw are written once, above the switch, and stand in today's return where they always did.
    for (const part of ["{notices}", "{list}", "{create}", "<SignOut />"]) expect(today.split(part).length - 1, `${part} in today's return`).toBe(1);
    expect(today, "the new look's class reached today's screen").not.toMatch(/className="ch[" -]/);
  });

  it("the sheet reaches nothing but the new look: every rule starts at .ch, and every colour is a token", () => {
    const css = readVerbatim(SHEET).replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = css.split("\n").map((l) => l.trim()).filter((l) => l !== "");
    expect(rules.length, "CONTROL: the sheet was read").toBeGreaterThan(20);
    for (const rule of rules) for (const selector of rule.slice(0, rule.indexOf("{")).split(",")) expect(selector.trim(), rule).toMatch(/^\.ch(?![A-Za-z0-9_])/);
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    expect(css, "the club's second colour is decoration only").not.toContain("--color-accent-2");
    expect(readSource(PAGE)).toContain('import "@/components/club-home.css";');
  });
});

describe("no events", () => {
  it("runs no club: the greeting, the create open, then the quiet rows with the round code, and no list", () => {
    const html = draw();
    inOrder(html, ["zz Pick a tournament", "zz Four to choose from.", "Signed in as zz Ann. Not you?", 'data-zz="create"', "Events you play in", "Just playing a round?", "Enter a round code"]);
    expect(words(html), "a heading over no list").not.toContain("Your events");
    expect(html, "the rows were drawn with nothing to choose").not.toContain('data-zz="list"');
    expect(html, "the create was put behind a press").not.toContain("ch-new");
    expect(words(html)).not.toContain("New event");
    expect(html, "a club's list for somebody who runs none").not.toContain("ch-fold");
  });

  it("runs a club: the create stands first, and the club's list is shut beneath it", () => {
    const html = draw({ setup: owing });
    inOrder(html, ['data-zz="create"', '<details class="ch-fold">', "Events you play in"]);
  });
});

describe("with events", () => {
  const html = draw({ count: 4, setup: owing });

  it("the club's fold, the heading with its count, the rows, then New event with the create beneath it, then the quiet rows", () => {
    expect(words(html)).toContain("Your events (4)");
    inOrder(html, ["Signed in as zz Ann. Not you?", '<details class="ch-fold">', "Your events (4)", 'data-zz="list"', '<details class="ch-new">', "New event", 'data-zz="create"', "Events you play in", "Just playing a round?"]);
    expect(at(html, 'data-zz="create"'), "the create is not inside its own row").toBeLessThan(html.indexOf("</details>", at(html, '<details class="ch-new">')));
    expect(html.split('data-zz="create"').length - 1, "one create").toBe(1);
  });

  it("both folds stand shut on arrival, and the round code is the empty screen's alone", () => {
    expect(html, "a fold arrived open").not.toMatch(/<details[^>]*\sopen/);
    expect(words(html)).not.toContain("Enter a round code");
  });

  it("the club's fold says today's words and today's count, in the club's own noun", () => {
    const done = owing.steps.length - owing.remaining.length;
    expect(owing.steps.length, "CONTROL: the club has steps").toBeGreaterThan(1);
    expect(words(html)).toContain(`Setting up your ${owing.profile.noun} ${done} of ${owing.steps.length} done`);
  });

  it("nothing left to set up: no fold is drawn", () => {
    const quiet = draw({ count: 4, setup: settled });
    expect(quiet).not.toContain("ch-fold");
    expect(words(quiet)).toContain("Your events (4)");
  });

  it("one event kept on the list by `stay` reads (1)", () => {
    expect(words(draw({ count: 1 }))).toContain("Your events (1)");
  });
});

describe("the notices have one fixed place, and nothing above the rows arrives late", () => {
  it("a deleted event's line and the open event's are said once, between the greeting and everything that is pressed", () => {
    const notices = (
      <>
        <p data-deleted-notice="">{LINE}</p>
        <p data-open-event-deleted="">{OPEN_EVENT_DELETED_LINE}</p>
      </>
    );
    const html = draw({ count: 4, setup: owing, notices });
    inOrder(html, ["Not you?", '<div class="ch-notices">', LINE, OPEN_EVENT_DELETED_LINE, '<details class="ch-fold">', 'data-zz="list"']);
    expect(words(html).split(LINE).length - 1).toBe(1);
    expect(words(draw()), "CONTROL: said only when handed").not.toContain(LINE);
  });

  it("what this phone alone knows is read after the page is live, so it stands under every row", () => {
    const screen = readSource(SCREEN);
    expect(screen.split("<RoundGoneOnPhone />").length - 1).toBe(1);
    for (const row of ["{count > 0 && list}", "Enter a round code", "Just playing a round?", 'className="ch-new"']) expect(screen.indexOf(row), row).toBeGreaterThan(0);
    for (const row of ["{count > 0 && list}", "Enter a round code", 'className="ch-new"']) expect(screen.indexOf("<RoundGoneOnPhone />"), `over ${row}`).toBeGreaterThan(screen.indexOf(row));
    // The page hands the screen the two notices the server already knows, and not the phone's.
    expect(readSource(PAGE)).toMatch(/const notices = \(\s*<>\s*<DeletedNotice line=/);
  });
});

describe("one way out, said twice", () => {
  const html = draw({ count: 4 });

  it("the bar's Sign out and the one after Not you? are the same form, and there is no third", () => {
    const out = forms(html);
    expect(out).toHaveLength(2);
    expect(out[0]).toBe(out[1]);
    expect(out[0]).toBe(renderToStaticMarkup(<SignOut />));
    expect(words(out[0]).trim()).toBe("Sign out");
    expect(out[0], "this phone's alerts do not leave with the person").toContain('name="pushEndpoint"');
  });

  it("the action is written in one form only, and the page has none of its own", () => {
    expect(readSource(SCREEN).split("signOutAction").length - 1, "the import and the one form").toBe(2);
    expect(readSource(PAGE)).not.toContain("signOutAction");
    expect(readSource(PAGE).split("<SignOut />").length - 1, "today's screen draws the same component").toBe(1);
  });

  it("in the bar it is two presses away and last in its list, after Your account", () => {
    const menu = html.slice(at(html, '<div class="ch-menu">'), at(html, "</header>"));
    inOrder(menu, ['href="/account"', "Your account", "<form", "Sign out"]);
    expect(menu.trimEnd().endsWith("</form></div></details>"), "something stands after Sign out").toBe(true);
    expect(html.slice(0, at(html, '<div class="ch-menu">')), "the menu's press has no name").toContain('<summary aria-label="Your account and sign out">');
  });

  it("Not you? is followed by Sign out and nothing else to press on that line", () => {
    const line = html.slice(at(html, '<div class="ch-you">'), at(html, '<div class="ch-notices">'));
    expect(words(line).trim()).toBe("Signed in as zz Ann. Not you? Sign out");
    expect(line.match(/<(a|button|summary)\b/g)).toEqual(["<button"]);
  });
});

describe("the club's list folds only where it is asked to", () => {
  it("unasked it is today's card, with no fold; asked, the same card under a summary", () => {
    const today = renderToStaticMarkup(<OrgSetupChecklist state={owing} currentPath="/choose" />);
    const folded = renderToStaticMarkup(<OrgSetupChecklist state={owing} currentPath="/choose" fold />);
    expect(today).not.toContain("<details");
    expect(today.startsWith("<section")).toBe(true);
    expect(folded).toContain(today);
    expect(renderToStaticMarkup(<OrgSetupChecklist state={settled} currentPath="/choose" fold />), "nothing left draws nothing").toBe("");
  });
});
