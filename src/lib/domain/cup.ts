import { resolveMatch } from "./match";
import { playOrder } from "./next-hole";
import type { HoleResult } from "./types";
import { listWords, sessionInSentence } from "./final-report";

/**
 * THE TEAM CUP — the Ryder Cup shape for a golf trip or a club v club day
 * (Ajay, 2026-09-28: "go ahead with your recommendations").
 *
 * Two teams. Sessions of matches — four-balls, foursomes, singles — every match
 * worth one point, a halve half a point each. The cup goes to the first team to
 * reach the points to win; on a tie a named holder keeps it.
 *
 * Pure. The service hands in each match already mapped to the TEAMS it is
 * between (a pair belongs to its flight, a singles player to theirs).
 */

export type CupSide = "A" | "B";

export interface CupMatchInput {
  holes: HoleResult[];
  /** The position on the card the group went off (`matchStartsIn`): REQUIRED, so a match off the 10th is over on the 5th green. */
  startHole: number;
  /** The losing side when a match was conceded, or null. */
  conceded: CupSide | null;
  /**
   * The number of the match's first hole: 10 for a back nine. "Thru" names
   * the last hole PLAYED, as a golfer counts it — a four-ball that went off
   * the 10th and has played three is "thru 12", not "thru 3" (the cup's UI
   * review, 2026-10-17). 1 when absent.
   */
  firstHole?: number;
}

export interface CupMatchState {
  /** Points to each team: 1/0, ½/½, or 0/0 while it is not decided. */
  points: [number, number];
  status: "not-started" | "in-play" | "final" | "not-played";
  /**
   * What a golfer calls it: "3&2", "1 UP", "A/S" (halved) when final;
   * "2 UP thru 14" / "A/S thru 9" in play; "" before a shot. A match with no
   * result in a cup whose results are final: "Not finished" when holes were
   * played, "Not played" when none was (`settledMatchState`).
   */
  label: string;
  /** Which team the label favours; null when level or not started. */
  leader: CupSide | null;
}

/** One match, read the way the cup board prints it. */
export function cupMatchState(m: CupMatchInput): CupMatchState {
  if (m.conceded) {
    const winner: CupSide = m.conceded === "A" ? "B" : "A";
    return { points: winner === "A" ? [1, 0] : [0, 1], status: "final", label: "Conceded", leader: winner };
  }
  const played = m.holes.filter((h) => h !== null).length;
  if (played === 0) return { points: [0, 0], status: "not-started", label: "", leader: null };
  const r = resolveMatch(m.holes, m.startHole);
  if (r.complete) {
    if (r.winner === "A") return { points: [1, 0], status: "final", label: r.resultText, leader: "A" };
    if (r.winner === "B") return { points: [0, 1], status: "final", label: r.resultText, leader: "B" };
    return { points: [0.5, 0.5], status: "final", label: "A/S", leader: null };
  }
  const lead = Math.abs(r.lead);
  // DORMIE — as many up as there are holes left, so the side behind must win
  // every one of them to halve. What a golfer calls it, and what a cup board
  // prints, because it is the moment the match is the story.
  const left = m.holes.length - r.played;
  // The last hole played, in the order the group played them.
  const thru = playOrder(m.holes.length, m.startHole)[r.played - 1];
  return {
    points: [0, 0],
    status: "in-play",
    label: lead > 0 && lead === left ? `Dormie ${lead}` : `${lead === 0 ? "A/S" : `${lead} UP`} thru ${(m.firstHole ?? 1) + thru - 1}`,
    leader: r.lead > 0 ? "A" : r.lead < 0 ? "B" : null,
  };
}

const NOT_FINISHED = "Not finished";

/**
 * A match as it stands once the Committee has made the results final. A lead is
 * not a result: a match is won by a lead greater than the holes left, by a
 * concession or by a disqualification (Rules 3.2a(3), 3.2b), so a match stopped
 * part-way favours nobody, however many up a side was.
 */
