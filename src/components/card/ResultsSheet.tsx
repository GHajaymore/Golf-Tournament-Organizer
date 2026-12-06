"use client";
import { useState } from "react";
import { holdsNoOverallTotal } from "@/lib/domain/ranked-score";
import { holdsPosition, placeText, sharedRanks } from "@/lib/domain/shared-position";
import { officeCode } from "@/lib/domain/csv-export";
import { cardThru } from "@/lib/domain/results-card";
import { resultsLegend, unrankedNote, type StandingRow } from "@/components/LeaderboardTable";
import { CardStrip, type StripHole } from "./CardStrip";

/**
 * WHAT THE ROUND IS RANKED ON, as the board's own two answers say it (`isStroke`, `isStableford`): stroke play draws gross and
 * net, Stableford draws points, match play draws the match record. REQUIRED: a sheet that does not know its format prints
 * gross 0 and net 0 against a round of matches, and a Stableford ranking with no points on it.
 */
export type SheetKind = "stroke" | "stableford" | "match";

export interface SheetCard {
  holes: readonly StripHole[];
  playing?: number | null;
  /** THIS card's net, from the board's figures: the strip adds up this card's gross and must not sit beside the event's net. */
  net: number | null;
}

/**
 * THE RESULTS SHEET: the board as a real `<table>`, ranked by net with gross
 * beside it (design C, C3, FC4). A row IS a row to assistive technology and keeps
 * its focus ring; the player's name is a button inside the name cell that opens
 * that player's card strip beneath it.
 *
 * THE ROWS ARE `resultsSheetRows(state)`, DRAWN IN THE ORDER GIVEN. This
 * component never sorts, never ranks and never decides a tie: a shared position
 * reads "T4" through `placeText` and `sharedRanks`, as every board does. A manual
 * format's rows are `[]` and it draws nothing.
 *
 * THRU is today's round (`cardThru`, through `todaysThru`), and the WD / DQ / DNS
 * code is `officeCode`, the one the export prints; their reasons are the board's
 * own `unrankedNote` and `resultsLegend`.
 *
 * NO AMOUNT WHILE THE ROUND IS LIVE (`money-layout.ts`: final only, never live).
 * `live` is required; the Prize column and every amount are drawn only when it is
 * false. A player's exposure is not an amount won and is not shown here.
 *
 * Unwired until the mount PR: see `domain-is-reachable`.
 */
export function ResultsSheet({
  kind,
  rows,
  live,
  amounts = {},
  cards = {},
  openId = null,
  caption = "Results",
}: {
  kind: SheetKind;
  /** `resultsSheetRows(state)`, exactly as returned. */
  rows: readonly StandingRow[];
  /** The round can still change, so no amount may be shown. */
  live: boolean;
  /** Prize text by row id, already in the club's currency; read only when `!live`. */
  amounts?: Readonly<Record<string, string>>;
  cards?: Readonly<Record<string, SheetCard>>;
  /** The row open on first draw. */
  openId?: string | null;
  caption?: string;
}) {
  const [open, setOpen] = useState<string | null>(openId);
  if (rows.length === 0) return null;
  const shared = sharedRanks(rows);
  const showPrize = !live && rows.some((r) => amounts[r.id] != null);
  const stroke = kind === "stroke";
  const stableford = kind === "stableford";
  const match = kind === "match";
  const cols = (match ? 4 : 5) + (showPrize ? 1 : 0);
  // The figures the board prints: a stroke row shows what it has once a card is in (LeaderboardTable), a Stableford total
  // is held back for a row the sink unranked for a missed closed round.
  const figure = (r: StandingRow, n: number) => (r.thru <= 0 ? "–" : String(n));
  const points = (r: StandingRow) => (r.thru <= 0 || holdsNoOverallTotal(r) ? "–" : String(r.points));
  const legend = resultsLegend(rows);

  return (
    <div className="c-rs">
      <table>
        <caption className="c-sr">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className="c-pos">Pos</th>
            <th scope="col" className="c-who">Player</th>
            {match ? (
              <th scope="col" className="c-rec">Record</th>
            ) : (
              <th scope="col" className="c-thru">Thru</th>
            )}
            {!match && <th scope="col" className="c-gross">Gross</th>}
            {stroke && <th scope="col" className="c-net">Net</th>}
            {!stroke && <th scope="col" className="c-pts">Pts</th>}
            {showPrize && <th scope="col" className="c-prize">Prize</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const place = holdsPosition(r) ? placeText(r, shared) : officeCode(r) || "–";
            const card = cards[r.id];
            const isOpen = open === r.id && !!card;
            const thru = cardThru(r) || "–";
            const why = unrankedNote(r);
            return [
              <tr key={r.id} data-row={r.id} className={r.rank === 1 && holdsPosition(r) ? "c-tint" : undefined}>
                <td className="c-pos">{place}</td>
                <th scope="row" className="c-who">
                  {card ? (
                    <button
                      type="button"
                      className="c-open"
                      aria-expanded={isOpen}
                      aria-controls={`c-strip-${r.id}`}
                      onClick={() => setOpen(isOpen ? null : r.id)}
                    >
                      {r.name}
                    </button>
                  ) : (
                    r.name
                  )}
                  {why && <div className="c-why">{why}</div>}
                </th>
                {match ? <td className="c-rec">{r.record}</td> : <td className="c-thru">{thru}</td>}
                {!match && <td className="c-gross">{figure(r, r.gross)}</td>}
                {stroke && <td className="c-net">{figure(r, r.net)}</td>}
                {stableford && <td className="c-pts">{points(r)}</td>}
                {match && <td className="c-pts">{r.pts}</td>}
                {showPrize && <td className="c-prize">{amounts[r.id] ?? ""}</td>}
              </tr>,
              isOpen ? (
                <tr key={`${r.id}-card`} className="c-strip-row">
                  <td colSpan={cols} id={`c-strip-${r.id}`}>
                    <CardStrip who={r.name} holes={card.holes} playing={card.playing} net={card.net} />
                  </td>
                </tr>
              ) : null,
            ];
          })}
        </tbody>
      </table>
      {legend && <p className="c-legend">{legend}</p>}
    </div>
  );
}
