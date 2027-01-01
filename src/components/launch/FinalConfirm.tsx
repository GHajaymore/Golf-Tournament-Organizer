"use client";
import type { ComponentType, ReactNode } from "react";
import Link from "@/components/RoomLink";
import { WIPE_ON_CLOSE } from "@/lib/domain/close-terms";
import { ACT_WORDS } from "@/lib/domain/event-next";
import { Icon } from "../Icon";

/**
 * THE BOXES THAT MAKE THE RESULTS FINAL, AND THE ONE THAT REOPENS THEM, lifted out of `LifecycleBar` as the Publish box was
 * (K7 piece H3, 27 Dec 2026), so Home in the new look can open the same boxes from its own Dock.
 *
 * Three boxes, never two at once, in the order completing asks them:
 *   the rounds nobody played   asked before anything else: completing closes them as not played, and a committee may mean that;
 *   the free plan's terms      what is deleted, the way to keep it first, and the report to take away;
 *   the confirmation           what becoming final does; and, for Reopen, what going back does.
 *
 * IT HOLDS NO STATE AND PRESSES NOTHING ITSELF. Which box is open, what the server asked, and every press of the status action are
 * the card's that draws it (`LifecycleBar` today): this file is the boxes' words and their two buttons, exactly as they were.
 * Every box that can make the results final draws the play-off question handed in (`firstPlace`), and puts its own presses away
 * while that question is open (`askingFirst`).
 *
 * THE NEW LOOK IS HANDED IN (`look`), as `LaunchConfirm` takes its own: absent, the boxes are today's, to the letter.
 */

/** What a look is handed for the box that is open: its words and its presses, nothing to work out. */
export interface FinalBoxParts {
  /** Which box: the unplayed rounds, the free plan's terms, the confirmation, or Reopen's. */
  kind: "unplayed" | "delete" | "final" | "reopen";
  /** The event's name. */
  name: string;
  /** The box's own sentence: the server's question, the plan's terms, or what the press does. */
  says: string;
  /** The way to keep the event, said first where the plan deletes it. */
  keepOffer: string | null;
  /** What to take away before it goes: the final report and Results, where the plan deletes the event. */
  takeAway: readonly { says: string; href: string }[];
  /** The play-off question, where the box makes the results final. */
  firstPlace: ReactNode;
  /** The play-off question is open: the box's own presses are put away. */
  askingFirst: boolean;
  pending: boolean;
  /** The quiet button's words, and the filled one's. */
  notYet: string;
  act: string;
  onShut: () => void;
  onAct: () => void;
}

/** Offered before a plan deletes the event: the report to print or save, and Results. The same two the box draws below (there it is still "Reports"), for a look. */
const TAKE_AWAY = [
  { says: "Open the final report", href: "/reports/final" },
  { says: "Go to Results", href: "/reports" },
] as const;

/** In the new look, the heading of every box that makes the results final: it asks, in the press's own words, so nothing under it does. */
export const FINAL_ASKS = `${ACT_WORDS.final}?`;
/** What becoming final does, and, in the new look, what reopening does: the confirmation's two sentences. */
export const FINAL_SAYS = "The result becomes final: every round still open is closed, and the boards read Final. You can reopen it from here to correct a card.";
export const REOPEN_SAYS =
  `The boards stop reading Final. Rounds stay closed: reopen the round whose cards you need to change. Then press ${ACT_WORDS.final} again. The champion and prize winners go back to be confirmed again. Prizes measured on the course, such as nearest the pin, keep their winners.`;

/** What reopening does, in today's box. */
export const REOPEN_SAYS_TODAY =
  "The boards stop reading Final. Rounds stay closed — re-open the round you need to change its cards — and you can complete the tournament again afterwards. Its champion and prize winners go back to be confirmed again; prizes measured on the course, such as nearest the pin, keep theirs.";

