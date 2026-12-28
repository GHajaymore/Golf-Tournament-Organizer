/**
 * WHETHER THE NOW'S ONE PRESS IS DRAWN HERE (navigation slice S2), the one answer `NowPress` asks.
 *
 * The press is the event's job (`eventNext(...).job.door`), drawn once per page by the track's own card (`LifecycleStepper`):
 * as the strip's trailing action in every room, and as the filled primary on the event home. This says WHEN, and decides nothing
 * about WHAT (the words, the door and the refusal are `eventNext`'s):
 *
 *   none               nothing to press: a quiet wait, or a finished event
 *   a go door here     the room the job is done in holds its own control, so the strip is information only (never a link to itself)
 *   Make results final, Reopen results
 *                      their dialogs live in the status card until S3 lifts them, so the card keeps those buttons and the
 *                      Now says the line only (the home keeps exactly one button with those words)
 *   the event home     never: the status card holds the press (its button, or its link to the room), and where the new Home is
 *                      shown the card's own Dock does (`homeDock`), publishing included
 *   anywhere else      drawn
 *
 * S3 lifts the card's last buttons and deletes the dashboard clause; this is the one place it changes.
 */
import type { JobDoor, NextJob } from "./event-next";

const pathOf = (href: string) => href.split(/[?#]/)[0];

/** What an archived event's Now says in place of a press, where the club's own archive has no sentence of its own: the frame's words, and Home's. */
export const ARCHIVED_SAYS = "This event is archived and read-only.";

/**
 * THE NOW IS REFUSED: the one answer (M6 of the code read, 28 Dec 2026). The machine turned the job's press off. It was written
 * three ways (the rail's "held", the Now line's `refused`, and Home's mark, which also wanted a sentence), so a job off with no
 * sentence was held on the rail and "now" on Home. Whether there are words to say is the caller's fallback, never part of the answer.
 *
 * IT LIVES HERE, not in `event-next.ts`: the frame's client files ask this file and it must stay a leaf with no value import
 * (`the-console-shell-stays-light.test.ts`), so the whole machine is never sent to a browser for one answer.
 */
export function jobRefused(job: Pick<NextJob, "enabled">): boolean {
  return !job.enabled;
}

/**
 * THE WAY OUT OF A REFUSED JOB, ON THIS SCREEN, FOR THIS PERSON: the one answer the frame's Now and Home's Dock both ask (L5 of
 * the code read, 28 Dec 2026). A way out to the screen it is drawn on is no way out, nor is one to a screen that refuses this
 * person (`shutTo`). Home's Dock asks it with nothing shut, because there a shut way out is still said, as a line with no button.
 */
export function wayOutOn(here: string, job: Pick<NextJob, "wayOut">, shut: readonly string[]): NextJob["wayOut"] {
  return job.wayOut && pathOf(job.wayOut.href) !== here && !shut.includes(pathOf(job.wayOut.href)) ? job.wayOut : null;
}

/**
 * IS THE PUBLISH BOX HANDED TO THIS PERSON: the one answer the layout (which works the box) and Home (which draws its Dock from
 * the same fact) both ask (L4 of the code read, 28 Dec 2026). It was written in each, and had they come to differ the Dock would
 * have dropped Publish with nothing said. The machine offers a launch, to an Organizer, on an event that is not archived.
 */
export function publishHandedTo(a: { launchOffered: boolean; organizer: boolean; archived: string | null }): boolean {
  return a.launchOffered && a.organizer && !a.archived;
}

export function nowPressDrawn(a: { door: JobDoor; here: string; homeShown: boolean }): boolean {
  const { door, here } = a;
  if (door.kind === "none") return false;
  if (door.kind === "go" && pathOf(door.href) === here) return false;
  if (door.kind === "press" && door.act !== "publish") return false;
  // Home says what is next itself: the status card today, the card's own Dock where the new Home is shown (`homeDock`).
  if (here === "/dashboard") return false;
  return true;
}

/**
 * WHO MAY MAKE IT: publishing needs the dialog only an Organizer is handed; a link is for anybody who runs the event. Asked by the press
 * itself, and by the phone's Now line (RD-16), which is not drawn when there is nothing on it to press.
 */
export function nowPressAllowed(a: { door: JobDoor; mayPress: boolean; publish: unknown }): boolean {
  return a.mayPress && (a.door.kind !== "press" || !!a.publish);
}

/**
 * WHAT THE NOW SAYS ON THIS SCREEN, for whatever draws it: the strip and the Home box (`LifecycleStepper`), the desktop rail and the
 * phone's Now line (`shell/RailNow`). Written once (RD-15), so no two can ever offer different things.
 */
export function nowOn(
  here: string,
  track: { now: number | null; job: NextJob },
  press: { mayPress: boolean; archived: string | null; homeShown: boolean; publish: unknown; shut: readonly string[] },
): { complete: boolean; refused: boolean; wayOut: NextJob["wayOut"]; drawn: boolean; offer: boolean } {
  const { job } = track;
  const complete = track.now === null;
  // Launch is offered beside the job while it is not the job (publishing is the last stop; the machine allows it earlier).
  const jobPublishes = job.door.kind === "press" && job.door.act === "publish";
  return {
    complete,
    refused: jobRefused(job),
    wayOut: wayOutOn(here, job, press.shut),
    // The line is still said to somebody the room refuses (an assistant, Event details); only the button goes.
    // A wait has no press in a room: "See entries" is the status card's way in (it holds Home's link), not a job to carry about.
    drawn: job.key !== "waiting" && nowPressDrawn({ door: job.door, here, homeShown: press.homeShown }) && !(job.door.kind === "go" && press.shut.includes(pathOf(job.door.href))),
    offer: !complete && !jobPublishes && !!press.publish && press.mayPress && !press.archived && (here !== "/dashboard" || press.homeShown),
  };
}
