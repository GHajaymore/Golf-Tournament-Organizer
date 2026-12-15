import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readSource } from "./source";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
}));
function actionModule() {
  return new Proxy({}, { get: (_t, key) => (typeof key === "string" && key !== "then" ? async () => ({ ok: true }) : undefined) }) as Record<string, unknown>;
}
vi.mock("@/app/actions/tournament", actionModule);

const { ScopeLockBanner } = await import("@/components/ScopeLockBanner");
const { underWayHeading } = await import("@/components/scope-lock-rules");
const { LiveRefresh, WAITING_FOR_PLAY_WORDS } = await import("@/components/LiveRefresh");
const { PlayerLeaderboard, SCORES_WAIT_WORDS } = await import("@/components/PlayerLeaderboard");
const { courseDayOf } = await import("@/lib/domain/timeline-step");
const { tournamentStatus } = await import("@/lib/domain/tournament-status");
const { facts, launched, round } = await import("@/lib/domain/__tests__/tournament-facts-fixtures");

/**
 * S7 (UI/UX sign-off on #1757, 12 Dec 2026): an event published a week before play must not read as under way. Five lines said so; each
 * is held here by what it draws, with the day of play as the control. Invented names; no browser.
 */

describe("a week before play", () => {
  it("1. the rounds banner says Before play until a day of play, then Under way", () => {
    expect(underWayHeading("upcoming")).toBe("Before play");
    for (const p of ["live", "between-rounds", "play-over", undefined]) expect(underWayHeading(p)).toBe("Under way");
    const lines = ["Until a round has scores, its format, holes, allowance, tees and day can change."];
    const early = renderToStaticMarkup(<ScopeLockBanner locks={[]} isAdmin open={lines} heading={underWayHeading("upcoming")} />);
    expect(early).toContain("Before play");
    expect(early).not.toContain("Under way");
    expect(early).toContain(lines[0]);
    // CONTROL: a banner not told says what it always did.
    expect(renderToStaticMarkup(<ScopeLockBanner locks={[]} isAdmin open={lines} />)).toContain("Under way");
    expect(readSource("src/app/(app)/stages/page.tsx").match(/underWayHeading\(told\?\.status\.play\)/g)?.length).toBe(1);
  });

  it("2. Make results final says it waits for scores while nobody has one; a round with a score does not", () => {
    const nothing = facts({ status: "live", confirmed: 8, rounds: [round({ id: "r1", position: 0 })] });
    const st = tournamentStatus(launched(nothing));
    const lead = courseDayOf(st).lead;
    expect(lead?.label).toBe("Make results final");
    expect(lead?.note, "the refusal already says it, with its way out: no second line").toBeUndefined();
    expect(lead?.disabledBecause).toBeTruthy();
    const scored = tournamentStatus(launched(facts({ status: "live", confirmed: 8, rounds: [round({ id: "r1", position: 0, hasResult: true })] })));
    expect(courseDayOf(scored).lead?.note).toBeUndefined();
  });

  it("3. the board says when scores appear, not Ranked by, while nobody has started", () => {
    const row = {
      id: "p1", rank: 0, ranked: false, started: false, holesOwed: 18, name: "C. Reid", flight: "—", advancing: false, record: "", diff: "", pts: "",
      played: 0, wins: 0, ties: 0, losses: 0, gross: 0, net: 0, toPar: 0, points: 0, thru: 0,
    };
    const draw = (beforePlay: boolean) => renderToStaticMarkup(<PlayerLeaderboard isStroke rows={[row]} holes={18} unit="gross strokes" beforePlay={beforePlay} />);
    expect(draw(true)).toContain(SCORES_WAIT_WORDS);
    expect(draw(true)).not.toContain("Ranked by");
    // CONTROL: on a day of play the line is as it was.
    expect(draw(false)).toContain("Ranked by gross strokes");
    expect(draw(false)).not.toContain(SCORES_WAIT_WORDS);
  });

  it("4. the strip drops the tail of a quiet line on a phone and keeps it in the text", () => {
    const stepper = readSource("src/components/LifecycleStepper.tsx");
    expect(stepper).toMatch(/className="ls-tail"/);
    expect(stepper).toMatch(/job\.quiet && !refused && context\.includes\(" · "\)/);
    expect(readSource("src/components/lifecycle-stepper.css")).toMatch(/\.ls-folded \.ls-tail \{\s*display: none;/);
  });

  it("5. the board's footer says it is waiting, with a grey dot, before the first day", () => {
    const html = renderToStaticMarkup(<LiveRefresh renderedAt={new Date().toISOString()} playDay={false} waiting />);
    expect(html).toContain(WAITING_FOR_PLAY_WORDS);
    expect(html).not.toContain("Updated");
    expect(html).toContain("var(--color-neutral-400)");
    // CONTROL: not waiting, no such words.
    expect(renderToStaticMarkup(<LiveRefresh renderedAt={new Date().toISOString()} playDay />)).not.toContain(WAITING_FOR_PLAY_WORDS);
    expect(readSource("src/components/PublicBoard.tsx")).toMatch(/waiting=\{word\.word === BOARD_WORDS\.upcoming\}/);
  });
});
