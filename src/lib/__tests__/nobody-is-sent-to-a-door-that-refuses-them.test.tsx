import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { navForRole } from "../nav";
import { lifecycleNav } from "../nav-lifecycle";
import { shellNav } from "../nav-shell";
import { phoneNav } from "../nav-phone";
import { SCREEN_KEYS } from "../domain/console-merges";
import { doorsShutTo, shutTo } from "../domain/shut-doors";
import { orgSetupState } from "../domain/org-setup";
import { tournamentStatus } from "../domain/tournament-status";
import { statusChecklist } from "../services/checklist";
import type { LifecycleTrack } from "../domain/lifecycle-track";
import type { TournamentFacts } from "../domain/tournament-status";
import { canAccessScreen, type Role } from "../roles";
import { trackOfFacts } from "../domain/__tests__/track-fixtures";
import { FAMILIES, FAMILY_FIXTURES, completed, launched, playedOut } from "../domain/__tests__/tournament-facts-fixtures";
import { readSource } from "./source";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/stages", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/app/actions/auth", () => ({ signOutAction: async () => undefined, setPreviewAction: async () => undefined }));
vi.mock("@/lib/push-client", () => ({ releaseThisDevicesPush: async () => null }));

const { LifecycleStepper } = await import("@/components/LifecycleStepper");
const { RailNow } = await import("@/components/shell/RailNow");
const { PhoneFoot } = await import("@/components/shell/PhoneFoot");
const { SetupChecklist } = await import("@/components/SetupChecklist");
const { OrgSetupChecklist } = await import("@/components/OrgSetupChecklist");

/**
 * AN ASSISTANT RUNS THE DAY AND MAY NOT OPEN EVENT DETAILS (`SCREEN_ACCESS.event`). The one next job and the track are the event's, the
 * same for everybody who runs it, so what is drawn from them asks `shutTo`: the job is still said, and nobody is sent to a screen that
 * turns them back to Home. The places: the Now's press, the way out of a refused job, Home's track, the one-line strip, the phone's foot, and
 * Home's two set-up lists, whose rows are screens of their own: the event's (`statusChecklist`) and the club's (`orgSetupState`).
 *
 * Pure, no database, invented names.
 */
const medal = (): TournamentFacts => ({ ...FAMILY_FIXTURES.stroke(), startOn: "2026-11-28", endOn: "2026-11-29" });
const track = trackOfFacts(medal(), { teesChosen: false })!;
const held: LifecycleTrack = {
  ...track,
  job: { ...track.job, enabled: false, refusal: "zz no tees.", wayOut: { says: "Choose tees on Event details", href: "/event#default-tee" } },
};
/** The day of play: the job is Score entry, which both may open. */
const day = trackOfFacts(launched(medal()), {}, "2026-11-28")!;

const press = (t: LifecycleTrack, role: Role) => ({ mayPress: true, archived: null, homeShown: true, publish: null, previewMode: null, shut: shutTo(t, role) });
const rail = (t: LifecycleTrack, role: Role) => renderToStaticMarkup(<RailNow track={t} here="/stages" press={press(t, role)} />);
const stepper = (t: LifecycleTrack, role: Role, here: string) => renderToStaticMarkup(<LifecycleStepper track={t} here={here} press={press(t, role)} />);
const foot = (t: LifecycleTrack, role: Role) => {
  const flat = navForRole(role);
  const nav = phoneNav(shellNav(lifecycleNav(flat, t, { merges: new Set(SCREEN_KEYS), role }), t, flat, role === "admin"), t);
  return renderToStaticMarkup(<PhoneFoot nav={nav} track={t} press={press(t, role)} who={{ name: "Wren Halloway", role, viewRole: role, organizer: "organizer" }} docked={[]} here="/registration" />);
};
const TO_EVENT = /href="\/event[#"?]/;

