import { tieNotReady, type BracketSlot, type BracketMatch, type BracketView } from "./bracket";
import { holdFlights, loneFlightIn, loneOwnWords, loneWonOwnWords } from "./flight-of-one";

/**
 * WHERE I AM IN THE DRAW — the knockout player's version of "who am I playing".
 *
 * `MyRound.matches` answers that question from `Match` rows, and a bracket
 * stage files none: a knockout's results are `BracketWinner` rows keyed by
 * slot (CLAUDE.md, "which table this round files its result in"). So a member
 * of the seeded Summer Knockout, one tie from the final, opened Today on
 * 2026-09-26 and read "your score is recorded against your opponent" — with
 * no opponent named anywhere in the player app, and no draw on its board.
 *
 * Read from the draw the console shows, so the two cannot disagree about who
 * plays whom.
 */
export interface MyTie {
  /** Which draw, when there are two ("Plate", "Consolation"); "" when one. */
  draw: string;
  /** The round of the draw, as the bracket labels it — "Semi-finals". */
  round: string;
  state: "to-play" | "out" | "champion";
  /**
   * Who it is against, or who beat me. "" when the other seat is not decided
   * yet — then `waitingOn` says which tie decides it.
   */
  opponent: string;
  /** "the winner of A v B", when the other seat is still to be decided. */
  waitingOn: string;
  /** The result as the organizer recorded it ("3&2"), when there is one. */
  result: string;
  /** The tie's key in the draw — what a report of its result is filed under. */
  key: string;
  /** Who it is against, by Player id; "" when that seat is not decided. */
  opponentId: string;
  /**
   * Set when this is a plate tie: the main-draw tie that put them in it, in a
   * sentence. Knocked into the plate is told both, the tie to play first.
   */
  intoThePlate?: string;
  /** The only player of her flight, and nobody has recorded a winner: she has no match to play (ruling of 24 Dec 2026). */
  alone?: true;
  /** The only player of her flight, and the Committee has recorded her as its winner: she beat nobody, so she is told how she won it. */
  wonWithoutAMatch?: true;
}

/** The heading over it, on Today and on her card at the top of the Board: a tie only where there is one to play. */
export const myTieHeading = (t: MyTie): string => (t.state === "to-play" && !t.alone ? "Your tie" : "Your knockout");

/**
 * "the winner of A v B" for a place nobody stands in yet, from the words the draw
 * prints in it ("the loser of A v B" in a plate); "" for a bye or a plain TBD.
 */
export function waitingWho(slot: BracketSlot | undefined): string {
  if (!slot || slot.playerId || slot.bye || !slot.name || slot.name === "TBD") return "";
  return `the ${slot.name.charAt(0).toLowerCase()}${slot.name.slice(1)}`;
}

/**
 * The event's draws as a list, each with its name — the second only where
 * the mode has one (`secondLabel` is "" for a single bracket, and its empty
 * consolation view must not be searched as if it were a draw).
 */
export function bracketDraws(b: {
  winners: BracketView;
  consolation: BracketView;
  mainLabel?: string;
  secondLabel?: string;
  draws?: { label: string; view: BracketView }[];
}): { label: string; view: BracketView }[] {
  // A knockout in several flights lists its own draws, however many there are.
  if (b.draws && b.draws.length > 0) return b.draws;
  const second = b.secondLabel ?? "";
  if (!second) return [{ label: "", view: b.winners }];
  return [
    { label: b.mainLabel ?? "", view: b.winners },
    { label: second, view: b.consolation },
  ];
}

/** Whether a draw has anybody in it yet — an undrawn bracket is all "TBD". */
export function isDrawn(view: BracketView): boolean {
  return view.rounds.some((r) => r.matches.some((m) => m.a.playerId !== null || m.b.playerId !== null));
}

/** The draws worth showing a member: the mode's draws that hold somebody. */
export function drawnDraws(b: Parameters<typeof bracketDraws>[0]): { label: string; view: BracketView }[] {
  return bracketDraws(b).filter((d) => isDrawn(d.view));
}

function hasPlayer(m: BracketMatch, playerId: string): boolean {
  return m.a.playerId === playerId || m.b.playerId === playerId;
}

/**
 * The tie a player is in, across every draw handed in, or null when they are
 * in none of them (not drawn, or the bracket has not been drawn yet).
 *
 * Their LATEST tie decides it: a bracket advances a winner into the next round
 * the moment a result is recorded, so the furthest round they appear in is the
 * one they are playing — or the one they went out in.
 *
 * OUT OF THE MAIN DRAW AND INTO THE PLATE (12 Dec 2026): a player who loses in the
 * first round is in both, and the plate is where they are playing. This stopped at
 * the first draw that held them, so they read "Out in round 1" and never whom they
 * play next. A plate of one has no tie to play, and leaves them where they were.
 */
