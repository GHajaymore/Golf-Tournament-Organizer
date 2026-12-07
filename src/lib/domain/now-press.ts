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
 *   the event home     the status card holds the press (its button, or its link to the room), EXCEPT publishing while the new
 *                      Home is shown, which the card hands to the Now (`launchBelongsToShell`, the card's `launchHere`)
 *   anywhere else      drawn
 *
 * S3 lifts the card's last buttons and deletes the dashboard clause; this is the one place it changes.
 */
import type { JobDoor } from "./event-next";

const pathOf = (href: string) => href.split(/[?#]/)[0];

export function nowPressDrawn(a: { door: JobDoor; here: string; homeShown: boolean }): boolean {
  const { door, here } = a;
  if (door.kind === "none") return false;
  if (door.kind === "go" && pathOf(door.href) === here) return false;
  if (door.kind === "press" && door.act !== "publish") return false;
  if (here === "/dashboard") return door.kind === "press" && a.homeShown;
  return true;
}
