import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { aPageNextOpened } from "./next-history";
import { pressable } from "./pressable";
import { readSource } from "./source";

vi.mock("@/app/actions/first-place", () => ({ settleFirstPlace: vi.fn() }));
vi.mock("@/app/actions/tournament", () => ({
  setEventStatus: async () => ({ ok: true }),
  publishToPlayers: async () => ({ ok: true }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

const { LifecycleBar } = await import("@/components/LifecycleBar");
const { LifecycleStepper } = await import("@/components/LifecycleStepper");
const { RailNow } = await import("@/components/shell/RailNow");
const { trackFrom } = await import("@/lib/domain/lifecycle-track");
const { eventNext } = await import("@/lib/domain/event-next");
const { nowPressDrawn } = await import("@/lib/domain/now-press");
const { tournamentJob } = await import("@/lib/domain/needs-you-now");
const { shortDate } = await import("@/lib/domain/round-dates");
const { launchDialogOf, lockFactsOf, statusCardOf, tournamentStatus } = await import("@/lib/domain/tournament-status");
const { launchListsOf } = await import("@/lib/domain/launch-lists");
const { facts, round } = await import("@/lib/domain/__tests__/tournament-facts-fixtures");
const { nextFactsOf } = await import("@/lib/domain/__tests__/track-fixtures");
import type { ScreenKey } from "@/lib/domain/console-merges";
import type { TournamentJobFacts } from "@/lib/domain/needs-you-now";
import type { TournamentFacts } from "@/lib/domain/tournament-status";

/**
 * THE NOW PRESS IS DRAWN ONCE PER PAGE (navigation slice S2; it was "Launch is pressed from one place per page", R10b).
 *
 * `NowPress` replaced `ShellLaunch`: the event's one job, drawn inside the stepper (the strip's trailing action in a room, the Now
 * panel's button on the event home) and by nothing else. While Home is shown the status card draws no Launch and the Now press
 * does, on every screen; while it is not, the card draws it on the dashboard and the strip everywhere else. Across both and every
 * set-up screen, a page holds exactly one control that says "Publish to players", ready or refused. The count is the instrument, and
 * CONTROL below plants a second to prove it counts.
 *
 * Every name is invented.
 */

const TODAY = "2026-11-20";
const day = (iso: string) => shortDate(iso, "en-GB");
const summary = { eventId: "e1", name: "zz-r10b Medal", dates: "Nov 28", course: "zz Links", format: "Stroke Play", overall: "Stroke play", players: 24, flights: 0, rounds: 2 };

const medal = (o: Partial<TournamentFacts> = {}) =>
  facts({ startOn: "2026-11-28", endOn: "2026-11-29", confirmed: 24, groups: 0, rounds: [round({ id: "r1", position: 0 }), round({ id: "r2", position: 1 })], ...o });

/** What the layout builds for a draft event: the machine, `eventNext` and the press's facts. `refuse` makes the machine refuse the launch. */
function setup(f: TournamentFacts, refuse: boolean) {
  const real = tournamentStatus(f);
  const status = refuse
    ? { ...real, nextAction: { ...real.nextAction!, enabled: false, disabledBecause: "Nobody is entered yet.", wayOut: { says: "Open Players", href: "/registration" } } }
    : real;
  const next = eventNext({ status, facts: nextFactsOf(f, { teesChosen: true }), today: TODAY, day })!;
  const check = launchDialogOf(status, false);
  const publish = {
    label: status.nextAction!.label,
    summary,
    launchOpen: check,
    lists: launchListsOf(check, lockFactsOf(f), { leaderboardVisibility: "participants", tells: [] }),
    drawn: null,
    enabled: status.nextAction!.enabled,
    refusal: status.nextAction!.disabledBecause,
    wayOut: status.nextAction!.wayOut,
    box: null,
  };
  return { status, next, track: trackFrom(next, status), publish };
}

function pageOf(f: TournamentFacts, refuse: boolean, here: string, home: boolean, extraPress = false): string {
  const { status, next, track, publish } = setup(f, refuse);
  const shown: ReadonlySet<ScreenKey> = new Set<ScreenKey>(home ? ["home"] : []);
  const press = { mayPress: true, archived: null, homeShown: home, publish, previewMode: null, shut: [] };
  const t: TournamentJobFacts = { eventId: "e1", name: summary.name, awaitingApproval: 0, entriesClose: "", nextSheet: null, board: null, status, startOn: f.startOn, endOn: f.endOn };
  const stepper = <LifecycleStepper track={track} here={here} press={press} />;
  return renderToStaticMarkup(
    <div>
      {stepper}
      {extraPress && stepper}
      {here === "/dashboard" && (
        <LifecycleBar launchHere={!home} status={statusCardOf(f, status)} job={tournamentJob(t, TODAY, day)} isAdmin summary={summary} shown={shown} />
      )}
      {void next}
    </div>,
  );
}

/** Every button or link whose own words say "Publish to players": the controls a person could press to publish. */
function launchControls(html: string): number {
  return (html.match(/<(button|a)\b[^>]*>(?:(?!<\/\1>)[\s\S])*?Publish to players(?:(?!<\/\1>)[\s\S])*?<\/\1>/g) ?? []).length;
}
const nowPresses = (html: string) => (html.match(/data-now-press=/g) ?? []).length;

/** The set-up screens the track names, and the dashboard. */
const SCREENS = ["/dashboard", "/event", "/stages", "/registration", "/grouping", "/prizes", "/foursomes"];

describe("exactly one Launch control per page, and one Now press", () => {
  for (const [name, refuse] of [["ready to publish", false], ["refused by the machine", true]] as const) {
    for (const home of [false, true]) {
      for (const here of SCREENS) {
        it(`${name}, Home ${home ? "shown" : "not shown"}, on ${here}`, () => {
          const html = pageOf(medal(), refuse, here, home);
          // The job must be publishing, or the cell proves nothing (the fixture is ready).
          expect(setup(medal(), refuse).next.job.key, "the fixture is not at the publish stop").toBe("publish");
          // Home shown: the Now press draws it in every room, and on Home neither the frame nor the card does (the card's own Dock
          // holds it, `home-dock.test.tsx`). Home off: the card draws it on the dashboard, the strip elsewhere.
          const onNewHome = home && here === "/dashboard";
          const n = launchControls(html);
          // A refused press in a room is the strip's refusal and way out, never a second button that does nothing.
          expect(n, html).toBe(onNewHome || (refuse && here !== "/dashboard") ? 0 : 1);
          // The Now press is on the page once in a room, and never on the dashboard: the card holds the button there, or the Dock.
          expect(nowPresses(html), html).toBe(here === "/dashboard" || refuse ? 0 : 1);
          // On the new Home the stepper says nothing of the Now and no lock line; with Home off it says both as it did.
          if (here === "/dashboard") expect(html.includes('class="ls-now"'), html).toBe(!home);
        });
      }
    }
  }

  it("CONTROL: a second stepper (a second Now press) is counted as two", () => {
    const html = pageOf(medal(), false, "/stages", true, true);
    expect(nowPresses(html)).toBe(2);
    expect(launchControls(html)).toBe(2);
  });

  it("the machine's refusal: on today's Home the card draws it with its way out; on the new Home the Dock does, and nothing here; in a room the strip says it and links the way out", () => {
    const today = pageOf(medal(), true, "/dashboard", false);
    expect(today).toMatch(/<button[^>]*aria-disabled="true"[^>]*>[\s\S]*?Publish to players/);
    expect(today).toContain("Nobody is entered yet.");
    expect(today).toContain("Open Players");
    // The Dock's own: "publishing is the job and is refused: the way out is the press, never the act" (`domain/__tests__/home-dock.test.ts`).
    const home = pageOf(medal(), true, "/dashboard", true);
    expect(launchControls(home), home).toBe(0);
    expect(home, "a dead button on the new Home").not.toMatch(/<button[^>]*aria-disabled="true"/);
    const room = pageOf(medal(), true, "/stages", true);
    expect(room).toContain("Nobody is entered yet.");
    expect(room).toContain("Open Players");
    expect(room).toContain("Needs you");
  });
});

describe("sent here to publish from another event's line (`?job=publish`)", () => {
  const arrive = async (address: string) => {
    if (typeof HTMLElement === "undefined") vi.stubGlobal("HTMLElement", class {});
    const page = aPageNextOpened(address);
    const f = medal();
    const { status } = setup(f, false);
    const t: TournamentJobFacts = { eventId: "e1", name: summary.name, awaitingApproval: 0, entriesClose: "", nextSheet: null, board: null, status, startOn: f.startOn, endOn: f.endOn };
    const drawn = await pressable(page.draw(<LifecycleBar launchHere status={statusCardOf(f, status)} job={tournamentJob(t, TODAY, day)} isAdmin summary={summary} openJob="publish" />));
    const boxes = drawn.box.all().filter((n) => n.getAttribute("role") === "dialog").length;
    const after = await page.after();
    drawn.close();
    vi.unstubAllGlobals();
    return { boxes, written: page.written, ...after };
  };

  it("the box opens and the word comes off the address, a save on Home does not put it back, and Back brings Home and not the room she left", async () => {
    const CLEAN = "/dashboard?x=1#top";
    expect(await arrive("/dashboard?job=publish&x=1#top")).toEqual({ boxes: 1, written: [CLEAN], address: CLEAN, afterARefresh: CLEAN, backDrawsIt: true });
  });

  it("she comes Back to it, and the word is off the address: the box stays shut", async () => {
    expect(await arrive("/dashboard?x=1#top")).toMatchObject({ boxes: 0, written: [], address: "/dashboard?x=1#top" });
  });
});

describe("who is offered the press", () => {
  const { track, publish } = setup(medal(), false);
  const draw = (over: Partial<Parameters<typeof LifecycleStepper>[0]["press"]> = {}) =>
    renderToStaticMarkup(<LifecycleStepper track={track} here="/stages" press={{ mayPress: true, archived: null, homeShown: true, publish, previewMode: null, shut: [], ...over }} />);

  it("the Organizer is offered Publish (it opens the dialog), staff with no dialog are offered none", () => {
    expect(draw()).toContain("Publish to players");
    // The layout hands an assistant no dialog (publish null), so the press has nothing to open and is not drawn.
    expect(launchControls(draw({ publish: null }))).toBe(0);
  });
  it("a read-only archive disables it and says why", () => {
    const html = draw({ archived: "This event is archived and read-only." });
    expect(html).toMatch(/<button[^>]*disabled[^>]*>[\s\S]*?Publish to players/);
    expect(html).toContain("This event is archived and read-only.");
  });
  it("nowPressDrawn: a quiet wait, a go door to this very room, and the card's own buttons are not drawn", () => {
    expect(nowPressDrawn({ door: { kind: "none" }, here: "/stages", homeShown: true })).toBe(false);
    expect(nowPressDrawn({ door: { kind: "go", href: "/entry" }, here: "/entry", homeShown: true })).toBe(false);
    expect(nowPressDrawn({ door: { kind: "go", href: "/entry" }, here: "/stages", homeShown: true })).toBe(true);
    expect(nowPressDrawn({ door: { kind: "go", href: "/entry" }, here: "/dashboard", homeShown: true })).toBe(false);
    expect(nowPressDrawn({ door: { kind: "press", act: "final" }, here: "/stages", homeShown: true })).toBe(false);
    expect(nowPressDrawn({ door: { kind: "press", act: "publish" }, here: "/dashboard", homeShown: false })).toBe(false);
    // Where the new Home is shown its own Dock holds the press (`homeDock`), so the frame draws none there either.
    expect(nowPressDrawn({ door: { kind: "press", act: "publish" }, here: "/dashboard", homeShown: true })).toBe(false);
    expect(nowPressDrawn({ door: { kind: "press", act: "publish" }, here: "/stages", homeShown: true }), "CONTROL: in a room it is drawn").toBe(true);
  });
});

/** THE WIRING, read from source: the dashboard hands the card one boolean, the layout mounts the stepper (and so the press) once. */
describe("the pages are wired to one answer", () => {
  const dash = readSource("src", "app", "(app)", "dashboard", "page.tsx");
  const layout = readSource("src", "app", "(app)", "layout.tsx");

  it("the dashboard passes launchHere as 'Home is not shown'", () => {
    expect(dash).toMatch(/launchHere=\{!shown\.has\("home"\)\}/);
  });

  it("the layout draws the press through the stepper, and Suspend play is told the phase", () => {
    expect(layout).toMatch(/<LifecycleStepperLazy [^>]*press=\{press\}/);
    expect(layout).toMatch(/homeShown: merges\.has\("home"\)/);
    expect(layout).toMatch(/const playStep = playStepFor\(next\)/);
    expect(layout).toMatch(/step=\{playStep\}/);
    expect(layout).not.toContain("ShellLaunch");
  });

  /** Every `<NowPress` in the source, outside tests. */
  function mounts(dir = "src", out: string[] = []): string[] {
    for (const e of readdirSync(dir)) {
      const rel = join(dir, e);
      if (e === "__tests__" || e === "node_modules") continue;
      if (statSync(rel).isDirectory()) mounts(rel, out);
      else if (/\.tsx$/.test(e) && /<NowPress[\s/>]/.test(readSource(rel))) out.push(rel.replace(/\\/g, "/"));
    }
    return out;
  }
  it("NowPress is mounted by the stepper, once, and by the desktop rail, once, and the rail's strip stands aside; ShellLaunch is gone", () => {
    expect(mounts().sort()).toEqual(["src/components/LifecycleStepper.tsx", "src/components/shell/RailNow.tsx"]);
    for (const f of ["src/components/LifecycleStepper.tsx", "src/components/shell/RailNow.tsx"]) expect((readSource(f).match(/<NowPress[\s/>]/g) ?? []).length, f).toBe(1);
    // ONE AT A TIME (RD-15): where the desktop bar is drawn the strip is not, and the rail is only drawn where the bar is.
    const sheet = readSource("src/components/shell/shell.css");
    expect(sheet).toMatch(/#club-theme:has\(> \.sh-bar\) \.ls-folded,[^{}]*\{\s*display: none;\s*\}/);
    // ...and the strip is hidden under the SAME question that draws the bar and the rail (wider than 820px, where the console hides
    // `.app-sidebar` at 820 and under): were the two to differ there would be a width with no press, or two.
    const hide = sheet.indexOf("#club-theme:has(> .sh-bar) .ls-folded,");
    expect(hide, "CONTROL: the rule was found").toBeGreaterThan(0);
    expect(sheet.slice(0, hide).match(/@media[^{]*\{/g)?.pop(), "the strip's hiding rule is inside the rail's own media question").toBe("@media screen and (min-width: 821px) {");
    expect(readSource("src/app/globals.css")).toMatch(/@media \(max-width: 820px\) \{\s*\.app-sidebar \{\s*display: none !important;/);
    // On Home the Now box keeps the press, so the rail draws no Now there at all.
    // ...nor on the club's own screens, where the rail asks for nothing.
    expect(readSource("src/components/shell/EventRail.tsx")).toMatch(/\{!home && !roomSaysNext\(here, docked\) && !club && <RailNow /);
    expect(() => statSync("src/components/launch/ShellLaunch.tsx")).toThrow();
  });
  it("on a phone the strip stands aside where the foot is drawn, and the foot draws the one press by the same two questions", () => {
    // ONE AT A TIME ON A PHONE TOO (RD-16): the strip is hidden under the width the foot is drawn at, and only where there is a foot.
    const sheet = readSource("src/components/shell/phone.css");
    const hide = sheet.indexOf("#club-theme:has(> .sp-foot) .ls-folded,");
    expect(hide, "CONTROL: the rule was found").toBeGreaterThan(0);
    expect(sheet.slice(hide)).toMatch(/^[^{}]*\{\s*display: none;\s*\}/);
    expect(sheet.slice(0, hide).match(/@media[^{]*\{/g)?.pop(), "the strip's hiding rule is inside the phone's own media question").toBe("@media screen and (max-width: 820px) {");
    const foot = readSource("src/components/shell/PhoneFoot.tsx");
    expect(foot).toMatch(/const asks = !stepperOpenOn\(here\) && !roomSaysNext\(here, docked\) && !nav\.club\.includes\(here\);/);
    expect(foot).toMatch(/\{asks && track && <RailNow [^>]* line \/>\}/);
    expect(foot.match(/<RailNow /g)).toHaveLength(1);
  });
});

/** THE RAIL'S GREEN BOX says one thing and offers one press: publishing is offered there only when it can be pressed (UI/UX review, 14 Dec). */
describe("the rail's Now offers Publish only when it can be pressed", () => {
  function rail(refuse: boolean): string {
    const f = medal();
    const { status, publish } = setup(f, refuse);
    const next = eventNext({ status, facts: nextFactsOf(f, { teesChosen: false }), today: TODAY, day })!;
    return renderToStaticMarkup(<RailNow track={trackFrom(next, status)} here="/stages" press={{ mayPress: true, archived: null, homeShown: true, publish, previewMode: null, shut: [] }} />);
  }
  it("refused: no Publish button, no reason under it, and one link at most", () => {
    const html = rail(true);
    expect(html, "CONTROL: the box is drawn").toContain('class="sh-now"');
    expect(launchControls(html), html).toBe(0);
    expect(html).not.toContain("ls-offer-refused");
    expect((html.match(/<a\b/g) ?? []).length, html).toBeLessThanOrEqual(1);
  });
  it("ready: one Publish button", () => {
    const html = rail(false);
    expect(launchControls(html), html).toBe(1);
    expect(html).toContain('data-act="publish"');
  });
});

/** THE SAME, ON ONE ROW AT THE FOOT OF A PHONE (RD-16): the row is drawn for its presses, so a refused Publish is not on it at all. */
describe("the phone's Now line offers Publish only when it can be pressed", () => {
  function line(refuse: boolean, teesChosen: boolean, over: { shut?: string[]; publish?: null } = {}): string {
    const f = medal();
    const { status, publish } = setup(f, refuse);
    const next = eventNext({ status, facts: nextFactsOf(f, { teesChosen }), today: TODAY, day })!;
    return renderToStaticMarkup(
      <RailNow track={trackFrom(next, status)} here="/stages" line press={{ mayPress: true, archived: null, homeShown: true, publish: over.publish === null ? null : publish, previewMode: null, shut: over.shut ?? [] }} />,
    );
  }
  it("beside another job and ready: both presses are on the row, the job's words are Home's, and Publish is there once", () => {
    const html = line(false, false);
    expect(launchControls(html), html).toBe(1);
    expect(nowPresses(html), html).toBe(2);
    expect(html).toContain("Open Event details");
    expect(html).not.toContain("sp-line-says");
  });
  it("beside another job and refused: the job alone, with its words, and no dead button", () => {
    const html = line(true, false);
    expect(launchControls(html), html).toBe(0);
    expect(nowPresses(html), html).toBe(1);
    expect(html).toContain("sp-line-says");
    expect(html).not.toContain("ls-offer-refused");
  });
  it("as the job itself: the words and the one press", () => {
    const html = line(false, true);
    expect(launchControls(html), html).toBe(1);
    expect(nowPresses(html), html).toBe(1);
    expect(html).toContain("sp-line-says");
  });
  it("refused as the job itself: Needs you and the way out", () => {
    const html = line(true, true);
    expect(launchControls(html), html).toBe(0);
    expect(html).toContain("Needs you");
    expect(html).toContain("Open Players");
  });
  it("a person who may not open the job's room, and is handed no dialog, has no line at all", () => {
    expect(line(false, false, { shut: ["/event"], publish: null })).toBe("");
    expect(line(false, false, { publish: null }), "CONTROL").not.toBe("");
  });
});

/** A list link leaves the dialog behind it: the shell's layout is not remounted, so an open dialog would cover the screen the link opens. */
describe("the dialog closes when its own link is followed", () => {
  const bad = (src: string) => [...src.matchAll(/<Link [^>]*href=\{keep\(w\.href\)\}[^>]*>/g)].filter((m) => !m[0].includes("onClick={leave}")).length;
  /** `leave` is onClose but for the moment a publish is on its way, when the link is held too and nothing leaves (18 Dec 2026). */
  const LEAVE = /const leave = \([^)]*\{ preventDefault: \(\) => void \}\) => \{\s*if \(pending\) e\.preventDefault\(\);\s*else onClose\(\);\s*\};/;
  it("every list link closes it, or is held while a publish is on its way, and the shell keys its open state to the screen", () => {
    const src = readSource("src", "components", "launch", "LaunchConfirm.tsx");
    expect(bad(src)).toBe(0);
    expect(src, "a followed link no longer closes the dialog").toMatch(LEAVE);
    const press = readSource("src", "components", "next", "NowPress.tsx");
    expect(press).toMatch(/const confirming = openOn === path;/);
    // ...in the one piece of code that mounts the box, which the Now press, the offer and Home's Dock all call.
    expect(press.match(/createPortal\(/g)).toHaveLength(1);
    expect(press.match(/usePublishPress\(publish, previewMode\)/g)).toHaveLength(2);
    expect(readSource("src", "components", "home", "HomeDock.tsx")).toContain("usePublishPress(");
  });
  it("CONTROL: a link that leaves the dialog open is counted", () => {
    expect(bad("<Link href={keep(w.href)}>x</Link>")).toBe(1);
  });
});

/** K4's other half: the layout's three menu questions are `navFlagsOf`, never asked inline again. */
describe("the layout asks the menu's three questions through navFlagsOf", () => {
  const INLINE = /KNOCKOUT_STAGE_TYPES|WEEKLY_ROUND_TYPES|"Team Session"|\bknockoutRounds\b|\bcupRounds\b|\bplayingRounds\b/;
  it("asks navFlagsOf(stageTypes) and holds none of the inline questions", () => {
    const layout = readSource("src", "app", "(app)", "layout.tsx");
    expect(layout).toMatch(/navFlagsOf\(stageTypes\)/);
    expect(layout.match(INLINE), "the layout asks a menu question inline again").toBeNull();
  });
  it("CONTROL: the old inline layout is caught", () => {
    const old = `const knockoutRounds = await prisma.stage.count({ where: { eventId, type: { in: [...KNOCKOUT_STAGE_TYPES] } } });`;
    expect(old.match(INLINE)).not.toBeNull();
  });
});

describe("Launch is offered while it is not the job (the tees or the tee sheet come first)", () => {
  /** The same event with its tees not chosen: the job is Tournament details, and the machine still allows (or refuses) Launch. */
  function tees(refuse: boolean, here: string, home: boolean) {
    const f = medal();
    const { status, publish } = setup(f, refuse);
    const next = eventNext({ status, facts: nextFactsOf(f, { teesChosen: false }), today: TODAY, day })!;
    const press = { mayPress: true, archived: null, homeShown: home, publish, previewMode: null, shut: [] };
    return { next, html: renderToStaticMarkup(<LifecycleStepper track={trackFrom(next, status)} here={here} press={press} />) };
  }
  it("on the new Home the frame offers none: the Dock holds Publish beside the job, ready or refused (`domain/__tests__/home-dock.test.ts`)", () => {
    for (const refuse of [false, true]) {
      const { next, html } = tees(refuse, "/dashboard", true);
      expect(next.job.door.kind, "the job should be a room, not the press").toBe("go");
      expect(launchControls(html), html).toBe(0);
      expect(html).not.toContain('data-act="publish"');
      expect(html, "a dead button on the new Home").not.toMatch(/<button[^>]*aria-disabled="true"/);
    }
  });
  for (const here of ["/stages"]) {
    it(`ready: the press is a button on ${here}, beside the job`, () => {
      const { next, html } = tees(false, here, true);
      expect(next.job.door.kind, "the job should be a room, not the press").toBe("go");
      expect(launchControls(html), html).toBe(1);
      expect(html).toContain('data-act="publish"');
    });
    it(`refused: the button is drawn refused on ${here}, with the machine's reason and its way out`, () => {
      const { html } = tees(true, here, true);
      expect(html).toMatch(/<button[^>]*aria-disabled="true"[^>]*>[\s\S]*?Publish to players/);
      expect(html).toContain("Nobody is entered yet.");
      expect(html).toContain("Open Players");
    });
  }
  it("the dashboard with Home off leaves the one Launch to the status card", () => {
    expect(launchControls(tees(false, "/dashboard", false).html)).toBe(0);
  });
  it("an assistant (no dialog handed over) is offered none", () => {
    const f = medal();
    const { status } = setup(f, false);
    const next = eventNext({ status, facts: nextFactsOf(f, { teesChosen: false }), today: TODAY, day })!;
    const html = renderToStaticMarkup(<LifecycleStepper track={trackFrom(next, status)} here="/stages" press={{ mayPress: true, archived: null, homeShown: true, publish: null, previewMode: null, shut: [] }} />);
    expect(launchControls(html)).toBe(0);
  });
});

describe("a refused Launch SHOWS its reason at 320px, wrapped under the button (the house rule: said where the press was)", () => {
  const SHEET = readSource("src", "components", "lifecycle-stepper.css");
  const rule = (selector: string) => SHEET.slice(SHEET.indexOf(selector), SHEET.indexOf("}", SHEET.indexOf(selector)));
  it("the sentence is in the markup, in the element the button names, with its way out", () => {
    const f = medal();
    const { status, publish } = setup(f, true);
    const next = eventNext({ status, facts: nextFactsOf(f, { teesChosen: false }), today: TODAY, day })!;
    const html = renderToStaticMarkup(<LifecycleStepper track={trackFrom(next, status)} here="/stages" press={{ mayPress: true, archived: null, homeShown: true, publish, previewMode: null, shut: [] }} />);
    const id = html.match(/aria-describedby="(launch-offer-why-[a-z]+)"/)?.[1];
    expect(id, html).toBeTruthy();
    expect(html).toMatch(new RegExp(`id="${id}"[^>]*>[\\s\\S]*Nobody is entered yet\\.[\\s\\S]*Open Players`));
  });
  it("no width hides the sentence, and the strip may grow to hold it (no 48px cap, no nowrap, no clip) on a 320px phone", () => {
    expect(SHEET, "the sentence was hidden on a phone").not.toMatch(/\.ls-reason-text\s*\{[^}]*(clip|display:\s*none|width:\s*1px)/);
    expect(SHEET).not.toMatch(/\.ls-folded \.ls-reason\s*\{[^}]*(nowrap|ellipsis)/);
    expect(rule(".ls.ls-folded:has(.ls-offer-refused)")).toMatch(/max-height:\s*none/);
    expect(rule(".ls.ls-folded:has(.ls-offer-refused)")).toMatch(/flex-wrap:\s*wrap/);
    expect(rule(".ls-reason {")).toMatch(/flex:\s*1 1 100%/);
    expect(rule(".ls-reason {")).toMatch(/overflow-wrap:\s*anywhere/);
    expect(rule(".ls .ls-offer-refused[data-now-press]")).toMatch(/flex:\s*1 1 100%/);
  });
  it("CONTROL: the check sees a sheet that hides the sentence", () => {
    const hidden = SHEET + "\n@media (max-width: 600px) { .ls-folded .ls-reason-text { display: none; } }";
    expect(/\.ls-reason-text\s*\{[^}]*display:\s*none/.test(hidden)).toBe(true);
  });
});
