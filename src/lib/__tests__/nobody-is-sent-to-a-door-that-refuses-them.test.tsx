import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { navForRole } from "../nav";
import { lifecycleNav } from "../nav-lifecycle";
import { shellNav } from "../nav-shell";
import { phoneNav } from "../nav-phone";
import { SCREEN_KEYS } from "../domain/console-merges";
import { shutTo } from "../domain/shut-doors";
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

/**
 * AN ASSISTANT RUNS THE DAY AND MAY NOT OPEN EVENT DETAILS (`SCREEN_ACCESS.event`). The one next job and the track are the event's, the
 * same for everybody who runs it, so what is drawn from them asks `shutTo`: the job is still said, and nobody is sent to a screen that
 * turns them back to Home. The places: the Now's press, the way out of a refused job, Home's track, the one-line strip, and the phone's foot.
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
  const nav = phoneNav(shellNav(lifecycleNav(flat, t, { merges: new Set(SCREEN_KEYS), role }), t, flat), t);
  return renderToStaticMarkup(<PhoneFoot nav={nav} track={t} press={press(t, role)} who={{ name: "Wren Halloway", role, viewRole: role, organizer: "organizer" }} here="/stages" />);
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
