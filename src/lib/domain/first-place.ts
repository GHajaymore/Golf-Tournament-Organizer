import type { TieWith } from "./figure-working";
import { placesAfterPlayoff } from "./flight-places";
import { joinedNames, sideTitle } from "./side-name";
import type { CountbackDecision } from "./stroke-countback";

/**
 * WHO WON, WHERE A PLAY-OFF DECIDED IT (ruling 1, 14 Dec 2026). The one rule, for a tournament and for each flight.
 *
 * Players level for first are parted the way the terms of the competition say (Committee Procedures, Section 5A(6)), and
 * a play-off is the first way the Rules name. The app had only the countback: a club that played off wrote the winner on
 * the honours board, and the leaderboard, the flights, the prize list and the season went on naming the other player.
 *
 * So the committee says it ONCE, where the results are made final, and it is kept as ONE fact (`Event.firstPlacePlayoffs`).
 * `settleFirstPlaces` is the only reader of it, asked once, where the overall's table is made (`overallTable` in
 * services/tournament.ts); every screen reads that table. `first-place-has-one-reader.test.ts` refuses a second.
 *
 * A TOURNAMENT PLAYED BY SIDES (14 Dec 2026) is the same rule over the sides (`settleSides`): two pairs level for first play
 * off as two players do. A side is named in the fact by its players (`sideIdOf`), never by its row, so a side with another
 * partner is not the one that played off. It is asked where the sides' places are made: one round's, and their total's.
 *
 * WHAT IT MOVES, and nothing else:
 *   - the winner is first; the others who were level keep the order the countback gave them, from second, and share a
 *     place where the countback shared it. Nobody below them moves.
 *   - a flight's play-off settles that flight. The overall places, and the season's points with them, stay.
 *   - an overall play-off settles a flight too, where its winner was level for first in that flight: they have played off.
 *
 * WHEN IT DROPS OUT, by itself: the players level for first are no longer the ones it was played between (a card
 * corrected, a player disqualified), or the rounds they were level over have changed. Read as if it had not been said,
 * and the committee is asked again (`stale`).
 */
export interface PlayoffFact {
  /** "" for the tournament's own first place, or the flight's id. */
  groupId: string;
  winnerId: string;
  /** Everybody who was level for this first place when it was said, the winner among them. */
  levelIds: string[];
  /** The rounds they were level over. */
  roundIds: string[];
  /** Where it ended, as the committee wrote it: "2nd extra hole". "" where it was not said. */
  endedAt: string;
}

/** Long enough for "the 3rd extra hole, played as the 18th", short enough for a board line. */
export const ENDED_AT_MAX = 60;

/** "at the 2nd extra hole." and "2nd extra hole" are one answer. */
export function cleanEndedAt(text: unknown): string {
  if (typeof text !== "string") return "";
  const t = text.replace(/\s+/g, " ").trim().replace(/[.\s]+$/, "");
  return t.replace(/^at\s+/i, "").replace(/^the\s+/i, "").slice(0, ENDED_AT_MAX).trim();
}

const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : []);

/** The stored list. Anything that cannot be read is nothing said. */
export function readPlayoffs(stored: string | null | undefined): PlayoffFact[] {
  if (!stored) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((entry): PlayoffFact[] => {
    const e = (entry ?? {}) as Record<string, unknown>;
    const levelIds = ids(e.level);
    if (typeof e.winner !== "string" || !levelIds.includes(e.winner) || levelIds.length < 2) return [];
    return [{ groupId: typeof e.group === "string" ? e.group : "", winnerId: e.winner, levelIds, roundIds: ids(e.rounds), endedAt: cleanEndedAt(e.ended) }];
  });
}

export function storePlayoffs(facts: readonly PlayoffFact[]): string {
  if (facts.length === 0) return "";
  return JSON.stringify(facts.map((f) => ({ group: f.groupId, winner: f.winnerId, level: f.levelIds, rounds: f.roundIds, ended: f.endedAt })));
}

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && new Set([...a, ...b]).size === new Set(a).size;

