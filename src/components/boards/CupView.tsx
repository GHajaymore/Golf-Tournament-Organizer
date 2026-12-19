import Link from "@/components/RoomLink";
import { CupScoreboard } from "@/components/CupScoreboard";
import type { CupBoardResult } from "@/lib/services/cup";

/**
 * THE CUP'S BOARD HALF (R11): the sentences for a cup that cannot be scored yet, the score, and the report link. A server
 * component, mounted by the Team cup screen (which keeps the lineup, the teams and the lock banner) and by the board
 * (`/leaderboard`, a cup's default board, and `?view=cup`). Lifted whole from `cup/page.tsx`.
 *
 * `staff` is REQUIRED and decides only two things: the staff wording of the not-ok sentences, and the Print… link. The
 * `result` is the caller's: the Team cup screen reads the staff's drafts, the board reads the cup as announced.
 */
export function CupView({ result, staff }: { result: CupBoardResult; staff: boolean }) {
  if (!result.ok) {
    return (
      <div className="card elev-sm" style={{ maxWidth: "62ch" }}>
        {result.reason === "teams" ? (
          <p style={{ margin: 0, lineHeight: 1.6 }}>
            A cup is played between <strong>two teams</strong>, and the teams are this tournament&rsquo;s flights.
            {staff ? (
              <>
                {" "}This one has a different number of flights, so they can&rsquo;t be the two teams. Make it
                exactly two on <Link href="/grouping">Flights</Link> and name each after its team.
              </>
            ) : (
              " The organizer hasn't set the two teams up yet."
            )}
          </p>
        ) : (
          <p style={{ margin: 0, lineHeight: 1.6 }}>
            No sessions yet.
            {staff ? (
              <>
                {" "}Add a round of type <strong>Team session</strong> on{" "}
                <Link href="/stages">Rounds &amp; formats</Link> for each session — Four-Ball, Foursomes, or Match Play
                for the singles.
              </>
            ) : (
              " The organizer hasn't added any sessions yet."
            )}
          </p>
        )}
      </div>
    );
  }
  return (
    <div data-cup-view="">
      <CupScoreboard board={result.board} />
      <p style={{ margin: "12px 0 0" }}>
        {/* A cup made final with no point played has no report (`finalReport`). */}
        {!(result.board.settled && result.board.settlement.nothing) && (
          <Link href="/cup/report" className="btn" style={{ minHeight: 44, display: "inline-flex", alignItems: "center" }}>
            {result.board.verdict.kind === "open" ? "The report so far" : "Final report"}
          </Link>
        )}
        {/* The Print kit with the cup's own sheets ticked: a card per match, both nines on it,
            and the cart signs. From the session with sides, which carries the singles on its card. */}
        {staff && result.board.sessions.length > 0 && (
          <Link
            href={`/print?round=${(result.board.sessions.find((s) => s.sideSize > 1) ?? result.board.sessions[0]).id}&docs=cup,slips,signs,spare`}
            className="btn btn-secondary"
            style={{ minHeight: 44, display: "inline-flex", alignItems: "center", marginLeft: 10 }}
          >
            Print…
          </Link>
        )}
      </p>
    </div>
  );
}