export function myTie(
  draws: { label: string; view: BracketView }[],
  playerId: string,
  results: Record<string, string> = {},
): MyTie | null {
  if (!playerId) return null;
  let main: MyTie | null = null;
  for (const draw of draws) {
    const t = tieIn(draw, playerId, results, holdFlights(draws));
    if (!t) continue;
    if (!main) {
      if (t.state !== "out") return t;
      main = t;
      continue;
    }
    if (t.state === "to-play" && !t.opponentId && !t.waitingOn && !laterRound(draw.view, t.key)) return main;
    return {
      ...t,
      intoThePlate: `You lost to ${main.opponent}${marginWords(main.result)} in the ${oneTie(main.round).toLowerCase()} of the ${main.draw.toLowerCase() || "main draw"}, so you play in the ${t.draw.toLowerCase() || "plate"}.`,
    };
  }
  return main;
}

/** Whether a tie is past its draw's first round: a lone entrant's is not, and nobody plays it. */
function laterRound(view: BracketView, key: string): boolean {
  return !(view.rounds[0]?.matches ?? []).some((m) => m.key === key);
}

/** The tie a player is in, in one draw. */
function tieIn(
  { label, view }: { label: string; view: BracketView },
  playerId: string,
  results: Record<string, string>,
  /** Whether these draws hold flights at all, so that one of them may be a flight of one. */
  flights: boolean,
): MyTie | null {
  let latest: BracketMatch | null = null;
  for (const rd of view.rounds) {
    for (const m of rd.matches) {
      if (hasPlayer(m, playerId) && (!latest || m.roundIndex > latest.roundIndex)) latest = m;
    }
  }
  if (!latest) return null;
  // He won the Final and was disqualified since: he has no place in this knockout.
  if (view.titleVacant && latest.winnerId === playerId && latest.roundIndex === view.rounds.length - 1) return null;
  const round = view.rounds[latest.roundIndex];
  const other = latest.a.playerId === playerId ? latest.b : latest.a;
  const base = {
    draw: label,
    round: round?.label ?? "",
    result: results[latest.key] ?? "",
    key: latest.key,
    opponentId: other.playerId ?? "",
  };

  // Nobody to play, and nobody will come: a lone player of a named draw. A plate of one never says it (`myTie` leaves her where she was).
  const alone = flights && loneFlightIn({ label, view }, [])?.playerId === playerId;
  if (view.champion?.playerId === playerId) {
    return { ...base, state: "champion", opponent: other.playerId ? other.name : "", waitingOn: "", ...(alone ? { wonWithoutAMatch: true as const } : {}) };
  }
  // A winner always appears in the next round, so `latest` is only ever a
  // tie they won when it is the final — and that is the champion, above.
  // The second clause is a guard against a draw built some other way.
  if (latest.winnerId && latest.winnerId !== playerId) {
    return { ...base, state: "out", opponent: other.name, waitingOn: "" };
  }
  if (alone) return { ...base, state: "to-play", opponent: "", waitingOn: "", alone: true };
  // Still to play. The other seat is either a name or the tie that fills it.
  return { ...base, state: "to-play", opponent: other.playerId ? other.name : "", waitingOn: waitingWho(other) };
}

/** The tie with this key, in whichever draw holds it, or null. */
export function tieByKey(
  draws: { label: string; view: BracketView }[],
  key: string,
): { draw: string; round: string; match: BracketMatch } | null {
  for (const { label, view } of draws) {
    for (const rd of view.rounds) {
      const match = rd.matches.find((m) => m.key === key);
      if (match) return { draw: label, round: rd.label, match };
    }
  }
  return null;
}

/**
 * WHY A PLAYER'S KNOCKOUT REPORT IS REFUSED, or null when it may be filed
 * (Ajay, 2026-09-28: "player may enter it but organizer/club needs to approve
 * it").
 *
 * A report is only ever a request — staff approve it before the draw moves —
 * but it still names a winner in front of the organizer, so it must come from
 * one of the two players in the tie, name one of those two, and be for a tie
 * that is actually waiting on a result.
 */
export function tieReportRefusal(input: {
  tie: { match: BracketMatch } | null;
  /** The reporter's Player rows in this event. */
  reporterIds: ReadonlySet<string>;
  winnerId: string;
}): string | null {
  const m = input.tie?.match;
  if (!m) return "That tie isn't in the draw.";
  const notReady = tieNotReady(m);
  if (notReady) return notReady;
  // Both are known: `tieNotReady` said so.
  if (!input.reporterIds.has(m.a.playerId!) && !input.reporterIds.has(m.b.playerId!)) {
    return "You can only report a tie you are playing in.";
  }
  if (input.winnerId !== m.a.playerId && input.winnerId !== m.b.playerId) {
    return "Choose who won the tie.";
  }
  if (m.winnerId) return "That tie already has a result. Ask the organizer if it needs changing.";
  return null;
}