/** How a flight's play-off went for this row, and against whom. Only on a row that was level for that flight's first place. */
export interface FlightPlayoff {
  result: "won" | "lost";
  /** The winner's: everybody he beat. A beaten player's: the winner. */
  with: string[];
}

export interface LevelPlayer {
  id: string;
  name: string;
}

/** A first place somebody was level for: what the committee is asked about, and what it said. */
export interface FirstPlace {
  /** "" for the tournament's own. */
  groupId: string;
  /** "Flight C"; "" for the tournament's own. */
  label: string;
  /** Everybody level for it on the score, in the countback's order. Two or more. */
  level: LevelPlayer[];
  /** Who the countback put first among them: one where it parted them, several where it could not. */
  leaders: LevelPlayer[];
  /** What each of them returned: "140 gross", "36 points". */
  score: string;
  /** The rounds they are level over. */
  roundIds: string[];
  /** The play-off, where one is recorded and still about these players. */
  playoff: { winner: LevelPlayer; endedAt: string } | null;
  /** A play-off was recorded between other players than are level now, or over other rounds. */
  stale: boolean;
  /** The two halved the match that was played for it (`settleHalvedFinal`), so no countback can part them: they share it. */
  ofAFinal?: true;
}

/** No countback parted these two: a play-off did. */
const NOT_COUNTED_BACK: CountbackDecision = { order: 0, decidedBy: null, levelOn: [], incomplete: false };
const inThePlayoff = (name: string, playoff: "won" | "lost"): TieWith => ({ name, decision: NOT_COUNTED_BACK, playoff });

export interface FirstPlaceRow {
  /** 1-based; what the countback gave. */
  rank: number;
  tiedWith?: TieWith[];
  flightPlayoff?: FlightPlayoff;
}

/**
 * THE TABLE WITH ITS PLAY-OFFS READ INTO IT, and the first places they are about.
 *
 * `rows` in the table's own order, with the countback's places. `holds`: whether a row has a place to play off for.
 * `level`: whether two rows are level on the score the competition is decided on. Every argument is required, so nothing
 * is assumed for a caller that did not say.
 */
export function settleFirstPlaces<R extends FirstPlaceRow>(input: {
  rows: readonly R[];
  who: (row: R) => LevelPlayer & { groupId: string | null | undefined };
  holds: (row: R) => boolean;
  level: (a: R, b: R) => boolean;
  score: (row: R) => string;
  /** The tournament's flights, in their order; empty where the field is one. */
  flights: ReadonlyArray<{ id: string; label: string }>;
  roundIds: readonly string[];
  facts: readonly PlayoffFact[];
}): { rows: R[]; places: FirstPlace[] } {
  const { who, holds, level, score, roundIds, facts } = input;
  const person = (r: R): LevelPlayer => ({ id: who(r).id, name: who(r).name });

  /** The rows level for first in a list already in order, and the fact about them. Null where nobody is level. */
  const placeOf = (rows: readonly R[], groupId: string, label: string): { at: R[]; place: FirstPlace } | null => {
    const held = rows.filter(holds);
    const apart = held.findIndex((r) => !level(held[0], r));
    const at = apart === -1 ? held : held.slice(0, apart);
    if (at.length < 2) return null;
    const people = at.map(person);
    const fact = facts.find((f) => f.groupId === groupId);
    const still = !!fact && sameSet(fact.levelIds, people.map((p) => p.id)) && sameSet(fact.roundIds, roundIds);
    const winner = still ? people.find((p) => p.id === fact!.winnerId) : undefined;
    return {
      at,
      place: {
        groupId,
        label,
        level: people,
        leaders: at.filter((r) => r.rank === at[0].rank).map(person),
        score: score(at[0]),
        roundIds: [...roundIds],
        playoff: winner ? { winner, endedAt: fact!.endedAt } : null,
        stale: !!fact && !winner,
      },
    };
  };

  let rows: R[] = [...input.rows];
  const places: FirstPlace[] = [];
  const first = placeOf(rows, "", "");
  if (first) {
    places.push(first.place);
    const won = first.place.playoff?.winner;
    if (won) {
      const settled = new Set<R>(first.at);
      const order = placesAfterPlayoff(first.at, (r) => who(r).id === won.id).map((r): R => ({ ...r, tiedWith: tiesAfter(r, who(r), won, first.place.level) }));
      rows = [...order, ...rows.filter((r) => !settled.has(r))];
    }
  }

  for (const flight of input.flights) {
    const own = placeOf(rows.filter((r) => who(r).groupId === flight.id), flight.id, flight.label);
    if (!own) continue;
    const same = first && sameSet(first.place.level.map((p) => p.id), own.place.level.map((p) => p.id));
    const overall = first?.place.playoff?.winner;
    // The tournament's own play-off was this flight's too: one thing is asked, and one thing decides both.
    if (same || (overall && own.place.level.some((p) => p.id === overall.id))) continue;
    places.push(own.place);
    const won = own.place.playoff?.winner;
    if (!won) continue;
    const at = new Set<R>(own.at);
    const beaten = own.place.level.filter((p) => p.id !== won.id).map((p) => p.name);
    rows = rows.map((r): R => {
      if (!at.has(r)) return r;
      const flightPlayoff: FlightPlayoff = who(r).id === won.id ? { result: "won", with: beaten } : { result: "lost", with: [won.name] };
      return { ...r, flightPlayoff };
    });
  }
  return { rows, places };
}

