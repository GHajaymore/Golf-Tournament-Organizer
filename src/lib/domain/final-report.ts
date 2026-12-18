/**
 * THE FINAL REPORT'S ARITHMETIC (2026-10-19) — pure, so it is tested by hand.
 *
 * Ajay, after the first real cup, asked (paraphrased) to close the cup and for the
 * final report the app generates with all the tournament details, then
 * "whatever you are doing, the actual app should do it". The report reads the
 * cup board (`cupBoard`) and works three things out of it here:
 *
 *   each player's record   a match is worth its points to EVERY player on the
 *                          side that took them — a four-ball win is a point
 *                          each to two partners — so these add up to more than
 *                          the cup score, which counts each match once
 *   the stars              players unbeaten across at least two matches: every
 *                          match played, every one won
 *   the points track       the cup's points as half-point cells, so a halved
 *                          match and a half-point outside the matches draw
 *
 * Only DECIDED matches count. A report is made when the cup is over, but the
 * rule must hold on the day too: a match two up is not a point to anybody.
 */
import { toParText } from "./stroke";
import { wonTheFinal } from "./title-match";

export type ReportSide = "A" | "B";

export interface ReportMatch {
  /** The names on each side, team A's first. */
  a: string[];
  b: string[];
  /** The player ids, in the same order as `a` and `b`: two members may share a name, and each has his own record (H10-8). */
  aIds?: string[];
  bIds?: string[];
  /** When the result was finished, in milliseconds; null or absent when it was not kept (`cupProgress`). */
  finishedAt?: number | null;
  /** Points to each side once decided: 1/0, ½/½; and whether it is decided. */
  points: [number, number];
  final: boolean;
  /** "3&2", "1 UP", "A/S", "Conceded". */
  label: string;
}

export interface ReportSession {
  name: string;
  matches: ReportMatch[];
}

export interface PlayerRecord {
  /** The player, when the match names him by id. */
  id?: string;
  name: string;
  side: ReportSide;
  played: number;
  points: number;
}

export interface Star {
  id?: string;
  name: string;
  side: ReportSide;
  played: number;
  /** How each match was won, session by session: "Four-ball 3&2", "Singles 1 up". */
  how: string[];
}

/**
 * WHO PLAYED ONE SIDE OF A MATCH: each name with the one key that says which person it is. The id where the match has
 * it, and the name only where it has none: two members called the same are two players, with a record each (H10-8).
 */
function playersOf(m: ReportMatch, side: ReportSide): Array<{ key: string; id?: string; name: string }> {
  const ids = side === "A" ? m.aIds : m.bIds;
  return (side === "A" ? m.a : m.b).map((name, i) => {
    const id = ids?.[i];
    return id ? { key: `id:${id}`, id, name } : { key: `name:${side}:${name}`, name };
  });
}

/** Every player's decided matches and points, best first, then by name. */
export function playerRecords(sessions: ReportSession[]): PlayerRecord[] {
  return recordsByPlayer(sessions).map((r) => r.record);
}

function recordsByPlayer(sessions: ReportSession[]): Array<{ key: string; record: PlayerRecord }> {
  const by = new Map<string, PlayerRecord>();
  const note = ({ key, id, name }: { key: string; id?: string; name: string }, side: ReportSide, pts: number) => {
    const r: PlayerRecord = by.get(key) ?? { ...(id ? { id } : {}), name, side, played: 0, points: 0 };
    r.played += 1;
    r.points += pts;
    by.set(key, r);
  };
  for (const s of sessions) {
    for (const m of s.matches) {
      if (!m.final) continue;
      for (const p of playersOf(m, "A")) note(p, "A", m.points[0]);
      for (const p of playersOf(m, "B")) note(p, "B", m.points[1]);
    }
  }
  return [...by]
    .map(([key, record]) => ({ key, record }))
    .sort((x, y) => y.record.points - x.record.points || x.record.name.localeCompare(y.record.name));
}

