"use client";

import Link from "@/components/RoomLink";
import { useId, type CSSProperties } from "react";
import { usePathname } from "next/navigation";
import "./lifecycle-stepper.css";
import { Icon } from "./Icon";
import { LaunchOffer, NowPress, type PublishDialog } from "./next/NowPress";
import { RefusedAction } from "./RefusedAction";
// Leaves only (the PE's ruling on #1728, W1): the words and "where is it open" from `lifecycle-words`, the track's shapes as types.
import { STATE_WORD, stepperOpenOn } from "@/lib/domain/lifecycle-words";
import type { LifecycleTrack, TrackGroup, TrackState, TrackStep } from "@/lib/domain/lifecycle-track";
import { nowPressDrawn } from "@/lib/domain/now-press";
import { useKeepingPreview } from "@/lib/use-keeping-preview";
import type { ConsoleMode } from "@/lib/console-url";

/**
 * THE EVENT'S TRACK, DRAWN (navigation slice S2; `docs/navigation.md`). It READS `track`, which is `eventNext` arranged
 * (`trackFrom`), and works nothing out: the stops, their states, the Now, the count and the one job are all the track's.
 *
 *   ON THE EVENT HOME ("/dashboard"): the phase and the count ("Set up · 5 of 5 done · 2 optional"), the Now (what it is, its
 *   line and, where the status card does not hold it, its one press), the track in three groups (Set up · Play · Finish),
 *   the lock line, and "Every step, with its reason".
 *
 *   EVERYWHERE ELSE: ONE LINE of 48px at most, on a phone too ("Live  Round 1 · 6 of 8 cards in  Open score entry ›"). The room
 *   keeps its first screen for its own job; at 393px this is what takes the shell above a room's heading from about 273px to a
 *   sixth of the screen (WA-28, part 1).
 *
 * THE ONE PRESS is `NowPress` (`job.door`), once per page. Refused, it is a real button that does nothing with the machine's
 * refusal word for word beside it (`aria-describedby`) and its way out.
 *
 * STATES ARE SAID IN SHAPE AND IN WORDS: a stop is Done, Now, To do, Optional, Not used or Locked (`STATE_WORD`). A Not used or
 * Locked stop invites no change, so it is not a link; nor is a stop whose room is this screen. No stop is under 24px wide
 * on a phone: groups wrap, never squeeze (`phaseSize`; the guarantee B189 asked for, held by `stepper-stops-at-320.test.tsx`).
 *
 * A CLIENT component for one reason: the console's LAYOUT draws it, and a layout is not drawn again as an organizer moves
 * between its screens, so the screen it sits on is read here (`usePathname`). While it is shown the rail and the journey card it
 * replaces stand aside (`lifecycle-stepper.css`): never a second rail beside the first.
 */
export interface StepperPress {
  /** An organizer may publish; staff may follow a link. */
  mayPress: boolean;
  /** The archive's sentence, or null. */
  archived: string | null;
  /** The new Home is shown, so the status card hands publishing to the Now. */
  homeShown: boolean;
  /** The publish dialog's facts, only while the job is publishing. */
  publish: PublishDialog | null;
  previewMode: ConsoleMode | null;
}

const NO_PRESS: StepperPress = { mayPress: true, archived: null, homeShown: false, publish: null, previewMode: null };

