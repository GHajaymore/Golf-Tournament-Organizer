import type { ReactNode } from "react";
import Link from "@/components/RoomLink";
import { BracketClient } from "@/components/BracketClient";
import { LoneFlightNote } from "@/components/LoneFlightNote";
import { QualificationPanel } from "@/components/QualificationPanel";
import { byeLine } from "@/lib/domain/bracket";
import { keepingPreview } from "@/lib/services/screens-shown";
import type { BracketViewData } from "@/lib/services/bracket-view";
import { PROVISIONAL_WORDS, levelAtTheLineWords, thirdPlaceWords } from "@/lib/domain/bracket-board-words";

/**
 * THE BRACKET'S READ HALF (R11): the draw, the play-off for third, the two sentences about byes and flights, and the
 * qualification audit. A server component, mounted by the Bracket screen (which keeps the staff's writes around it) and by
 * the board's Bracket view (`/leaderboard?view=bracket`, always read-only). Lifted whole from `bracket/page.tsx`; the data
 * is `bracketViewFor`'s, the one loader for both.
 *
 * - `readOnly` is REQUIRED: whether the draw offers to record a winner. The board passes true, always.
 * - `isStaff` decides the staff sentences and the qualification audit (the audit is drawn only when the loader was asked
 *   for it, which only a staff viewer's loader is).
 * - `setupMoved` says the knockout's set-up (flights, play-by dates, the play-off for third) is on Tee times & draw, so the
 *   pointer is drawn and the play-off note names that screen. The board passes false and draws no pointer.
 * - `lead` is drawn between the pointer and the draw (the staff's writes on the Bracket screen), `toPlay` is the slot in
 *   the draw's header.
 */