export function FinalConfirm({
  name,
  askingUnplayed,
  confirmingDelete,
  confirmingStatus,
  askingFirst,
  pending,
  deletesOnComplete,
  keepOffer,
  firstPlace,
  onShutUnplayed,
  onCompleteAnyway,
  onShutDelete,
  onCompleteIt,
  onShutStatus,
  onConfirmStatus,
  look: Look = null,
}: {
  name: string;
  /** The question completing asks about rounds nobody played, while its box is open; "" otherwise. */
  askingUnplayed: string;
  confirmingDelete: boolean;
  confirmingStatus: "completed" | "live" | null;
  askingFirst: boolean;
  pending: boolean;
  deletesOnComplete: boolean;
  keepOffer?: string;
  firstPlace: ReactNode;
  onShutUnplayed: () => void;
  onCompleteAnyway: () => void;
  onShutDelete: () => void;
  onCompleteIt: () => void;
  onShutStatus: () => void;
  onConfirmStatus: () => void;
  /** The boxes in the new look (`BoxLook`), handed in by a screen that is in it. */
  look?: ComponentType<FinalBoxParts> | null;
}) {
  if (Look) {
    // EACH BOX IS ITS OWN (`key`): one box follows another in the same place, and without a key the next would be drawn into the
    // last one's elements, the keyboard still on the filled button under its new words. With it the keyboard starts again in the box.
    const shared = { name, keepOffer: null, takeAway: [], askingFirst, pending };
    if (askingUnplayed) {
      return <Look key="unplayed" {...shared} kind="unplayed" says={askingUnplayed} firstPlace={!deletesOnComplete && firstPlace} notYet="Keep playing" act={ACT_WORDS.final} onShut={onShutUnplayed} onAct={onCompleteAnyway} />;
    }
    if (confirmingDelete) {
      return <Look key="delete" {...shared} kind="delete" says={WIPE_ON_CLOSE} keepOffer={keepOffer ?? null} takeAway={TAKE_AWAY} firstPlace={firstPlace} notYet="Not yet" act={ACT_WORDS.final} onShut={onShutDelete} onAct={onCompleteIt} />;
    }
    if (confirmingStatus === "completed") {
      return <Look key="final" {...shared} kind="final" says={FINAL_SAYS} firstPlace={firstPlace} notYet="Not yet" act={ACT_WORDS.final} onShut={onShutStatus} onAct={onConfirmStatus} />;
    }
    if (confirmingStatus === "live") {
      return <Look key="reopen" {...shared} kind="reopen" says={REOPEN_SAYS} firstPlace={null} notYet="Not yet" act="Reopen tournament" onShut={onShutStatus} onAct={onConfirmStatus} />;
    }
    return null;
  }
  return (
    <>
      {/* ROUNDS NOBODY HAS PLAYED, asked before anything else (2026-10-31). Completing closes
          them as not played; a committee may mean that — weather, a short day — so it is asked,
          in the panel's words, and never done on the way past. Answering it IS the confirmation
          on a paid plan; on the free plan the keeping question follows, one topic per dialog. */}
      {askingUnplayed && (
        <div className="dialog-backdrop" onClick={() => !askingFirst && onShutUnplayed()}>
          <div
            className="dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="complete-unplayed-title"
            aria-describedby="complete-unplayed-body"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="dialog-title" id="complete-unplayed-title">Complete “{name}”?</div>
            <div className="dialog-body" id="complete-unplayed-body">
              {askingUnplayed}
              {/* Nothing comes after this box on a plan that keeps the event; on the free plan the next one asks. */}
              {!deletesOnComplete && firstPlace}
            </div>
            {!askingFirst && <div className="dialog-actions">
              <button type="button" className="btn btn-secondary" onClick={onShutUnplayed}>Keep playing</button>
              <button type="button" className="btn btn-primary" disabled={pending} onClick={onCompleteAnyway}>
                Complete anyway
              </button>
            </div>}
          </div>
        </div>
      )}

      {confirmingDelete && (
        <div className="dialog-backdrop" onClick={() => !askingFirst && onShutDelete()}>
          <div
            className="dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="complete-delete-title"
            aria-describedby="complete-delete-body"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="dialog-title" id="complete-delete-title">Complete “{name}”?</div>
            <div className="dialog-body" id="complete-delete-body">
              {/* The upgrade FIRST, before the terms and the delete button —
                  asked before anything goes, never after. */}
              {keepOffer && (
                <div
                  style={{
                    padding: "10px 12px",
                    marginBottom: 10,
                    borderRadius: "var(--radius-md)",
                    background: "color-mix(in srgb, var(--color-accent) 10%, transparent)",
                  }}
                >
                  <span style={{ fontWeight: 600 }}>Want to keep it?</span> {keepOffer}{" "}
                  <Link href="/organization#plan">Upgrade to keep it</Link>
                </div>
              )}
              {WIPE_ON_CLOSE}
              {firstPlace}
            </div>
            {!askingFirst && <div className="dialog-actions">
              {/* Completing starts the fifteen days after which it is deleted
                  (Ajay, 2026-10-21), so the report is offered here to keep —
                  to print, or save as a PDF (2026-10-19). */}
              <Link className="btn btn-secondary" href="/reports/final">
                <Icon name="trophy" /> Open the final report
              </Link>
              <Link className="btn btn-secondary" href="/reports">
                <Icon name="download-simple" /> Go to Reports
              </Link>
              <button type="button" className="btn btn-secondary" onClick={onShutDelete}>Cancel</button>
              <button type="button" className="btn btn-primary" disabled={pending} onClick={onCompleteIt}>
                <Icon name="check-circle" /> Complete it
              </button>
            </div>}
          </div>
        </div>
      )}

      {confirmingStatus && (
        <div className="dialog-backdrop" onClick={() => !askingFirst && onShutStatus()}>
          <div
            className="dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="status-dialog-title"
            aria-describedby="status-dialog-body"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="dialog-title" id="status-dialog-title">
              {confirmingStatus === "completed" ? `Complete “${name}”?` : `Reopen “${name}”?`}
            </div>
            <div className="dialog-body" id="status-dialog-body">
              {confirmingStatus === "completed" ? FINAL_SAYS : REOPEN_SAYS_TODAY}
              {confirmingStatus === "completed" && firstPlace}
            </div>
            {!askingFirst && <div className="dialog-actions">
              <button type="button" className="btn btn-secondary" onClick={onShutStatus}>Cancel</button>
              <button type="button" className="btn btn-primary" disabled={pending} onClick={onConfirmStatus}>
                {confirmingStatus === "completed" ? ACT_WORDS.final : "Reopen tournament"}
              </button>
            </div>}
          </div>
        </div>
      )}
    </>
  );
}
