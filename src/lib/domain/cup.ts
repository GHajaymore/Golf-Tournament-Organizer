import { resolveMatch } from "./match";
import type { HoleResult } from "./types";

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
  status: "not-started" | "in-play" | "final";
  /**
   * What a golfer calls it: "3&2", "1 UP", "A/S" (halved) when final;
   * "2 UP thru 14" / "A/S thru 9" in play; "" before a shot.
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
  const r = resolveMatch(m.holes);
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
  return {
    points: [0, 0],
    status: "in-play",
    label: lead > 0 && lead === left ? `Dormie ${lead}` : `${lead === 0 ? "A/S" : `${lead} UP`} thru ${(m.firstHole ?? 1) + r.played - 1}`,
    leader: r.lead > 0 ? "A" : r.lead < 0 ? "B" : null,
  };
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
 * THE TYPED TARGET THAT STANDS — the ONE rule `cupVerdict`, `cupBoard`, the
 * refusal in `setCupSettings` and the note under the settings all read, so they
 * cannot disagree. A typed target MEANS "more than half", fixed early (the Golf
 * Pro's ruling, 8 Dec 2026): it is typed so the cup can be won before the last
 * lineup is out, never as a stricter win condition. So it stands only:
 *
 *   - above half of the points in play (`points`: announced matches and every
 *     point outside them). At or below half both teams can reach it: 14 of 28 is
 *     14–14, and the board printed "needs 0" for a team that had not won;
 *   - and, once every session is lined up and announced (`totalKnown`), only as
 *     the more-than-half figure itself. Above it (15 of 28) a side ahead with
 *     nothing left to play neither won nor tied, and the board printed "Halved
 *     14½–13½", or kept the cup for a holder who was behind.
 *
 * Before `totalKnown` any figure above half of the points lined up so far
 * stands: the organizer may know the planned total and the app does not yet.
 * 0 when it does not stand: the cup is decided on "more than half"
 * (`pointsToWin`). A cup can still hold such a figure — saved before this rule,
 * or a point outside the matches added after it — and is decided the same way.
 */
export function cupTargetFor(typed: number, points: number, totalKnown: boolean): number {
  if (!(typed > 0) || typed <= points / 2) return 0;
  if (totalKnown && points > 0 && typed > pointsToWin(0, points)) return 0;
  return typed;
}

/**
 * The refusal `setCupSettings` says when `cupTargetFor` would not stand a typed
 * figure, or null when it would (or nothing was typed). Plain words, naming the
 * figure that does stand.
 */
export function cupTargetRefusal(typed: number, points: number, totalKnown: boolean): string | null {
  if (!(typed > 0) || cupTargetFor(typed, points, totalKnown) > 0) return null;
  const half = cupPoints(pointsToWin(0, points));
  if (totalKnown) return `Points to win for ${cupPoints(points)} points is ${half}, more than half. Type ${half}, or leave it empty.`;
  return `Points to win must be ${soFarWords(points)}. Or leave it empty.`;
}

/**
 * Before every lineup is out, the one figure that stands is any above half of the points lined up SO FAR (`cupTargetFor`):
 * said the same way by the refusal and the note, so neither can name a figure the other does not.
 */
function soFarWords(points: number): string {
  return `more than half of the ${cupPoints(points)} points lined up so far: ${cupPoints(pointsToWin(0, points))} at least`;
}

/**
 * THE WORDS UNDER THE SETTINGS when the figure STORED there no longer stands (saved before the lineups were out, or
 * before a rule): the box still shows it, the board decides on "more than half" (`cupTargetFor`), and without a word the
 * two read as a disagreement. Null when nothing is stored or the stored figure still stands — exactly when
 * `cupTargetRefusal` would refuse it, and branched on `totalKnown` the same way: once every lineup is out more than half
 * IS what decides the cup; before then the board sets no target at all (`cupVerdict`), so the note never names one as
 * deciding it, nor asks for it to be saved.
 */
export function cupTargetNote(stored: number, points: number, totalKnown: boolean): string | null {
  if (points <= 0 || cupTargetRefusal(stored, points, totalKnown) === null) return null;
  const was = `${cupPoints(stored)} no longer stands`;
  if (!totalKnown) return `${was}: points to win must be ${soFarWords(points)}. Or empty the box, and the cup is decided on more than half once every lineup is out.`;
  const half = cupPoints(pointsToWin(0, points));
  return `${was}: with ${cupPoints(points)} in play, more than half is ${half}, so ${half} is what decides the cup. Save ${half}, or empty the box.`;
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
 *
 * ONCE EVERY POINT IS PLAYED THE SIDE WITH MORE POINTS WINS; level, the holder
 * keeps it or it is shared. A holder retains only on level points, never while
 * behind: with the target the more-than-half figure, a side ahead at the end
 * has reached it.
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
 *
 * `scoreLine` is how the result is written: "Oakmere 6½–3½" (winner first),
 * "Halved 5–5", or both teams in order while it is open.
 */
export interface CupResult {
  teams: [CupResultTeam, CupResultTeam];
  outcome: "won" | "halved" | "open";
  /** The team that won the cup outright; null unless `outcome` is "won". */
  champion: CupSide | null;
  /** The holder, when one is named — "keeps the cup" on a halved cup. */
  holder: CupSide | null;
  scoreLine: string;
  /** Points decided, and every point there is. */
  decided: number;
  inPlay: number;
}

export function cupResultOf(input: {
  teams: [Omit<CupResultTeam, "points">, Omit<CupResultTeam, "points">];
  tally: CupTally;
  verdict: CupVerdict;
  holder: CupSide | null;
}): CupResult {
  const { tally, verdict, holder } = input;
  const teams: [CupResultTeam, CupResultTeam] = [
    { ...input.teams[0], points: tally.a },
    { ...input.teams[1], points: tally.b },
  ];
  const inPlay = cupPointsInPlay(tally);
  const decided = cupPointsDecided(tally);
  const allDecided = inPlay > 0 && decided >= inPlay;
  const outcome: CupResult["outcome"] =
    verdict.kind === "won" ? "won" : verdict.kind === "tied" || (verdict.kind === "retained" && allDecided) ? "halved" : "open";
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
  return { teams, outcome, champion, holder, scoreLine, decided, inPlay };
}

/**
 * The one line above a cup's result on a printed sheet: who won and by what,
 * that it was halved (and who keeps the cup), or that it is not decided yet.
 */
export function cupResultNote(r: CupResult): string {
  if (r.outcome === "won") {
    const [w, l] = r.champion === "A" ? r.teams : [r.teams[1], r.teams[0]];
    return `${w.name} won the cup ${cupPoints(w.points)}–${cupPoints(l.points)}. A point a match won, half a point a match halved.`;
  }
  if (r.outcome === "halved") {
    const keeps = r.holder ? ` ${(r.holder === "A" ? r.teams[0] : r.teams[1]).name} keep the cup as holders.` : "";
    return `The cup was halved, ${cupPoints(r.teams[0].points)}–${cupPoints(r.teams[1].points)}.${keeps}`;
  }
  return `${r.scoreLine}, with ${cupPoints(r.inPlay - r.decided)} of ${cupPoints(r.inPlay)} points still to be decided.`;
}

/**
 * Where each player who played finished, for the season table: the winning
 * team's players share first, the other team's share the place after them; a
 * halved cup leaves everybody sharing first. Nothing while the cup is open —
 * an order that can still reverse is not a finish.
 */
export function cupFinishingPositions(r: CupResult): Array<{ playerId: string; name: string; rank: number }> {
  if (r.outcome === "open") return [];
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