export async function BracketView({
  view,
  readOnly,
  isStaff,
  setupMoved,
  playOffOnTeeTimes,
  lead,
  toPlay,
}: {
  view: BracketViewData;
  readOnly: boolean;
  isStaff: boolean;
  setupMoved: boolean;
  /** Whether the play-off note names Tee times & draw; defaults to `setupMoved`. The board draws no pointer but still names the right screen. */
  playOffOnTeeTimes?: boolean;
  lead?: ReactNode;
  toPlay?: ReactNode;
}) {
  const { koStage, mode, third, straight, qualification } = view;
  return (
    <>
      {setupMoved && koStage && (
        <p data-knockout-setup-moved="" className="text-muted" style={{ margin: "0 0 12px", fontSize: 14, lineHeight: 1.5, maxWidth: "62ch" }}>
          {mode === "flights" ? "The flights, the" : "The"} play-by dates and the play-off for third are set on{" "}
          <Link href={await keepingPreview(`/foursomes?round=${koStage.id}`)} style={{ display: "inline-block", minHeight: 48 }}>
            Tee times &amp; draw
          </Link>
          .
        </p>
      )}
      {lead}
      {/* Two flights by number, one of them holding one player (24 Dec 2026): there is no flights panel to say it, so it is said here,
          with the press that records her. A division into flights says it on its own panel. Staff's. */}
      {isStaff &&
        !readOnly &&
        view.lone.map(({ lone, choices }) => <LoneFlightNote key={lone.key} lone={lone} choices={choices} finished={view.finished} />)}
      {/* The draw says what it is: made from part of the qualifying (the names change with every score), and a tie for the last
          place that nobody has settled. Both are golf, so everybody reads them (the Golf Pro, B150-GP G1 and G2). */}
      {view.provisional && (
        <p data-bracket-provisional="" role="note" style={{ margin: "0 0 12px", fontSize: 14, lineHeight: 1.5, maxWidth: "62ch", fontWeight: 600 }}>
          {PROVISIONAL_WORDS}
        </p>
      )}
      {levelAtTheLineWords(view.levelAtLine).map((words) => (
        <p key={words} data-bracket-level="" role="note" style={{ margin: "0 0 12px", fontSize: 14, lineHeight: 1.5, maxWidth: "62ch" }}>
          {words}
        </p>
      ))}
      {/* A play-off at the cut settled the cut, not the order of those it sent through (G1, 22 Dec 2026). Staff's. */}
      {isStaff &&
        view.playOffAtTheCut.map((words) => (
          <p key={words} data-bracket-playoff-at-the-cut="" role="note" className="text-muted" style={{ margin: "0 0 12px", fontSize: 14, lineHeight: 1.5, maxWidth: "62ch" }}>
            {words}
          </p>
        ))}
      {/* Why the draw holds fewer than the number: players who were cut are never drawn to make it up (ruling, 20 Dec 2026), or the
          round's card has no stroke index (24 Dec 2026). Staff's. */}
      {isStaff &&
        view.drawIsShort.map((words) => (
          <p key={words} data-bracket-short="" role="note" className="text-muted" style={{ margin: "0 0 12px", fontSize: 14, lineHeight: 1.5, maxWidth: "62ch" }}>
            {words}
          </p>
        ))}
      <BracketClient
        winners={view.winners}
        consolation={view.consolation}
        draws={view.draws}
        /* The same string the mode picker is given, and the one `drawBrackets`
           uses to say whether there IS a second bracket and what it is called.
           Empty in `single` mode, "Consolation" in `split`, "Plate" in
           `plate`. */
        mainLabel={view.mainLabel}
        secondLabel={view.secondLabel}
        results={view.results}
        readOnly={readOnly}
        straight={straight}
        madeOn={view.madeOn}
        seeds={mode === "flights" ? undefined : view.seeds}
        playBy={view.playBy}
        toPlay={toPlay}
        printTitle={view.printTitle}
        locale={view.locale}
        seeded={view.seeded}
        awaitingFlights={view.awaitingFlights}
        byNumber={mode === "split"}
        hasLeft={view.hasLeft}
        staff={isStaff}
      />
      {third && (() => {
        // A player reads only the golf (B150-D3b); staff are told the screen to make the play-off on and the one to enter it on.
        const words = thirdPlaceWords(
          { pairing: third.pairing ? { a: third.pairing.a.name, b: third.pairing.b.name } : null, made: third.made, card: third.card },
          { isStaff, makeOn: (playOffOnTeeTimes ?? setupMoved) ? "Tee times & draw" : "the knockout's card on Rounds & formats" },
        );
        return (
          <div className="card elev-sm" data-third-place="" style={{ marginTop: 16, gap: 4 }}>
            <span className="card-kicker">Third place</span>
            <p style={{ fontSize: 14, margin: 0 }}>{words.pairing}</p>
            {words.lines.map((line) => (
              <p key={line} className="text-muted" style={{ fontSize: 13, margin: 0 }}>
                {line}
              </p>
            ))}
          </div>
        );
      })()}
      {straight && isStaff && mode !== "flights" && (
        <p className="text-muted" style={{ fontSize: 13, marginTop: 16, maxWidth: "62ch", lineHeight: 1.5 }}>
          No qualifying round comes before this bracket, so everyone in the field is in the draw
          ({view.entrants} {view.entrants === 1 ? "player" : "players"}), seeded in order.
          {" "}{byeLine(view.entrants)}
        </p>
      )}
      {/* In flights that sentence was wrong twice over: nobody is "in the draw" until the field is
          divided, and afterwards "36 players, seeded in order" describes no bracket on the screen. */}
      {straight && isStaff && mode === "flights" && view.hasFlights && (
        <p className="text-muted" style={{ fontSize: 13, marginTop: 16, maxWidth: "62ch", lineHeight: 1.5 }}>
          No qualifying round comes before these flights, so everyone in the field belongs in one of them
          ({view.entrants} {view.entrants === 1 ? "player" : "players"}). Inside a flight
          the players are seeded in order, and where a flight does not fill a draw of 4, 8, 16, 32, 64 or 128 its
          top seeds get byes.
        </p>
      )}
      {/* Under the draw. Qualification comes first in time, so reading order
          argues for the top — but this is an `on-course` screen, tapped
          one-handed to advance a winner, and the audit is read sitting down.
          Leading with it would bury the thing the screen exists for behind the
          explanation of it. */}
      {qualification && <QualificationPanel {...qualification} />}
    </>
  );
}