export function settledMatchState(s: CupMatchState): CupMatchState {
  if (s.status === "final") return s;
  return { points: [0, 0], status: "not-played", label: s.status === "in-play" ? NOT_FINISHED : "Not played", leader: null };
}

/** Whether anybody played golf in a settled match: it has a result, or it was stopped part-way. */
export function settledMatchWasPlayed(s: CupMatchState): boolean {
  return s.status === "final" || s.label === NOT_FINISHED;
}

/**
 * One match as its player is told it — from THEIR side, in words.
 *
 * The board prints a direction ("◀ 2 UP"), which is right for a crowd reading
 * both names and wrong for the one person who is in the match: they want to
 * know whether they are up or down, and at the end whether they won.
 */
export function yourMatchLine(s: CupMatchState, mine: CupSide): string {
  if (s.status === "not-started") return "Not started";
  if (s.status === "not-played") return s.label;
  if (s.status === "final") {
    if (!s.leader) return "Halved";
    const result = s.label === "Conceded" ? "— conceded" : s.label;
    return `${s.leader === mine ? "Won" : "Lost"} ${result}`;
  }
  const dormie = /^Dormie (\d+)$/.exec(s.label);
  if (dormie) {
    const n = dormie[1];
    return s.leader === mine ? `You're dormie ${n} — ${n} up with ${n} to play` : `${n} down with ${n} to play — you need ${n === "1" ? "it" : n === "2" ? "both" : `all ${n}`}`;
  }
  const thru = /thru (\d+)$/.exec(s.label)?.[1] ?? "";
  if (!s.leader) return `All square thru ${thru}`;
  const up = /^(\d+) UP/.exec(s.label)?.[1] ?? "";
  return `You're ${up} ${s.leader === mine ? "up" : "down"} thru ${thru}`;
}

/**
 * WHO IS TOLD WHEN A SESSION'S LINEUP IS ANNOUNCED, AND WHAT.
 *
 * Every player in the session, each with their own match from their side —
 * "You & Dev Blue v Gwen White & Hal White" — because the first question on
 * reading a lineup is who you are with and who you are against. Pure; the
 * push itself is `services/cup-notify.ts`.
 */
export function lineupNotices(session: {
  name: string;
  kind: string;
  matches: { a: string[]; aIds: string[]; b: string[]; bIds: string[] }[];
}): { playerId: string; title: string; body: string }[] {
  const out: { playerId: string; title: string; body: string }[] = [];
  const title = `Your ${session.kind.toLowerCase()} match is set`;
  for (const m of session.matches) {
    const tell = (ids: string[], us: string[], them: string[]) =>
      ids.forEach((id, i) =>
        out.push({
          playerId: id,
          title,
          body: `${us.map((n, j) => (j === i ? "You" : n)).join(" & ")} v ${them.join(" & ")} · ${session.name}`,
        }),
      );
    tell(m.aIds, m.a, m.b);
    tell(m.bIds, m.b, m.a);
  }
  return out;
}

export interface CupTally {
  /** Points won so far — decided matches only, never a projection. */
  a: number;
  b: number;
  /** Matches in the cup, decided or not. */
  total: number;
  decided: number;
  inPlay: number;
  notStarted: number;
  /**
   * POINTS OUTSIDE THE MATCHES (2026-10-19) — a cup's "team net total" point,
   * say: all of them, and those already awarded. Counted apart from the
   * matches so "15 of 15 matches decided" stays a sentence about matches,
   * while the target and the verdict are worked out on every point there is
   * (`cupPointsInPlay`, `cupPointsDecided`). `a` and `b` include the awarded.
   */
  outside: number;
  outsideDecided: number;
}

/** One point outside the matches: who it went to (null while undecided), and what it is worth. */
export interface CupOutsidePoint {
  side: CupSide | null;
  points: number;
}