export function LifecycleStepper({
  track,
  here: told,
  press = NO_PRESS,
}: {
  track: LifecycleTrack | null;
  /** The screen it is drawn on: read from the router; given only by a test. */
  here?: string;
  press?: StepperPress;
}) {
  const path = usePathname();
  const why = useId();
  // Inside the engineer's building preview the address says so, and a link keeps it on; anywhere else a link is plain.
  const keep = useKeepingPreview();
  if (!track) return null;
  const here = told ?? path ?? "";
  const cur = track.steps[track.current];
  const job = track.job;
  const refused = !job.enabled;
  const wayOut = job.wayOut && job.wayOut.href.split(/[?#]/)[0] !== here ? job.wayOut : null;
  const drawn = nowPressDrawn({ door: job.door, here, homeShown: press.homeShown });
  const nowPress = (variant: "primary" | "strip") => (
    <NowPress job={job} variant={variant} here={here} homeShown={press.homeShown} mayPress={press.mayPress} archived={press.archived} publish={press.publish} previewMode={press.previewMode} />
  );
  const complete = track.now === null;
  // Launch is offered beside the job while it is not the job (publishing is the last stop; the machine allows it earlier).
  const jobPublishes = job.door.kind === "press" && job.door.act === "publish";
  const offerHere = !complete && !jobPublishes && !!press.publish && press.mayPress && !press.archived && (here !== "/dashboard" || press.homeShown);
  const offer = (variant: "primary" | "strip") => (offerHere && press.publish ? <LaunchOffer publish={press.publish} variant={variant} previewMode={press.previewMode} /> : null);

  if (!stepperOpenOn(here)) {
    // FOLDED: one line, 48px at most, on a phone too (below 360px a second row when the phase and the press cannot share one).
    const context = complete ? "" : refused ? (job.refusal ?? job.text) : job.text || cur.label;
    return (
      <section className="ls ls-folded" aria-label="Where this tournament is" data-phase={track.phase} data-state={cur.state}>
        <span className="ls-chip" data-phase={track.phase}>
          {track.phase === "complete" && <Icon name="check" />} {track.phaseWord}
        </span>
        {refused && (
          <span className="ls-chip" data-state="held">
            {STATE_WORD.held}
          </span>
        )}
        {context && (
          // The words after the last " · " of a quiet line ("… · nothing to do until then") go at 430px and under, where the strip
          // cut them as "… · nothin…" (S7, UI/UX sign-off 12 Dec 2026). Still in the text, so a reader and a test find it whole.
          <span className="ls-line">
            {job.quiet && !refused && context.includes(" · ") ? (
              <>
                {context.slice(0, context.lastIndexOf(" · "))}
                <span className="ls-tail">{context.slice(context.lastIndexOf(" · "))}</span>
              </>
            ) : (
              context
            )}
          </span>
        )}
        {refused && wayOut && (
          <Link href={keep(wayOut.href)} className="ls-link ls-strip-press">
            {wayOut.says} <Icon name="caret-right" />
          </Link>
        )}
        {!refused && drawn && nowPress("strip")}
        {offer("strip")}
      </section>
    );
  }

  return (
    <section className="ls" aria-label="Where this tournament is" data-phase={track.phase} data-state={cur.state}>
      <div className="ls-head">
        <span className="ls-chip" data-phase={track.phase}>
          {track.phase === "complete" && <Icon name="check" />} {track.phaseWord}
        </span>
        <p className="ls-title">{track.countWords}</p>
      </div>

      {!complete && (
        <div className="ls-now" data-state={refused ? "held" : cur.state}>
          <p className="ls-now-kick">
            {refused && <span className="ls-chip" data-state="held">{STATE_WORD.held}</span>} Now · {cur.label}
          </p>
          <p className="ls-now-text" id={why}>
            {job.quiet && <Icon name="calendar-blank" />} {refused ? (job.refusal ?? job.text) : job.text}
          </p>
          {refused && drawn && press.mayPress && job.action && (
            <span data-now-press="" data-act="publish" data-variant="primary">
              <RefusedAction label={press.publish?.label ?? job.action} icon="paper-plane-tilt" reason={job.refusal ?? ""} wayOut={wayOut ? { says: wayOut.says, href: keep(wayOut.href) } : null} />
            </span>
          )}
          {!refused && drawn && <div className="ls-now-act">{nowPress("primary")}</div>}
          {offerHere && <div className="ls-now-act">{offer("primary")}</div>}
        </div>
      )}

      <ol className="ls-track">
        {track.groups.map((g) => (
          <li key={g.key} className="ls-phase" data-group={g.key} data-state={groupState(g, track.now === null ? null : track.steps[track.now])} style={phaseSize(Math.max(1, g.steps.length))}>
            <span className="ls-phase-title">{g.title}</span>
            {g.steps.length === 0 ? (
              <span className="ls-none" aria-hidden="true">
                —
              </span>
            ) : (
              <ol className="ls-stops">
                {g.steps.map((s) => (
                  <li key={s.key} className="ls-stop" data-state={s.state} aria-current={s === cur && !complete ? "step" : undefined}>
                    <StopLabel step={s} here={here} keep={keep} className="ls-stop-link">
                      <Dot state={s.state} />
                      <span className="ls-stop-label">{s.label}</span>
                      <span className="ls-stop-word">{STATE_WORD[s.state]}</span>
                    </StopLabel>
                  </li>
                ))}
              </ol>
            )}
          </li>
        ))}
      </ol>

      {track.lockLine && <p className="ls-lock">{track.lockLine}</p>}

      <details className="ls-every">
        <summary>Every step, with its reason</summary>
        <div className="ls-cols">
          {track.groups.map((g) => (
            <div key={g.key} className="ls-col">
              <p className="ls-col-title">{g.title}</p>
              <ul className="ls-rows">
                {g.steps.map((s) => (
                  <li key={s.key} className="ls-row" data-state={s.state} data-current={s === cur && !complete ? "" : undefined}>
                    <Dot state={s.state} />
                    <span className="ls-row-body">
                      <StopLabel step={s} here={here} keep={keep} className="ls-row-label">
                        {s.label}
                      </StopLabel>{" "}
                      <span className="ls-row-word">{STATE_WORD[s.state]}</span>
                      {s.reason && <span className="ls-row-reason">{s.reason}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </details>
    </section>
  );
}

/**
 * A stop's name: a link to its room, except where a link would invite the wrong thing: a Not used or Locked stop (nothing to
 * change), and the stop whose room is this screen (a link to itself).
 */
function StopLabel({ step, here, keep, className, children }: { step: TrackStep; here: string; keep: (p: string) => string; className: string; children: React.ReactNode }) {
  const inert = step.state === "not-used" || step.state === "locked" || step.href.split(/[?#]/)[0] === here;
  if (inert) return <span className={className}>{children}</span>;
  return (
    <Link href={keep(step.href)} className={className}>
      {children}
    </Link>
  );
}

/** A group's own state, for its heading: where the Now is, else done when every stop is, else to do. */
function groupState(g: TrackGroup, now: TrackStep | null): "now" | "done" | "todo" {
  if (now && g.steps.includes(now)) return "now";
  return g.steps.length > 0 && g.steps.every((s) => s.state === "done" || s.state === "not-used") ? "done" : "todo";
}

/**
 * A group's share of the track: it grows with its stops, and `--n` lets the narrow bar give each stop at least 30px (a 24px
 * target and its gap), so a group wraps to its own row instead of squeezing its stops (B189, WCAG 2.5.8).
 */
function phaseSize(n: number): CSSProperties {
  return { flexGrow: n, ["--n" as string]: n };
}

/** A stop's mark: ticked, ringed, dashed, struck or fixed. The shape says it as well as the colour. */
function Dot({ state }: { state: TrackState }) {
  return (
    <span className="ls-dot" data-state={state} aria-hidden="true">
      {state === "done" ? <Icon name="check" /> : null}
    </span>
  );
}