/**
 * THE FIELD: everybody named in a lineup the report shows, whether or not their match was finished (G5, 13 Dec 2026). It
 * was counted off `playerRecords`, which is decided matches only, so a cup of six with one singles walked in from read
 * "4 players, 2 a side".
 */
export function cupField(sessions: ReportSession[]): { A: number; B: number } {
  const named = (side: ReportSide) => new Set(sessions.flatMap((s) => s.matches.flatMap((m) => playersOf(m, side).map((p) => p.key)))).size;
  return { A: named("A"), B: named("B") };
}

/** Players who played at least two decided matches and won every one. */
export function stars(sessions: ReportSession[]): Star[] {
  const records = recordsByPlayer(sessions).filter(({ record: r }) => r.played >= 2 && r.points === r.played);
  return records.map(({ key, record: r }) => ({
    ...(r.id ? { id: r.id } : {}),
    name: r.name,
    side: r.side,
    played: r.played,
    how: sessions.flatMap((s) =>
      s.matches
        .filter((m) => m.final && playersOf(m, r.side).some((p) => p.key === key))
        .map((m) => `${sessionWord(s.name)} ${marginWords(m.label)}`),
    ),
  }));
}

/** A session's name as one match of it: "Four-balls" → "Four-ball"; singles stay "Singles". */
function sessionWord(name: string): string {
  if (/singles/i.test(name)) return name;
  return name.replace(/s$/i, "");
}

/** "1 UP" → "1 up"; a result as it reads in a sentence. */
export function marginWords(label: string): string {
  if (label === "A/S") return "halved";
  return label.replace(/\bUP\b/, "up");
}

/**
 * The cup's points as half-point cells, drawn from both ends: side A's from
 * the left, side B's from the right, each team's points outside the matches
 * at its own outer end, and anything still undecided in the middle.
 *
 *     [A outside][A matches][  open  ][B matches][B outside]
 *
 * `a` and `b` are the TALLY — matches and outside points together, as
 * `cupTally` counts them — so the outside points are taken back out of them.
 */
export function pointsTrack(input: {
  a: number;
  b: number;
  /** Points outside the matches, and who has them (null: not yet decided). */
  outside: Array<{ side: ReportSide | null; points: number }>;
  /** Every point in the cup, matches and outside alike. */
  inPlay: number;
}): { a: number; b: number; outsideA: number; outsideB: number; open: number; cells: number } {
  const half = (n: number) => Math.round(n * 2);
  const to = (side: ReportSide) => input.outside.filter((o) => o.side === side).reduce((t, o) => t + o.points, 0);
  const cells = half(input.inPlay);
  const outsideA = half(to("A"));
  const outsideB = half(to("B"));
  const a = half(input.a) - outsideA;
  const b = half(input.b) - outsideB;
  return { a, b, outsideA, outsideB, open: Math.max(0, cells - a - b - outsideA - outsideB), cells };
}

/**
 * THE CUP SESSION BY SESSION, and the match that clinched it (2026-10-23, the
 * rich report's hero for a cup): the decided points after each session, added
 * up in play order, and — once a side has reached the points it needed — the
 * match whose result took it there. Points outside the matches are not in a
 * session, so a cup that needed one of them to be won is clinched by no match
 * and says none.
 *
 * THE MATCH THAT FINISHED FIRST, NOT THE ONE DRAWN FIRST (H10-2, 18 Dec 2026). The points come in as matches finish,
 * so inside a session they are added in the order the results were kept (`finishedAt`). Matches whose order is not
 * known (no time kept, or the same one) are added together, and then `match` is null unless only one of them gave
 * the side a point: the team and the session are certain, the player is not, and nobody is named by guess.
 */