/**
 * A REPORTED TIE THAT STILL NEEDS AN ANSWER, named off the draw — or null when
 * the draw has moved on: the tie is gone, already has a result, or no longer
 * holds the reported winner.
 *
 * The one reader of that question. The dashboard's review count and the
 * Bracket screen's list both go through it, so the number and the list beneath
 * it cannot disagree about what is waiting.
 */
export function openTieReport(
  draws: { label: string; view: BracketView }[],
  report: { key: string; winnerId: string },
): { round: string; a: string; b: string; winner: string } | null {
  const tie = tieByKey(draws, report.key);
  const m = tie?.match;
  if (!tie || !m || m.winnerId) return null;
  const winner =
    m.a.playerId === report.winnerId ? m.a.name : m.b.playerId === report.winnerId ? m.b.name : "";
  if (!winner) return null;
  return { round: tie.draw ? `${tie.draw} · ${tie.round}` : tie.round, a: m.a.name, b: m.b.name, winner };
}

/**
 * What a player reads about a report waiting on the organizer — theirs or
 * their opponent's. Nobody is named to themselves in the third person:
 * "You won 3&2 — you reported it", "Bernadette won 3&2 — Bernadette reported it".
 */
export function tieReportSentence(r: { winnerName: string; result: string; reportedBy: string; byMe: boolean }): string {
  const winner = r.winnerName || "Your opponent";
  const margin = marginWords(r.result);
  const by = r.byMe ? "you reported it" : `${r.reportedBy || "your opponent"} reported it`;
  return `${winner} won${margin} — ${by}.`;
}

/**
 * HOW A KNOCKOUT RESULT READS AFTER "beat Ann", "lost to Ann" or "won" — with
 * its leading space, or "" for none. The committee types the margin its own
 * way into the tie's box; this is the one reader of it.
 *
 *   "3&2", "3 and 2", "3 & 2"          " 3&2"
 *   "1 up", "1UP", "2 Up"              " 1 up", " 2 up"
 *   "19th", "19", "at the 20th"        " at the 19th", " at the 20th"
 *   "W/O", "wo", "walkover"            " by walkover"
 *   "conceded", "concession"           " by concession"
 *   "withdrew", "withdrawn", "WD"      " (opponent withdrew)"
 *   anything else                      as typed
 *
 * Found 2026-10-23 on a knockout of 129: the player's line knew that "19th" is
 * a HOLE ("lost to Ann at the 19th") and the tournament report did not ("Ann
 * beat Bob 19th", "beat Cat W/O", "beat Dee Conceded") — one result, two
 * readers, two rules.
 */
export function marginWords(raw: string | null | undefined): string {
  const s = (raw ?? "").trim().replace(/\s+/g, " ");
  if (!s) return "";
  const extra = /^(?:won )?(?:at (?:the )?)?(\d{2})(?:st|nd|rd|th)?(?: hole)?$/i.exec(s);
  if (extra && Number(extra[1]) >= 19) {
    const n = Number(extra[1]);
    const suffix = n % 100 >= 11 && n % 100 <= 13 ? "th" : n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th";
    return ` at the ${n}${suffix}`;
  }
  const closed = /^(\d{1,2}) ?(?:&|and) ?(\d{1,2})$/i.exec(s);
  if (closed) return ` ${closed[1]}&${closed[2]}`;
  const up = /^(\d{1,2}) ?up$/i.exec(s);
  if (up) return ` ${up[1]} up`;
  if (/^(?:w\/o|w\.o\.?|wo|walk ?-?over)$/i.test(s)) return " by walkover";
  if (/^(?:conceded|concession|conc\.?)$/i.test(s)) return " by concession";
  if (/^(?:withdrew|withdrawn|wd)$/i.test(s)) return " (opponent withdrew)";
  return ` ${s}`;
}

/**
 * The bracket labels a round by its column ("Semi-finals"); one player is in
 * one tie of it ("Semi-final").
 */
function oneTie(round: string): string {
  return round.replace(/finals$/, "final");
}

/** One line a player can read: "Semi-final v Toby Marchetti". */
export function myTieLine(t: MyTie): string {
  if (t.alone) return loneOwnWords(t.draw);
  if (t.wonWithoutAMatch) return loneWonOwnWords(t.draw);
  const round = oneTie(t.round);
  const draw = t.draw ? ` (${t.draw})` : "";
  if (t.state === "champion") return `Champion${draw}`;
  if (t.state === "out") {
    const score = marginWords(t.result);
    if (round === "Final") return `Runner-up${draw} · lost the final to ${t.opponent}${score}`;
    return `Out in the ${round.toLowerCase()}${draw} · lost to ${t.opponent}${score}`;
  }
  if (t.opponent) return `${round}${draw} v ${t.opponent}`;
  if (t.waitingOn) return `${round}${draw} v ${t.waitingOn}`;
  return `${round}${draw} · opponent to be decided`;
}
