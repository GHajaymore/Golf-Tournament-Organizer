"use client";
import { useEffect, useId, useRef, useState } from "react";
import Link from "@/components/RoomLink";
import { LIFESPAN_DAYS, KEPT_AFTER_COMPLETE_DAYS } from "@/lib/domain/close-terms";
import type { LaunchCheck } from "@/lib/domain/launch-check";
import type { CorrectionFacts, LockScope, NextAction, StatusCard } from "@/lib/domain/tournament-status";
import type { TournamentJob } from "@/lib/domain/needs-you-now";
import { cardPressOf, END_EARLY, END_EARLY_SAYS, type CardPress } from "@/lib/domain/lifecycle-track";
import { cardTagOf, pressOf, type NextView, type PressAct } from "@/lib/domain/next-press";
import { useNowFacts } from "./next/now-facts";
import { takeJobOffAddress } from "@/lib/job-on-arrival";
import type { ScreenKey } from "@/lib/domain/console-merges";
import { movedDoor } from "@/lib/domain/moved-door";
import type { ConsoleMode } from "@/lib/console-url";
import { Icon } from "./Icon";
import { MoreInfo } from "./MoreInfo";
import { RefusedAction } from "./RefusedAction";
import { CorrectionButton, CorrectionOpenLine } from "./CommitteeCorrection";
import { LaunchConfirm } from "./launch/LaunchConfirm";
import { useStatusMoves } from "./launch/useStatusMoves";
import type { FirstPlace } from "@/lib/domain/first-place";
import type { PlayersSee } from "@/lib/domain/launch-lists";

/**
 * WHAT THE STATE MACHINE SAYS ABOUT THIS TOURNAMENT, as this card draws it
 * (PR 3) — `statusCardOf(facts)`, worked out on the server and handed down as
 * plain values. This card used to hold its own answers: the chip from
 * `STATUS_META`, the button from `nextLifecycleAction`, the lock from
 * `configurationLocked`, the "being played" notice from `lifecycleMismatch` —
 * four readers, each of which the machine now answers once.
 */
export type LifecycleStatus = StatusCard;

export interface LifecycleSummary {
  name: string;
  dates: string;
  course: string;
  format: string;
  /** The overall result in words — `overallResultLabel`, e.g. "Stableford points". */
  overall: string;
  players: number;
  flights: number;
  rounds: number;
}

const NOBODY_LEVEL: readonly FirstPlace[] = [];

/** The card's name for a reader where the new Home is shown and its kicker is not drawn: the kicker's own words. */
const STATUS_CARD_NAME = "Tournament status";

