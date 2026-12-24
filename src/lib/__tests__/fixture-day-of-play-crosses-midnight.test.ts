import { describe, it, expect } from "vitest";
import { clubToday } from "@/lib/domain/club-clock";
import { playDayOf, type PlayDayRound } from "@/lib/domain/play-day";
import { dayOfPlayLines } from "../../../e2e/day-of-play";

/**
 * A spec that says a round is being played today at 23:59 on the club's clock must still find a day of play a minute later
 * (`play-suspended.spec.ts`, 24 Dec 2026: no Suspend play on the tee sheet at 00:00:07). Every moment is told, never read from the machine.
 *
 * The rounds are the shared fixture's shape: Round 1 a week ago with scores in and nobody has closed it, Round 2 three days on.
 */
const ZONES = [
  { zone: "UTC", start: "2026-12-23T23:59:22Z", weekAgo: "2026-12-16", next: "2026-12-26" },
  { zone: "Pacific/Auckland", start: "2026-12-23T10:59:22Z", weekAgo: "2026-12-16", next: "2026-12-26" }, // 23:59:22 NZDT (UTC+13)
  { zone: "America/New_York", start: "2026-12-24T04:59:22Z", weekAgo: "2026-12-16", next: "2026-12-26" }, // 23:59:22 EST (UTC-5)
  // The nights the clocks change in New York: a day of 23 hours, and one of 25.
  { zone: "America/New_York", start: "2026-03-08T04:59:22Z", weekAgo: "2026-02-28", next: "2026-03-21" },
  { zone: "America/New_York", start: "2026-11-01T03:59:22Z", weekAgo: "2026-10-24", next: "2026-11-14" },
];

describe("a day of play said at the club's midnight lasts the spec", () => {
  for (const { zone, start, weekAgo, next } of ZONES) {
    /** What the event is called at `at`, with these lines in its record, read as `lastScoredAt` and `tournamentFacts` read them. */
    const phaseAt = (at: Date, lines: readonly { detail: string; createdAt: Date }[]) => {
      const round = (id: string, label: string, playedOn: string, hasResult: boolean): PlayDayRound => {
        const last = lines.filter((l) => l.detail === id).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
        return { id, label, closed: false, hasResult, playedOn, scoredOn: last ? clubToday(zone, last.createdAt) : "", playBy: "", knockout: false, matches: 0, matchesOver: 0 };
      };
      return playDayOf({
        rounds: [round("r1", "Round 1", weekAgo, true), round("r2", "Round 2", next, false)],
        startOn: weekAgo,
        endOn: "",
        league: false,
        suspended: false,
        today: clubToday(zone, at),
      }).phase;
    };

    it(`${zone}, ${start}: Live before midnight and after it`, () => {
      const now = new Date(start);
      const after = new Date(now.getTime() + 45_000);
      expect(clubToday(zone, after), "CONTROL: the club's day did not turn, so this proves nothing").not.toBe(clubToday(zone, now));
      expect(phaseAt(now, []), "CONTROL: the rounds are a day of play by themselves").toBe("between-rounds");

      const lines = dayOfPlayLines(zone, ["r1", "r2"], now);
      // The defect: the first line alone is yesterday's once midnight has gone by.
      expect(phaseAt(now, lines.slice(0, 1))).toBe("live");
      expect(phaseAt(after, lines.slice(0, 1))).toBe("between-rounds");
      // The cure: both, on either side of it, and at the end of a walk of three hours.
      expect(phaseAt(now, lines)).toBe("live");
      expect(phaseAt(after, lines)).toBe("live");
      expect(phaseAt(new Date(now.getTime() + 3 * 60 * 60 * 1000), lines)).toBe("live");
    });

    it(`${zone}, ${start}: the second line, written nine hours before, says nothing until the club's own midnight`, () => {
      const late = new Date(start);
      const written = new Date(late.getTime() - 9 * 60 * 60 * 1000);
      expect(clubToday(zone, written), "CONTROL: written on another day of the club's").toBe(clubToday(zone, late));
      const second = dayOfPlayLines(zone, ["r1", "r2"], written).slice(1);
      expect(phaseAt(late, second)).toBe("between-rounds");
      expect(phaseAt(new Date(late.getTime() + 45_000), second)).toBe("live");
    });
  }
});
