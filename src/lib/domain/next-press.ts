/**
 * THE STATUS CARD'S PRESS, READ FROM `eventNext` (navigation slice S3).
 *
 * The card, What's next and the head say the SAME next job, so the card works nothing out: it reads the event's one job
 * (`eventNext(...).job`) and turns its DOOR into what the card draws.
 *
 *   press  (Publish to players, Make results final, Reopen)  the machine's own status move, `status.nextAction`, pressed here:
 *                                                            its dialog, its refusal in place and its way out
 *   go     (a room that does the job)                        a link there, in the words the job gives
 *   none   (a wait)                                          its line, and no button
 *
 * Pure: no directive, no clock, no I/O.
 */
import type { EventNext, NextJob } from "./event-next";
import { STEP_TAG, type NextAction, type Step, type StatusCard } from "./tournament-status";
import type { TournamentJob } from "./needs-you-now";

/** The act a status move performs, in the words of the door (`JobDoor`): the card's launch is the job's "publish". */
export type PressAct = "publish" | "final" | "reopen";

const MOVE_OF: Record<PressAct, NextAction["kind"]> = { publish: "launch", final: "complete", reopen: "reopen" };

export type NextPress =
  /** A status move: `action` is the machine's own next action for it (its label, dialog, refusal and way out). */
  | { kind: "move"; act: PressAct; action: NextAction; text: string }
  | { kind: "link"; label: string; href: string; text: string }
  | { kind: "none"; text: string };

/** The jobs of a draft whose entries are open: wait for the closing day, or close them. */
const ENTRIES_JOBS: ReadonlySet<NextJob["key"]> = new Set<NextJob["key"]>(["waiting", "close-entries"]);

/**
 * `endEarly`: whether the card already offers the machine's Complete behind "More" (`endEarlyOf`), so it is not drawn twice.
 *
 * The machine's own moves are never lost to the job's wording (the one-press journeys depend on them):
 *   - setting up, no interrupt pending: `Publish to players`, refused in place with its way out, whatever room the job opens;
 *     with an interrupt pending the interrupt's door is the press and Launch is offered beside it (`launchOffered`);
 *     where another card holds Launch (`launchHere` false: Home's track draws it), an entries job is the press here and Launch
 *     stays the track's secondary, so the screen has one primary button and it is the job's (18 Dec 2026);
 *   - an owed draw or week's day: its link, ahead of the round being played (an interrupt still goes first, and so does a
 *     league's round that holds the next one, `holdsTheNext`: its scores or its close);
 *   - a move carries the job's line as its text. The card says it when the button itself is drawn elsewhere, so it is never silent;
 *   - no round to deal with and Complete not offered elsewhere (nothing left to play): `Make results final`.
 */
export function pressOf(job: NextJob, machine: NextAction | null, endEarly = false, launchHere = true): NextPress {
  const door = job.door;
  if (door.kind === "press") {
    // The machine must be offering the same move; if it is not (a state the rule and the machine disagree on), say the line only.
    if (!machine || machine.kind !== MOVE_OF[door.act]) return { kind: "none", text: job.text };
    // Refused, the reason is drawn with the button that refuses, once.
    return { kind: "move", act: door.act, action: machine, text: job.enabled ? job.text : "" };
  }
  // An interrupt (entries to approve, strokes to give) is the job's own door, drawn below: Launch is then the SECONDARY offer
  // (`eventNext.launchOffered`, drawn by the stepper's `LaunchOffer`), never the primary (Golf Product Lead, 6 Dec 2026).
  if (machine && !job.interrupt) {
    if (machine.kind === "launch") {
      if (!launchHere && door.kind === "go" && job.action && ENTRIES_JOBS.has(job.key)) return { kind: "link", label: job.action, href: door.href, text: job.text };
      return { kind: "move", act: "publish", action: machine, text: job.enabled ? job.text : "" };
    }
    if ((machine.kind === "draw" || machine.kind === "schedule") && machine.enabled && !job.holdsTheNext) {
      const href = machine.roundId ? `${machine.href}?round=${machine.roundId}` : machine.href;
      return { kind: "link", label: machine.label, href, text: job.text };
    }
    if (machine.kind === "complete" && !job.roundId && !endEarly) return { kind: "move", act: "final", action: machine, text: "" };
  }
  if (door.kind === "go" && job.action && job.enabled) return { kind: "link", label: job.action, href: door.href, text: job.text };
  return { kind: "none", text: job.text };
}

