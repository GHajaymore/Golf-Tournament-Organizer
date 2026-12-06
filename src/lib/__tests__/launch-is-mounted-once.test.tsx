import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { readSource } from "./source";
import type { ScreenKey } from "@/lib/domain/console-merges";

vi.mock("@/app/actions/tournament", () => ({
  setEventStatus: async () => ({ ok: true }),
  launchTournament: async () => ({ ok: true }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

const { LifecycleBar } = await import("@/components/LifecycleBar");
const { LifecycleStepper } = await import("@/components/LifecycleStepper");
const { ShellLaunch } = await import("@/components/launch/ShellLaunch");
const { lifecycleTrack } = await import("@/lib/domain/lifecycle-track");
const { tournamentJob } = await import("@/lib/domain/needs-you-now");
const { shortDate } = await import("@/lib/domain/round-dates");
const { launchDialogOf, lockFactsOf, statusCardOf, tournamentStatus } = await import("@/lib/domain/tournament-status");
const { launchListsOf } = await import("@/lib/domain/launch-lists");
const { launchInShell, launchBelongsToShell } = await import("@/lib/domain/launch-in-shell");
const { facts, round } = await import("@/lib/domain/__tests__/tournament-facts-fixtures");
import type { TournamentJobFacts } from "@/lib/domain/needs-you-now";
import type { TournamentFacts } from "@/lib/domain/tournament-status";

/**
 * LAUNCH IS PRESSED FROM ONE PLACE PER PAGE (R10b). While Home is shown the shell draws it on every set-up screen and the
 * dashboard's status card and the stepper draw none; while it is not shown the card draws it (on the dashboard) and the stepper
 * keeps its quiet link, as today. Across `home` on and off and every set-up screen, a page holds exactly one control that says
 * "Launch tournament", ready or refused. The count is the instrument, and CONTROL below plants a second to prove it counts.
 *
 * Every name is invented.
 */

const TODAY = "2026-11-20";
const day = (iso: string) => shortDate(iso, "en-GB");
const summary = { name: "zz-r10b Medal", dates: "Nov 28", course: "zz Links", format: "Stroke Play", overall: "Stroke play", players: 24, flights: 0, rounds: 2 };

const medal = (o: Partial<TournamentFacts> = {}) =>
  facts({ startOn: "2026-11-28", endOn: "2026-11-29", confirmed: 24, groups: 0, rounds: [round({ id: "r1", position: 0 }), round({ id: "r2", position: 1 })], ...o });
/** Nobody entered: Launch is refused, with its way out. */
const nobody = () => medal({ confirmed: 0 });

function pageOf(f: TournamentFacts, here: string, home: boolean, extraShell = false): string {
  const status = tournamentStatus(f);
  const t: TournamentJobFacts = { eventId: "e1", name: summary.name, awaitingApproval: 0, entriesClose: "", nextSheet: null, board: null, status, startOn: f.startOn, endOn: f.endOn };
  const job = tournamentJob(t, TODAY, day);
  const track = lifecycleTrack(status, job);
  const shown: ReadonlySet<ScreenKey> = new Set<ScreenKey>(home ? ["home"] : []);
  const inShell = launchInShell({ shown, viewRole: "admin", step: status.step, nextAction: status.nextAction, archived: false });
  const check = launchDialogOf(status, false);
  const shell = (
    <ShellLaunch
      action={status.nextAction!}
      summary={summary}
      launchOpen={check}
      lists={launchListsOf(check, lockFactsOf(f), { leaderboardVisibility: "participants", teeSheetPublished: false, teeSheetAsked: true })}
    />
  );
  return renderToStaticMarkup(
    <div>
      <LifecycleStepper track={track} here={here} launchInShell={inShell} />
      {inShell && shell}
      {extraShell && shell}
      {here === "/dashboard" && (
        <LifecycleBar launchHere={!home} status={statusCardOf(f, status)} job={job} isAdmin summary={summary} shown={shown} />
      )}
    </div>,
  );
}

/** Every button or link whose own words say "Launch tournament": the controls a person could press to launch. */
function launchControls(html: string): number {
  return (html.match(/<(button|a)\b[^>]*>(?:(?!<\/\1>)[\s\S])*?Launch tournament(?:(?!<\/\1>)[\s\S])*?<\/\1>/g) ?? []).length;
}

/** The set-up screens the track names, and the dashboard. */
const SCREENS = ["/dashboard", "/event", "/stages", "/registration", "/grouping", "/prizes", "/foursomes"];

describe("exactly one Launch control per page", () => {
  for (const [name, f] of [["ready to launch", medal()], ["refused: nobody is entered", nobody()]] as const) {
    for (const home of [false, true]) {
      for (const here of SCREENS) {
        it(`${name}, Home ${home ? "shown" : "not shown"}, on ${here}`, () => {
          const html = pageOf(f, here, home);
          // Home on draws it in the shell only, on every screen. Home off draws it on the dashboard's card, and elsewhere only as
          // the stepper's own link (or, open on Tournament details, its refused button) while Launch is the job: never two.
          const n = launchControls(html);
          if (home || here === "/dashboard") expect(n, html).toBe(1);
          else expect(n, html).toBeLessThanOrEqual(1);
          expect(html.includes("data-shell-launch"), "the shell draws Launch only while Home is shown").toBe(home);
        });
      }
    }
  }

  it("CONTROL: a second Launch on the page is counted as two", () => {
    const html = pageOf(medal(), "/stages", true, true);
    expect(launchControls(html)).toBe(2);
  });

  it("CONTROL: the counter reads a launch the stepper offers while Home is off", () => {
    expect(launchControls(pageOf(medal(), "/stages", false))).toBe(1);
  });

  it("the machine's refusal is drawn under the shell's button, with its way out", () => {
    const html = pageOf(nobody(), "/stages", true);
    expect(html).toMatch(/<button[^>]*aria-disabled="true"[^>]*>[\s\S]*?Launch tournament/);
    const status = tournamentStatus(nobody());
    expect(html).toContain(status.refusals.launch!);
    expect(html).toContain(status.nextAction!.wayOut!.says);
  });
});

describe("an assistant is offered no Launch anywhere while Home is shown", () => {
  it("the stepper hands Launch to the shell for every role, so its quiet link is drawn for nobody", () => {
    const f = medal();
    const status = tournamentStatus(f);
    const t: TournamentJobFacts = { eventId: "e1", name: summary.name, awaitingApproval: 0, entriesClose: "", nextSheet: null, board: null, status, startOn: f.startOn, endOn: f.endOn };
    const track = lifecycleTrack(status, tournamentJob(t, TODAY, day));
    const belongs = launchBelongsToShell({ shown: new Set<ScreenKey>(["home"]), step: status.step, nextAction: status.nextAction, archived: false });
    expect(belongs).toBe(true);
    // CONTROL: handed back to the stepper (Home off) it does draw the link, so the count below is of something.
    expect(launchControls(renderToStaticMarkup(<LifecycleStepper track={track} here="/stages" launchInShell={false} />))).toBe(1);
    expect(launchControls(renderToStaticMarkup(<LifecycleStepper track={track} here="/stages" launchInShell={belongs} />))).toBe(0);
    expect(launchInShell({ shown: new Set<ScreenKey>(["home"]), viewRole: "assistant", step: status.step, nextAction: status.nextAction, archived: false })).toBe(false);
  });
});

describe("who is offered Launch in the shell", () => {
  const status = tournamentStatus(medal());
  const ask = (over: Partial<Parameters<typeof launchInShell>[0]> = {}) =>
    launchInShell({ shown: new Set<ScreenKey>(["home"]), viewRole: "admin", step: status.step, nextAction: status.nextAction, archived: false, ...over });

  it("the Organizer, while setting up, on a tournament that is not archived", () => {
    expect(ask()).toBe(true);
  });
  it("not an assistant, not a player, not Home off, not an archive, not once launched", () => {
    expect(ask({ viewRole: "assistant" })).toBe(false);
    expect(ask({ viewRole: "player" })).toBe(false);
    expect(ask({ shown: new Set() })).toBe(false);
    expect(ask({ archived: true })).toBe(false);
    expect(ask({ step: "live" })).toBe(false);
    expect(ask({ nextAction: { kind: "complete" } })).toBe(false);
    expect(ask({ nextAction: null })).toBe(false);
  });
});

/** THE WIRING, read from source: the dashboard hands the card one boolean, the layout mounts the shell once. */
describe("the pages are wired to one answer", () => {
  const dash = readSource("src", "app", "(app)", "dashboard", "page.tsx");
  const layout = readSource("src", "app", "(app)", "layout.tsx");

  it("the dashboard passes launchHere as 'Home is not shown'", () => {
    expect(dash).toMatch(/launchHere=\{!shown\.has\("home"\)\}/);
  });

  it("the layout draws Launch through launchInShell and tells the stepper it has", () => {
    expect(layout).toMatch(/launchInShell\(\{ shown: merges,/);
    // The lazy wrapper (B180) forwards the prop to the stepper, which is where the suppression happens.
    expect(layout).toMatch(/<LifecycleStepperLazy [^>]*launchInShell=\{launchHandedToShell\}/);
    expect(readSource("src", "components", "LifecycleStepperLazy.tsx")).toMatch(/launchInShell=\{launchInShell\}/);
    expect(layout).toMatch(/launchBelongsToShell\(\{ shown: merges,/);
    expect(layout).toMatch(/\{shellLaunch && <ShellLaunch /);
  });

  /** Every `<ShellLaunch` in the source, outside tests. */
  function mounts(dir = "src", out: string[] = []): string[] {
    for (const e of readdirSync(dir)) {
      const rel = join(dir, e);
      if (e === "__tests__" || e === "node_modules") continue;
      if (statSync(rel).isDirectory()) mounts(rel, out);
      else if (/\.tsx$/.test(e) && /<ShellLaunch[\s/>]/.test(readSource(rel))) out.push(rel.replace(/\\/g, "/"));
    }
    return out;
  }
  it("ShellLaunch is mounted by the layout and by nothing else", () => {
    expect(mounts()).toEqual(["src/app/(app)/layout.tsx"]);
  });
});

/** A list link leaves the dialog behind it: the shell's layout is not remounted, so an open dialog would cover the screen the link opens. */
describe("the dialog closes when its own link is followed", () => {
  const bad = (src: string) => [...src.matchAll(/<Link [^>]*href=\{keep\(w\.href\)\}[^>]*>/g)].filter((m) => !m[0].includes("onClick={onClose}")).length;
  it("every list link calls onClose, and the shell keys its open state to the screen", () => {
    expect(bad(readSource("src", "components", "launch", "LaunchConfirm.tsx"))).toBe(0);
    expect(readSource("src", "components", "launch", "ShellLaunch.tsx")).toMatch(/const confirming = openOn === path;/);
  });
  it("CONTROL: a link without onClose is counted", () => {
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