/**
 * A FINAL THAT WAS HALVED (14 Dec 2026), for the tournament (`groupId` "") or for one flight. The two are level for the place
 * it was played for, whatever the rounds before it said, and the committee says which of them won the play-off or leaves the
 * place shared (Committee Procedures, Section 5A(6)). The same fact, the same question and the same one writer as two players
 * level on a medal: its round is the final's own, so one recorded over the rounds before it is never read here, nor the other
 * way about, and it drops out by itself where the final is won after all or drawn between two others.
 */
export function settleHalvedFinal(input: {
  groupId: string;
  label: string;
  two: readonly [LevelPlayer, LevelPlayer];
  score: string;
  stageId: string;
  stored: string | null | undefined;
}): FirstPlace {
  const { groupId, label, two, score, stageId, stored } = input;
  const roundIds = [stageId];
  const { places } = settleFirstPlaces<FirstPlaceRow & { player: LevelPlayer }>({
    rows: two.map((player) => ({ rank: 1, player })),
    who: ({ player }) => ({ ...player, groupId: null }),
    holds: () => true,
    level: () => true,
    score: () => score,
    flights: [],
    roundIds,
    facts: readPlayoffs(stored).flatMap((f) => (f.groupId === groupId && sameSet(f.roundIds, roundIds) ? [{ ...f, groupId: "" }] : [])),
  });
  return { ...places[0], groupId, label, ofAFinal: true };
}

/**
 * What decided each tie on a row of a settled first place: the play-off against its winner, and, between the rest, the
 * countback where the two stood next to each other before it.
 */
function tiesAfter(row: FirstPlaceRow, me: LevelPlayer, won: LevelPlayer, level: readonly LevelPlayer[]): TieWith[] {
  if (me.id === won.id) return level.filter((p) => p.id !== won.id).map((p) => inThePlayoff(p.name, "won"));
  return [inThePlayoff(won.name, "lost"), ...(row.tiedWith ?? []).filter((t) => t.name !== won.name)];
}

/**
 * A row as its own flight's table reads it: where a play-off decided the flight, that is what parted them there. Where the
 * flight had a final of its own (`flightPlace`) its places are the final's, and no countback is said of them.
 */
