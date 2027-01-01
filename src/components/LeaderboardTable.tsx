import { holdsNoOverallTotal, missedTheCut, toParCell } from "@/lib/domain/ranked-score";
import { holdsPosition, placeText, sharedRanks } from "@/lib/domain/shared-position";
import { FlipTableBody } from "./FlipList";
import { todaysThru } from "@/lib/domain/scoreboard";
import { tieWorking, type TieWith } from "@/lib/domain/figure-working";
import type { FlightPlayoff } from "@/lib/domain/first-place";
import { FigureWhy } from "./FigureWhy";

export interface StandingRow {
  id: string;
  rank: number;
  /** The place the rounds gave, where a final has since been read into the table: a flight is numbered from it (`asTheRoundsLeft`). */
  rankBeforeFinal?: number;
  /** The place in his own flight, where that flight has a final of its own (`flightPlacesOf`); 0 while it has nobody first. */
  flightPlace?: number;
  /**
   * Whether this row holds a position, as opposed to appearing without one.
   *
   * A card that stopped short — a match won 5&4, four holes conceded and never
   * played — is SHOWN with the holes actually played and is not ranked. Nothing
   * may invent a score for a hole nobody played (Rule 3.2b), and ranking a
   * fourteen-hole card against an eighteen-hole one presents two numbers as
   * comparable when they are not.
   *
   * `rank` is 0 wherever this is false.
   */
  ranked: boolean;
  /**
   * Whether this player has a RESULT in this round yet.
   *
   * Distinct from `thru`, which counts holes on a returned CARD. A match-play
   * round keeps its results on the matches, so `thru` is zero for everybody in
   * one — and anything reading `thru > 0` as "has started" told a player
   * 3-0-0 and top of their flight that they had no position. See
   * `shared-position.ts`.
   */
  started: boolean;
  name: string;
  flight: string;
  advancing: boolean;
  /**
   * Whether the cut line runs THROUGH this player's position.
   *
   * True for every player sharing a finishing position that has players on
   * both sides of qualification. `advancing` is still set, because a
   * tournament has to keep running — but it is a provisional pick made by the
   * sort's last fallback, which is seed, which is handicap order. The board
   * printed the two players level and then quietly advanced one of them.
   *
   * A tie for the last qualifying place is settled by a play-off or a
   * published countback, not by software. This is how a screen says so.
   */
  tiedAtCut?: boolean;
  /**
   * Where this row is in a STROKE CUT's tie the committee has still to settle
   * (2026-10-23), how it is to be settled: "playoff", or "draw" when the cut's
   * countback could not separate them. "" otherwise — including a knockout's
   * tie at its qualifying line, which keeps its provisional pick
   * (`strokeCutOutcome`). A row with one is neither through nor out.
   */
  cutTieBy?: "" | "playoff" | "draw";
  /**
   * Marked out of THIS round by a weekly league.
   *
   * A row with no card is either somebody still on the 4th or somebody who is
   * not coming, and until a league could record the answer the board genuinely
   * could not tell — which is what the "not started" wording and the `allIn`
   * rule in `live-board.ts` were both built around.
   *
   * A league now records it. So a Tuesday where six of twenty-four opted out
   * has six rows the board KNOWS will never have a card, and reading them as
   * "not started" held the public board on LIVE for the rest of the season:
   * `allIn`'s card branch asks that every confirmed player has begun, and six
   * of them never will. A weekly league is not marked Completed until the
   * season ends, so the committee's word could not resolve it either.
   *
   * Undefined outside a league, and false for anybody in for the round, so
   * every reader that does not know about this is correct without asking.
   */
  absent?: boolean;
  // match-play
  record: string;
  diff: string;
  pts: string;
  played: number;
  wins: number;
  ties: number;
  losses: number;
  // stroke-play
  gross: number;
  net: number;
  /** A Stableford card with a pick-up: it has points and no gross (`hasAStrokeTotal`), so "—" is printed for it. */
  noStrokeTotal?: boolean;
  toPar: number;
  points: number;
  thru: number;
  /** Holes the counted cards cover, so "thru" can read "14 of 18". */
  holesOwed: number;
  /**
   * Holes on THIS round's card, and the round's length — set only when the
   * tournament has more than one round (2026-10-09, grid cell T67). A golf
   * board's "thru" is today's round: Round 2 under way showed a player who
   * had not started it as "F" (their Round 1 card was complete) and another
   * "thru 27". Absent on a one-round board, where the two are the same.
   */
  roundThru?: number;
  roundHoles?: number;
  /** The closed round this player has no card for, by name, or "". */
  missedRound?: string;
  /** The round an applied cut left this player out after, by name, or "". */
  missedCut?: string;
  /** Their score at the cut, "68 points", on a row placed behind a final scored another way (`StrokeStanding.cutScore`). */
  cutScore?: string;
  /** Withdrew after beginning: WD, at the foot of the sheet, without a place. */
  withdrew?: boolean;
  /** Withdrew before teeing off: DNS, beneath WD and above DQ — on the results sheet only (`resultsSheetRows`). */
  didNotStart?: boolean;
  /** Disqualified by the committee: DQ, the last line, without a place. */
  disqualified?: boolean;
  /**
   * Whether a PAR was known for the holes this player has played.
   *
   * To-par is `gross - parThru`, and `parThru` accumulates `pars[i] ?? 0` — so
   * a round with no course card behind it sums par to nought and the
   * subtraction returns the gross score unchanged. The board then printed
   * "+71" for a 71, in the accent colour, in the column headed TO PAR.
   *
   * Read off a real tournament on 2026-09-09, whose venue had been set by
   * ticking it in the club's course LIBRARY: that attaches the course for the
   * venue picker and leaves `Event.courseId` and `Stage.courseId` null, which
   * is what everything scores against. Setup called the tournament finished —
   * `venued` counts the library, generously and on purpose — and the board
   * invented a number rather than admitting it had no par.
   *
   * A missing figure is a smaller failure than a wrong one, so it shows "—",
   * exactly as it already does for a player who has returned nothing.
   *
   * Optional, defaulting to known, so a caller not yet taught to answer keeps
   * printing what it prints today.
   */
  parKnown?: boolean;
  /** Par for the holes played — what a net figure's working is measured against. */
  parThru?: number;
  /** The neighbours this row is level with, and what the countback found (`tiedWith` on the standing). */
  tiedWith?: TieWith[];
  /** Level for first in the player's flight, which a play-off decided: read by the flight's own table only. */
  flightPlayoff?: FlightPlayoff;
}

