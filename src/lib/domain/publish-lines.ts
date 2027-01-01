/**
 * THE LINES OF THE NEW PUBLISH BOX, ONE RULE (K7, the Home design of 27 Dec 2026, section 3.4). NO DIRECTIVE: pure.
 *
 *   Players     38 confirmed
 *   Times       Round 1, from 8:00 AM, every 10 minutes
 *   Round       Stroke play, 18 holes
 *   Tees        White
 *   Allowance   95% of course handicap
 *   Ties        Countback
 *
 * IT WORKS OUT NO GOLF AND WRITES NO ANSWER OF ITS OWN. Every answer is one a screen already gives, handed in as that screen says
 * it, so the box can never say a second thing:
 *
 *   Players     the confirmed count Entries shows and the machine reads (`EventNextFacts.confirmed`);
 *   Times       the first time anybody goes off (`groupsGoingOff`, what Tee times & draw's own line reads) and the interval of the
 *               groups that go (`drawTimesFrom`, the rule a re-draw starts from): a group with nobody in it gives neither; where the
 *               press leaves that sheet as it is, because somebody has no group, the press's own sentence saying so, handed in finished;
 *   Round       the round's own line on Rounds & formats (`roundFace(...).answer`);
 *   Tees        Event details' Tees row, its answer ("Not chosen yet" included);
 *   Allowance   Rounds & formats' Allowance row (`allowanceFace`); a gross round has none, and then the box has no such line;
 *   Ties        Rounds & formats' Ties row; left out where that card has none.
 *
 * A line is LEFT OUT only where its own screen has no such row (a gross round has no Allowance; a knockout has no Times), never
 * filled with a guess: a missing line is safe, a false one is not. Where the screen has the row and it is EMPTY, the line says that
 * screen's own empty words ("Not chosen yet", "No tee times yet", "No rounds yet"): an empty row is an answer, and the one she must
 * see before she publishes. So six is the most, and a net stroke-play medal has all six. (The box itself leaves Times out while a
 * draw on the screen is saved first: the saved sheet's times are then not the ones players are sent.)
 *
 * WHERE EACH IS CHANGED is the stop's own room (`eventNext(...).stops`), with the room's own way of asking for a line already open
 * (`?open=tees`, `?open=allowance`, `?round=<id>`). Ties has no Change (the design). While tees are owed, the Tees line's is the one
 * door the machine sends them to (`teesWayOut`): Event details, or the first owed round's own on Rounds & formats, lit or not.
 *
 * REFUSED. Whether Publish may be pressed is the machine's answer (`nextAction`), handed in; this file never judges it again. When
 * it is refused the box says the machine's sentence and its way out, and draws no Publish. The line AT FAULT is lit only where that
 * is certain: the tees, when the refusal is the tees' own (`teesRefusal`, the test the machine itself makes); and a line with no
 * answer yet (nobody confirmed, no round) whose room is the one the way out opens. A refusal about something no line holds (the
 * dates, which are in the band; a card; a draw) lights none, and the sentence says it.
 *
 * THE SENTENCE BESIDE A WAIT (the Golf Product Lead's ruling 19, 27 Dec 2026) asks the same question of the same answer:
 * "nothing to do until then" stays word for word, and one sentence above the outlined Publish button says publishing now is a
 * choice. It is said only where Publish is offered there and would not be refused: a button that refuses is never drawn, so
 * neither is a sentence that points at one.
 */
import type { NextJob, Stop } from "./event-next";
import { LAUNCH_WORDS } from "./launch-words";
import { teesRefusal, type TeesOwed } from "./phase-gate";
import { SHEET_WORDS, groupsGoingOff } from "./sheet-state";
import { drawTimesFrom, minutesOfTeeTime, type TeeSheetGroup } from "./tee-sheet";
import { teesWayOut, type WayOut } from "./tournament-status";

export type PublishLineKey = "players" | "times" | "round" | "tees" | "allowance" | "ties";

