"use client";
import { useRouter } from "next/navigation";
import { LeaderboardTable, resultsLegend, type StandingRow } from "./LeaderboardTable";
import { holdsNoOverallTotal, toParCell } from "@/lib/domain/ranked-score";
import { csvDocument, exportStatus, exportRank } from "@/lib/domain/csv-export";
import { asTheRoundsLeft, placesWithin } from "@/lib/domain/flight-places";
import { todaysThru } from "@/lib/domain/scoreboard";
import { Icon } from "./Icon";
import { TotalNote } from "./TotalNote";
import type { ContestBoardLine } from "@/lib/services/contest-board";
import { useKeepingPreview } from "@/lib/use-keeping-preview";

function download(filename: string, rows: string[][]) {
  // Player names on this export can come from the public registration form, so
  // the escaping has to survive a hostile one — see csv-export.ts.
  const blob = new Blob([csvDocument(rows)], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function ReportsClient({
  rows,
  isStroke,
  isStableford = false,
  eventName,
  brand,
  snapshotTitle = "Standings so far",
  snapshotNote = "",
  totalNote = "",
  extraCsv = [],
  plainCsv = null,
  waits = false,
  board,
  scored = true,
  hasBracket = true,
  qualifying = true,
  hasTeeSheet = true,
  cartWord = "cart",
  casual = false,
  rankedOn = "net",
  contests,
  sheet = false,
}: {
  /** In the Results room: one column, what is printed before its exports, and Print under it. */
  sheet?: boolean;
  /**
   * The closest to the pin and long drive for this round, from `contestBoard`
   * — printed under the standings with their winners and sponsors (2026-10-17).
   */
  contests?: { lines: ContestBoardLine[]; thanks: Array<{ name: string; url: string }> };
  /** What the round is played for, for the casual round's compact table. */
  rankedOn?: "gross" | "net";
  /**
   * A casual round (2026-10-07): no flights, no draw, nobody advancing. The
   * standings sheet leaves out the Flight and Advancing/Eliminated columns —
   * it printed "Eliminated" against every friend in the round — and the list
   * leaves out the flight sheet and the tee-sheet scorecards.
   */
  casual?: boolean;
  rows: StandingRow[];
  isStroke: boolean;
  isStableford?: boolean;
  eventName: string;
  /** Owning club's branding, shown on the printable standings. */
  brand?: { name: string; logoUrl: string } | null;
  /** What the printable panel is called — a team round is not "standings". */
  snapshotTitle?: string;
  /**
   * The qualifier under the title, or "" once the tournament is closed.
   *
   * On the sheet itself rather than only on screen, because the sheet is the
   * artefact: this panel is printed and pinned to a noticeboard, and a reader
   * standing in front of it has no way to ask whether the round had finished.
   * The default is empty so a caller that has not been taught prints exactly
   * what it printed before.
   */
  snapshotNote?: string;
  /** Which rounds the standings are the total of, where the rounds are scored in different ways (`totalNote`). */
  totalNote?: string;
  /**
   * Exports for a round the standard board does not cover, built on the server
   * from that round's own engine. Replaces the two player-standings CSVs when
   * present, because those would be an export of the wrong reading.
   */
  extraCsv?: { label: string; desc: string; filename: string; rows: string[][] }[];
  /**
   * An export that is NOT a claim about the result, and so is not gated by
   * `scored`.
   *
   * Attendance is the case this exists for. Who turned out is a fact about the
   * season whatever the round is scored by — a manual format still has members
   * who came and members who did not — so putting it in `extraCsv` would have
   * withheld it from exactly the clubs most likely to keep their own
   * spreadsheet, on the grounds that the app cannot score their format. Same
   * reasoning as the bracket sheet and the blank scorecards below.
   */
  plainCsv?: { label: string; desc: string; filename: string; rows: string[][] } | null;
  /** The round's scores cannot be worked out yet (`boardWaitsFor`): `board` says why, and there are no standings to export. */
  waits?: boolean;
  /** The board to print, when it isn't the ordinary player standings. */
  board?: React.ReactNode;
  /**
   * False for a format the app does not score. Everything that produces a
   * result is withheld — the CSVs and the printable snapshot — while the
   * things that still make sense for such a round, the tee sheet and the
   * printable blank scorecards, stay.
   */
  scored?: boolean;
  /**
   * Whether this tournament has a bracket at all.
   *
   * The sidebar has hidden the Bracket link on tournaments without one since
   * `navForRole` learned about `hasKnockout` — "every tournament carried a
   * permanent door to an empty screen" — and this list carried the same door
   * one screen along, offering "Bracket sheet · Open the bracket, then print
   * to PDF" on a one-round charity day. Walked on 2026-09-10.
   *
   * Defaults to true, so a caller that has not been taught offers exactly what
   * it offered before.
   */
  hasBracket?: boolean;
  /**
   * Whether this round decides who goes on — see `EventState.qualifying`.
   * Defaults to true, so a caller not yet taught keeps its old statuses.
   */
  qualifying?: boolean;
  /**
   * Whether any round has a SAVED tee sheet, which is what the printable
   * cards are built from — see the Scorecards entry below.
   *
   * Defaults to true, so a caller that has not been taught offers exactly
   * what it offered before.
   */
  hasTeeSheet?: boolean;
  /** The club's word for a golf car (`GOLF_TERMS.cart`), for the Print kit row. */
  cartWord?: string;
}) {
  const router = useRouter();

  const keep = useKeepingPreview();
  /**
   * What the exported sheet says about each player's qualification.
   *
   * This was a flat Advancing / Eliminated, and the file that came out of it
   * carried two rows at the same rank — one of each — with nothing to say the
   * split had been made by seed order after a countback failed to separate
   * them. That sheet gets printed and pinned up, and it reads as a decision.
   *
   * A tie for the last qualifying place is settled by a play-off or a
   * published countback, so neither player is Advancing or Eliminated yet and
   * the export must not claim they are.
   */
  // A row without a place says WHY — DQ, WD, a missed cut — and a blank rank,
  // never 0. See `exportStatus` (2026-10-08).
  const status = (r: StandingRow) => exportStatus(r, qualifying);
  const rankCell = (r: StandingRow) => exportRank(r);

  /**
   * A to-par only where there is a par to be under — through the same reader
   * the boards use, so the spreadsheet and the screen cannot disagree. This
   * column shipped a gross as a to-par into the copy that outlives the screen
   * and gets mailed to a committee. See `toParCell`.
   */
  const parCell = (r: StandingRow) => toParCell(r);
  // A row with no holes has no score: a 0 in a spreadsheet reads as one, and a
  // no-show exported "0,0" for gross and net (grid cell T58, 2026-10-09).
  const blankIfNone = (r: StandingRow, n: number) => (r.thru > 0 ? String(n) : "");
  // Today's round, through the console's own reader — the console said 18 / 9
  // / — under "Thru" while this file said 36 / 27 / 18 (T67, 2026-10-09).
  const thruCell = (r: StandingRow) => String(todaysThru(r, r.holesOwed).thru);

  const fullStandings = () => {
    const header = isStroke
      ? isStableford
        ? ["Rank", "Player", "Flight", "Thru", "Gross", "Points", "Status"]
        : ["Rank", "Player", "Flight", "Thru", "Gross", "Net", "To par", "Status"]
      : ["Rank", "Player", "Flight", "Played", "Wins", "Losses", "Halved", "Holes+/-", "Points", "Status"];
    const body = rows.map((r) =>
      isStroke
        ? isStableford
          ? [rankCell(r), r.name, r.flight, thruCell(r), r.noStrokeTotal ? "" : blankIfNone(r, r.gross), holdsNoOverallTotal(r) ? "" : blankIfNone(r, r.points), status(r)]
          : [rankCell(r), r.name, r.flight, thruCell(r), blankIfNone(r, r.gross), blankIfNone(r, r.net), parCell(r), status(r)]
        : [r.rank > 0 ? String(r.rank) : "", r.name, r.flight, String(r.played), String(r.wins), String(r.losses), String(r.ties), r.diff, r.pts, status(r)],
    );
    // A casual round: no Flight (column 2) and no Status (the last).
    const shape = (row: string[]) => (casual ? row.filter((_, i) => i !== 2 && i !== row.length - 1) : row);
    download(`${eventName}-standings.csv`, [shape(header), ...body.map(shape)]);
  };

  /**
   * THE PLACE WITHIN THE FLIGHT, which is what this file says it holds.
   *
   * The column is headed "Rank", the file is called flight-results, and the
   * control describes it as "Per-flight finishing order" — and it printed the
   * TOURNAMENT-wide rank. On Demo Cup that exports
   *
   *     Flight 2, 3, Diego Alvarez
   *
   * for a player who is FIRST in Flight 2 and third overall, while the board's
   * own by-flight view of the same standings calls him 1st. Whoever reads the
   * CSV to award a flight prize is reading the wrong number, and the two
   * screens disagree about the same question.
   *
   * `placesWithin` is the board's rule, so the export and the screen cannot
   * drift: renumber from one, and share a place wherever the overall ranking
   * shared one, because two players sharing an overall rank were separated by
   * nothing.
   *
   * `rows` arrives in overall rank order, so filtering a flight out of it
   * keeps that order and the old `a.rank - b.rank` sort is not needed.
   */
  const groupResults = () => {
    const scoreCol = isStroke ? (isStableford ? "Points" : "Net") : "Points";
    // No card, no score: a blank, not a 0 that reads as one (grid cell T58).
    const scoreVal = (r: StandingRow) =>
      isStroke ? (r.thru > 0 ? String(isStableford ? r.points : r.net) : "") : r.pts;
    const flights = [...new Set(rows.map((r) => r.flight))].sort((a, b) => a.localeCompare(b));
    download(`${eventName}-flight-results.csv`, [
      ["Flight", "Rank", "Player", scoreCol, "Status"],
      /**
       * Places for the rows that HOLD one (2026-10-09, grid cell T58). Every
       * row was renumbered, so a disqualified player and a no-show shared
       * "3rd" in a flight of three — on the file a flight prize is awarded
       * from. A stroke row without a place keeps a blank rank, as the full
       * standings export does (`exportRank`).
       */
      ...flights.flatMap((f) => {
        const inFlight = asTheRoundsLeft(rows).filter((r) => r.flight === f);
        const holds = (r: StandingRow) => r.rank > 0 && (!isStroke || r.ranked);
        const placed = placesWithin(inFlight.filter(holds));
        return [
          // A flight whose own final has still to be won places nobody.
          ...placed.map((r) => [f, r.rank > 0 ? String(r.rank) : "", r.name, scoreVal(r), status(r)]),
          ...inFlight.filter((r) => !holds(r)).map((r) => [f, "", r.name, scoreVal(r), status(r)]),
        ];
      }),
    ]);
  };

  // The player-standings CSVs apply only when the ordinary board does. A team
  // round exports sides; a skins round exports skins; a manual round exports
  // no result at all, because the app does not know one.
  const standingsCsv =
    scored && !waits && extraCsv.length === 0
      ? [
          casual
            ? { label: "The round", desc: "Every player, ranked, with their score.", icon: "ph ph-table", action: fullStandings, kind: "csv" }
            : { label: "Full standings", desc: "Every player, ranked, with results and status.", icon: "ph ph-table", action: fullStandings, kind: "csv" },
          ...(casual
            ? []
            : [{ label: "Flight results", desc: "Per-flight finishing order and advancing status.", icon: "ph ph-squares-four", action: groupResults, kind: "csv" }]),
        ]
      : [];

  const exports = [
    ...standingsCsv,
    ...(scored
      ? extraCsv.map((e) => ({
          label: e.label,
          desc: e.desc,
          icon: "ph ph-table",
          action: () => download(e.filename, e.rows),
          kind: "csv",
        }))
      : []),
    // Ungated for the same reason as the bracket below: who turned out is not
    // a claim about who won.
    ...(plainCsv
      ? [{
          label: plainCsv.label,
          desc: plainCsv.desc,
          icon: "ph ph-user-list",
          action: () => download(plainCsv.filename, plainCsv.rows),
          kind: "csv" as const,
        }]
      : []),
    // These stay whatever the format is: a bracket and a blank scorecard are
    // not claims about who won. The bracket still has to EXIST, which is a
    // different question from what the round is scored by — see `hasBracket`.
    ...(hasBracket
      ? [{ label: "Bracket sheet", desc: "Open the bracket, then print to PDF.", icon: "ph ph-tree-structure", action: () => router.push(keep("/bracket")), kind: "open" as const }]
      : []),
    /**
     * SAYS WHAT IS MISSING RATHER THAN PROMISING WHAT ISN'T THERE.
     *
     * This read "Open printable scorecards for the field" unconditionally. The
     * link goes to /scorecard, which redirects to the Tee sheet, where
     * `TeeSheetPrint` returns null until a sheet has been SAVED — so on a
     * tournament with no draw yet it delivered a pairing screen with no
     * scorecards on it and nothing to say why. Read off Demo Cup on
     * 2026-09-11: four rounds, none drawn, and no mention of printing
     * anywhere on the destination.
     *
     * Kept rather than hidden, which is the opposite of what `hasBracket`
     * above does, and deliberately. A tournament with no bracket is never
     * going to have one — that door leads nowhere for good. A tee sheet not
     * drawn YET is a step an organizer is about to take, so the entry stays
     * and tells them which one.
     */
    // No tee sheet to print from on a casual round — its card is on the phone.
    ...(casual ? [] : [{
      label: "Print kit",
      /**
       * SAYS WHERE IT LANDS, and lands on the control rather than the page.
       *
       * "Open printable scorecards for the field" sent an organizer to
       * `/foursomes` — headed "Tee sheet", opening on "Re-draw this sheet" —
       * with the print button below the fold under the pairing editor. Ajay,
       * 2026-09-22: "it takes me to teesheet and not the actual scorecards".
       *
       * The consolidation behind that redirect is right and is not being
       * undone: two print buttons producing different groupings is how an
       * organizer prints the wrong thing on a Sunday morning. So the fix is
       * the anchor and the sentence, not a second printer.
       */
      // AND SINCE 2026-10-23 THE PRINTER IS THE PRINT KIT, with the cards ticked.
      desc: hasTeeSheet
        ? `Scorecards, ${cartWord} signs and the starting sheet for a round.`
        : "Draw and save a tee sheet first — cards are printed from its groups.",
      icon: "ph ph-cards",
      // The ruling of 30 Oct: Reports is a door to the one renderer, with the morning's paper ticked.
      action: () => router.push(keep(hasTeeSheet ? "/print?docs=cards,signs,spare,start" : "/foursomes")),
      kind: "open" as const,
    }]),
  ];

  const print = (
    <button type="button" className={sheet ? "btn btn-secondary no-print" : "btn btn-secondary"} onClick={() => window.print()}>
      <Icon name="printer" /> Print
    </button>
  );

  /* No snapshot at all for a format the app does not score. A printed
     table is read as a result whatever the caption says, and this is the
     page whose output gets pinned to a noticeboard. */
  const standings = !scored ? null : (
    <div className="card elev-sm print-card">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          {/* Club identity on the printed standings — these get pinned to a
              noticeboard or handed out at prizegiving. */}
          {brand?.logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={brand.logoUrl}
              alt=""
              style={{ height: 30, width: "auto", maxWidth: 110, objectFit: "contain", flex: "none" }}
            />
          )}
          <div style={{ minWidth: 0 }}>
            <span className="card-title" style={{ fontSize: 15 }}>{snapshotTitle}</span>
            <div className="text-muted" style={{ fontSize: 13 }}>
              {[brand?.name, eventName].filter(Boolean).join(" · ")}
            </div>
            {/* Under the club and the tournament, so the three lines read as
                one caption on the printed sheet rather than a warning bolted
                above the table. Empty once it is genuinely final. */}
            {snapshotNote && (
              <div className="text-muted" style={{ fontSize: 13, marginTop: 2 }}>
                {snapshotNote}
              </div>
            )}
          </div>
        </div>
        {!sheet && print}
      </div>
      {/* A casual round prints the table its own screen shows — the number
          it is played for and the to-par. The full table's Net repeated the
          Gross on a level round (nobody gets shots) and pushed To par off a
          320px phone (2026-10-07). */}
      {board ?? (
        <LeaderboardTable isStroke={isStroke} isStableford={isStableford} rows={rows} compact={casual} rankedOn={rankedOn} sheet={sheet} />
      )}
      <TotalNote note={totalNote} />
      {/* What the office codes on the sheet mean, for the codes it carries (PR B). */}
      {!board && resultsLegend(rows) && (
        <p className="text-muted" style={{ margin: "8px 0 0", fontSize: 13 }}>
          {resultsLegend(rows)}
        </p>
      )}
      {/* The contests on the sheet that goes to the noticeboard, from the
          reader the public board uses (`contestBoard`). Names, never stakes. */}
      {contests && contests.lines.length > 0 && (
        <section style={{ marginTop: 12 }} aria-label="Contests">
          <span className="card-kicker">Contests</span>
          <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 13, lineHeight: 1.6 }}>
            {contests.lines.map((c) => (
              <li key={c.id}>
                <b>{c.title}</b> — {c.winners.length ? c.winners.join(" & ") : "not decided yet"}
                {c.sponsorName ? ` · sponsored by ${c.sponsorName}` : ""}
              </li>
            ))}
          </ul>
          {contests.thanks.length > 0 && (
            <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
              Thanks to our sponsors: {contests.thanks.map((s) => s.name).join(", ")}
            </p>
          )}
        </section>
      )}
    </div>
  );

  return (
    // Exports, opens and prints — nothing here writes (no action is imported), so the
    // whole of it stays live in an archived tournament (`archive-read-only.ts`).
    <div className="page-split" data-reads="" style={{ display: "grid", gridTemplateColumns: sheet ? "minmax(0, 1fr)" : "360px minmax(0, 1fr)", gap: 16, alignItems: "start" }}>
      {sheet && standings}
      {sheet && standings && <div>{print}</div>}
      <div className="card elev-sm" style={{ gap: 10 }}>
        <span className="card-title" style={{ fontSize: 15 }}>Exports</span>
        {exports.map((e) => (
          <div key={e.label} style={{ display: "flex", alignItems: "center", gap: 12, padding: "8px 0", borderBottom: "1px solid var(--color-divider)" }}>
            <Icon name={e.icon} style={{ color: "var(--color-accent-200)", fontSize: 20, width: 22 }} />
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 14, fontWeight: 500 }}>{e.label}</div>
              <div className="text-muted" style={{ fontSize: 13 }}>{e.desc}</div>
            </div>
            {/* Every export is an outline button (console sweep, J51): the rows are parallel, none
                is THE thing to press, and its label already says whether it downloads or opens. */}
            <button type="button" className="btn btn-secondary" onClick={e.action}>
              {e.kind === "csv" ? "Export CSV" : "Open"}
            </button>
          </div>
        ))}
        <p className="text-muted" style={{ fontSize: 13, margin: "2px 0 0" }}>
          For a PDF: Print → &ldquo;Save as PDF&rdquo;.
        </p>
      </div>
      {!sheet && standings}
    </div>
  );
}