export function LifecycleBar({
  status,
  isAdmin,
  summary,
  launchOpen,
  players = [],
  deletesOnComplete = false,
  keepOffer,
  closesOn,
  archived = false,
  correction = null,
  correctableScopes = [],
  job,
  next,
  openJob = null,
  endEarly,
  shown,
  previewMode = null,
  launchHere,
  eventId = "",
  firstPlaces = NOBODY_LEVEL,
}: {
  /**
   * FIRST PLACE, WHERE SOMEBODY WAS LEVEL FOR IT (ruling 1, 14 Dec 2026): the tournament's and each flight's, from play over
   * until the results are final. The organizer says in the Make results final box that a play-off decided one; an
   * assistant, who never opens that box, reads the same lines on this card. Empty where nobody is level: nothing is drawn.
   */
  firstPlaces?: readonly FirstPlace[];
  /**
   * THE TOURNAMENT THIS CARD SHOWS (F2). Complete and Reopen send it, and the server refuses the move in words unless
   * it is still the session's tournament: a second tab that switched tournament no longer moves the one the cookie
   * names from this stale card. Absent, every move is refused as out of date — closed, never the cookie's guess.
   */
  eventId?: string;
  /**
   * THE EVENT'S ONE NEXT JOB (S3): `eventNext(...)`'s phase and lock words and its job, so the press below is the SAME answer the
   * head, What's next and the track give (`one-answer-in-every-state.test.ts`). Absent (a test that hands none), the card reads
   * `job` as it did, until S6 removes that.
   */
  next?: NextView | null;
  /**
   * A press door's dialog to open on arrival: What's next enters this event with `?job=publish` or `?job=final` and the dialog is
   * already open (S3). Opened once, only for the Organizer, only when the card's own press is that move and the machine allows it.
   */
  openJob?: PressAct | null;
  /**
   * THE TOURNAMENT'S ONE BUTTON (`tournamentJob`; the panel's ruling on the stepper, 9 Nov; for
   * everyone, the PM, 10 Nov). A job that MOVES the status (Launch, Complete, Reopen) is pressed here
   * as the machine's next action; any other is a link to where it is done ("Open score entry",
   * "Close Round 1") or, waiting, no button at all — never "Make results final" while golf remains
   * to be played. Absent (a test that hands none), the card offers `nextAction` as before.
   */
  job?: TournamentJob | null;
  /**
   * The redesigned screens shown to this request (`screensShownFor`). The job's link follows its room: "Close Round 1" opens Score
   * entry's "Close Round 1" section while that is shown (`relocate`, the one rule) and Rounds & formats otherwise. Absent, today's address.
   */
  shown?: ReadonlySet<ScreenKey>;
  /** The preview the request is in (`previewModeNow`), so the link stays inside a preview; null once the screen is on. */
  previewMode?: ConsoleMode | null;
  /**
   * DOES THIS CARD DRAW LAUNCH (R10b)? Required, so no caller forgets to say. While Home is shown, Launch is pressed in the shell
   * on every set-up screen (`ShellLaunch`) and the card draws none: the dashboard passes `!shown.has("home")`, and a page holds
   * exactly one Launch control (`launch-is-mounted-once.test.tsx`).
   */
  launchHere: boolean;
  /**
   * ENDING EARLY (`endEarlyOf`, the PM, 10 Nov): the machine's Complete, offered only behind a quiet
   * "More" as "End this event early…", while any round remains to be played. Null otherwise.
   */
  endEarly?: NextAction | null;
  /** In a lapsed club's read-only archive (`archiveRefusalFor`): no correction is offered. */
  archived?: boolean;
  /** The committee correction open now, if any (PR 5b) — said here, with Done. */
  correction?: CorrectionFacts | null;
  /** The locked scopes a correction may open (`correctable`): what the dialog offers. */
  correctableScopes?: readonly LockScope[];
  /**
   * The upgrade that would keep it — "Birdie keeps every tournament for good —
   * $49 a month." — asked BEFORE anything is deleted, on the card from the
   * start and first in the dialog (Ajay, 2026-09-29). The rule does not change;
   * the club is told how to keep its results while it still can.
   */
  keepOffer?: string;
  /**
   * The day it closes on its own, once the daily sweep has seen its golf begin
   * (`closesAt`, never moved). Undefined before then, when the rule is stated
   * instead of a date.
   */
  closesOn?: string;
  /**
   * Completing this tournament starts the fifteen days after which it is deleted — the Free plan's terms for a club
   * created on them (`wipesOnCloseFor`). The button then asks first, with the
   * way to Reports in front of the organizer.
   */
  deletesOnComplete?: boolean;
  /**
   * THE MACHINE'S ANSWER — step, chip, lock, the one next action and its
   * refusal (see `LifecycleStatus`). The refusal is the machine's
   * `nextAction.disabledBecause`, and its way out comes with it: the button is
   * drawn refused, in place, by `RefusedAction`. The action refuses anyway — a
   * `"use server"` export is a public endpoint — but an organizer should not
   * have to press a thing to find out it will not work.
   *
   * The question completing must ask first, when some rounds have no scores, is
   * `nextAction.asks` (`completingCheckFor`, the action's own check). Asked
   * before the free plan's notice — one topic per dialog — and the server asks
   * it too, for a page that has sat open while a round's cards went in or out.
   */
  status: LifecycleStatus;
  isAdmin: boolean;
  summary: LifecycleSummary;
  /**
   * What setup still has open that does not stop a launch — no tee sheet, no
   * money answer, no flights (`launchCheck`, the setup flow's own steps). Said
   * in the launch dialog, plain text, before the organizer presses (gap G3,
   * 2026-10-31). Refusals disable the button instead; these never do.
   */
  launchOpen?: Pick<LaunchCheck, "warnings" | "stepsOpen" | "steps">;
  /** What players see the moment Publish to players is pressed (`publishSayingsFor`): said in the dialog, sheet by sheet. */
  players?: readonly PlayersSee[];
}) {
  const [confirming, setConfirming] = useState(false);
  /** The card's overflow, holding "End this event early…". */
  const [moreOpen, setMoreOpen] = useState(false);
  const moreId = useId();
  // Asked of nobody here: the page already said whether this card stands on the new Home (`launchHere` is false exactly there).
  const homeShown = !launchHere;
  const completed = status.step === "completed";
  /**
   * COMPLETING AND REOPENING (K7 piece H4): which box is open, what the server asked and what it refused are `useStatusMoves`'s,
   * the one path every place that presses a status move asks. This card presses it where the new Home is not shown, and draws
   * the boxes in place, today's. Where the new Home is shown the presses are the Dock's and More's at the card's foot, each
   * with its own boxes: this card presses nothing there and draws no box.
   */
  const moves = useStatusMoves({ eventId, name: summary.name, completed, deletesOnComplete, keepOffer, firstPlaces, canSettle: isAdmin }, null);
  const { pending, refused, firstPlace } = moves;
  // The machine's lock, the same one the server's actions ask.
  const locked = status.locked;
  const mismatch = status.underWay;
  const launched = status.step !== "setting-up";

  /**
   * The one next step, decided by the state machine (`tournamentStatus`).
   *
   * It was a ladder of `if`s here, and being local is what let it be wrong:
   * on a draft tournament with results in it, it offered "Start taking
   * entries" while the warning underneath offered "Publish to players", so the
   * card and the banner disagreed about the next step in the space of two
   * inches. One function answers it now, and the dashboard reads the same one
   * to decide whether its own header still deserves a primary button.
   */
  const press: CardPress = next ? pressOf(next.job, status.nextAction, !!endEarly, launchHere) : cardPressOf(status.nextAction, job ?? null);
  /** The one phase word while launched (`cardTagOf`), never "Live" over an event still ahead. */
  const tag = cardTagOf(status, next);
  /** Where the job's link leads NOW: the room that holds the job while its screen is shown (`relocate`), the preview kept. */
  const own = next?.job ?? job ?? null;
  const jobLink = (href: string) => (own ? movedDoor({ href, job: own.key, role: "admin", roundId: own.roundId ?? undefined }, shown, previewMode).href : href);
  // A completed event's Reopen is a remedy, not a next job: it stays as the card's quiet press whatever the job is.
  const reopen = press.kind !== "move" && status.nextAction?.kind === "reopen" ? status.nextAction : null;
  const action = press.kind === "move" && (press.action.kind !== "launch" || launchHere) ? press.action : reopen;
  /**
   * LAUNCH BESIDE AN INTERRUPT (Golf Product Lead, 6 Dec 2026): a draft whose job is an interrupt (entries to approve, strokes to give)
   * has that job's link as its one primary press, and Launch stays one press away as the SECONDARY button, here while this card holds
   * Launch (`launchHere`; with Home shown the stepper's `LaunchOffer` is that secondary).
   */
  const launchBeside = launchHere && press.kind === "link" && status.nextAction?.kind === "launch" ? status.nextAction : null;
  /** Ending early, behind "More" (`endEarlyOf`, composed in the page): never a Complete beside the job. */
  const early = press.kind === "move" ? null : (endEarly ?? null);
  /**
   * PRESS A STATUS MOVE — Launch opens its dialog; Complete (the card's button, or "End this event
   * early…") asks about a round nobody played first, then the free plan's keeping notice, then confirms;
   * Reopen confirms. One path, so ending early asks exactly what completing asks.
   */
  const pressMove = (a: NextAction) => {
    if (a.kind !== "launch") return moves.press(a);
    moves.reset();
    setConfirming(true);
  };

  /** The Publish box's facts, which Home's Dock presses with; null where the new Home is not shown. */
  const nowFacts = useNowFacts();
  /** The dialog a press door asked to be open on arrival (`?job=`), opened once, and the word taken off the address. */
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || !openJob || !isAdmin) return;
    opened.current = true;
    // Where the new Home is shown the boxes are its Dock's, and there is one of each: this card never opens a second. The Dock comes
    // late, so the word is left on the address for it while its press may be made; while it may not, nothing opens and the word goes.
    const docks =
      homeShown &&
      !archived &&
      (openJob === "publish" ? !!nowFacts?.publish?.enabled : openJob === "final" && press.kind === "move" && press.action.kind === "complete" && press.action.enabled);
    if (docks) return;
    const wants = openJob === "publish" ? "launch" : openJob === "final" ? "complete" : "reopen";
    // Off the address already (she came Back to it): it was answered, and nothing opens again.
    if (!takeJobOffAddress()) return;
    if (!homeShown && press.kind === "move" && press.action.enabled && press.action.kind === wants) pressMove(press.action);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, []);

  /**
   * WHAT IS LEFT OF THE CARD WHERE THE NEW HOME IS SHOWN (K7, H2 step 7 and H4): the job, its press, the chip and the lock line are
   * Home's own card's and its Dock's; Reopen and "End this event early…" are under More at that card's foot (`HomeMore`). The line
   * under "Play over", an assistant's first-place lines, the notices and the committee correction stay; with none of them there is
   * no card, never an empty box. What is left has a mark and a name (`data-status-card`), so it can be found and held to the one answer.
   */
  const cardLeft =
    !homeShown ||
    !!status.chipDetail ||
    (!isAdmin && !completed && firstPlaces.length > 0) ||
    !!mismatch ||
    !!deletesOnComplete ||
    (isAdmin && launched && !completed && !archived && correctableScopes.length > 0);

  return (
    <>
      {/**
       * ONE CARD FOR THE LIFECYCLE, because it used to be two that argued.
       *
       * The status card said "Draft" with a primary button offering to take
       * entries, and a separate warning card directly beneath it said 47
       * results were in with its own primary button offering to launch. Two
       * cards, two primary buttons, one subject — and the screen stating a
       * fact in the first and apologising for it in the second.
       *
       * They are one card now: the state, what disagrees with it, and the
       * single thing to do about it.
       */}
      {cardLeft && (
      <div
        className="card elev-sm"
        {...(homeShown ? { "data-status-card": "", role: "group", "aria-label": STATUS_CARD_NAME } : {})}
        style={{
          gap: 8,
          marginBottom: 16,
          // The accent edge is the warning's, kept only while there IS one, so
          // an ordinary tournament's status card stays quiet furniture.
          borderLeft: mismatch ? "3px solid var(--color-accent)" : undefined,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          {!homeShown && <span className="card-kicker">{STATUS_CARD_NAME}</span>}
          {/* THE MACHINE'S CHIP (PR 3): the step, and what qualifies it —
              "Setting up · results in" where this card used to print "Setting
              up" beside a second "Being played" chip (D5), and "Play over" for
              the window between the last card and the result (2d). While launched
              it says the event's one phase word, as the title and the track do. */}
          {!homeShown && (
            <span className={`tag ${tag.tag}`} data-card-tag="" style={{ fontSize: 13 }}>
              {tag.dot && <Icon name="circle" weight="fill" style={{ fontSize: 13, marginRight: 5 }} />}
              {tag.word}
            </span>
          )}
          {status.chipDetail && (
            <span className="text-muted" style={{ fontSize: 13 }}>
              {status.chipDetail}
            </span>
          )}
          {locked && !homeShown && (
            <span className="text-muted" style={{ fontSize: 13, display: "inline-flex", alignItems: "center", gap: 5 }}>
              <Icon name="lock-simple" /> {next?.lockLine || "Locked"}
            </span>
          )}
          <div style={{ flex: 1 }} />
          {/* The job's own line and its way there: always, except beside this card's own status button, which says it. With Home
              shown the track above draws "Publish to players", and this card used to say only "Setting up" (18 Dec 2026). */}
          {!homeShown && press.text && (press.kind !== "move" || !action) && (
            <span className="text-muted" style={{ fontSize: 13 }}>
              {press.text}
            </span>
          )}
          {!homeShown && isAdmin && press.kind === "link" && (
            <Link href={jobLink(press.href)} className="btn btn-primary">
              {press.label} <Icon name="arrow-right" />
            </Link>
          )}
          {isAdmin && launchBeside && launchBeside.enabled && (
            <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => pressMove(launchBeside)}>
              <Icon name="paper-plane-tilt" /> {launchBeside.label}
            </button>
          )}
          {!homeShown && isAdmin && action && action.enabled && (action.kind === "draw" || action.kind === "schedule") && (
            // A round owes its draw, or the league's next week its day (2e): the
            // way there, not a status change.
            <Link href={action.href} className="btn btn-primary">
              {action.label} <Icon name="arrow-right" />
            </Link>
          )}
          {/* Where the new Home is shown no status move is pressed here: the Dock's, and More's at the card's foot. */}
          {!homeShown && isAdmin && action && action.enabled && action.kind !== "draw" && action.kind !== "schedule" && (
            <button
              type="button"
              className={action.kind === "reopen" ? "btn btn-secondary" : "btn btn-primary"}
              disabled={pending}
              onClick={() => pressMove(action)}
            >
              {action.kind === "launch" && <Icon name="paper-plane-tilt" />} {action.label}
            </button>
          )}
          {/* THE OVERFLOW (the PM, 10 Nov): a quiet "More", holding the one early, destructive action. */}
          {!homeShown && isAdmin && early && (
            <button
              type="button"
              className="btn btn-secondary"
              aria-expanded={moreOpen}
              aria-controls={moreId}
              // Named apart from the card's explanations (`MoreInfo`, each a button named "More"), and
              // starting with the words it shows.
              aria-label="More actions"
              onClick={() => setMoreOpen((o) => !o)}
            >
              More <Icon name="caret-down" />
            </button>
          )}
        </div>

        {!homeShown && isAdmin && early && moreOpen && (
          <div id={moreId} role="group" aria-label="Ending this event" style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 6, minWidth: 0 }}>
            {early.enabled ? (
              <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => pressMove(early)}>
                {END_EARLY}
              </button>
            ) : (
              // Refused in place, as every refused press is: the reason, word for word, and the way out.
              <RefusedAction label={END_EARLY} reason={early.disabledBecause ?? ""} wayOut={early.wayOut} primary={false} />
            )}
            <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.55, maxWidth: "68ch" }}>
              {END_EARLY_SAYS}
            </p>
          </div>
        )}

        {!isAdmin && !completed && firstPlace}

        {/* REFUSED IN PLACE (PR 3, `RefusedAction`): the button the machine
            refuses, its reason directly under it, ending in the way out. It
            was a disabled button with the reason in a tooltip and a second
            card below — "Not yet — publish to players" — saying it again. */}
        {isAdmin && launchBeside && !launchBeside.enabled && (
          <RefusedAction label={launchBeside.label} icon="paper-plane-tilt" reason={launchBeside.disabledBecause ?? ""} wayOut={launchBeside.wayOut} primary={false} />
        )}
        {!homeShown && isAdmin && action && !action.enabled && (
          <RefusedAction
            label={action.label}
            icon={action.kind === "launch" ? "paper-plane-tilt" : action.kind === "complete" ? "check-circle" : undefined}
            reason={action.disabledBecause ?? ""}
            wayOut={action.wayOut}
          />
        )}

        {/* The disagreement, in the card that shows the status it disagrees
            with. One idea and one sentence: what launching DOES is on the
            dialog that launching opens, which is where somebody deciding
            whether to press it is actually standing. */}
        {mismatch && (
          <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.6 }}>
            <span style={{ fontWeight: 600 }}>{mismatch.title}.</span> {mismatch.detail}
          </p>
        )}
        {/* THE ALERT, from the start rather than at the last click: the free
            plan deletes this tournament when it is completed, and the time to
            decide to keep it is before then. */}
        {deletesOnComplete && !completed && (
          <p role="note" style={{ fontSize: 13, margin: 0, lineHeight: 1.6 }}>
            <Icon name="warning-circle" style={{ color: "var(--color-danger)" }} />{" "}
            <span style={{ fontWeight: 600 }}>
              Once completed, this tournament is kept read-only for {KEPT_AFTER_COMPLETE_DAYS} days, then deleted.
            </span>{" "}
            {closesOn
              ? `If nobody completes it, it closes on ${closesOn} and is deleted then.`
              : `If nobody completes it, it closes ${LIFESPAN_DAYS} days after its first round is played.`}{" "}
            {keepOffer}{" "}
            <Link href="/organization#plan">Upgrade to keep it</Link>
          </p>
        )}
        {/* AND AFTER: completed on the free plan, it is read-only until the
            day it goes (2026-10-21) — said here, where the organizer lands,
            with the two ways to keep it. */}
        {deletesOnComplete && completed && (
          <p role="note" style={{ fontSize: 13, margin: 0, lineHeight: 1.6 }}>
            <Icon name="warning-circle" style={{ color: "var(--color-danger)" }} />{" "}
            <span style={{ fontWeight: 600 }}>
              {/* The DELETION day, said as one (Golf Product Lead, 22 Dec 2026): "until" left the day to be guessed. */}
              {closesOn ? `Completed and read-only. Deleted on ${closesOn}.` : "Completed and read-only, then deleted."}
            </span>{" "}
            Save the <Link href="/reports/final">final report</Link> to keep a copy. {keepOffer}{" "}
            <Link href="/organization#plan">Upgrade to keep it</Link>
          </p>
        )}
        {/* THE COMMITTEE CORRECTION replaces "Unlock configuration" (PR 5b; TD Q2):
            one scope, a reason in Recent changes, closed at Done or the end of the
            club's day. Not offered on a lapsed club's read-only archive: there is
            nothing to open it FOR, and the banner above every screen says why. */}
        {/* State machine PR 9b: the retired blanket flag is not read, so a tournament
            that held it is locked like any other and gets the same button — there is
            no "Lock setup again" and no note about the old way. */}
        {isAdmin && launched && !completed && !archived && correctableScopes.length > 0 && (
          <CorrectionButton scopes={correctableScopes} />
        )}
      </div>
      )}
      {correction && (
        <div style={{ marginTop: 4 }}>
          <CorrectionOpenLine correction={correction} isAdmin={isAdmin} />
        </div>
      )}

      {/**
       * WHY THE NEXT STEP IS NOT AVAILABLE, said in full and in place.
       *
       * A greyed-out button with no explanation is the worst of both: it stops
       * the organizer and tells them nothing, so they go looking for a bug.
       * Both messages name the screen that fixes it, because a refusal that
       * does not say what to do next makes the app the obstacle.
       *
       * Only the SERVER'S answer now (PR 3): a refusal known before the press
       * is drawn in place by `RefusedAction`, under the button it refuses. This
       * card is for the press the page could not foresee — a card submitted
       * while it sat open.
       */}
      {!homeShown && isAdmin && refused && (
        <div
          className="card elev-sm"
          style={{ marginBottom: 16, borderLeft: "3px solid var(--color-accent)", gap: 6 }}
        >
          <span className="card-title" style={{ fontSize: 14 }}>
            <Icon name="warning-circle" /> Not yet — {action?.label.toLowerCase()}
          </span>
          {/* Its first sentence, the rest an ⓘ away (2026-10-05). The words
              are the server's own refusal, unchanged — only folded, so the
              dashboard's "Needs you now" and this card do not both spell out
              the same dispute in full. */}
          {(() => {
            const reason = refused;
            const cut = reason.indexOf(". ");
            return cut < 0 ? (
              <p className="text-muted" style={{ fontSize: 14, margin: 0, lineHeight: 1.55 }}>
                {reason}
              </p>
            ) : (
              <MoreInfo short={reason.slice(0, cut + 1)}>{reason}</MoreInfo>
            );
          })()}
        </div>
      )}

      {/* The second Launch button lived here, in a card of its own, and it is
          gone deliberately rather than merely moved. `nextLifecycleAction`
          returns Launch for exactly the tournaments this banner used to fire
          on, so the button in the card above IS this button — offering it
          twice was the duplication, not the placement. */}

      {/* THE BOXES THAT MAKE THE RESULTS FINAL, AND REOPEN'S (K7 pieces H3 and H4): their words and buttons are `FinalConfirm`'s, and
          which is open, what the server asked and every press of the status action are `useStatusMoves`'s. Drawn here only where this
          card presses: on the new Home the Dock and More each hold their own. */}
      {!homeShown && moves.boxes}

      {confirming && <LaunchConfirm summary={{ ...summary, eventId }} launchOpen={launchOpen} players={players} onClose={() => setConfirming(false)} />}
    </>
  );
}
