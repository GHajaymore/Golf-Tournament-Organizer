import type { ConsoleMode } from "../console-url";
import type { Role } from "../roles";
import type { ScreenKey } from "./console-merges";
import type { NextJob } from "./event-next";
import { movedDoor } from "./moved-door";
import { pressOf } from "./next-press";
import { jobRefused, wayOutOn } from "./now-press";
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
 *   the job is refused                              the machine's way out, filled; never the act. Which way out is the frame's
 *                                                   own answer (`wayOutOn`): one that leads to Home itself is no way out
 *   a link                                          filled; a wait's link ("See entries") and a finished event's are outlined
 *   Make results final                              the button, an Organizer's; refused by the machine, its sentence is the line
 *   Publish, and publishing is the job              the button, an Organizer's
 *   Publish, and the job is a room                  the job's own link filled, Publish outlined beside it
 *   Reopen, or nothing to press                     no filled press
 *
 * Publish is outlined beside the job WHENEVER it is offered (`on.offer`), whether or not the machine would refuse it: pressed
 * while refused, the box opens with the reason first and its way out. A press whose room refuses this person, or an act only an
 * Organizer makes, is said as a line and draws no button. While the create is drawn on Home, or Resume play stands above the page
 * (play is suspended), that one keeps the filled press and what would have been filled here is outlined, first.
 */
export type HomeDockPress =
  /** `own`: the status card's press (every link `pressOf` hands back, and the job's own door), which follows its room (`homeDockAt`); a way out does not. */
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
/** Where the Dock is drawn. */
const HOME = "/dashboard";

/**
 * THE MACHINE REFUSES THE JOB'S OWN MOVE (the UI/UX Lead's ruling on the Dock, 28 Dec 2026, section 4): the job is to make the
 * results final and is not refused itself, and the machine's completion is off. The Dock then says the machine's sentence over
 * its way out, and the job card's kicker reads "Needs you" (`HomeJob`), never "Now" over a press that is refused. One answer,
 * asked by the Dock's rule below and by the page for the card.
 */
export function finalHeld(job: NextJob, machine: NextAction | null, endEarly: boolean): boolean {
  if (jobRefused(job)) return false;
  const press = pressOf(job, machine, endEarly, false);
  return press.kind === "move" && press.act === "final" && !press.action.enabled;
}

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
  /** Play is suspended and Resume play is drawn above the page (`consoleOffersResume`), which is the filled press then. */
  resumeDrawn: boolean;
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
    // Asked with nothing shut: a way out this person may not take is still said, as the line (`link`).
    const out = wayOutOn(HOME, job, []);
    if (out) filled = link(out, false);
  } else {
    const press = pressOf(job, x.machine, x.endEarly, false);
    const publishing = job.door.kind === "press" && job.door.act === "publish";
    if (press.kind === "link") {
      // The status card moves EVERY link of `pressOf` to the room that holds its job (`jobLink`), the machine's own draw as well as the
      // job's door: so does the Dock (review 3, M1).
      const to = link({ says: press.label, href: press.href }, true);
      // A wait has nothing to do, and a finished event's job is no longer the day's: their link is offered, not urged.
      if (to && (job.key === "waiting" || job.stop < 0)) second.push(to);
      else filled = to;
    } else if (press.kind === "move" && press.act === "final") {
      if (!x.organizer) line = onlyOrganizer(x.words.organizer, press.action.label);
      else if (!finalHeld(job, x.machine, x.endEarly)) filled = { kind: "final", says: press.action.label };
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
  if ((x.createDrawn || x.resumeDrawn) && filled) {
    second.unshift(filled);
    filled = null;
  }
  return filled || second.length > 0 || line !== null ? { filled, second, line } : null;
}

/**
 * WHAT IS UNDER "MORE" AT THE FOOT OF HOME'S CARD (K7 piece H4): the two status moves that are never the day's job. Reopen is a
 * remedy on a finished event, and "End this event early…" is the machine's Complete while golf remains (`endEarlyOf`, handed in).
 * An Organizer's only. The same answers the status card gave them by: Reopen whenever the machine offers it, ending early never
 * beside a job that is itself a status move.
 */
export interface HomeMore {
  reopen: NextAction | null;
  early: NextAction | null;
}

export function homeMore(x: { job: NextJob; machine: NextAction | null; endEarly: NextAction | null; organizer: boolean }): HomeMore | null {
  if (!x.organizer) return null;
  const reopen = x.machine?.kind === "reopen" ? x.machine : null;
  const early = pressOf(x.job, x.machine, !!x.endEarly, false).kind === "move" ? null : x.endEarly;
  return reopen || early ? { reopen, early } : null;
}

/**
 * WHERE THE DOCK'S LINKS LEAD NOW. The status card's press (`own`) goes to the room that holds its job while that room's screen
 * is shown, the preview kept (`movedDoor`, as the card's own `jobLink`); a way out is left as the machine wrote it. Asked with the
 * person's own role, so a door is never moved into a room for somebody else.
 */
export function homeDockAt(dock: HomeDock, x: { job: Pick<NextJob, "key" | "roundId">; role: Role; shown: ReadonlySet<ScreenKey> | undefined; previewMode: ConsoleMode | null | undefined }): HomeDock {
  const at = (p: HomeDockPress): HomeDockPress =>
    p.kind === "link" && p.own ? { ...p, href: movedDoor({ href: p.href, job: x.job.key, role: x.role, roundId: x.job.roundId ?? undefined }, x.shown, x.previewMode).href } : p;
  return { filled: dock.filled ? at(dock.filled) : null, second: dock.second.map(at), line: dock.line };
}
