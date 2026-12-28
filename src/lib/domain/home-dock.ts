import type { NextJob } from "./event-next";
import { pressOf } from "./next-press";
import { jobRefused } from "./now-press";
import type { NextAction, WayOut } from "./tournament-status";

/**
 * WHICH PRESS HOME'S DOCK DRAWS (K7 piece H2, steps 5 and 7; the Principal Engineer's design of 28 Dec 2026, section 6).
 *
 * One filled press on Home, never two, and it is the Dock's. Which one is worked here, once, on the server, from the two answers
 * that already exist: `pressOf` (the status card's own rule, so no move of the machine's is lost) and `nowOn` (the frame's own
 * answer to "is Publish offered beside the job"). The Dock draws the answer and decides nothing. Every word is the job's or the
 * machine's; the one sentence made here is `onlyOrganizer`.
 *
 *   archived, or not somebody who runs the event    no Dock
 *   the job is refused                              the machine's way out, filled; never the act
 *   a link                                          filled; a wait's link ("See entries") and a finished event's are outlined
 *   Make results final                              the button, an Organizer's; refused by the machine, its sentence is the line
 *   Publish, and publishing is the job              the button, an Organizer's
 *   Publish, and the job is a room                  the job's own link filled, Publish outlined beside it
 *   Reopen, or nothing to press                     no filled press
 *
 * Publish is outlined beside the job WHENEVER it is offered (`on.offer`), whether or not the machine would refuse it: pressed
 * while refused, the box opens with the reason first and its way out. A press whose room refuses this person, or an act only an
 * Organizer makes, is said as a line and draws no button. While the create is drawn on Home it keeps the filled press and what
 * would have been filled here is outlined, first.
 */
export type HomeDockPress =
  /** `own`: the job's own door, which follows its room (`movedDoor`); a way out and the machine's own link do not. */
  | { kind: "link"; says: string; href: string; own: boolean }
  | { kind: "publish"; says: string }
  | { kind: "final"; says: string };

export interface HomeDock {
  filled: HomeDockPress | null;
  /** The outlined presses, in the order they are drawn. */
  second: HomeDockPress[];
  /** Said in the Dock in place of a button, or beside it. */
  line: string | null;
}

const pathOf = (href: string) => href.split(/[?#]/)[0];

/** "Only an Organizer can publish to players.": the act in its own words, said to somebody who runs the event and may not make it. */
function onlyOrganizer(organizer: string, act: string): string {
  const who = `${organizer.charAt(0).toUpperCase()}${organizer.slice(1)}`;
  return `Only an ${who} can ${act.charAt(0).toLowerCase()}${act.slice(1)}.`;
}

export function homeDock(x: {
  job: NextJob;
  /** The machine's next action (`status.nextAction`). */
  machine: NextAction | null;
  /** The card already offers Complete behind More (`endEarlyOf`). */
  endEarly: boolean;
  /** The frame's answer on Home to this person (`nowOn("/dashboard", …)`). */
  on: { offer: boolean };
  /** The archive's sentence, or null. */
  archived: string | null;
  /** Somebody who runs the event; and the one who may publish and make results final. */
  staff: boolean;
  organizer: boolean;
  /** The addresses that refuse this person (`doorsShutTo`), as paths. */
  shut: readonly string[];
  /** Home draws the create, which keeps the filled press. */
  createDrawn: boolean;
  /** Publish's own words (`LAUNCH_WORDS.act`), and the club's word for an organizer. */
  words: { publish: string; organizer: string };
}): HomeDock | null {
  const { job } = x;
  if (!x.staff || x.archived !== null) return null;
  // Declared wide: `line` is also written by `link` below.
  let filled = null as HomeDockPress | null;
  let line = null as string | null;
  const second: HomeDockPress[] = [];
  /** A link this person may follow, or the line that says who can. */
  const link = (to: Pick<WayOut, "says" | "href">, own: boolean): HomeDockPress | null => {
    if (!x.shut.includes(pathOf(to.href))) return { kind: "link", says: to.says, href: to.href, own };
    line = onlyOrganizer(x.words.organizer, to.says);
    return null;
  };

  if (jobRefused(job)) {
    // The reason is the job card's; the press is the way out, never the act that is refused.
    if (job.wayOut) filled = link(job.wayOut, false);
  } else {
    const press = pressOf(job, x.machine, x.endEarly, false);
    const publishing = job.door.kind === "press" && job.door.act === "publish";
    if (press.kind === "link") {
      const to = link({ says: press.label, href: press.href }, job.door.kind === "go" && press.href === job.door.href);
      // A wait has nothing to do, and a finished event's job is no longer the day's: their link is offered, not urged.
      if (to && (job.key === "waiting" || job.stop < 0)) second.push(to);
      else filled = to;
    } else if (press.kind === "move" && press.act === "final") {
      if (!x.organizer) line = onlyOrganizer(x.words.organizer, press.action.label);
      else if (press.action.enabled) filled = { kind: "final", says: press.action.label };
      else {
        // The machine refuses a completion the job did not: its sentence is said, and its way out is the press.
        line = press.action.disabledBecause;
        if (press.action.wayOut && !x.shut.includes(pathOf(press.action.wayOut.href))) filled = { kind: "link", says: press.action.wayOut.says, href: press.action.wayOut.href, own: false };
      }
    } else if (press.kind === "move" && press.act === "publish") {
      if (publishing) {
        if (x.organizer) filled = { kind: "publish", says: x.words.publish };
        else line = onlyOrganizer(x.words.organizer, x.words.publish);
      } else if (job.door.kind === "go" && job.action) {
        // Publishing is offered while the job is a room: the room is the press, and Publish is beside it (below).
        const to = link({ says: job.action, href: job.door.href }, true);
        if (to && job.key === "waiting") second.push(to);
        else filled = to;
      }
    }
  }
  if (x.on.offer) second.push({ kind: "publish", says: x.words.publish });
  if (x.createDrawn && filled) {
    second.unshift(filled);
    filled = null;
  }
  return filled || second.length > 0 || line !== null ? { filled, second, line } : null;
}