const PLACES: ReadonlyArray<[string, (role: Role) => string]> = [
  ["the rail's press", (r) => rail(track, r)],
  ["the rail's way out of a refused job", (r) => rail(held, r)],
  ["the strip's press", (r) => stepper(track, r, "/stages")],
  ["the strip's way out of a refused job", (r) => stepper(held, r, "/stages")],
  ["Home's track, and Every step", (r) => stepper(track, r, "/dashboard")],
  ["the phone's Now line", (r) => foot(track, r)],
  ["the phone's way out of a refused job", (r) => foot(held, r)],
];

describe("nobody is sent to a door that refuses them", () => {
  it("the Organizer is sent to Event details, and an assistant is not, in every place it is offered", () => {
    expect(track.job.door, "CONTROL: the job is in Event details").toEqual({ kind: "go", href: "/event" });
    for (const [place, draw] of PLACES) {
      expect(draw("admin"), `CONTROL: ${place}, the Organizer's door`).toMatch(TO_EVENT);
      expect(draw("assistant"), place).not.toMatch(TO_EVENT);
    }
  });

  it("an assistant is still told what is next, and why a job is refused", () => {
    expect(rail(track, "assistant")).toContain('class="sh-now"');
    expect(track.job.text.length, "CONTROL: the job has a line").toBeGreaterThan(0);
    expect(rail(track, "assistant")).toContain("sh-now-");
    expect(rail(held, "assistant")).toContain("zz no tees.");
    expect(stepper(held, "assistant", "/stages")).toContain("zz no tees.");
    // Home's track still names the stop, as words.
    expect(stepper(track, "assistant", "/dashboard")).toContain("Event details");
  });

  it("an assistant keeps every door that is theirs: the day's press, and the other stops of the track", () => {
    expect(day.job.door, "CONTROL: the day's job is Score entry").toEqual({ kind: "go", href: "/entry" });
    expect(rail(day, "assistant")).toMatch(/href="\/entry"/);
    expect(stepper(day, "assistant", "/stages")).toMatch(/href="\/entry"/);
    expect(stepper(track, "assistant", "/dashboard")).toMatch(/href="\/registration/);
    expect(shutTo(track, "assistant")).toEqual(["/event"]);
  });

  it("an Organizer is refused nowhere, and an assistant only where the screen's own rule refuses them, in every family at every stage", () => {
    const stages: Array<(f: TournamentFacts) => TournamentFacts> = [(f) => f, launched, playedOut, completed];
    for (const family of FAMILIES.filter((f) => f !== "casual")) {
      for (const at of stages) {
        const t = trackOfFacts(at(FAMILY_FIXTURES[family]()))!;
        expect(shutTo(t, "admin"), family).toEqual([]);
        for (const p of shutTo(t, "assistant")) expect(canAccessScreen("assistant", p.slice(1)), `${family}: ${p}`).toBe(false);
      }
    }
  });

  it("the layout works it out for the person looking, once, and hands it to whatever draws the Now", () => {
    expect(readSource("src/app/(app)/layout.tsx")).toMatch(/shut: track \? shutTo\(track, session\.viewRole\) : \[\],/);
  });
});

describe("Home's set-up lists, as each person reads them", () => {
  /** Nothing is done in any of them. Between them these three have every row there can be (Flights, Team cup, Teams & pairs). */
  const EVENTS = {
    medal: FAMILY_FIXTURES.stroke,
    cup: FAMILY_FIXTURES.teamCup,
    pairs: (): TournamentFacts => ({ ...FAMILY_FIXTURES.stroke(), teams: { needed: true, sides: 0, unsided: 12 } }),
  };
  type Kind = keyof typeof EVENTS;
  const KINDS: readonly Kind[] = ["medal", "cup", "pairs"];
  const rowsOf = (kind: Kind) =>
    statusChecklist(tournamentStatus({ ...EVENTS[kind](), dated: false, moneyAnswered: false }).setup.steps, {
      confirmed: [],
      waitlist: [],
      stages: [],
      groups: [],
      matches: [],
      accounts: [{}],
      branding: { hasLogo: false, hasColours: false },
      orgKind: "club",
    });
  const club = orgSetupState({ kind: "club", named: false, hasCourse: false, memberCount: 0, eventCount: 1, moneyAnswered: false });
  const eventList = (role: Role, kind: Kind = "medal") => {
    const items = rowsOf(kind);
    return renderToStaticMarkup(<SetupChecklist items={items} shut={doorsShutTo(items.map((i) => i.href), role)} />);
  };
  const clubList = (role: Role) => renderToStaticMarkup(<OrgSetupChecklist state={club} shut={doorsShutTo(club.steps.map((s) => s.href), role)} currentPath="/dashboard" />);
  const links = (html: string) => [...html.matchAll(/<a[^>]*href="([^"]+)"/g)].map((m) => m[1]);

  it("the event's: an Organizer is sent to every row, and an assistant to every one but Event details, Staff & helpers and the club's badge", () => {
    expect(links(eventList("admin"))).toEqual(expect.arrayContaining(["/event", "/registration", "/stages", "/access", "/organization"]));
    const theirs = links(eventList("assistant"));
    expect(theirs, "Event details refuses an assistant").not.toContain("/event");
    expect(theirs, "Staff & helpers refuses an assistant").not.toContain("/access");
    expect(theirs, "Club settings refuses an assistant").not.toContain("/organization");
    expect(theirs).toEqual(links(eventList("admin")).filter((h) => !["/event", "/access", "/organization"].includes(h)));
    expect(theirs, "CONTROL: the rest are still doors").toEqual(expect.arrayContaining(["/registration", "/stages"]));
  });

  it("the event's: an assistant still reads every row, and only a door has an arrow", () => {
    const html = eventList("assistant");
    for (const row of rowsOf("medal")) expect(html, row.href).toContain(renderToStaticMarkup(<>{row.label}</>));
    expect(html).toContain("Put your club");
    const details = rowsOf("medal").filter((r) => r.href === "/event");
    const pictures = (shut: string[]) => renderToStaticMarkup(<SetupChecklist items={details} shut={shut} />).split("<svg").length - 1;
    expect(pictures([]), "CONTROL: its mark, and the arrow").toBe(2);
    expect(pictures(["/event"]), "its mark alone").toBe(1);
  });

  it("every row of either list, for every kind of event: a link exactly where the screen's own rule lets them in", () => {
    const read = new Set<string>();
    for (const kind of KINDS) {
      for (const role of ["admin", "assistant"] as const) {
        const drawn = links(eventList(role, kind));
        for (const { href } of rowsOf(kind)) {
          read.add(href);
          expect(drawn.includes(href), `${kind}: ${role} at ${href}`).toBe(canAccessScreen(role, href.slice(1)));
        }
      }
    }
    expect([...read], "CONTROL: the optional rows were read too").toEqual(expect.arrayContaining(["/event", "/registration", "/stages", "/cup", "/teams", "/grouping", "/prizes", "/access", "/organization"]));
  });

  it("the club's: an Organizer is sent to its settings and the course, an assistant only to Members, and both read every step", () => {
    expect(links(clubList("admin"))).toEqual(expect.arrayContaining(["/organization", "/organization#money", "/event", "/roster"]));
    const theirs = links(clubList("assistant"));
    expect(theirs.filter((h) => /^\/(organization|event)/.test(h))).toEqual([]);
    expect(theirs).toContain("/roster");
    for (const step of club.steps) expect(clubList("assistant"), step.key).toContain(renderToStaticMarkup(<>{step.title}</>));
    expect(clubList("admin")).toContain("nothing here is locked");
    expect(clubList("assistant"), "it says nothing is locked over rows that are").not.toContain("nothing here is locked");
  });

  it("Home asks it once, of both lists' rows, for the role she is viewing as", () => {
    const home = readSource("src/app/(app)/dashboard/page.tsx");
    expect(home).toMatch(/const shut = doorsShutTo\(\[\.\.\.checklist, \.\.\.\(orgSetup\?\.steps \?\? \[\]\)\]\.map\(\(row\) => row\.href\), session\.viewRole\);/);
    expect(home).toContain("<SetupChecklist items={checklist} shut={shut} />");
    expect(home).toContain("<OrgSetupChecklist state={orgSetup} shut={shut} ");
  });
});