/** What the card hands the fold of its dialogs: the phase and lock words, and the one press. */
export interface NextView {
  phase: EventNext["phase"];
  phaseWord: EventNext["phaseWord"];
  /** "Fixed: details, formats · Open: late entries …", or "" while setting up. */
  lockLine: string;
  job: NextJob;
}

export const viewOf = (n: EventNext): NextView => ({ phase: n.phase, phaseWord: n.phaseWord, lockLine: n.lockLine, job: n.job });

/**
 * THE STATUS CARD'S TAG (12 Dec 2026). The machine has one word, "Live", for every launched event with golf still to play, so the card
 * said "Live" days before anybody teed off, under a title that said "Upcoming". While the machine says live, the tag says the event's ONE
 * phase word (Upcoming, Live, Between rounds), and the dot and the live colour are for play under way only. A suspension is never lost.
 * Every other word is the machine's own and stays: "Setting up · results in", "Play over" (with its line under it), "Completed".
 * `next` is absent only where there is no event answer (a test that hands none): the machine's chip as it was.
 */
export function cardTagOf(machine: Pick<StatusCard, "step" | "chip" | "tag">, next: Pick<NextView, "phase" | "phaseWord"> | null | undefined): { word: string; tag: string; dot: boolean } {
  if (machine.step !== "live" || !next) return { word: machine.chip, tag: machine.tag, dot: machine.step === "live" };
  const underWay = next.phase === "live";
  const suspended = machine.chip.includes("Suspended") && !next.phaseWord.includes("Suspended");
  // The last day of play has gone by with a round not closed: the word is the machine's own "Play over", so its tone is too.
  const tag = underWay ? machine.tag : next.phase === "play-over" ? STEP_TAG["play-over"] : "tag-neutral";
  return { word: suspended ? `${next.phaseWord} · Suspended` : next.phaseWord, tag, dot: underWay };
}

/**
 * The shape `endEarlyOf` (lifecycle-track.ts, the one rule for ending early) reads of a job: whether it MOVES the status, which job
 * it is and which round. Built from the event's job so that rule keeps ONE definition.
 *
 * @deprecated until S6 retires `TournamentJob`: `endEarlyOf` should take `NextJob` then, and this goes.
 */
export function legacyJobShape(job: NextJob): TournamentJob {
  return {
    key: job.key as TournamentJob["key"],
    text: job.text,
    action: job.action,
    href: job.door.kind === "go" ? job.door.href : "/dashboard",
    enabled: job.enabled,
    disabledBecause: job.refusal,
    wayOut: job.wayOut,
    moves: job.door.kind === "press",
    quiet: job.quiet,
    roundId: job.roundId,
  };
}

/**
 * THE EVENT BAR'S CHIP, when no track is drawn above it (11 Dec 2026): the status card's word (`cardTagOf`) and its dot, with the line under
 * "Play over". The layout hands the bar this and nothing it worked out itself.
 */
export function barStatusOf(
  status: { step: Step; chip: string; chipDetail: string },
  next: Pick<NextView, "phase" | "phaseWord"> | null | undefined,
): { step: Step; chip: string; tag: string; detail: string; dot: boolean } {
  const t = cardTagOf({ step: status.step, chip: status.chip, tag: STEP_TAG[status.step] }, next);
  return { step: status.step, chip: t.word, tag: t.tag, detail: status.chipDetail, dot: t.dot };
}