/**
 * Why a row on the sheet has no position, in the reader's words.
 *
 * Empty for a row that holds a position, and for a player who has returned
 * nothing at all — an empty row explains itself, and captioning every player
 * yet to tee off would bury the two or three this is for.
 */
export function unrankedNote(r: StandingRow): string {
  // The one row with a place and a note: behind everybody who made the cut, on the score they missed it with.
  if (r.cutScore) return missedTheCut(r.cutScore);
  if (r.ranked) return "";
  // Withdrew before teeing off — the results sheet's own line (PR B). Asked
  // before "nothing returned", which it would otherwise be read as.
  if (r.didNotStart) return "DNS — did not start";
  // No card at all for a round the committee closed — said, not left as a
  // row of dashes (grid cell T48, 2026-10-08).
  if (r.thru <= 0) return r.missedRound ? `Didn't play ${r.missedRound}` : "";
  if (r.disqualified) return "DQ — disqualified";
  if (r.withdrew) return "WD — withdrew";
  // A round the committee closed, with no card for it — a player cut after
  // round 1, or one who did not turn up for round 2. Their card is not
  // incomplete, and saying so sent a reader looking for holes that were never
  // owed. Checked first: it is the reason when both could be said.
  // A missed cut before either: "didn't play Round 2" read as a no-show.
  if (r.missedCut) return `Missed the cut after ${r.missedCut}`;
  if (r.missedRound) return `Not ranked — didn't play ${r.missedRound}`;
  return r.holesOwed > r.thru
    ? `Not ranked — ${r.thru} of ${r.holesOwed} holes played`
    : "Not ranked — card incomplete";
}

/**
 * WHAT THE OFFICE CODES ON A RESULTS SHEET MEAN — only the codes the sheet
 * carries, in the order they are listed (PR B): "DNS did not start. WD
 * withdrew after beginning. DQ disqualified." Empty when the sheet has none.
 */
export function resultsLegend(rows: readonly StandingRow[]): string {
  const codes: string[] = [];
  if (rows.some((r) => r.didNotStart)) codes.push("DNS did not start.");
  if (rows.some((r) => r.withdrew)) codes.push("WD withdrew after beginning.");
  if (rows.some((r) => r.disqualified)) codes.push("DQ disqualified.");
  return codes.join(" ");
}