export function readInFlight<R extends { flightPlayoff?: FlightPlayoff; tiedWith?: TieWith[]; flightPlace?: number }>(row: R): R {
  const { flightPlayoff } = row;
  if (row.flightPlace !== undefined) return { ...row, tiedWith: undefined };
  if (!flightPlayoff) return row;
  return { ...row, tiedWith: flightPlayoff.with.map((name) => inThePlayoff(name, flightPlayoff.result)) };
}

/* ── Sides ────────────────────────────────────────────────────────────── */

/** Who a side is, in the fact and in an answer: its players, in one order. */
export const sideIdOf = (memberIds: readonly string[]): string => [...memberIds].sort().join("|");
/** The players behind an id a fact or an answer names: a side's, or the one player. */
export const playersIn = (id: string): string[] => id.split("|");

/**
 * THE SIDES' PLACES WITH THEIR PLAY-OFF READ INTO THEM, and the first place it is about, where any were level for it. The
 * winners are first, the sides they beat keep their order behind them, and nobody below moves: `settleFirstPlaces`, asked
 * of sides. A side that holds no place (no card, no score for the round, no total) has nothing to play off for.
 */
export function settleSides<R extends { name: string; members: string[]; place: number | null }>(input: {
  rows: readonly R[];
  idOf: (row: R) => string;
  level: (a: R, b: R) => boolean;
  score: (row: R) => string;
  roundIds: readonly string[];
  facts: readonly PlayoffFact[];
}): { rows: R[]; firstPlace: FirstPlace | null } {
  const { rows, places } = settleFirstPlaces<FirstPlaceRow & { row: R }>({
    rows: input.rows.map((row) => ({ row, rank: row.place ?? 0 })),
    who: ({ row }) => ({ id: input.idOf(row), name: sideTitle(row.name, row.members), groupId: null }),
    holds: ({ row }) => row.place !== null,
    level: (a, b) => input.level(a.row, b.row),
    score: ({ row }) => input.score(row),
    flights: [],
    roundIds: input.roundIds,
    facts: input.facts,
  });
  return { rows: rows.map(({ row, rank }) => (row.place === null || row.place === rank ? row : { ...row, place: rank })), firstPlace: places[0] ?? null };
}

/* ── The words ────────────────────────────────────────────────────────── */

/** "Kit Rowan and Sam Oake", "Ann, Bea and Cat"; sides as `sideTitles` joins them. */
export const namesOf = (people: ReadonlyArray<{ name: string }>): string => joinedNames(people.map((p) => p.name));

const of = (p: Pick<FirstPlace, "label">) => `${p.label || "First place"}: `;

/** The line in the Make results final box. */
export function firstPlaceLine(p: FirstPlace): string {
  if (p.playoff) return `${of(p)}${p.playoff.winner.name}, who won the play-off.`;
  if (p.leaders.length === 1) return `${of(p)}${p.leaders[0].name}, on countback.`;
  if (p.ofAFinal) return `${p.label ? of(p) : ""}${namesOf(p.level)} halved the final, so they share first place.`;
  return `${p.label ? of(p) : ""}${namesOf(p.leaders)} share first place.`;
}

/** Said over the question, where what was said is about players who are no longer the ones level. */
export const SAY_AGAIN = "The scores changed. Say again who won the play-off.";

/** Under the board, one sentence for each first place a play-off decided; "" where none did. */
export function playoffNote(places: readonly FirstPlace[]): string {
  return places
    .filter((p) => p.playoff)
    .map((p) => `${p.label ? of(p) : ""}${p.playoff!.winner.name} won the play-off for first.`)
    .join(" ");
}

function whereItEnded(endedAt: string): string {
  const where = cleanEndedAt(endedAt);
  if (!where) return "";
  return /^(after|on|in|over)\s/i.test(where) ? ` ${where}` : ` at the ${where}`;
}
/** On the prize list: "won the play-off at the 2nd extra hole", "won the play-off after 3 holes". */
export const wonThePlayoff = (endedAt: string): string => `won the play-off${whereItEnded(endedAt)}`;
/** How a final that was halved was won: "won the final in a play-off at the 2nd extra hole". */
export const inAPlayoff = (endedAt: string): string => `in a play-off${whereItEnded(endedAt)}`;
export const LOST_THE_PLAYOFF = "lost the play-off";