export function cupTally(matches: CupMatchInput[], outside: CupOutsidePoint[] = []): CupTally {
  const t: CupTally = { a: 0, b: 0, total: matches.length, decided: 0, inPlay: 0, notStarted: 0, outside: 0, outsideDecided: 0 };
  for (const m of matches) {
    const s = cupMatchState(m);
    t.a += s.points[0];
    t.b += s.points[1];
    if (s.status === "final") t.decided += 1;
    else if (s.status === "in-play") t.inPlay += 1;
    else t.notStarted += 1;
  }
  for (const o of outside) {
    const worth = Number.isFinite(o.points) && o.points > 0 ? o.points : 0;
    t.outside += worth;
    if (o.side === null) continue;
    t.outsideDecided += worth;
    if (o.side === "A") t.a += worth;
    else t.b += worth;
  }
  return t;
}

/** Every point in the cup: one a match, and the points outside the matches. */
export function cupPointsInPlay(t: CupTally): number {
  return t.total + t.outside;
}

/** The points already settled, matches and outside points alike. */
export function cupPointsDecided(t: CupTally): number {
  return t.decided + t.outsideDecided;
}

/**
 * The points a team needs to win the cup outright.
 *
 * An explicit target (14½ of 28) wins; 0 means "more than half of what is on
 * offer" — with 28 matches that is 14½, with 12 it is 6½. With no matches yet
 * there is no target to name.
 */
export function pointsToWin(target: number, totalMatches: number): number {
  if (target > 0) return target;
  if (totalMatches <= 0) return 0;
  // The smallest score a cup can stand on (half points) that is more than half:
  // 28 → 14½, 12 → 6½, 5 → 3. Not floor(n/2) + ½, which makes 5 → 2½ — a score
  // the other team can equal. And not n/2 + ½ either, which is right only for
  // a whole total: a point outside the matches may be worth ½, and 28½ made it
  // 14¾ — a score nobody can have, printed "14½ to win" while 14½ was not
  // enough, and "needs 0" (¼, written in half points) beside it.
  return (Math.floor(totalMatches) + 1) / 2;
}

/**
 * THE TYPED TARGET THAT STANDS — the ONE rule `cupVerdict` and `cupBoard` both
 * read, so the verdict and the "to win" figure beside it cannot disagree.
 *
 * At or below half of the points in play both teams can reach the figure, so it
 * cannot say who has won: 14 of 28 is 14–14. It is then read as "more than
 * half" (0 here, which `pointsToWin` turns into 14½). Read as typed it named a
 * winner by list order, told a team it "needs 0" that had not won, and hid the
 * holder's clinch: 14–13 of 28 with one match out is the holder's whatever
 * happens.
 *
 * `_totalKnown` (every lineup out and announced) is not read yet. Every caller
 * passes it because the rule for a figure ABOVE more than half needs it, and
 * that rule is a separate change.
 */
export function cupTargetFor(typed: number, points: number, _totalKnown: boolean): number {
  if (!(typed > 0) || typed <= points / 2) return 0;
  return typed;
}

/**
 * THE SCORE THAT KEEPS THE CUP FOR ITS HOLDER, beside the one that wins it:
 * half of every point, because the other team can then only draw level. 14 of
 * 28, 14½ of 29. Null when there is no such score to name: a lineup is still
 * missing, a total no two teams can halve (28½), or a target typed above "more
 * than half" (15 of 28), where half is not what the board is played to.
 */
export function cupKeepsAt(target: number, points: number, totalKnown: boolean): number | null {
  if (!totalKnown || points <= 0 || !Number.isInteger(points)) return null;
  return target === pointsToWin(0, points) ? points / 2 : null;
}

export type CupVerdict =
  | { kind: "won"; by: CupSide }
  | { kind: "retained"; by: CupSide }
  | { kind: "tied" }
  /** Null needs: no target to measure against yet — see `totalKnown`. */
  | { kind: "open"; needA: number | null; needB: number | null };