/**
 * The note under a player the cut line runs through.
 *
 * Same reason `unrankedNote` is on the page rather than in a tooltip: this
 * board is read on a phone, and the row it belongs to is lit as advancing
 * while the row below it is not, though the two are printed on the same
 * position. Without a word here the board simply looks wrong, and a reader
 * cannot tell whether the app broke the tie or made a mistake.
 */
function tieNote(r: StandingRow): string {
  if (!r.tiedAtCut) return "";
  return r.cutTieBy === "draw"
    ? "Tied for the last place — level on countback, to be drawn by lot"
    : "Tied for the last place — play-off to decide";
}

/**
 * A name's second line on the sheet: what a narrow card has no column for, each in a part its own sheet hides where the column stands
 * (`boards/board.css`), and the word for going through, so the tint is never the only sign. A place still to be settled is not
 * through yet: its own note says so.
 */
function UnderName({ r, parts }: { r: StandingRow; parts: readonly (readonly [column: string, says: string])[] }) {
  const through = r.advancing && !r.tiedAtCut;
  if (!through && !parts.some(([, says]) => says)) return null;
  return (
    <div className="b-under">
      {through && <b>Advancing</b>}
      {parts.map(([column, says]) => says && <span key={column} className={`b-in-${column}`}>{says}</span>)}
    </div>
  );
}