/** The honours board's note for a line a play-off decided. */
export const playoffHonoursNote = (endedAt: string): string => {
  const said = wonThePlayoff(endedAt);
  return `${said[0].toUpperCase()}${said.slice(1)}`;
};

/** The record's line: who won it, and what the countback had said. */
export function playoffRecordedDetail(p: Pick<FirstPlace, "label" | "leaders">, winner: string): string {
  const was = p.leaders.length === 1 ? `${p.leaders[0].name} led on countback` : `${namesOf(p.leaders)} shared first place`;
  return `${of(p)}${winner} won the play-off (${was}).`;
}
export const playoffTakenBackDetail = (p: Pick<FirstPlace, "label" | "ofAFinal">, winner: string): string =>
  `${of(p)}${p.ofAFinal ? "shared again" : "back on countback"} (it said ${winner} won the play-off).`;

/**
 * WHAT THE COMMITTEE SAID, CHECKED AGAINST WHO IS LEVEL NOW. One answer for each first place named, a winner's id or ""
 * for the countback; the stored list that results, and what changed for each, or the reason it cannot be kept.
 */
export interface PlayoffAnswer {
  groupId: string;
  /** "" puts it back on countback. */
  winnerId: string;
  endedAt: string;
}
export interface PlayoffChange {
  place: FirstPlace;
  /** Who it now says won; null on countback. */
  winner: LevelPlayer | null;
  /** The line it wrote before, the winner's name; "" where none stood. */
  was: string;
  /** Whether first place has a different answer than it had. "2nd extra hole" added afterwards moves nobody. */
  moved: boolean;
}
export function answerPlayoffs(
  places: readonly FirstPlace[],
  stored: readonly PlayoffFact[],
  answers: readonly PlayoffAnswer[],
): { ok: true; facts: PlayoffFact[]; changes: PlayoffChange[] } | { ok: false; error: string } {
  let facts = [...stored];
  const changes: PlayoffChange[] = [];
  const overall = answers.find((a) => a.groupId === "")?.winnerId;
  const overallRoundIds = places.find((p) => p.groupId === "")?.roundIds ?? [];
  for (const a of answers) {
    const place = places.find((p) => p.groupId === a.groupId);
    if (!place) return { ok: false, error: "Nobody is level for that first place any more. Reload to see the results as they are." };
    const winner = a.winnerId ? place.level.find((p) => p.id === a.winnerId) : null;
    if (winner === undefined) return { ok: false, error: `Choose who won the play-off: ${namesOf(place.level)}.` };
    // The tournament's play-off settles a flight its winner was level in (`settleFirstPlaces`): another name for that flight,
    // said in the same Save, would be kept and never read. Over the same rounds: a final for the tournament settles no flight.
    const both = overall && winner && winner.id !== overall && sameSet(overallRoundIds, place.roundIds) ? place.level.find((p) => p.id === overall) : undefined;
    if (both) return { ok: false, error: `${both.name} won the play-off for the tournament, so is first in ${place.label} too. Choose the same winner for both.` };
    facts = facts.filter((f) => f.groupId !== place.groupId);
    if (winner) {
      facts.push({ groupId: place.groupId, winnerId: winner.id, levelIds: place.level.map((p) => p.id), roundIds: place.roundIds, endedAt: cleanEndedAt(a.endedAt) });
    }
    const leading = (w: LevelPlayer | null | undefined) => (w ? w.id : place.leaders.map((p) => p.id).join(" "));
    changes.push({
      place,
      winner,
      was: place.playoff?.winner.name ?? "",
      moved: leading(winner) !== leading(place.playoff?.winner),
    });
  }
  return { ok: true, facts, changes };
}