/** The labels, once, in the box's order. */
export const PUBLISH_LINE_WORDS: Record<PublishLineKey, string> = {
  players: "Players",
  times: "Times",
  round: "Round",
  tees: "Tees",
  allowance: "Allowance",
  ties: "Ties",
};

/** The link that leaves the box for a line. */
export const PUBLISH_CHANGE = "Change";
/**
 * A sheet nobody has saved, and an event with no round: an empty row is an answer, and it is said in its own screen's empty words
 * (Tee times & draw's "No tee times yet"; "No rounds yet", as the dashboard, Rounds & formats and the board say it).
 */
export const NO_TIMES_YET = SHEET_WORDS.noTimes;
export const NO_ROUND_YET = "No rounds yet";

/** One ruled line of the box. */
export interface PublishLine {
  key: PublishLineKey;
  label: string;
  value: string;
  /** Where it is changed; null for a line with no Change. */
  change: { says: string; href: string } | null;
  /** The line the refusal is about. At most one, and none while Publish may be pressed. */
  lit: boolean;
}

/** Publish is refused: the machine's sentence, and where it is put right. */
export interface PublishStopped {
  says: string;
  wayOut: WayOut | null;
}

export interface PublishLines {
  lines: readonly PublishLine[];
  /** Null while Publish may be pressed. */
  stopped: PublishStopped | null;
}

export interface PublishLineFacts {
  /** The event's stops (`eventNext(...).stops`): each line's Change opens its stop's own room. */
  stops: readonly Pick<Stop, "key" | "href">[];
  /** Confirmed entries, as Entries counts them (`EventNextFacts.confirmed`). */
  confirmed: number;
  /**
   * The first round where it takes a tee sheet: its label and the groups players will be shown ([] while none is saved). Null for a
   * round that takes none. `held`: the press does not publish that sheet, in the press's own words (`heldSays`); null where it does.
   */
  times: { round: string; groups: readonly TeeSheetGroup[]; held: string | null } | null;
  /** The first round's own line on Rounds & formats (`roundFace(...).answer`); null while the event has no round. */
  round: { id: string; says: string } | null;
  /** Event details' Tees row, its answer; null where that screen has no such row. */
  tees: string | null;
  /** Rounds & formats' Allowance row, its answer; null for a round that gives no strokes. */
  allowance: string | null;
  /** Rounds & formats' Ties row, its answer; null where that card has none. */
  ties: string | null;
  /** The rounds whose tees nobody chose (`teesOwedFact`), as the machine was told. */
  teesOwed: TeesOwed | null;
  /** The machine's answer to Publish (`nextAction`, as the shell hands it to the box). */
  launch: { enabled: boolean; refusal: string | null; wayOut: WayOut | null };
}