/** Renders the standings for either format. `compact` = the dashboard preview. */
export function LeaderboardTable({
  isStroke,
  isStableford = false,
  rows,
  compact = false,
  rankedOn = "net",
  sheet = false,
  emptyNote = "Nothing to rank here yet.",
}: {
  isStroke: boolean;
  isStableford?: boolean;
  rows: StandingRow[];
  compact?: boolean;
  /**
   * WHICH OF THE TWO STROKE SCORES THIS ROUND IS DECIDED ON.
   *
   * The full table shows Gross AND Net and needs no help. The `compact`
   * dashboard preview drops Thru and Gross for width — which on a GROSS
   * competition left the one column of numbers showing the score the round is
   * NOT decided on, and hid the one it is. Read off the demo on 2026-09-16,
   * where the dashboard's preview ran
   *
   *     1  Walkthrough Player   55
   *     2  Diego Alvarez        66
   *     3  Sang-woo Kim         65
   *     4  Elena Petrova        64
   *     5  Ned                 68
   *
   * — a leaderboard whose only score column does not descend, because the
   * order is gross and the column is net. Nothing is false; the column just
   * cannot explain the ranking it sits beside, and the organizer's glance is
   * the whole job of that card.
   *
   * The other half of `strokeUnitLabel`, which taught the two player-facing
   * boards to say "Ranked by gross strokes" rather than "Ranked by strokes".
   *
   * Defaults to "net", which is exactly what compact printed before, so a
   * caller not yet taught is unchanged. Meaningless for a Stableford board,
   * which has no second number to choose between.
   */
  rankedOn?: "gross" | "net";
  /** In a room of the new look: every cell is named, so the card's own sheet lays the columns out by its width. The figures are the same. */
  sheet?: boolean;
  /**
   * What to say instead of a table when there are no rows.
   *
   * A HEADER ROW OVER NOTHING IS NOT AN EMPTY STATE. It is a set of column
   * names — #, PLAYER, REC, HOLES ±, PTS — with nothing underneath, which
   * reads as a board that has broken rather than one with nothing on it, and
   * it says nothing at all about why.
   *
   * Found on a FINISHED four-ball on 2026-09-09: the dashboard card headed
   * "Where the match stands" printed five column names and no rows, on a
   * match that had been played out and settled. `standingRows` is per PLAYER
   * and a team round's result belongs to the SIDE, so there was never going
   * to be a row — the side standings were on Reports & export the whole time,
   * and nothing on the dashboard said so.
   *
   * The default is deliberately vague, because this component cannot know
   * which of the several reasons applies. Callers that DO know pass a better
   * sentence, and the one that prompted this does.
   */
  emptyNote?: string;
}) {
  /**
   * Nothing to show, said once for both layouts.
   *
   * Before the `isStroke` branch, because the two tables have different
   * columns and neither of them has anything to put under them.
   */
  if (rows.length === 0) {
    return (
      <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0", lineHeight: 1.5 }}>
        {emptyNote}
      </p>
    );
  }

  const num = { fontVariantNumeric: "tabular-nums" as const };
  const rowStyle = (advancing: boolean) =>
    advancing && !compact && !sheet ? { background: "var(--color-accent-900)" } : undefined;
  const on = (column: string) => (sheet ? `b-${column}` : undefined);
  const through = (r: StandingRow) => (r.advancing ? on("through") : undefined);

  /**
   * The flight column, only where there is more than one flight.
   *
   * A column repeating "Flight 1" on every row answers a question nobody
   * asked and costs width on the screen this table is read on — a phone, in
   * sun, on a tee box. It is the second-widest column in the compact table
   * and, in a single-flight event, the only one carrying no information.
   *
   * DERIVED FROM THE ROWS rather than from the event's shape, which is the
   * version that fixes more than the case that prompted it. A casual round
   * has one flight called "A" and showed "Flight 1" against both names —
   * flights being exactly the apparatus that path removes, reappearing in a
   * table. But so does a club medal run as one flight, which is the
   * commonest tournament there is, and keying on `isMatch` would have left
   * that one alone.
   *
   * Blank flights are ignored rather than counted as a value: a row with no
   * flight and a row in "Flight 1" is still one flight, not two.
   */
  const showFlight = new Set(rows.map((r) => r.flight).filter(Boolean)).size > 1;
  // "T9" where a place is shared — the same rule the public board and `/me`
  // print. See `placeText`.
  const shared = sharedRanks(rows);

  if (isStroke) {
    return (
      <div className="table-scroll">
        <table className={sheet ? `table b-sheet b-on-${isStableford ? "points" : rankedOn}` : "table"}>
          <thead>
            <tr>
              <th style={{ width: 40 }}>#</th>
              <th>Player</th>
              {showFlight && <th className={on("flight")}>Flight</th>}
              {!compact && <th className={on("thru")} style={{ textAlign: "center" }}>Thru</th>}
              {!compact && <th className={on("gross")} style={{ textAlign: "right" }}>Gross</th>}
              {/* THE NUMBER THIS ROUND IS DECIDED ON, where there is only room
                  for one of them. See `rankedOn`. */}
              {!isStableford && (
                <th className={on(compact ? rankedOn : "net")} style={{ textAlign: "right" }}>{compact && rankedOn === "gross" ? "Gross" : "Net"}</th>
              )}
              <th style={{ textAlign: "right" }}>{isStableford ? "Pts" : "To par"}</th>
            </tr>
          </thead>
          <FlipTableBody>
            {rows.map((r) => (
              <tr key={r.id} data-flip-key={r.id} className={through(r)} style={rowStyle(r.advancing)}>
                {/* No position where none was earned — but the card beside it
                    is still shown. That is the whole of "show, do not rank". */}
                {/* One text colour for every data cell (Ajay, 2026-09-30: "I
                    still see inconsistency"): the position was a grey and the
                    flight the muted tone, beside black names and scores. Only
                    to-par keeps a colour, because it means something. */}
                <td style={{ ...num, position: "relative" }}>
                  {/* A place that shares a score says what the countback found
                      (2026-10-24) — the rank pass's own decision, on the row. */}
                  <FigureWhy
                    figure={holdsPosition(r) ? placeText(r, shared) : "—"}
                    working={
                      holdsPosition(r) && r.tiedWith?.length
                        ? tieWorking(r.tiedWith, isStableford ? String(r.points) : toParCell(r), r.rank, { points: isStableford })
                        : null
                    }
                    name={`${r.name}, place ${holdsPosition(r) ? placeText(r, shared) : "none"}`}
                  />
                </td>
                <td style={{ fontWeight: 500 }}>
                  {r.name}
                  {sheet && (
                    <UnderName
                      r={r}
                      parts={[
                        ["flight", showFlight ? r.flight : ""],
                        ["thru", todaysThru(r, r.holesOwed).thru > 0 ? `thru ${todaysThru(r, r.holesOwed).thru}` : ""],
                        ["gross", r.thru > 0 && !r.noStrokeTotal ? `gross ${r.gross}` : ""],
                        ["net", r.thru > 0 && !isStableford ? `net ${r.net}` : ""],
                      ]}
                    />
                  )}
                  {/* On the page, not in a tooltip. A reader who finds someone
                      unranked needs the reason where they are looking, and a
                      `title` is invisible on the phone this is read on. */}
                  {unrankedNote(r) && (
                    <div className="text-muted" style={{ fontWeight: 400, fontSize: "0.85em" }}>
                      {unrankedNote(r)}
                    </div>
                  )}
                  {tieNote(r) && (
                    <div className="text-muted" style={{ fontWeight: 400, fontSize: "0.85em" }}>
                      {tieNote(r)}
                    </div>
                  )}
                </td>
                {showFlight && <td className={on("flight")}>{r.flight}</td>}
                {/* Today's round, as the public board and the player's read it
                    — "Thru 36" against a player not yet started on Round 2
                    was the tournament's count (T67). */}
                {!compact && (
                  <td className={on("thru")} style={{ textAlign: "center", ...num }}>
                    {todaysThru(r, r.holesOwed).thru > 0 ? todaysThru(r, r.holesOwed).thru : "—"}
                  </td>
                )}
                {!compact && <td className={on("gross")} style={{ textAlign: "right", ...num }}>{r.thru > 0 && !r.noStrokeTotal ? r.gross : "—"}</td>}
                {!isStableford && (
                  <td className={on(compact ? rankedOn : "net")} style={{ textAlign: "right", ...num }}>
                    {r.thru > 0 ? (compact && rankedOn === "gross" ? r.gross : r.net) : "—"}
                  </td>
                )}
                <td style={{ textAlign: "right", fontWeight: 600, color: "var(--color-accent-200)", ...num }}>
                  {/* Stableford points are counted off the card and do not
                      need a par of their own here, so only the to-par branch
                      asks — which `toParCell` now does for every table that
                      prints one. This was the first reader taught to refuse a
                      gross dressed as a to-par and for a while the only one. */}
                  {r.thru <= 0 || (isStableford && holdsNoOverallTotal(r)) ? "—" : isStableford ? r.points : toParCell(r)}
                </td>
              </tr>
            ))}
          </FlipTableBody>
        </table>
      </div>
    );
  }

  // Match play
  return (
    <div className="table-scroll">
      <table className={sheet ? "table b-sheet" : "table"}>
        <thead>
          <tr>
            <th style={{ width: 40 }}>#</th>
            <th>Player</th>
            {showFlight && <th className={on("flight")}>{compact ? "Fl" : "Flight"}</th>}
            {(compact || sheet) && <th className={on("record")}>W-L-½</th>}
            {!compact && ["P", "W", "L", "½"].map((h) => <th key={h} className={on("count")} style={{ textAlign: "center" }}>{h}</th>)}
            <th style={{ textAlign: "right" }}>Holes&nbsp;±</th>
            <th style={{ textAlign: "right" }}>Pts</th>
          </tr>
        </thead>
        <FlipTableBody>
          {rows.map((r) => (
            <tr key={r.id} data-flip-key={r.id} className={through(r)} style={rowStyle(r.advancing)}>
              {/* A match player who has not teed off is `ranked` but not
                  `started`; no position until there is a result, matching the
                  hero on `/me`. See `holdsPosition`. */}
              {/* The same one colour as the stroke table above. */}
              <td style={num}>{holdsPosition(r) ? placeText(r, shared) : "—"}</td>
              <td style={{ fontWeight: 500 }}>
                {r.name}
                {sheet && <UnderName r={r} parts={[["flight", showFlight ? r.flight : ""]]} />}
                {/* A round robin's cut waiting on the committee (J31): the same
                    note as the stroke board's, where it applies — a tie the cut's
                    rule leaves to a play-off or a draw. A knockout's qualifying
                    line has no rule of its own yet (J30) and says nothing here. */}
                {r.cutTieBy && tieNote(r) && (
                  <div className="text-muted" style={{ fontWeight: 400, fontSize: "0.85em" }}>
                    {tieNote(r)}
                  </div>
                )}
              </td>
              {showFlight && <td className={on("flight")}>{r.flight}</td>}
              {(compact || sheet) && <td className={on("record")} style={num}>{r.record}</td>}
              {!compact && [r.played, r.wins, r.losses, r.ties].map((n, i) => <td key={i} className={on("count")} style={{ textAlign: "center", ...num }}>{n}</td>)}
              <td style={{ textAlign: "right", ...num }}>{r.diff}</td>
              <td style={{ textAlign: "right", fontWeight: 600, color: "var(--color-accent-200)", ...num }}>{r.pts}</td>
            </tr>
          ))}
        </FlipTableBody>
      </table>
    </div>
  );
}
