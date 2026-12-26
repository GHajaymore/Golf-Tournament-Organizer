import type { TeamMatchRow } from "@/lib/services/teams";
import { LEAGUE_POINTS_LABEL, type LeaguePointsSystem } from "@/lib/domain/league-meeting";
import { namedAfterPlayers } from "@/lib/domain/side-name";

/**
 * THE BOARD A ROUND ROBIN OF TEAM MATCHES BELONGS ON.
 *
 * Its sibling `TeamLeaderboard` prints H/cap · Holes · Gross · Net · To par,
 * which is a MEDAL board and is what a four-ball round robin was getting — so
 * the side that won 10&8 appeared second, behind the side with the lower
 * stroke total, under a caption reading "lowest net wins".
 *
 * These are the columns the singles match board already uses, with a SIDE in
 * place of a player: played, won, lost, halved, the holes the matches
 * produced, and the points. Deliberately the same shape, because a club
 * running both should not have to learn two boards.
 */
/** What a player's board says above a round of team matches. Under 12 words: `e2e/player-words.spec.ts`. */
export const TEAM_MATCH_BOARD_NOTE = "Decided on the matches between sides, not the cards.";

export function TeamMatchLeaderboard({
  format,
  rows,
  system,
}: {
  format: string;
  rows: TeamMatchRow[];
  system: LeaguePointsSystem;
}) {
  return (
    <>
      <p className="text-muted" style={{ fontSize: 13, margin: "0 0 10px" }}>
        {/* The board says what it is ordered on, in its own words — the rule
            `verify-public-boards.mjs` reads a board by. */}
        {format} · {rows.length} {rows.length === 1 ? "side" : "sides"}.{" "}
        {/* Two short sentences: "Four-Ball · 4 sides · Match play — 1 point a
            win, ½ a half" ran to 12 words, the limit on a player's screen. */}
        {LEAGUE_POINTS_LABEL[system]}
      </p>
      <div style={{ overflowX: "auto" }}>
        <table className="table">
          <thead>
            <tr>
              <th>#</th>
              <th>Side</th>
              <th>P</th>
              <th>W</th>
              <th>L</th>
              <th>½</th>
              <th>Holes ±</th>
              <th>Pts</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.teamId}>
                <td>{r.played > 0 ? r.rank : "—"}</td>
                <td style={{ minWidth: 0 }}>
                  <strong>{r.name}</strong>
                  {r.members.length > 0 && !namedAfterPlayers(r.name, r.members) && (
                    <div className="text-muted" style={{ fontSize: 13 }}>
                      {r.members.join(" · ")}
                    </div>
                  )}
                  {/* A Final result's Nassau nines nobody has given, against the
                      pairing: this side's points are not complete until they are (QS2), or the results are final. */}
                  {[...(r.waiting ?? []), ...(r.notGiven ?? [])].map((w, i) => (
                    <div key={i} className="text-muted" style={{ fontSize: 13 }}>
                      {w}
                    </div>
                  ))}
                </td>
                <td>{r.played}</td>
                <td>{r.wins}</td>
                <td>{r.losses}</td>
                <td>{r.halved}</td>
                {/* A lead of nought is level, not nothing, so it prints as a
                    signed zero rather than an em dash. */}
                <td>{r.played > 0 ? (r.holesDiff > 0 ? `+${r.holesDiff}` : String(r.holesDiff)) : "—"}</td>
                <td>
                  <strong>{r.points}</strong>
                  {(r.waiting ?? []).length > 0 && <span className="text-muted"> (not complete)</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-muted" style={{ fontSize: 14, marginTop: 8 }}>
        Columns: P played, W won, L lost, ½ halved. A pairing nobody has started
        yet counts for neither side.
      </p>
    </>
  );
}