export function cupProgress(
  sessions: ReportSession[],
  target: number,
): { after: Array<{ name: string; a: number; b: number; session: [number, number] }>; clinch: { session: string; match: ReportMatch | null; by: ReportSide } | null } {
  let a = 0;
  let b = 0;
  let clinch: { session: string; match: ReportMatch | null; by: ReportSide } | null = null;
  const after = sessions.map((s) => {
    let sa = 0;
    let sb = 0;
    for (const together of asTheyFinished(s.matches)) {
      for (const m of together) {
        sa += m.points[0];
        sb += m.points[1];
        a += m.points[0];
        b += m.points[1];
      }
      if (!clinch && target > 0 && (a >= target || b >= target)) {
        const by: ReportSide = a >= target ? "A" : "B";
        const gave = together.filter((m) => m.points[by === "A" ? 0 : 1] > 0);
        clinch = { session: s.name, match: gave.length === 1 ? gave[0] : null, by };
      }
    }
    return { name: s.name, a, b, session: [sa, sb] as [number, number] };
  });
  return { after, clinch };
}

/** A session's decided matches in the order they finished; those whose order is not known are in one group together. */
function asTheyFinished(matches: ReportMatch[]): ReportMatch[][] {
  const decided = matches.filter((m) => m.final);
  if (decided.some((m) => m.finishedAt == null)) return [decided];
  const at = [...new Set(decided.map((m) => m.finishedAt as number))].sort((x, y) => x - y);
  return at.map((t) => decided.filter((m) => m.finishedAt === t));
}

/* ------------------------------------------------------------------------ */
/*  The words                                                               */
/* ------------------------------------------------------------------------ */

const SMALL = [
  "no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen",
  "nineteen", "twenty",
];

/** A count as a golfer writes it in a sentence: words to twenty, figures after. */
export function countWords(n: number): string {
  return Number.isInteger(n) && n >= 0 && n < SMALL.length ? SMALL[n] : String(n);
}

