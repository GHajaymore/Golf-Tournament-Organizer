"use client";
import Link from "@/components/RoomLink";
import { Icon } from "@/components/Icon";
import { LaunchOffer, NowPress } from "@/components/next/NowPress";
import type { StepperPress } from "@/components/LifecycleStepper";
import type { LifecycleTrack } from "@/lib/domain/lifecycle-track";
import { STATE_WORD } from "@/lib/domain/lifecycle-words";
import { nowOn, nowPressAllowed } from "@/lib/domain/now-press";

/**
 * WHAT IS NEXT, in the rail, for a room that does not say it itself: the stop, its line and its one press. It is the strip's own
 * content (`nowOn` decides it for both), so where this is drawn the strip is not.
 *
 * ON A PHONE (`line`, RD-16) it is one row at the thumb, and the row IS the press: the words, and the one thing to do, whose target is
 * the whole row. So it is drawn only where there is something to press: not on a wait, not in the room the job is done in, and not for a
 * person whose role the room refuses (`line` says which of its doors are open to them). Publish to players, where it can be pressed
 * beside another job, is on the same row; then the two presses name the two things, and the sentence is Home's.
 *
 * NEVER A FILLED BUTTON: the one filled button on a screen is the room's. Not drawn on Home, whose Now box says it, in a room with a
 * foot of its own (`roomSaysNext`), or once the event is complete.
 */
export interface RailNowProps {
  track: LifecycleTrack;
  press: StepperPress;
  here: string;
  /** The phone's one row, and which of the job's doors this person may open; absent, the desktop rail's block. */
  line?: { job: boolean; wayOut: boolean };
}

export function RailNow({ track, press, here, line }: RailNowProps) {
  const { complete, refused, wayOut, drawn, offer } = nowOn(here, track, press);
  if (complete) return null;
  const job = track.job;
  const text = refused ? (job.refusal ?? job.text) : job.text;
  // "Round 1 · 6 of 8 cards in" and "Open Event details" name their stop already, and the phase is said just above.
  const stop = track.steps[track.current].label;
  const named = text.includes(stop) || (!refused && drawn && (job.action ?? "").includes(stop));
  const variant = line ? "line" : "rail";
  const nowPress = <NowPress job={job} variant={variant} here={here} homeShown={press.homeShown} mayPress={press.mayPress} archived={press.archived} publish={press.publish} previewMode={press.previewMode} />;
  const publishToo = <>{offer && press.publish?.enabled && <LaunchOffer publish={press.publish} variant={variant} previewMode={press.previewMode} />}</>;
  if (line) {
    // A read-only archive has nothing to press, and its banner says so at the top of the page.
    if (press.archived) return null;
    const presses = !refused && drawn && line.job && !!job.action && nowPressAllowed({ door: job.door, mayPress: press.mayPress, publish: press.publish });
    const offers = offer && !!press.publish?.enabled;
    const out = refused && line.wayOut ? wayOut : null;
    // Refused with no way out from here to offer: the room it is put right in is this one, or is not this person's to open.
    if (!presses && !offers && !out) return null;
    return (
      <div className="sp-line" role="group" aria-label="Next" data-state={refused ? "held" : "now"}>
        {!offers && (
          <p className="sp-line-says">
            {refused && <strong className="sp-held">{STATE_WORD.held}</strong>} {text}
          </p>
        )}
        {presses && nowPress}
        {out && (
          <Link href={out.href} prefetch={false} className="sp-press">
            {out.says} <Icon name="caret-right" />
          </Link>
        )}
        {publishToo}
      </div>
    );
  }
  return (
    <div className="sh-now" data-state={refused ? "held" : "now"}>
      {!named && <p className="sh-now-stop">{stop}</p>}
      {refused && <p className="sh-now-held">{STATE_WORD.held}</p>}
      {text && text !== track.phaseWord && <p className="sh-now-text">{text}</p>}
      {refused && wayOut && (
        <Link href={wayOut.href} prefetch={false} className="sh-press">
          {wayOut.says} <Icon name="caret-right" />
        </Link>
      )}
      {!refused && drawn && nowPress}
      {publishToo}
    </div>
  );
}