/**
 * Who has the cup, or what each team still needs.
 *
 * Won the moment a team reaches the target — the rest of the singles are still
 * played, but the cup is decided (a golfer says "the cup is won").
 *
 * RETAINED the moment the holder cannot be caught: when the challenger, given
 * every match still out, could not reach the target. That is 14 of 28 in a
 * Ryder Cup, said on the course with singles still going — not after the last
 * putt, which is when this used to say it. Level at the end is the same case.
 *
 * `totalKnown`: whether every session has its lineup. Without an explicit
 * target, "more than half" is half of the matches that EXIST — so before the
 * last session is lined up there is no target yet, and nothing is decided.
 * An explicit target needs no total to be REACHED, so reaching it wins either
 * way. But nothing else is decided before every lineup is out: the points of a
 * session not yet lined up are still to be played for, so the matches that
 * exist all being over is not the cup being over (FU6-a: Friday 5–3 of a cup
 * typed at 14½ is open, not tied). Count what there SHOULD be, not the rows.
 *
 * A TIE IS NEVER WON, whichever team is listed first (FU6-b). A typed target
 * the other team can also reach (at or below half the points, say 14½ with an
 * outside point making 29) is not read at all: `cupTargetFor` hands the cup
 * back to "more than half" (15 of 29), so no team is told it "needs 0" without
 * having won. A team at the target still wins only once the other cannot draw
 * level with it, which a target over half the points always passes, so 14½ of
 * 28 wins the moment it is reached, as before.
 */
export function cupVerdict(t: CupTally, typedTarget: number, holder: CupSide | null, totalKnown = true): CupVerdict {
  // On every point there is — the matches and any points outside them.
  const points = cupPointsInPlay(t);
  // A typed target that does not stand (`cupTargetFor`) is not a target: "more than half" decides instead.
  const target = cupTargetFor(typedTarget, points, totalKnown);
  if (target <= 0 && !totalKnown) return { kind: "open", needA: null, needB: null };
  const win = pointsToWin(target, points);
  const left = points - cupPointsDecided(t);
  // At the target, ahead, and (once the total is known) out of the other team's reach.
  const wins = (mine: number, other: number) =>
    win > 0 && mine >= win && mine > other && (!totalKnown || other + left < mine);
  if (wins(t.a, t.b)) return { kind: "won", by: "A" };
  if (wins(t.b, t.a)) return { kind: "won", by: "B" };
  if (holder && totalKnown && points > 0) {
    const challenger = holder === "A" ? t.b : t.a;
    if (challenger + left < win) return { kind: "retained", by: holder };
  }
  // Every point decided — of every session there will be, not only the ones lined up.
  if (totalKnown && points > 0 && left === 0) {
    return holder ? { kind: "retained", by: holder } : { kind: "tied" };
  }
  return { kind: "open", needA: Math.max(0, win - t.a), needB: Math.max(0, win - t.b) };
}

/** The points to win as the board prints it: 0 while there is no target yet (`cupVerdict`'s `totalKnown`). */
export function cupTargetNow(t: CupTally, typedTarget: number, totalKnown: boolean): number {
  const points = cupPointsInPlay(t);
  const typed = cupTargetFor(typedTarget, points, totalKnown);
  return typed > 0 || totalKnown ? pointsToWin(typed, points) : 0;
}

/** What a session came to, for `settleCup`. */
export interface CupSessionPlay {
  name: string;
  /** Its lineup was announced: only then do its matches count. */
  announced: boolean;
  matches: number;
  /** How many of its matches have a result. */
  decided: number;
}

export interface CupSettlement {
  /** The points played, and nothing else: no match or point is still out. */
  tally: CupTally;
  verdict: CupVerdict;
  /** The points to win the cup was decided at, or 0 when it was decided on the points played alone. */
  target: number;
  /** No point was played for, so the cup has no result. */
  nothing: boolean;
  /** The line under the result, on every screen; "" when every match was played. */
  decidedOn: string;
  /** What "Make results final" asks first; null when there is nothing to say. */
  ask: string | null;
  /** Why the results cannot be made final; null when they can. */
  refuse: string | null;
}