function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "A, B and C". */
export function listWords(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Half points as the scoreboard writes them: 5½, ½, 10. */
export function halves(n: number): string {
  const whole = Math.floor(n);
  if (n - whole < 0.5) return String(whole);
  return whole === 0 ? "½" : `${whole}½`;
}

/**
 * A session's name inside a sentence. A plain format word is a common noun —
 * "the four-balls", "the singles" — while a name the club gave it is a
 * proper one and keeps its capitals: "Saturday Foursomes".
 */
export function sessionInSentence(name: string): string {
  return /^(four-?balls?|foursomes|singles|greensomes|scrambles?|chapmans?)$/i.test(name.trim())
    ? `the ${name.trim().toLowerCase()}`
    : name.trim();
}

/** Which holes a round is played over: "back nine", "front nine", "18 holes". */
export function nineWords(holes: number, nine: string): string {
  if (holes === 9) return nine === "back" ? "back nine" : nine === "front" ? "front nine" : "nine holes";
  return `${holes} holes`;
}

/**
 * A session as the format line of a cup programme: "Net four-ball, back
 * nine". Anything not gross is played off handicaps, so it reads as net.
 */
export function sessionDescription(s: { kind: string; basis: string; holes: number; nine: string }): string {
  return `${s.basis === "gross" ? "Gross" : "Net"} ${s.kind.toLowerCase()}, ${nineWords(s.holes, s.nine)}`;
}

/** How the matches were kept, as one fact: tapped hole by hole, or from stroke cards. */
export function scoringWords(keptBy: Array<"holes" | "cards">): string {
  const holes = keptBy.includes("holes");
  const cards = keptBy.includes("cards");
  if (holes && cards) return "Hole by hole, and from stroke cards";
  return cards ? "From stroke cards, hole by hole" : "Hole by hole";
}

export type ReportVerdict =
  | { kind: "won"; by: ReportSide }
  | { kind: "retained"; by: ReportSide }
  | { kind: "tied" }
  | { kind: "open" };

export interface ReportStoryInput {
  teams: [string, string];
  /** The cup's score, matches and outside points together. */
  score: [number, number];
  verdict: ReportVerdict;
  sessions: ReportSession[];
  outside: Array<{ label: string; points: number; side: ReportSide | null }>;
}

/** The line under the score: "Pines win the cup". Empty while it is undecided. */
export function reportRibbon(input: Pick<ReportStoryInput, "teams" | "verdict">): string {
  const v = input.verdict;
  const name = (s: ReportSide) => input.teams[s === "A" ? 0 : 1];
  if (v.kind === "won") return `${name(v.by)} win the cup`;
  if (v.kind === "retained") return `${name(v.by)} keep the cup`;
  if (v.kind === "tied") return "The cup is shared";
  return "";
}

/**
 * THE STORY, written from the results alone — the report's recap until the
 * organizer writes their own. Every sentence is a fact the board holds: who
 * won and by how much, each session's score, who won every match they played,
 * how many went to the last hole, and who took each point outside the matches.
 * Nothing a result cannot show (the weather, a delay, a great shot) is guessed
 * at; that is what the organizer's own recap is for.
 */
export function reportStory(input: ReportStoryInput): string[] {
  const name = (s: ReportSide) => input.teams[s === "A" ? 0 : 1];
  const [sa, sb] = input.score;
  const v = input.verdict;
  const first: string[] = [];
  if (v.kind === "won" || v.kind === "retained") {
    const w = v.by === "A" ? sa : sb;
    const l = v.by === "A" ? sb : sa;
    first.push(
      v.kind === "won"
        ? `${name(v.by)} won the cup ${halves(w)} – ${halves(l)}.`
        : `${name(v.by)} retained the cup, ${halves(w)} – ${halves(l)}.`,
    );
  } else if (v.kind === "tied") {
    first.push(`The cup finished level, ${halves(sa)} – ${halves(sb)}.`);
  } else {
    first.push(`${name("A")} ${halves(sa)}, ${name("B")} ${halves(sb)}, with the cup still to be decided.`);
  }

  // Each session's result, and sessions in a row taken by the same team are
  // said once: "Whites took the four-balls 1 – 0 and the foursomes 1 – 0, and
  // Blues took the singles", never "Whites took …, Whites took …".
  const groups: Array<{ winner: ReportSide | null; items: string[] }> = [];
  for (const s of input.sessions) {
    const decided = s.matches.filter((m) => m.final);
    if (decided.length === 0) continue;
    const a = decided.reduce((t, m) => t + m.points[0], 0);
    const b = decided.reduce((t, m) => t + m.points[1], 0);
    const what = sessionInSentence(s.name);
    if (a === b) {
      groups.push({ winner: null, items: [`${what} ${/^the /.test(what) ? "were" : "was"} shared ${halves(a)} – ${halves(b)}`] });
      continue;
    }
    const winner: ReportSide = a > b ? "A" : "B";
    const item = `${what} ${halves(Math.max(a, b))} – ${halves(Math.min(a, b))}`;
    const last = groups[groups.length - 1];
    if (last && last.winner === winner) last.items.push(item);
    else groups.push({ winner, items: [item] });
  }
  const said = groups.map((g) => (g.winner ? `${name(g.winner)} took ${listWords(g.items)}` : g.items[0]));
  if (said.length) {
    // With a list inside a clause, a comma keeps the clauses apart.
    const joined = groups.some((g) => g.items.length > 1)
      ? said.length === 1
        ? said[0]
        : `${said.slice(0, -1).join(", ")}, and ${said[said.length - 1]}`
      : listWords(said);
    first.push(`${capital(joined)}.`);
  }

  const second: string[] = [];
  const unbeaten = stars(input.sessions);
  if (unbeaten.length) {
    const bySide = (["A", "B"] as const)
      .map((side) => ({ side, names: unbeaten.filter((s) => s.side === side).map((s) => s.name) }))
      .filter((g) => g.names.length);
    const who = listWords(bySide.map((g) => `${listWords(g.names)} for ${name(g.side)}`));
    second.push(
      unbeaten.length === 1
        ? `${who.replace(/ for /, ", for ")}, won every match they played.`
        : `${capital(countWords(unbeaten.length))} players won every match they played: ${who}.`,
    );
  }
  const distance = input.sessions
    .flatMap((s) => s.matches)
    .filter((m) => m.final && m.label !== "Conceded" && !m.label.includes("&")).length;
  if (distance >= 2) second.push(`${capital(countWords(distance))} matches went to the last hole.`);
  for (const o of input.outside) {
    if (!o.side) continue;
    const label = /^[A-Z][a-z]/.test(o.label) ? o.label.charAt(0).toLowerCase() + o.label.slice(1) : o.label;
    const worth = o.points === 1 ? "" : `, worth ${halves(o.points)} points`;
    second.push(`The ${label} went to ${name(o.side)}${worth}.`);
  }
  return [first.join(" "), second.join(" ")].filter(Boolean);
}

/* ------------------------------------------------------------------------ */
/*  Every other tournament: a champion, not a cup score                      */
/* ------------------------------------------------------------------------ */

/** What a board ranks on, as the board itself decides it (see `rankedScore`). */
export interface RankBasis {
  isStroke: boolean;
  isStableford: boolean;
  isNet: boolean;
}

/**
 * The figure a finishing place was won on, in words: "net 66", "gross 72",
 * "38 points", "4 match points". Read off the same row and the same basis the
 * board ranks on, so the report cannot name a different figure from the board.
 */
export function placeFigure(
  row: { gross: number; net: number; points: number; pts: string; thru: number; holesOwed: number; toPar: number; parKnown?: boolean },
  basis: RankBasis,
): string {
  if (!basis.isStroke) return `${row.pts || "0"} match points`;
  /**
   * A CARD STILL BEING PLAYED IS RANKED ON ITS TO-PAR, NOT ITS TOTAL
   * (walked 2026-10-23 on the seeded club's live medal). The board places a
   * part-played card by strokes against the par of the holes played, so a
   * total says nothing about the order: the report read "Marnie leads on net
   * 30 … Nkechi is next, on net 67" — a 37-shot lead that was two. While the
   * card is open the figure is the one the board ranks on, with how far round:
   * "net −6 through 8", "19 points through 9".
   */
  const open = row.holesOwed > 0 && row.thru < row.holesOwed;
  if (basis.isStableford) return `${row.points} points${open ? ` through ${row.thru}` : ""}`;
  if (open && row.parKnown !== false) {
    return `${basis.isNet ? "net " : ""}${row.toPar === 0 ? "level par" : toParText(row.toPar)} through ${row.thru}`;
  }
  const total = basis.isNet ? `net ${row.net}` : `gross ${row.gross}`;
  return open ? `${total} through ${row.thru}` : total;
}

/**
 * THE FIGURE ON THE PRIZE LIST (2026-10-23, the rich report): gross AND net
 * side by side for a finished stroke card ("71 gross / 66 net"), points for a
 * Stableford — never a to-par beside them — and match points for a match
 * board. A card still being played is the board's running figure
 * (`placeFigure`), because a total through nine beside one through eighteen
 * says nothing.
 */
export function leadFigure(
  row: { gross: number; net: number; points: number; pts: string; thru: number; holesOwed: number; toPar: number; parKnown?: boolean },
  basis: RankBasis,
): string {
  const open = row.holesOwed > 0 && row.thru < row.holesOwed;
  if (!basis.isStroke || basis.isStableford || open) return placeFigure(row, basis);
  return `${row.gross} gross / ${row.net} net`;
}

/** A side's figure on the prize list: points, or gross and net side by side. */
export function sideLeadFigure(row: { gross: number; net: number; points: number }, basis: "stableford" | "gross" | "net"): string {
  return basis === "stableford" ? `${row.points} points` : `${row.gross} gross / ${row.net} net`;
}

/**
 * What a place on the prize list is called. "Winner", "Second", "Third" once it
 * is over; "Leading" while it is played; "Joint …" where it is shared.
 */
export function leadPlaceWords(rank: number, shared: boolean, completed: boolean): string {
  const word =
    rank === 1 ? (completed ? (shared ? "winners" : "Winner") : "Leading") : rank === 2 ? "Second" : rank === 3 ? "Third" : placeOrdinalWords(rank);
  if (!shared) return word;
  return rank === 1 && completed ? "Joint winners" : `Joint ${word.toLowerCase()}`;
}

function placeOrdinalWords(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th";
  return `${n}${s}`;
}

/**
 * How a place on the prize list was decided, when it was decided on countback:
 * "won on countback, back 9" — on the net card for a net event ("net back 9"),
 * on points for a Stableford ("back 9 points"). `step` is the board's own
 * (`state.countbackBetween`).
 */
export function countbackWords(step: string, rank: number, basis: RankBasis, completed: boolean, behind: string[]): string {
  const on = basis.isStableford ? `${step} points` : basis.isNet ? `net ${step}` : step;
  if (rank === 1 && completed) return `won on countback, ${on}`;
  return `ahead of ${listWords(behind)} on countback, ${on}`;
}

/**
 * The figure a place is held on — but only when everybody holding it holds it
 * on the SAME figure. Mid-round two players share a place on their to-par or
 * their points against the holes played, and one of their figures said of
 * both ("Gordon Pyle and Rafe Sandoval are next, on 9 points", with Rafe on
 * 19 — walked 2026-10-23) is wrong about the other.
 */
export function sharedFigure(figures: string[]): string {
  return figures.length > 0 && figures.every((f) => f === figures[0]) ? figures[0] : "";
}

/**
 * A SIDE's figure in a team round, on the basis that round is decided on
 * (`WeekBasis`): "41 points", "net 62", "gross 70".
 */
export function sideFigure(row: { gross: number; net: number; points: number }, basis: "stableford" | "gross" | "net"): string {
  if (basis === "stableford") return `${row.points} points`;
  return basis === "net" ? `net ${row.net}` : `gross ${row.gross}`;
}

/** A finishing place: who holds it — one name, or several when it is shared — and on what. */
export interface Place {
  names: string[];
  figure: string;
}

/**
 * The line under the champion's name. A tie at the top is never broken here:
 * the committee settles it (a countback, a play-off, a shared title), and the
 * report says only what is true — that the place is shared. Nothing while the
 * tournament is still being played.
 */
export function eventRibbon(input: { completed: boolean; first: Place | null }): string {
  if (!input.completed || !input.first || input.first.names.length === 0) return "";
  return input.first.names.length === 1 ? "Champion" : "Shared first place";
}

/**
 * THE STORY OF A LEAGUE OF CLUBS, off its table and its play-offs. `top` is the table's first place, shared only where
 * the league's whole order leaves the clubs level; `byOrder` where it was that order, and not the points, that put one
 * club first.
 */
export function leagueStory(input: { over: boolean; top: Place | null; champion: string; playoffs: boolean; byOrder: boolean }): string[] {
  const { over, top, champion, playoffs, byOrder } = input;
  if (!top || top.names.length === 0) return champion ? [`${champion} won the play-offs.`] : [];
  const who = listWords(top.names);
  const several = top.names.length > 1;
  const on = top.figure ? ` on ${top.figure}` : "";
  const order = byOrder ? " Clubs level on points are placed by the league's own order." : "";
  if (champion) return [`${champion} won the play-offs. ${who} finished ${several ? "level at the top" : "top"} of the season table${on}.${order}`];
  if (!over) return [`${who} ${several ? "lead" : "leads"} the table${on}, with the league still to finish.${order}`];
  if (playoffs) return [`${who} finished ${several ? "level at the top" : "top"} of the season table${on}. The play-offs have no winner.${order}`];
  if (several) return [`${who} finished level at the top${on}. A tie for first place is the committee's to settle.`];
  return [`${who} won the league${on}.${order}`];
}

/**
 * THE STORY OF A TOURNAMENT, told from the results alone, until the organizer
 * writes their own: who won and on what, who was second, and — where there was
 * more than one round — each round's result as the board words it. Nothing a
 * result cannot show is guessed at.
 */
export function eventStory(input: {
  completed: boolean;
  first: Place | null;
  second: Place | null;
  /** Each round's result, one sentence a round (`resultLinesFor`); said only where there were several. */
  rounds: Array<{ label: string; result: string }>;
  /**
   * What the committee said of a first place more than one player finished level for: a play-off decided it, or it is
   * shared on the honours board. Left out where it said neither, and the countback's word is the board's. Or a single match
   * for first place did ("final"), won `how`: "3&2".
   */
  decided?: "play-off" | "shared" | "final";
  how?: string;
}): string[] {
  const out: string[] = [];
  const { first, second } = input;
  if (first && first.names.length > 0) {
    const who = listWords(first.names);
    const several = first.names.length > 1;
    const lead: string[] = [];
    // A knockout's places are won in matches, not on a figure: " on …" only where there is one.
    const on = (p: Place) => (p.figure ? ` on ${p.figure}` : "");
    if (input.decided === "final" && !several) {
      const beat = second ? `, beating ${listWords(second.names)}` : "";
      lead.push(`${who} ${wonTheFinal(input.how ?? "")}${beat}${input.completed ? "" : ", with the results still to be made final"}.`);
      out.push(lead.join(" "));
      if (input.rounds.length > 1) out.push(input.rounds.map((r) => `${r.label}: ${r.result.replace(/\.?$/, ".")}`).join(" "));
      return out;
    } else if (input.decided === "play-off" && !several && second) {
      const ahead = `ahead of ${listWords(second.names)}`;
      lead.push(
        input.completed
          ? `${who} won${on(first)} in a play-off, ${ahead}.`
          : `${who} won the play-off for first${on(first)}, ${ahead}, with the results still to be made final.`,
      );
      out.push(lead.join(" "));
      if (input.rounds.length > 1) out.push(input.rounds.map((r) => `${r.label}: ${r.result.replace(/\.?$/, ".")}`).join(" "));
      return out;
    } else if (input.decided === "shared" && input.completed && several) {
      lead.push(`${who} shared the title${on(first)}.`);
    } else if (!input.completed && !several && second && first.figure && second.figure === first.figure) {
      // Level and placed apart while it is still being played: the board's
      // countback, said — "leads on 16 points … next, on 16 points" otherwise.
      out.push(`${who} leads${on(first)}, ahead of ${listWords(second.names)} on countback, with the tournament still to finish.`);
      if (input.rounds.length > 1) {
        out.push(input.rounds.map((r) => `${r.label}: ${r.result.replace(/\.?$/, ".")}`).join(" "));
      }
      return out;
    } else if (!input.completed) {
      lead.push(`${who} ${several ? "lead" : "leads"}${on(first)}, with the tournament still to finish.`);
    } else if (several) {
      lead.push(`${who} finished level at the top${on(first)}. A tie for first place is the committee's to settle.`);
    } else if (second && first.figure && second.figure === first.figure) {
      // Level on the figure and still placed apart: the board's countback
      // decided it. Said, so "won on gross 74 … second, on gross 74" never
      // reads as one equal score beating another.
      lead.push(`${who} won${on(first)}, ahead of ${listWords(second.names)} on countback.`);
      out.push(lead.join(" "));
      if (input.rounds.length > 1) {
        out.push(input.rounds.map((r) => `${r.label}: ${r.result.replace(/\.?$/, ".")}`).join(" "));
      }
      return out;
    } else {
      lead.push(`${who} won${on(first)}.`);
    }
    if (second && second.names.length > 0 && !(several && input.completed)) {
      const by = second.figure ? `, on ${second.figure}` : "";
      lead.push(
        second.names.length === 1
          ? `${second.names[0]} ${input.completed ? "was second" : "is next"}${by}.`
          : `${listWords(second.names)} ${input.completed ? "shared second" : "are next"}${by}.`,
      );
    }
    out.push(lead.join(" "));
  }
  if (input.rounds.length > 1) {
    out.push(input.rounds.map((r) => `${r.label}: ${r.result.replace(/\.?$/, ".")}`).join(" "));
  }
  return out;
}
