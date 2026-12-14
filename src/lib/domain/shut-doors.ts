import { SCREEN_ACCESS, canAccessScreen, type Role } from "../roles";
import { pathOf } from "../shell-here";
import type { LifecycleTrack } from "./lifecycle-track";

/**
 * OF THESE ADDRESSES, THE ONES THIS PERSON IS REFUSED AT, by the rule the screen's own door asks. For the track it is `shutTo`; the set-up
 * lists on Home (the event's and the club's) hand their rows' addresses here.
 */
export function doorsShutTo(hrefs: readonly string[], role: Role): string[] {
  return [...new Set(hrefs.map(pathOf))].filter((p) => {
    const key = p.split("/")[1] ?? "";
    return key in SCREEN_ACCESS && !canAccessScreen(role, key);
  });
}

/**
 * THE TRACK'S DOORS THIS PERSON IS REFUSED AT: its stops, the job's press and its way out, by the rule the screen's own door asks
 * (`requireScreen`, which reads `SCREEN_ACCESS`). Worked out on the server; whatever draws the Now or a stop reads the answer
 * (`nowOn`, `StopLabel`), so nobody is sent to a screen that turns them away. An Organizer is refused nowhere.
 */
export function shutTo(track: Pick<LifecycleTrack, "steps" | "job">, role: Role): string[] {
  const { door, wayOut } = track.job;
  return doorsShutTo([...track.steps.map((s) => s.href), ...(door.kind === "go" ? [door.href] : []), ...(wayOut ? [wayOut.href] : [])], role);
}
