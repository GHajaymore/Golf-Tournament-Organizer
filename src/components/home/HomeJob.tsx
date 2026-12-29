import type { ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { waitOver, type EventNext } from "@/lib/domain/event-next";
import { STATE_WORD } from "@/lib/domain/lifecycle-words";
import { PublishNow } from "./PublishNow";

/** The heading's id: a press that changes the job puts the keyboard here (the design's section 6). */
export const HOME_JOB_ID = "home-job";
/** The kicker of a job that is only a wait. The design's one new word here. */
export const HOME_WAITING = "Waiting";

/**
 * THE ONE JOB, SAID ONCE (K7 piece H2, block D of the Home design of 27 Dec 2026). The kicker says where it is, the heading says
 * the job, and a refusal is said under it, word for word.
 *
 * IT WORKS NOTHING OUT. The words are `eventNext(...).job`'s: the heading is `job.text`, the refusal is `job.refusal`, the act's
 * name is `job.action`. Whether the job is refused is the one answer (`jobRefused`), handed in; whether Publish is offered beside a
 * wait is `nowOn(...).offer`, handed in. Nothing is typed here but the one word "Waiting".
 *
 *   a job to do       "Now · <stop>"         the heading is the job's line
 *   refused           "Needs you · <stop>"   the heading NAMES THE ACT ("Publish to players", "Make results final") and the
 *                                            machine's sentence stands under it, whole. No button that refuses is drawn anywhere:
 *                                            the press is the machine's way out, in the Dock
 *   the machine holds "Needs you · <stop>"   the job is to make the results final and the machine's completion is off (`held`):
 *   the job's move                         the heading stays the job's line, and the Dock says the machine's sentence over its way out
 *   a wait            "Waiting"              the heading is the wait's line, word for word ("… · nothing to do until then"), and
 *                                            its day alone while a line stands under the job ("Also waiting");
 *                                            where Publish is offered and would not be refused, ruling 19's sentence under it
 *   archived          as it was              and the archive's own sentence. No press
 *   complete          no kicker              the finish's own line
 *
 * A MEMBER HAS NO JOB BLOCK (the design's 3.2): `staff` is required, and without it nothing is drawn.
 *
 * DRAWN ON THE SERVER: no press lives here (the Dock holds the one filled button), so it is sent as words. The heading takes the
 * keyboard after a press (`tabIndex={-1}`), and is the card's `h2` under the band's `h1`.
 */
export function HomeJob({
  next,
  on,
  staff,
  refused,
  held,
  launch,
  alsoWaiting,
  archived = null,
  children = null,
}: {
  next: EventNext;
  /** What the Now says on Home to this person (`nowOn("/dashboard", …)`): only whether Publish is offered beside the job is read here. */
  on: { offer: boolean };
  /** Somebody who runs the event. A member reads no job. */
  staff: boolean;
  /** The machine turned the job's press off (`jobRefused(next.job)`). */
  refused: boolean;
  /** The job is not refused itself, and the machine refuses its move (`finalHeld`): only the kicker changes. */
  held: boolean;
  /** The machine's answer to Publish; null for somebody who is handed no box (`PublishNow`). */
  launch: { enabled: boolean } | null;
  /** A line stands under the job ("Also waiting"): a wait then says its day, and not that there is nothing to do. */
  alsoWaiting: boolean;
  /** The archive's own sentence, or null. */
  archived?: string | null;
  /** The day body (H5). */
  children?: ReactNode;
}) {
  if (!staff) return null;
  const { job } = next;
  const stop = job.stop >= 0 ? (next.stops[job.stop] ?? null) : null;
  // A finished event's quiet line is a wait by its key and waits for nothing: it has no stop, and no kicker (the table above).
  const waiting = job.key === "waiting" && job.stop >= 0;
  const kicker = waiting ? HOME_WAITING : stop ? `${refused || held ? STATE_WORD.held : STATE_WORD.now} · ${stop.label}` : null;
  // Refused, the heading names the act and the sentence says why; a refusal with no act to name keeps the job's own line.
  const heading = refused ? (job.action ?? job.text) : alsoWaiting ? waitOver(job.text) : job.text;
  const why = !refused ? null : (job.refusal ?? (job.text !== heading ? job.text : null));
  return (
    <section className="h-job" aria-labelledby={HOME_JOB_ID} data-home-job={job.key} data-home-refused={refused ? "" : undefined} data-home-held={held && !refused ? "" : undefined}>
      {kicker !== null && (
        <p className="h-job-kicker" data-home-kicker="">
          {(refused || held) && !waiting && <Icon name="warning-circle" />}
          <span>{kicker}</span>
        </p>
      )}
      <h2 className="h-job-says" id={HOME_JOB_ID} tabIndex={-1}>
        {heading}
      </h2>
      {why !== null && (
        <p className="h-job-why" data-home-refusal="">
          {why}
        </p>
      )}
      {archived !== null && (
        <p className="h-rather" data-home-archived="">
          {archived}
        </p>
      )}
      {archived === null && <PublishNow job={job} offered={on.offer} launch={launch} />}
      {children}
    </section>
  );
}