const pathOf = (href: string) => href.split(/[?#]/)[0];
const roomOf = (stops: PublishLineFacts["stops"], key: string): string | null => stops.find((s) => s.key === key)?.href ?? null;
const change = (href: string | null) => (href === null ? null : { says: PUBLISH_CHANGE, href });

/**
 * Whether the sheet really goes off at that interval: every gap between one group and the next off the FIRST group's tee is it.
 * The interval itself is read off the first two (`drawTimesFrom`, written for a re-draw's defaults), so a sheet with a moved group
 * or a starter's gap (8:00, 8:10, 8:30) would be told "every 10 minutes"; a time nobody can read is a gap nobody can vouch for.
 */
function evenAt(groups: readonly TeeSheetGroup[], interval: number): boolean {
  const first = groups[0];
  const offs = groups.filter((g) => g.startHole === first.startHole && (g.half ?? "") === (first.half ?? "")).map((g) => minutesOfTeeTime(g.time));
  return offs.every((at, i) => {
    if (at === null) return false;
    if (i === 0) return true;
    const before = offs[i - 1];
    return before !== null && at - before === interval;
  });
}

/**
 * "Round 1, from 8:00 AM, every 10 minutes": the first time somebody goes off, as it is shown, and the interval where every group
 * that goes keeps it. No sheet saved, or nobody in any group: that screen's own empty words, with the round they are about ("Round
 * 1: no tee times yet"). A sheet the press leaves as it is is said FIRST, in its own words: its times are not ones players are sent.
 */
function timesSaid(times: NonNullable<PublishLineFacts["times"]>): string {
  if (times.held !== null) return times.held;
  const groups = groupsGoingOff(times.groups);
  const [first] = groups;
  if (!first) return times.round ? `${times.round}: ${NO_TIMES_YET.charAt(0).toLowerCase()}${NO_TIMES_YET.slice(1)}` : NO_TIMES_YET;
  const { interval } = drawTimesFrom(groups);
  const every = interval === undefined || !evenAt(groups, interval) ? "" : `, every ${interval} ${interval === 1 ? "minute" : "minutes"}`;
  return `${times.round}, from ${first.time}${every}`;
}

export function publishLines(facts: PublishLineFacts): PublishLines {
  const entries = roomOf(facts.stops, "setup-entries");
  const draw = roomOf(facts.stops, "setup-draw");
  const rounds = roomOf(facts.stops, "setup-rounds");
  const details = roomOf(facts.stops, "setup-details");

  const refused = !facts.launch.enabled;
  const opens = (room: string | null) => room !== null && facts.launch.wayOut !== null && pathOf(facts.launch.wayOut.href) === pathOf(room);
  // The one line at fault: the tees' own refusal; else a line with no answer whose room the way out opens. There is one way out,
  // so no two of these can be true together and the order below decides nothing.
  const teesSays = teesRefusal(facts.teesOwed);
  const fault: PublishLineKey | null = !refused
    ? null
    : facts.tees !== null && teesSays !== null && facts.launch.refusal === teesSays
      ? "tees"
      : facts.round === null && opens(rounds)
        ? "round"
        : facts.confirmed < 1 && opens(entries)
          ? "players"
          : null;

  // A lit line's Change is the way out's own door: one fault, one door (a round's tees are chosen on the round, not on Event details).
  const wayOut = facts.launch.wayOut;
  const line = (key: PublishLineKey, value: string, href: string | null): PublishLine => {
    const lit = fault === key;
    return { key, label: PUBLISH_LINE_WORDS[key], value, change: change(lit && wayOut ? wayOut.href : href), lit };
  };
  const lines: PublishLine[] = [line("players", `${facts.confirmed} confirmed`, entries)];
  if (facts.times) lines.push(line("times", timesSaid(facts.times), draw));
  lines.push(line("round", facts.round ? facts.round.says : NO_ROUND_YET, rounds === null ? null : facts.round ? `${rounds}?round=${encodeURIComponent(facts.round.id)}` : rounds));
  const teesAt = facts.teesOwed ? teesWayOut(facts.teesOwed).href : details === null ? null : `${details}?open=tees`;
  if (facts.tees !== null) lines.push(line("tees", facts.tees, teesAt));
  if (facts.allowance !== null) lines.push(line("allowance", facts.allowance, rounds === null ? null : `${rounds}?open=allowance`));
  if (facts.ties !== null) lines.push(line("ties", facts.ties, null));

  return { lines, stopped: refused ? { says: facts.launch.refusal ?? LAUNCH_WORDS.refused, wayOut: facts.launch.wayOut } : null };
}

/** Ruling 19's sentence, word for word. */
export const PUBLISH_NOW = `If you’d rather not wait, you can ${LAUNCH_WORDS.act.toLowerCase()} now.`;

/**
 * THE SENTENCE ABOVE THE OUTLINED PUBLISH BUTTON, beside a wait. `offered` is whether Publish is offered beside the job on this
 * screen to this person (`nowOn(...).offer`); `launch` is the machine's answer, null for somebody who is handed no box.
 */
export function publishNowSays(x: { job: Pick<NextJob, "key">; offered: boolean; launch: { enabled: boolean } | null }): string | null {
  return x.job.key === "waiting" && x.offered && x.launch !== null && x.launch.enabled ? PUBLISH_NOW : null;
}