export const NO_CUP_RESULT = "No match has been played, so there is no cup result to make final.";

/**
 * A CUP MADE FINAL IS SETTLED ON THE POINTS THAT WERE PLAYED (the Golf Product
 * Lead, 11 and 12 Dec 2026). The Rules of Golf decide a match, not a cup: a cup
 * stopped by weather or light is the Committee's to decide, and making the
 * results final is the Committee deciding.
 *
 * A session never announced, a match never played, a match never finished and a
 * point never awarded add nothing to either team. The team ahead wins; level,
 * the holder keeps the cup; level with no holder, it is shared. Halving every
 * match not played would give both teams the same, so it names the same winner.
 *
 * The typed points to win do not bind: they were fixed for matches that were
 * not all played, so more than half of the points PLAYED decides.
 *
 * The ONE rule: `cupBoard` uses it once the event is completed, so every reader
 * of the board agrees, and the "Make results final" box says it beforehand.
 */
export function settleCup(input: {
  tally: CupTally;
  typedTarget: number;
  holder: CupSide | null;
  totalKnown: boolean;
  teams: readonly [string, string];
  sessions: readonly CupSessionPlay[];
  /** The points outside the matches that nobody was given, by name. */
  unawarded: readonly string[];
}): CupSettlement {
  const { tally: t, holder, teams } = input;
  const tally: CupTally = { ...t, total: t.decided, inPlay: 0, notStarted: 0, outside: t.outsideDecided };
  const points = cupPointsInPlay(tally);
  const live = cupVerdict(t, input.typedTarget, holder, input.totalKnown);
  const liveTarget = cupTargetNow(t, input.typedTarget, input.totalKnown);

  const named = (missing: string[], one: string, many: string) =>
    missing.length === 0 ? [] : [`${capital(listWords(missing))} ${missing.length > 1 || plural(missing[0]) ? many : one}.`];
  const unplayed = input.sessions
    .filter((s) => (s.announced ? s.decided < s.matches || s.matches === 0 : s.decided === 0))
    .map((s) => {
      const n = s.matches - s.decided;
      const what = sessionInSentence(s.name);
      return !s.announced || s.decided === 0 ? what : `${n} ${n === 1 ? "match" : "matches"} in ${what}`;
    });
  const unannounced = input.sessions.filter((s) => !s.announced && s.decided > 0).map((s) => sessionInSentence(s.name));
  const others = [
    ...named(unannounced, "has results but was never announced, so they do not count", "have results but were never announced, so they do not count"),
    ...named([...input.unawarded], "was not awarded", "were not awarded"),
  ];
  const short = unplayed.length + others.length > 0;

  if (points === 0) {
    const refuse = unannounced.length
      ? `${capital(listWords(unannounced))} ${unannounced.length > 1 || plural(unannounced[0]) ? "have" : "has"} results but no announced lineup, so the cup has no points yet. Announce the lineup on Team cup, then make the results final.`
      : NO_CUP_RESULT;
    return { tally, verdict: { kind: "open", needA: null, needB: null }, target: 0, nothing: true, decidedOn: "", ask: null, refuse };
  }

  const verdict = cupVerdict(tally, 0, holder, true);
  // The cup reached its own points to win: that figure decided it. Cut short before then, no figure did.
  const target = live.kind === "won" ? liveTarget : short ? 0 : pointsToWin(0, points);
  const typedMissed = input.typedTarget > 0 && Math.max(t.a, t.b) < input.typedTarget;
  // Every match played, but the typed figure reached by nobody: the verdict still changes when it is made final.
  const typedOnly = !short && typedMissed && live.kind !== "won" && verdict.kind === "won";
  if (!short && !typedOnly) return { tally, verdict, target, nothing: false, decidedOn: "", ask: null, refuse: null };

  const typed = cupPoints(input.typedTarget);
  const missed = `The ${typed} points to win were not reached.`;
  const name = (s: CupSide) => teams[s === "A" ? 0 : 1];
  const outcome =
    verdict.kind === "won"
      ? `${name(verdict.by)} win the cup.`
      : verdict.kind === "retained"
        ? `${name(verdict.by)} hold the cup and keep it.`
        : "The cup is shared.";
  return {
    tally,
    verdict,
    target,
    nothing: false,
    decidedOn: [
      ...(typedOnly ? [missed] : [...named(unplayed, "was not played", "were not played"), ...others]),
      "The cup was decided on the points played.",
    ].join(" "),
    ask: [
      ...(typedOnly ? [missed] : [...named(unplayed, "was never played", "were never played"), ...others]),
      `Making results final settles the cup on the points played: ${teams[0]} ${cupPoints(tally.a)}, ${teams[1]} ${cupPoints(tally.b)}. ${outcome}`,
      ...(short && typedMissed ? [`The ${typed} points to win no longer apply, because not every match was played.`] : []),
    ].join(" "),
    refuse: null,
  };
}

