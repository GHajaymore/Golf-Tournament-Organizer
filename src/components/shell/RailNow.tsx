"use client";
import Link from "@/components/RoomLink";
import { Icon } from "@/components/Icon";
import { LaunchOffer, NowPress } from "@/components/next/NowPress";
import type { StepperPress } from "@/components/LifecycleStepper";
import type { LifecycleTrack } from "@/lib/domain/lifecycle-track";
import { STATE_WORD } from "@/lib/domain/lifecycle-words";
import { nowOn } from "@/lib/domain/now-press";

/**
 * WHAT IS NEXT, in the rail, for a room that does not say it itself: the stop, its line and its one press. It is the strip's own
 * content (`nowOn` decides it for both), so on a desktop the strip is not drawn and on a phone this is not.
 *
 * NEVER A FILLED BUTTON: the one filled button on a screen is the room's. Not drawn on Home, whose Now box says it, in a room with a
 * foot of its own (`roomSaysNext`), or once the event is complete.
 */
export function RailNow({ track, press, here }: { track: LifecycleTrack; press: StepperPress; here: string }) {
  const { complete, refused, wayOut, drawn, offer } = nowOn(here, track, press);
  if (complete) return null;
  const job = track.job;
  const text = refused ? (job.refusal ?? job.text) : job.text;
  // "Round 1 · 6 of 8 cards in" and "Open Event details" name their stop already, and the phase is said just above.
  const stop = track.steps[track.current].label;
  const named = text.includes(stop) || (!refused && drawn && (job.action ?? "").includes(stop));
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
      {!refused && drawn && (
        <NowPress job={job} variant="rail" here={here} homeShown={press.homeShown} mayPress={press.mayPress} archived={press.archived} publish={press.publish} previewMode={press.previewMode} />
      )}
      {offer && press.publish?.enabled && <LaunchOffer publish={press.publish} variant="rail" previewMode={press.previewMode} />}
    </div>
  );
}
