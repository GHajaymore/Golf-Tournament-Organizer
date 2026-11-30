import { WeekClient } from "@/components/WeekClient";
import { LeagueWeekSection } from "@/components/LeagueWeekSection";
import type { WeekView as WeekViewData } from "@/lib/services/week-view";

/**
 * THE WEEK'S BOARD (R11): one night's results, the player standings and the pot, and the club league beneath them where
 * there is one. A server component, mounted by `/week` and by the board's This week view (`/leaderboard?view=week`).
 * Lifted whole from `week/page.tsx`; the data is `weekViewFor`'s.
 *
 * Deliberately read-only. Everything here is entered somewhere it belongs — scores on Score entry, the pot on Prizes &
 * payouts — and `canManageMoney` only decides whether the pot's own link is offered.
 */
export function WeekView({ eventId, view, canManageMoney, carry }: { eventId: string; view: WeekViewData; canManageMoney: boolean; carry?: string }) {
  return (
    <>
      <WeekClient view={view} canManageMoney={canManageMoney} carry={carry} />
      {/* THE CLUB LEAGUE, WHERE THERE IS ONE. Everything above is the
          PLAYER's week — their result, the player standings, the pot. An
          interclub league is a different competition running on the same
          night, and until now a member could not see it anywhere: it lived
          only on Teams, which is staff-only. Read-only here by design. */}
      <LeagueWeekSection eventId={eventId} stageId={view.stageId} />
    </>
  );
}