function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "the singles", "2 matches in Friday foursomes": said of more than one. */
function plural(what: string): boolean {
  return /^the /.test(what) || /^\d+ matches /.test(what);
}

/** One team in a cup's result: its points, and who played a match for it. */
export interface CupResultTeam {
  id: string;
  name: string;
  points: number;
  /** Everybody who played in an announced match for this team, once each. */
  players: Array<{ id: string; name: string }>;
}

/**
 * A TEAM CUP'S RESULT — the one answer every reader of "who won" asks
 * (2026-10-30). Until then a cup had a board (`cupBoard`) and a report
 * (`finalReport`), and three readers that asked the ROUND ROBIN standings
 * instead: /reports printed every player at P0 W0 ½0 L0, the honours board
 * said nobody could be named, and the season scored nobody. A cup's matches
 * are on "Team Session" rounds, and the round-robin chain reads "Round Robin"
 * rounds only, so for a cup it is an empty table that looks like a result.
 *
 *   won     a team reached the points to win. It is the champion.
 *   halved  every point is decided and neither reached it — level, or level
 *           with a holder keeping the cup. NOBODY is crowned: a holder keeps a
 *           trophy, it does not win a tournament.
 *   open    points still to be decided.
 *   not-played  the results were made final with no point played: no champion, no places.
 *
 * `scoreLine` is how the result is written: "Oakmere 6½–3½" (winner first),
 * "Halved 5–5", or both teams in order while it is open.
 */
export interface CupResult {
  teams: [CupResultTeam, CupResultTeam];
  outcome: "won" | "halved" | "open" | "not-played";
  /** The team that won the cup outright; null unless `outcome` is "won". */
  champion: CupSide | null;
  /** The holder, when one is named — "keeps the cup" on a halved cup. */
  holder: CupSide | null;
  scoreLine: string;
  /** Points decided, and every point there is. */
  decided: number;
  inPlay: number;
  /** A cup cut short: what was not played, and that the points played decided it (`settleCup`). "" otherwise. */
  decidedOn: string;
}

