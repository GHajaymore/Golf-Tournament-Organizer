import { describe, it, expect, vi } from "vitest";
import { clubToday } from "@/lib/domain/club-clock";
import { onScoreEntry } from "./check-cards-fixture";
import { pressable } from "./pressable";
import { readSource } from "./source";

/**
 * SCORE ENTRY'S SCORING WINDOW IS TOLD THE CLUB'S DAY, IN THE HOURS WHEN THE CLUB'S DAY IS NOT THE SERVER'S (gate 1 of R12, F2).
 *
 * The browser spec (`closing-a-round-where-the-cards-are.spec.ts`) puts a club in Pacific/Auckland and a play-by date of
 * yesterday at the club, but Auckland and a UTC server disagree about "today" only for about thirteen hours of the day, so a
 * round that runs at the wrong hour passes it even if the server's day were used. THIS cell chooses the instant: 15:00 UTC on
 * 4 December 2026 is already 5 December at Kiritimati (UTC+14, no daylight saving) and still 4 December at UTC.
 *
 * The expectation is worked from the calendar, not from the code: 15:00 + 14 hours is 05:00 the next day, so the club's day is
 * 2026-12-05. A play-by date of 2026-12-04 is therefore "passed" at the club ("Closed"), and at the server's day it is still the
 * last day and open: that is the CONTROL, drawn from the same component with the other day.
 */

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
  redirect: vi.fn(),
  notFound: vi.fn(),
}));
function actionModule() {
  return new Proxy({}, { get: (_t, key) => (typeof key === "string" && key !== "then" ? async () => ({ ok: true }) : undefined) }) as Record<string, unknown>;
}
vi.mock("@/app/actions/tournament", actionModule);
vi.mock("@/app/actions/courses", actionModule);
vi.mock("@/app/actions/attendance", actionModule);
vi.mock("@/app/actions/cup", actionModule);

const INSTANT = new Date("2026-12-04T15:00:00Z");
const CLUB_ZONE = "Pacific/Kiritimati";
const PLAY_BY = "2026-12-04";

/** The window is a line of the card: its state is read once the line is opened. */
const draw = async (today: string) => {
  const drawn = await pressable(onScoreEntry({}, { scoringWindow: { deadline: PLAY_BY, today } }));
  try {
    drawn.press(drawn.button("Change Scoring window"));
    return drawn.text();
  } finally {
    drawn.close();
  }
};

describe("the scoring window on Score entry, at an hour the club and the server are on different days", () => {
  it("the instant really is two days (the cell is not vacuous)", () => {
    expect(clubToday(CLUB_ZONE, INSTANT)).toBe("2026-12-05");
    expect(clubToday("UTC", INSTANT)).toBe("2026-12-04");
  });

  it("reads Closed when told the club's day, which is ahead of the instant's UTC day", async () => {
    const html = await draw(clubToday(CLUB_ZONE, INSTANT));
    expect(html).toContain("Closed — the deadline has passed");
    expect(html).not.toContain("Open — scores can be entered");
  });

  it("reads Open when told the UTC day, the control: the same play-by date, the server's day", async () => {
    const html = await draw(clubToday("UTC", INSTANT));
    expect(html).toContain("Open — scores can be entered");
    expect(html).not.toContain("Closed — the deadline has passed");
  });

  it("is told the day by the page from the state's `today`, which the loader asks of the club", () => {
    const page = readSource("src/app/(app)/entry/page.tsx");
    expect(page).toMatch(/const scoringWindow = \{[^}]*\btoday: state\.today\b/);
    expect(readSource("src/lib/services/tournament.ts")).toMatch(/today: clubToday\(timeZone\)/);
  });
});
