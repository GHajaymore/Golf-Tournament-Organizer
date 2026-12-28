import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/app/actions/first-place", () => ({ settleFirstPlace: vi.fn() }));
vi.mock("@/app/actions/tournament", () => ({
  setEventStatus: async () => ({ ok: true }),
  publishToPlayers: async () => ({ ok: true }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

const { LifecycleBar } = await import("@/components/LifecycleBar");
const { LifecycleStepper } = await import("@/components/LifecycleStepper");
const { trackFrom } = await import("@/lib/domain/lifecycle-track");
const { eventNext } = await import("@/lib/domain/event-next");
const { viewOf } = await import("@/lib/domain/next-press");
const { tournamentJob } = await import("@/lib/domain/needs-you-now");
const { shortDate } = await import("@/lib/domain/round-dates");
const { launchDialogOf, lockFactsOf, statusCardOf, tournamentStatus } = await import("@/lib/domain/tournament-status");
const { launchListsOf } = await import("@/lib/domain/launch-lists");
const { facts, round } = await import("@/lib/domain/__tests__/tournament-facts-fixtures");
const { nextFactsOf } = await import("@/lib/domain/__tests__/track-fixtures");
import type { ScreenKey } from "@/lib/domain/console-merges";
import type { TournamentJobFacts } from "@/lib/domain/needs-you-now";

/**
 * A DRAFT WITH AN ENTRY WAITING HAS ONE PRIMARY PRESS (Golf Product Lead ruling, 6 Dec 2026): on the event home of a draft with an entry
 * awaiting approval the card's one primary button is "Approve entries" (a link to /registration), and Launch is the one secondary
 * offer (the stepper's `LaunchOffer`). `launch-is-mounted-once.test.tsx` still holds one Launch per page.
 */
const TODAY = "2026-11-20";
const day = (iso: string) => shortDate(iso, "en-GB");
const summary = { eventId: "e1", name: "zz-ruling Medal", dates: "Nov 28", course: "zz Links", format: "Stroke Play", overall: "Stroke play", players: 24, flights: 0, rounds: 2 };

function homeOf(awaiting: number, homeShown = true): string {
  const f = facts({ startOn: "2026-11-28", endOn: "2026-11-29", confirmed: 24, groups: 0, rounds: [round({ id: "r1", position: 0 }), round({ id: "r2", position: 1 })] });
  const status = tournamentStatus(f);
  const next = eventNext({ status, facts: nextFactsOf(f, { teesChosen: true, awaitingApproval: awaiting }), today: TODAY, day })!;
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
  const press = { mayPress: true, archived: null, homeShown, publish, previewMode: null, shut: [] };
  const t: TournamentJobFacts = { eventId: "e1", name: summary.name, awaitingApproval: awaiting, entriesClose: "", nextSheet: null, board: null, status, startOn: f.startOn, endOn: f.endOn };
  const shown: ReadonlySet<ScreenKey> = new Set<ScreenKey>(homeShown ? ["home"] : []);
  return renderToStaticMarkup(
    <div>
      <LifecycleStepper track={trackFrom(next, status)} here="/dashboard" press={press} />
      <LifecycleBar launchHere={!homeShown} status={statusCardOf(f, status)} job={tournamentJob(t, TODAY, day)} next={viewOf(next)} isAdmin summary={summary} shown={shown} />
    </div>,
  );
}
const controls = (html: string, words: string) => (html.match(new RegExp(String.raw`<(button|a)\b[^>]*>(?:(?!</\1>)[\s\S])*?${words}(?:(?!</\1>)[\s\S])*?</\1>`, "g")) ?? []);

describe("a draft with an entry waiting", () => {
  it("draws 'Approve entries' as the one primary button, and one Launch tournament beside it that is not primary", () => {
    const html = homeOf(1);
    const approve = controls(html, "Approve entries");
    expect(approve, html).toHaveLength(1);
    expect(approve[0]).toContain("btn-primary");
    expect(approve[0]).toContain('href="/registration');
    const launch = controls(html, "Publish to players");
    expect(launch, html).toHaveLength(1);
    expect(launch[0]).not.toContain("btn-primary");
  });
  it("Home not shown: the card itself draws Launch as the secondary button beside 'Approve entries', so Launch is still one press away", () => {
    const html = homeOf(1, false);
    const approve = controls(html, "Approve entries");
    expect(approve, html).toHaveLength(1);
    expect(approve[0]).toContain("btn-primary");
    const launch = controls(html, "Publish to players");
    expect(launch, html).toHaveLength(1);
    expect(launch[0]).not.toContain("btn-primary");
  });
  it("CONTROL: with nobody waiting, Launch is the only press and is the primary", () => {
    const html = homeOf(0);
    expect(controls(html, "Approve entries")).toHaveLength(0);
    expect(controls(html, "Publish to players")).toHaveLength(1);
  });
});