export function cupResultOf(input: {
  teams: [Omit<CupResultTeam, "points">, Omit<CupResultTeam, "points">];
  tally: CupTally;
  verdict: CupVerdict;
  holder: CupSide | null;
  /** The settlement, once the results are final (`cupBoard`); absent while the cup can still be played. */
  settlement?: Pick<CupSettlement, "nothing" | "decidedOn"> | null;
}): CupResult {
  const { tally, verdict, holder } = input;
  const teams: [CupResultTeam, CupResultTeam] = [
    { ...input.teams[0], points: tally.a },
    { ...input.teams[1], points: tally.b },
  ];
  const inPlay = cupPointsInPlay(tally);
  const decided = cupPointsDecided(tally);
  const allDecided = inPlay > 0 && decided >= inPlay;
  const outcome: CupResult["outcome"] = input.settlement?.nothing
    ? "not-played"
    : verdict.kind === "won"
      ? "won"
      : verdict.kind === "tied" || (verdict.kind === "retained" && allDecided)
        ? "halved"
        : "open";
  const champion = verdict.kind === "won" ? verdict.by : null;
  const [a, b] = teams;
  let scoreLine: string;
  if (champion) {
    const [w, l] = champion === "A" ? [a, b] : [b, a];
    scoreLine = `${w.name} ${cupPoints(w.points)}–${cupPoints(l.points)}`;
  } else if (outcome === "halved") {
    scoreLine = `Halved ${cupPoints(a.points)}–${cupPoints(b.points)}`;
  } else {
    scoreLine = `${a.name} ${cupPoints(a.points)}–${cupPoints(b.points)} ${b.name}`;
  }
  return { teams, outcome, champion, holder, scoreLine, decided, inPlay, decidedOn: input.settlement?.decidedOn ?? "" };
}

/**
 * The one line above a cup's result on a printed sheet: who won and by what,
 * that it was halved (and who keeps the cup), or that it is not decided yet.
 */
export function cupResultNote(r: CupResult): string {
  if (r.outcome === "not-played") return "No match was played, so the cup has no result.";
  const on = r.decidedOn ? ` ${r.decidedOn}` : "";
  if (r.outcome === "won") {
    const [w, l] = r.champion === "A" ? r.teams : [r.teams[1], r.teams[0]];
    return `${w.name} won the cup ${cupPoints(w.points)}–${cupPoints(l.points)}. A point a match won, half a point a match halved.${on}`;
  }
  if (r.outcome === "halved") {
    const keeps = r.holder ? ` ${(r.holder === "A" ? r.teams[0] : r.teams[1]).name} keep the cup as holders.` : "";
    return `The cup was halved, ${cupPoints(r.teams[0].points)}–${cupPoints(r.teams[1].points)}.${keeps}${on}`;
  }
  // Open with nothing left to decide: a session has no lineup out yet, so its points are not counted here.
  if (r.decided >= r.inPlay) return `${r.scoreLine}, with matches still to be lined up.`;
  return `${r.scoreLine}, with ${cupPoints(r.inPlay - r.decided)} of ${cupPoints(r.inPlay)} points still to be decided.`;
}

/**
 * Where each player who played finished, for the season table: the winning
 * team's players share first, the other team's share the place after them; a
 * halved cup leaves everybody sharing first. Nothing while the cup is open —
 * an order that can still reverse is not a finish.
 */
export function cupFinishingPositions(r: CupResult): Array<{ playerId: string; name: string; rank: number }> {
  if (r.outcome === "open" || r.outcome === "not-played") return [];
  const [a, b] = r.teams;
  const at = (t: CupResultTeam, rank: number) => t.players.map((p) => ({ playerId: p.id, name: p.name, rank }));
  if (r.outcome === "halved") return [...at(a, 1), ...at(b, 1)];
  const [w, l] = r.champion === "A" ? [a, b] : [b, a];
  // Below every winner, and never level with first even if the winners'
  // points all came from outside the matches.
  return [...at(w, 1), ...at(l, Math.max(2, w.players.length + 1))];
}

/** "8½", "14", "½" — how a cup score is written. */
export function cupPoints(n: number): string {
  const whole = Math.floor(n);
  const half = n - whole >= 0.5;
  if (!half) return String(whole);
  return whole === 0 ? "½" : `${whole}½`;
}

/**
 * The cell the cup's result file writes against each team: the score line once the cup is won or halved, and, while it is
 * still open (or never played), the board's own note, which says "so far" and how many points are still to be decided.
 * A file has no state of its own, so an open cup must not read as a result (H14).
 */
export function cupResultCell(r: CupResult): string {
  return r.outcome === "won" || r.outcome === "halved" ? r.scoreLine : cupResultNote(r);
}
