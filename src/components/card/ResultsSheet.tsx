"use client";
import { useState } from "react";
import { holdsNoOverallTotal } from "@/lib/domain/ranked-score";
import { holdsPosition, placeText, sharedRanks } from "@/lib/domain/shared-position";
import type { StandingRow } from "@/components/LeaderboardTable";
import { CardStrip, type StripHole } from "./CardStrip";

export interface SheetCard {
  holes: readonly StripHole[];
  playing?: number | null;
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
 * NO AMOUNT WHILE THE ROUND IS LIVE (`money-layout.ts`: final only, never live).
 * `live` is required; the Prize column and every amount are drawn only when it is
 * false. A player's exposure is not an amount won and is not shown here.
 *
 * Unwired until the mount PR: see `domain-is-reachable`.
 */
export function ResultsSheet({
  rows,
  live,
  amounts = {},
  cards = {},
  openId = null,
  caption = "Results",
}: {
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
  const cols = showPrize ? 6 : 5;
  const figure = (r: StandingRow, n: number) => (!r.started || holdsNoOverallTotal(r) ? "–" : String(n));

  return (
    <div className="c-rs">
      <table>
        <caption className="c-sr">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className="c-pos">Pos</th>
            <th scope="col" className="c-who">Player</th>
            <th scope="col" className="c-thru">Thru</th>
            <th scope="col" className="c-gross">Gross</th>
            <th scope="col" className="c-net">Net</th>
            {showPrize && <th scope="col" className="c-prize">Prize</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const place = holdsPosition(r)
              ? placeText(r, shared)
              : r.withdrew
                ? "WD"
                : r.disqualified
                  ? "DQ"
                  : r.didNotStart
                    ? "DNS"
                    : "–";
            const card = cards[r.id];
            const isOpen = open === r.id && !!card;
            const thru = !r.started ? "–" : r.holesOwed > 0 && r.thru >= r.holesOwed ? "F" : String(r.thru);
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
                </th>
                <td className="c-thru">{thru}</td>
                <td className="c-gross">{figure(r, r.gross)}</td>
                <td className="c-net">{figure(r, r.net)}</td>
                {showPrize && <td className="c-prize">{amounts[r.id] ?? ""}</td>}
              </tr>,
              isOpen ? (
                <tr key={`${r.id}-card`} className="c-strip-row">
                  <td colSpan={cols} id={`c-strip-${r.id}`}>
                    <CardStrip who={r.name} holes={card.holes} playing={card.playing} net={r.started ? r.net : null} />
                  </td>
                </tr>
              ) : null,
            ];
          })}
        </tbody>
      </table>
    </div>
  );
}
