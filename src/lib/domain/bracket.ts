// Bracket seeding and advancement. Two single-elimination brackets (Winners,
// Consolation) seeded from qualifiers; winners are chosen manually (README).

import type { BracketKind, Player } from "./types";
import type { RankedPlayer } from "./standings";
import { isLaunched } from "./lifecycle-state";
import { completedBefore, KNOCKOUT_PLACES_FROM_THE_DRAW_FROM } from "./rule-dates";
import { isKnockoutRound, isPlayingRound, isStraightKnockout } from "../stage-types";

/** Standard 8-seed pairing order from the handoff: seed 1 plays 8, etc. */
export const SEED_ORDER_8 = [1, 8, 4, 5, 3, 6, 2, 7];

export interface BracketSlot {
  playerId: string | null;
  /** Seed within this bracket (1-based) when known from round 1. */
  seed: number | null;
  name: string;
  /**
   * A place nobody can ever stand in: the empty half of a first-round tie in a
   * field that does not fill its sheet. Set by `buildBracket` and nowhere
   * else, so the drawing leaves a bye out (the panel, 2026-10-23: "a bye is a
   * word beside a name, never a box") without reading the word "Bye".
   */
  bye?: true;
  /**
   * A place in a plate that somebody WILL stand in: the loser of a first-round
   * tie of the main draw not played yet. The name says whose ("Loser of A v B").
   * Not a bye, and not an undrawn bracket's empty slot.
   */
  waiting?: true;
}

/**
 * A SEAT IN A DRAW WHOSE PLAYER IS NOT KNOWN YET (12 Dec 2026). Only a plate has
 * them: its field is the losers of the main draw's first round, and each of its
 * places belongs to one of those ties from the moment the main draw is made.
 */
export interface WaitingSeat {
  /** "Loser of A v B". */
  waitingOn: string;
}
export type DrawSeat = Player | WaitingSeat;

function isWaiting(seat: DrawSeat): seat is WaitingSeat {
  return "waitingOn" in seat;
}

export interface BracketMatch {
  /** Stable key: `${bracket}-${roundIndex}-${matchIndex}`. */
  key: string;
  roundIndex: number;
  matchIndex: number;
  a: BracketSlot;
  b: BracketSlot;
  winnerId: string | null;
}

export interface BracketRound {
  label: string;
  roundIndex: number;
  matches: BracketMatch[];
}

export interface BracketView {
  kind: BracketKind;
  rounds: BracketRound[];
  champion: BracketSlot | null;
  /**
   * The Final has a winner and he was disqualified: `champion` is null, and who
   * has the title is the Committee's to say (`vacateTitle`). Absent otherwise.
   */
  titleVacant?: true;
  /**
   * One player so far, in a draw that takes more (`drawTakesMorePlayers`), or whose last place two are level for: somebody may still be
   * drawn with them, so this is not a flight of one (`lonePlayerIn`; 24 Dec 2026). Set by `loadEventState`, for the draws cut from whoever
   * holds a qualifying place at the moment. A division into flights is written down, so its flights never carry it.
   */
  waitsForPlayers?: true;
  /**
   * The first round is a preliminary round (`hasPreliminaryRound`): its byes are
   * not marked, and its winners are "through the preliminary round". Set by
   * `buildBracket`; absent on a hand-built view, which reads as no.
   */
  preliminary?: boolean;
}

/**
 * HOW MUCH OF A KNOCKOUT HAS BEEN PLAYED, counted in its own unit.
 *
 * A bracket stage stores no `Match` rows at all — a knockout's results are
 * `BracketWinner` rows keyed by slot — so every counter that measures a round
 * in fixtures answers ZERO for one, however far through it is. The dashboard
 * printed "Matches complete 0/0" and "0% of round robin" over a knockout with
 * five results recorded and its final drawn, two inches above a card correctly
 * describing the same bracket. Read off the seeded club on 2026-09-20.
 *
 * DECIDED, not started: a bracket match has no holes here, so the only thing
 * knowable about it is whether somebody has been advanced. That is also the
 * honest word — a knockout tie is either over or not.
 *
 * THE WHOLE DRAW, BYES EXCEPTED (Ajay, 2026-09-28, left to my
 * recommendation). This used to count only ties whose two seats were filled,
 * so a knockout of eight with its semi-finals half done read "5 of 6 ties
 * decided" — and a golfer reads that as one tie left, when the second semi
 * AND the final are. A draw of n players is n − 1 ties, and a knockout is not
 * over until its final is played, so the fraction staying below 1 until then
 * is the truth, not a defect.
 *
 * A FIRST-ROUND BYE is not a tie: one seat is filled and the other never will
 * be, so nobody plays it. Every later-round tie is counted, filled or not —
 * its seats are waiting on results, not empty for good.
 */
export function knockoutProgress(...views: BracketView[]): { decided: number; total: number } {
  let decided = 0;
  let total = 0;
  for (const view of views) {
    // A draw nobody is in yet — qualifying still being played — has no ties,
    // not a set of later rounds waiting on an empty first one.
    const drawn = (view.rounds[0]?.matches ?? []).some((m) => taken(m.a) || taken(m.b));
    if (!drawn) continue;
    for (const [r, round] of view.rounds.entries()) {
      for (const m of round.matches) {
        // Round one: only a tie with two places somebody stands in or will (a
        // bye, or an empty slot of an undrawn bracket, is never played). A plate
        // tie still waiting on a loser IS one to play. Later rounds: every tie.
        if (r === 0 && !(taken(m.a) && taken(m.b))) continue;
        total += 1;
        if (m.winnerId) decided += 1;
      }
    }
  }
  return { decided, total };
}

/** A place somebody stands in, or will: a player, or a plate's waiting seat. */
function taken(slot: BracketSlot): boolean {
  return !!slot.playerId || !!slot.waiting;
}

/** Whether a draw's Final has a winner, whoever holds the title after it. */
export function finalDecided(view: BracketView): boolean {
  return !!view.rounds[view.rounds.length - 1]?.matches[0]?.winnerId;
}

/**
 * Select qualifiers: top `qualifyPerGroup` from each group's ranking, then
 * ordered by their overall rank across the whole field.
 */
export function pickQualifiers(
  groupsRanked: RankedPlayer[][],
  qualifyPerGroup: number,
  overallRanked: RankedPlayer[],
): Player[] {
  const ids = new Set<string>();
  for (const g of groupsRanked) {
    for (const rp of g.slice(0, qualifyPerGroup)) ids.add(rp.player.id);
  }
  return overallRanked.filter((rp) => ids.has(rp.player.id)).map((rp) => rp.player);
}

/**
 * How an organizer wants the knockout arranged.
 *
 *   single — one bracket, every qualifier in it. A championship: you lose, you
 *            are out. The plainest shape and the one most events want.
 *
 *   split  — top half and bottom half of the qualifiers play separate
 *            brackets. Two flights decided before a ball is struck, so a
 *            player never meets someone far above them. Not a consolation:
 *            nobody drops into the second bracket, they are drawn into it.
 *
 *   plate  — one bracket, and whoever loses in the first round goes into a
 *            second. This is what a club usually means by a consolation or
 *            plate, and it differs from `split` in the way that matters: it is
 *            decided by results rather than by seeding, so everyone starts
 *            with a shot at the main prize.
 */
export type BracketMode = "single" | "split" | "plate" | "flights";

export const BRACKET_MODES: Array<{ key: BracketMode; label: string; blurb: string }> = [
  { key: "single", label: "One bracket", blurb: "Every qualifier in a single knockout. Lose and you're out." },
  { key: "split", label: "Two flights", blurb: "Top half and bottom half play separate brackets, drawn by qualifying rank." },
  // In the words a club uses for it (2026-10-16): Ajay described this shape — the first match's
  // winner on in the winners' bracket, its loser into a consolation — without finding it, because
  // it was named only as an arrangement on another screen. NOT "the qualifying match" (the golf
  // professional and tournament director on the review panel): the first round is the first round
  // of the main draw, and on the same screen a stroke round can be the qualifier.
  { key: "plate", label: "Main + plate", blurb: "Lose in the first round and you go into the plate, a knockout of its own. Everyone starts with a shot at the main prize." },
  // Not "before a ball is struck" (the Golf Professional, G3, 22 Dec 2026): after a qualifying round the field is divided once it
  // is in, and each flight is seeded by it. Before the knockout only from entry is that true, so the line says neither.
  { key: "flights", label: "Several flights", blurb: "A big field divided into brackets — by handicap, by your flights, by qualifying score, or at random. Each flight is its own knockout." },
];

export function isBracketMode(v: string): v is BracketMode {
  return v === "single" || v === "split" || v === "plate" || v === "flights";
}

export interface BracketDraw {
  main: Player[];
  /** Empty in single mode, and in plate mode until the first round is played (`plateField` draws its places). */
  second: Player[];
  /**
   * WHAT A CLUB CALLS THESE, WHICH IS NOT THE SAME IN EVERY MODE.
   *
   * The second draw was called a "Consolation" whatever the mode, and in
   * `split` that is the one thing it is not — the note above says so in its
   * own words: "Not a consolation: nobody drops into the second bracket, they
   * are drawn into it." A field divided by qualifying rank plays in FLIGHTS,
   * which is what the mode's own label ("Two flights") has always said, and
   * what a club would write on the sheet.
   *
   * A PLATE is the competition for the players knocked out in the first round.
   * That is standard at any club that runs one, and it is what `plate` mode
   * builds, so it keeps the name.
   *
   * These are DISPLAY names only. `BracketKind` stays `winners | consolation`
   * because it spells the stored slot keys — `consolation-0-1` — and renaming
   * those would orphan every `BracketWinner` row already recorded.
   */
  mainLabel: string;
  /** What to call the second bracket, or "" when there isn't one. */
  secondLabel: string;
}

/**
 * Work out who plays in which bracket.
 *
 * `firstRoundLosers` only matters in plate mode, where the second bracket is
 * filled by results rather than by seeding; its draw is `plateField`'s, place by
 * place. Passing none means the first round hasn't been decided yet.
 */
export function drawBrackets(
  qualifiers: Player[],
  mode: BracketMode = "split",
  firstRoundLosers: Player[] = [],
): BracketDraw {
  // `flights` is not drawn here at all: who is in which flight is the organizer's
  // stored plan (`bracket-flights.ts`), not a slice of the qualifying order. A
  // caller that asks anyway — before a plan exists there is one field and no
  // division of it — is told the same as for one bracket.
  if (mode === "single" || mode === "flights") {
    // One draw and nothing to distinguish it from, so the label is only ever
    // read where a screen insists on a heading.
    return { main: qualifiers, second: [], mainLabel: "Main draw", secondLabel: "" };
  }
  if (mode === "plate") {
    return {
      main: qualifiers,
      second: firstRoundLosers,
      mainLabel: "Main draw",
      secondLabel: "Plate",
    };
  }
  const half = Math.ceil(qualifiers.length / 2);
  return {
    main: qualifiers.slice(0, half),
    second: qualifiers.slice(half),
    // Flights, because that is what a draw divided by qualifying rank is —
    // and what this mode is called in the picker above it.
    mainLabel: "Flight A",
    secondLabel: "Flight B",
  };
}

/** Split qualifiers (already in overall-rank order): top half -> Winners, bottom -> Consolation.
 *  Retained as the `split` case of drawBrackets, which is what callers should use. */
export function splitBrackets(qualifiers: Player[]): {
  winners: Player[];
  consolation: Player[];
} {
  const { main, second } = drawBrackets(qualifiers, "split");
  return { winners: main, consolation: second };
}

/**
 * THE PLATE'S FIELD: one place for each tie of the main draw's first round, in
 * the order the draw lists them (12 Dec 2026).
 *
 * THE PLACE BELONGS TO THE TIE, NOT TO WHOEVER LOSES FIRST. The plate used to be
 * seeded from the losers known SO FAR, so its draw was made again at every
 * first-round result: with two of four ties in, their losers read as a plate of
 * two, whose only tie was "the Final"; with the third in, one of them was drawn
 * against somebody else. A tie two players had gone out to play was not a tie by
 * the time they came in. Now the loser of the first tie has the plate's first
 * place whenever he loses it, a place not decided yet says whose it is ("Loser
 * of A v B"), and recording a result fills a place and moves nobody. With the
 * whole first round in, it is the draw it always was.
 *
 * Reads the recorded winners rather than inferring anything. Nobody loses to a
 * bye, so a bye sends nobody. [] while there is no main draw.
 */
export function plateField(main: BracketView, byId: ReadonlyMap<string, Player>): DrawSeat[] {
  const out: DrawSeat[] = [];
  for (const m of main.rounds[0]?.matches ?? []) {
    if (!m.a.playerId || !m.b.playerId) continue;
    const loserId = m.winnerId ? (m.winnerId === m.a.playerId ? m.b.playerId : m.a.playerId) : null;
    out.push((loserId && byId.get(loserId)) || { waitingOn: `Loser of ${m.a.name} v ${m.b.name}` });
  }
  return out;
}

/**
 * The standard seeding order for a bracket of `size`, built by reflection.
 *
 * Each round of doubling pairs every existing seed with its complement, which
 * is what produces the property a seeded draw exists for: the top two seeds
 * can only meet in the final, the top four only in the semis, and so on.
 *
 * Replaces a hardcoded eight-entry table. That table meant a knockout could
 * only ever hold eight players — a 16- or 32-player championship, or a
 * four-side final, was simply not expressible.
 */
export function seedOrder(size: number): number[] {
  // Eight keeps the exact table this app has always used. Reflection produces
  // the same *pairs* but lists the bottom half in a different order, and
  // changing that would redraw any eight-player bracket already under way —
  // the same players, rearranged, which is indistinguishable from a mistake to
  // whoever is playing in it. Every other size is generated.
  if (size === 8) return [...SEED_ORDER_8];
  let order = [1, 2];
  while (order.length < size) {
    const n = order.length * 2;
    const next: number[] = [];
    for (const s of order) next.push(s, n + 1 - s);
    order = next;
  }
  return order.slice(0, size);
}

/**
 * How a knockout finished, read off the bracket.
 *
 * A knockout has no points table, so `computeStandings` gives every player the
 * same zero and sorts them by the only thing left — seed, which is handicap
 * order. Both readers of "how did this tournament finish" took that at face
 * value: the honours board proposed the LOWEST-HANDICAP ENTRANT as champion of
 * a competition they may have lost in the first round, and the season table
 * scored the field in handicap order. The player who won the final was placed
 * wherever their handicap put them.
 *
 * A knockout says exactly where everybody finished, in the one place nobody was
 * reading: the draw. Losing in round r of an R-round bracket is a placing, and
 * everyone beaten in the same round shares it — the two beaten semi-finalists
 * are both third, which is why clubs play off for it (see `third-place.ts`).
 * So the loser of the final is 2nd, the beaten semi-finalists 3rd, the beaten
 * quarter-finalists 5th: 2^(rounds after theirs) + 1.
 *
 * Returns an empty list when the bracket has no champion. An unfinished
 * knockout has no finishing order, and inventing one is how this went wrong in
 * the first place — the caller falls back rather than being handed a guess.
 *
 * One draw, per call. In PLATE mode the consolation draw's field is players
 * already placed in this list, so it is not read. In SPLIT mode — the default —
 * the consolation is a second flight of a DISJOINT field, and reading only this
 * draw dropped that whole flight from finishing order; `bracketFinishOrderCombined`
 * below stitches the two together (Flight B below Flight A) so nobody is lost.
 */
export function bracketFinishOrder(
  view: BracketView,
  /**
   * Who won the play-off for third, when a club ran one.
   *
   * Everything else here is derived from the draw, which is right — a knockout
   * records its own result — but the play-off for third is the one fixture the
   * draw cannot describe. It is fed by LOSERS, so it is stored outside the
   * bracket as a `round: 0` match, and nothing read it back.
   *
   * The app offers the fixture in two places, tells the organizer to play it,
   * creates the match, takes the score and audits it — and then placed both
   * beaten semi-finalists third anyway. In the season table that pays each of
   * them the average of third and fourth, so the two players who settled it on
   * the course score identically. It is worse on the honours board, which is a
   * permanent record of a placing the club actually decided.
   *
   * Omitted or null means no play-off was played, which stays the default:
   * plenty of clubs send everyone to the bar instead, and two beaten
   * semi-finalists genuinely share third.
   */
  thirdPlaceWinnerId?: string | null,
): Array<{ playerId: string; name: string; rank: number }> {
  // The Final's winner, not `champion`: a vacated title still leaves the order of everybody he beat.
  const final = view.rounds[view.rounds.length - 1]?.matches[0];
  const won = final?.winnerId ? (final.a.playerId === final.winnerId ? final.a : final.b) : null;
  if (!won?.playerId) return [];

  const totalRounds = view.rounds.length;
  const placed: Array<{ playerId: string; name: string; rank: number }> = [
    { playerId: won.playerId, name: won.name, rank: 1 },
  ];
  const seen = new Set([won.playerId]);

  for (const round of view.rounds) {
    // Everyone knocked out in this round shares one placing.
    const rank = 2 ** (totalRounds - 1 - round.roundIndex) + 1;
    for (const match of round.matches) {
      if (!match.winnerId) continue;
      for (const slot of [match.a, match.b]) {
        if (!slot.playerId || slot.playerId === match.winnerId) continue;
        /**
         * Placed once, at the first stage they went out.
         *
         * Unreachable in a draw where everybody appears once — a player only
         * ever advances by winning, so they can lose at most one match. It is
         * reachable through a seeded field that lists the same player twice,
         * which `parseBracketDraw` permits on purpose: it will not silently
         * tidy a stored draw, because deduplicating one would move every
         * player after it into a different slot. So a duplicate reaches here,
         * and the earlier — deeper — finish is the one that counts.
         */
        if (seen.has(slot.playerId)) continue;
        seen.add(slot.playerId);
        placed.push({ playerId: slot.playerId, name: slot.name, rank });
      }
    }
  }

  /**
   * The play-off splits the shared third into a third and a fourth.
   *
   * Applied here rather than inside the loop because it is a fact about a
   * fixture OUTSIDE the draw, and the loop's job is to read the draw. Only the
   * two players who genuinely share third can be moved: a winner id that names
   * anybody else is a play-off that no longer matches the semi-finals — a
   * corrected semi-final result will do that — and the honest answer is then
   * the draw's own, not a placing derived from a fixture that has been
   * overtaken.
   */
  if (thirdPlaceWinnerId) {
    const third = placed.filter((p) => p.rank === 3);
    if (third.length === 2 && third.some((p) => p.playerId === thirdPlaceWinnerId)) {
      for (const p of third) p.rank = p.playerId === thirdPlaceWinnerId ? 3 : 4;
    }
  }

  return placed.sort((a, b) => a.rank - b.rank);
}

/**
 * Finishing order across BOTH draws, for a two-flight (split) knockout.
 *
 * `bracketFinishOrder` reads one draw. In SPLIT mode — the default — the field
 * is divided by qualifying rank into two genuine flights: Flight A is the
 * winners draw, Flight B is drawn straight into the "consolation" draw and
 * never appears in the winners list (it is not a plate — see the drawing note
 * above). Reading only the winners draw therefore dropped the entire bottom
 * flight from finishing order: half the field scored zero season points and the
 * season screen reported them as "entries dropped — no roster link".
 *
 * The rule is MODE-AGNOSTIC, so no caller has to know which mode it is. Take the
 * winners order, then append the consolation finishers whose player is NOT
 * already placed:
 *
 *   - SPLIT — Flight B is a disjoint field, so all of them are appended, ranked
 *     below Flight A.
 *   - PLATE — the second draw is fed by the winners' own first-round losers,
 *     who are already placed here, so every one is filtered out and the result
 *     is exactly the winners-only order, unchanged.
 *
 * Flight B ranks below Flight A: its own places (1, 2, 3, …) are offset by the
 * number of players Flight A placed, so Flight A fills the top k positions and
 * Flight B starts at k+1. An unfinished Flight B has no champion, so
 * `bracketFinishOrder` returns [] for it and its players stay unplaced until it
 * is decided — which is correct, their competition is not over.
 */
export function bracketFinishOrderCombined(
  winners: BracketView,
  consolation: BracketView,
  thirdPlaceWinnerId?: string | null,
): Array<{ playerId: string; name: string; rank: number }> {
  return bracketFinishOrderAll([winners, consolation], thirdPlaceWinnerId);
}

/**
 * The same rule for ANY number of draws, top flight first (2026-10-12).
 *
 * A knockout in several flights places the Championship flight first, then
 * the First flight below everybody IN the Championship flight, and so on:
 * each draw's own places are offset by the number of players drawn in the
 * flights above it.
 *
 * A PLACE, ONCE GIVEN, NEVER MOVES. A flight that is not finished has no order
 * of its own yet and adds nobody — but its places are kept for it. The first
 * cut of this counted only the players already PLACED above, so with the First
 * flight still out on the course the Second flight's winner read 9th, and
 * dropped to 17th the afternoon the First flight finished: a finishing place
 * handed out and then taken back. Who is in which flight is settled on the day
 * of the draw, and nobody in a lower flight can finish above anybody in a
 * higher one, so the Second flight's winner is 17th from the moment they win.
 *
 * The first draw must be finished for there to be any order at all, exactly as
 * before: with no champion of the top flight there is no winner to head a list.
 *
 * BUT A FLIGHT OF ONE HOLDS NOBODY BACK (ruling of 24 Dec 2026). Its player has
 * no match to play, and the app never makes her the winner: only the Committee
 * may record it. So where the first draw holds one, its place is kept and the
 * other flights' places are read out from the next one. The list then has
 * nobody 1st, and a reader who wants the winner asks for the place, never for
 * the first name. A draw that holds NOBODY (every player of it cut, or moved)
 * is not a flight at all and keeps no place, so the next draw is the first.
 *
 * A player already placed by an earlier draw is never placed again — which is
 * what makes a plate (fed by the main draw's own losers) add nobody. For the
 * two draws there have always been this is the old arithmetic unchanged: a
 * finished draw has placed everybody in it, so its field IS the count placed.
 */
export function bracketFinishOrderAll(
  views: BracketView[],
  thirdPlaceWinnerId?: string | null,
): Array<{ playerId: string; name: string; rank: number }> {
  const [first, ...rest] = views.filter((v) => drawnInto(v) > 0);
  if (!first) return [];
  const out = bracketFinishOrder(first, thirdPlaceWinnerId);
  if (out.length === 0 && !lonePlayerIn(first)) return out;

  const placed = new Set(out.map((p) => p.playerId));
  let above = drawnInto(first);
  for (const view of rest) {
    for (const p of bracketFinishOrder(view)) {
      if (placed.has(p.playerId)) continue;
      placed.add(p.playerId);
      out.push({ ...p, rank: p.rank + above });
    }
    above += drawnInto(view);
  }
  return out;
}

/**
 * HOW MANY ARE STILL IN, over every draw: each decided tie puts exactly one
 * player out, so it is the players drawn less the ties decided. The same count
 * of ties as the dashboard's "Ties decided" (`knockoutProgress`), so the report
 * and the dashboard cannot disagree about how far the knockout has got.
 */
export function stillInTheDraw(...views: BracketView[]): { stillIn: number; drawn: number } {
  let drawn = 0;
  for (const v of views) drawn += drawnInto(v);
  return { stillIn: drawn - knockoutProgress(...views).decided, drawn };
}

/**
 * WHETHER A DRAW HAS BEEN PUBLISHED TO THE PLAYERS (ruling 14, 12 Dec 2026), from
 * when it stands: a player who withdraws keeps his place and his tie is a walkover,
 * and nobody else's tie moves. Players see a tournament once it is launched, and a
 * draw made from a qualifying round is provisional until every round before the
 * knockout is closed. The first result fixes it too, before that on a tournament not launched yet, and
 * is taken only once those rounds are closed (`openRoundThisWaitsFor`).
 */
export function drawIsPublished(
  event: { status: string },
  /** Every stage, in order. */
  stages: ReadonlyArray<{ type: string; closedAt: Date | string | null }>,
): boolean {
  const at = stages.findIndex((s) => isKnockoutRound(s.type));
  if (at < 0 || !isLaunched(event.status)) return false;
  return stages.slice(0, at).every((s) => !isPlayingRound(s.type) || s.closedAt !== null);
}

/**
 * WHETHER THE SCORES STILL DECIDE THIS DRAW: published, and made from a qualifying round. A division into flights is the
 * organizer's own, and a straight knockout once written down has nothing before it to change who is in it. The one answer
 * for asking the draw (`keepPublishedDraw`) and for saying it could not be asked.
 */
export function drawFollowsTheScores(
  event: { status: string; bracketMode: string; bracketDraw: string },
  /** Every stage, in order. */
  stages: ReadonlyArray<{ type: string; closedAt: Date | string | null }>,
): boolean {
  return event.bracketMode !== "flights" && drawIsPublished(event, stages) && !(event.bracketDraw && isStraightKnockout(stages));
}

/**
 * WHETHER SOMEBODY MAY STILL COME INTO A DRAW THAT IS NOT WRITTEN DOWN (24 Dec 2026): a round before the knockout is open, so its cards
 * decide who is in; or no round is played before it and it is not launched, so entries do. Not the same question as `drawIsPublished`:
 * with every round before it closed the field is settled, launched or not. Two level for the last place are the caller's to ask of.
 */
export function drawTakesMorePlayers(
  event: { status: string },
  /** Every stage, in order. */
  stages: ReadonlyArray<{ type: string; closedAt: Date | string | null }>,
): boolean {
  const at = stages.findIndex((s) => isKnockoutRound(s.type));
  // No knockout, so no draw that is ever settled.
  if (at < 0) return true;
  const before = stages.slice(0, at).filter((s) => isPlayingRound(s.type));
  return before.length > 0 ? before.some((s) => s.closedAt === null) : !isLaunched(event.status);
}

/**
 * WHETHER A PUBLISHED DRAW STILL HOLDS WHO QUALIFIED (QA gate 1 on #1770, 12 Dec 2026): the players still in the field
 * who qualified are the ones drawn, in the same order. Where a player who has left would stand moves nobody, his tie
 * being a walkover wherever he is drawn; if he has lost his qualifying place, whoever has it is not in the draw.
 */
export function drawStillHolds(
  /** The seeds as written down. */
  drawn: readonly string[],
  /** Who qualified on the scores as they are now, in order, with everybody in the draw ranked as if still in the field. */
  qualified: readonly string[],
  /** Who in the draw is out of the field. */
  left: ReadonlySet<string>,
): boolean {
  const here = (ids: readonly string[]) => ids.filter((id) => !left.has(id)).join("|");
  return here(drawn) === here(qualified);
}

/**
 * WHAT ASKING A PUBLISHED DRAW ANSWERED (G1; Golf Product Lead, 13 Dec 2026). Reopening a round, closing it, correcting a
 * card, moving the line or the tie-breakers only ASK; a draw is made again when no tie has a result AND who qualified, or
 * their order, has changed.
 *
 *   unasked    no draw stands to be asked about (none published, a straight knockout, flights the organizer made)
 *   published  written down for the first time
 *   stands     who qualified is who is drawn
 *   drawn      made again, from the field as it stands
 *   level      two are level for the last place, so nobody is drawn until that is settled
 *   held       who qualified has changed, and a tie has a result
 *   kept       fewer than two hold a qualifying place on the scores as they stand, so there is nobody to draw again
 *   reported   who qualified has changed, and a tie has a result REPORTED and waiting (Golf Product Lead, Q3, 22 Dec
 *              2026): the players saying they played it is played, so the draw is kept for it as for a result
 */
export type DrawAsked = "unasked" | "published" | "stands" | "drawn" | "level" | "held" | "kept" | "reported";

/** How every sentence that says the draw has changed begins: one press of several cards knows them by it (`draw-said-in-one-press.ts`). */
export const DRAW_HAS_CHANGED = "The draw has changed";

/** A draw made after it had been waiting, by a card corrected in a closed round. The first close says nothing. */
export const DRAW_MADE_WORDS = "The draw is made. Look at the Bracket and tell the players.";

/** What to do about a draw that has moved or been made: the last sentence of it, and the one the record leaves out. */
const LOOK_AND_TELL = " Look at the Bracket and tell the players.";
const CHECK_AND_TELL = " Check on the Bracket that the right ones are in it, then tell the players.";

/** A draw made again on a round scored by hand, which says how it was made: the app has no score to have drawn it on. */
export function drawnByHandicapWords(round: string): string {
  return `${DRAW_HAS_CHANGED}. ${round} was scored by hand, so it takes the players by handicap, lowest first.${CHECK_AND_TELL}`;
}

/**
 * WHAT THE RECORD KEEPS OF IT (rulings, 20 Dec 2026). "Check on the Bracket" is an instruction to the person who pressed and
 * never goes on the record; a press that changes who goes through leaves out "Look at the Bracket" as well.
 */
export function drawWordsForTheRecord(said: string, press: "close" | "arrangement"): string {
  const kept = said.replace(CHECK_AND_TELL, "");
  return press === "close" ? kept : kept.replace(LOOK_AND_TELL, "");
}

/** A tie as a sentence names it: "Ann v Dee". */
export type TieNamed = { a: string; b: string };

/**
 * The ties a sentence names (5.3-a, 23 Dec 2026): up to three, the last joined by "and"; more than three, the first
 * three and "and 2 more ties".
 */
export function tiesNamed(ties: readonly TieNamed[]): string {
  const named = ties.slice(0, 3).map((t) => `${t.a} v ${t.b}`);
  const more = ties.length - named.length;
  if (more > 0) return `${named.join(", ")} and ${more} more ${more === 1 ? "tie" : "ties"}`;
  return named.length <= 1 ? (named[0] ?? "") : `${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}`;
}

/** Somebody who has left with his tie still to play, and who is there to meet him. */
export type GoneFromATie = { name: string; disqualified: boolean; opponent: string };

/** The walkovers, a sentence each. */
export const walkoverWords = (gone: readonly GoneFromATie[]): string[] =>
  gone.map((g) => `${g.name} ${g.disqualified ? "was disqualified" : "withdrew"}, so ${g.opponent} has a walkover.`);

/**
 * The line the organizer reads on closing the round again, or "" where nothing is new. `reported` is every tie with a
 * report waiting, named (asked only for "reported"; an empty list elsewhere).
 */
export function drawAskedWords(
  asked: DrawAsked,
  gone: readonly GoneFromATie[],
  reported: readonly TieNamed[],
): string {
  if (asked === "drawn") return `${DRAW_HAS_CHANGED}.${LOOK_AND_TELL}`;
  if (asked === "level") return "Players are level for the last qualifying place, so the draw waits until that is settled.";
  const each = walkoverWords(gone);
  if (asked === "held") return ["Who qualified has changed, but the draw is kept because a tie has a result.", ...each].join(" ");
  if (asked === "kept") return ["Fewer than two players hold a qualifying place on the scores as they stand, so the draw is kept as it was. It is checked again as scores go in.", ...each].join(" ");
  if (asked === "reported") {
    const one = reported.length <= 1;
    const kept = `The draw was kept: ${one ? "a result has" : "results have"} been reported for ${tiesNamed(reported)}. Approve or set aside the ${one ? "report" : "reports"} first if the draw should change.`;
    return [kept, ...each].join(" ");
  }
  return asked === "stands" && each.length > 0 ? ["The draw stands.", ...each].join(" ") : "";
}

/**
 * A DELIBERATE CHANGE STOPPED BY A WAITING REPORT (5.3-b, Golf Product Lead, 23 Dec 2026): the draw's arrangement, or
 * the flights, would move a tie a player has reported. Nothing is changed; the report is answered first.
 *
 * The NUMBER that go through (ruling D1, 23 Dec 2026) says what she changed, and only to turn the report down: approved, it is a
 * result, and the next press would be refused for that (`WHO_GOES_THROUGH_REFUSAL`).
 */
export function reportsHoldWords(reported: readonly TieNamed[], what: "draw" | "flights" | "number"): string {
  const one = reported.length <= 1;
  const [has, reports] = one ? ["A result has", "report"] : ["Results have", "reports"];
  const why = `${has} been reported for ${tiesNamed(reported)}`;
  if (what === "number") return `${why}, so who goes through was not changed. To change it, turn down the ${reports} on the Bracket first.`;
  return `${why}, so the ${what === "draw" ? "draw was" : "flights were"} not changed. Approve or set aside the ${reports} first.`;
}

/** What Set aside says it did to the draw (5.2-d): made again, or it stands; the rest as the close says it. */
export function setAsideWords(asked: DrawAsked, reported: readonly TieNamed[]): string {
  const said =
    asked === "drawn" || asked === "held" || asked === "kept" || asked === "reported" || asked === "level" ? drawAskedWords(asked, [], reported) : "The draw stands.";
  return `Report set aside. ${said}`;
}

/**
 * A FIRST RESULT WHILE A ROUND BEFORE THE KNOCKOUT IS OPEN (Golf Product Lead, 24 Dec 2026, item 1 of the tenth sheet), in his words:
 * staff who press a winner or approve a report, a player who reports, and staff who open the round. `round` is `roundInTheDrawsWords`.
 * `again`: it was closed once. Asked by `openRoundThisWaitsFor`, and by the press on a flight of one.
 */
export function resultWaitsWords(round: string, again: boolean): string {
  return `${round} is ${again ? "open again" : "not closed yet"}, so this draw may still change. Close ${round} first, then record the result.`;
}
export function reportWaitsWords(round: string): string {
  return `This draw is not settled yet, because the committee has ${round} open. Tell the committee, and report your result when it is closed.`;
}
export function resultsWaitWords(round: string): string {
  return `While ${round} is open, no knockout result can be recorded. Close it again when the card is right.`;
}

/**
 * What the question is about: a score changed by the Committee or a signed-in member; one from somebody at the round code, as their
 * round was being closed; or a cut into the round, set, moved or made again.
 */
export type DrawAskedOver = "desk" | "round code" | "cut";

/** The same on the record: whose score it was about, and the one check that cannot be missed (`askTheOwedDraw`; Golf Product Lead, 23 Dec 2026). */
export function drawNotCheckedLine(round: string, from: DrawAskedOver): string {
  const after =
    from === "cut" ? `the cut into ${round} was changed` : from === "desk" ? `a card in ${round} was corrected` : `a card for ${round} came in as the round was being closed`;
  return `The knockout draw could not be checked after ${after}. It is checked before the next knockout result is recorded.`;
}

/**
 * A CARD FROM THE ROUND CODE THAT LANDED AS ITS ROUND WAS BEING CLOSED (the same ruling, part 1): counted, never refused, and
 * the Committee is told on the record, always. Nobody at the desk pressed, so this line does say what to do about it. `said`
 * is what the draw answered in words, for the answers that have no sentence of their own here.
 */
export function cardAsRoundClosedLine(round: string, asked: DrawAsked, said: string): string {
  const cameIn = `A card for ${round} came in from the round code as the round was being closed.`;
  if (asked === "drawn") return `${cameIn} It is counted, and the knockout draw has changed.${LOOK_AND_TELL}`;
  if (asked === "stands") return `${cameIn} It is counted. The draw stands.`;
  return [cameIn, "It is counted.", said].filter(Boolean).join(" ");
}

/**
 * ON THE COMMITTEE'S BRACKET, WHILE A ROUND IS OWED A CHECK (the same ruling, part 4): the line, its one press, and what the press
 * answers where the draw has no other words for it. Never a player's, and never on a completed tournament.
 */
export const DRAW_OWED_WORDS = "The draw has not been checked against the latest scores.";
export const CHECK_THE_DRAW = "Check the draw";
/**
 * A SCORE CORRECTED IN A CLOSED ROUND, OR A CUT CHANGED, WHILE THE TOURNAMENT WAS BUSY (Golf Product Lead, 24 Dec 2026): it is saved, and
 * the draw could not be asked. One sentence for a card, a match and a cut, naming the one press there is for it; for the staff who
 * pressed, after "Saved." where it was a score. It stands below the button's name, which it reads.
 */
export const DRAW_NOT_CHECKED_WORDS = `The knockout draw could not be checked just now, so the Bracket may be out of date. Press ${CHECK_THE_DRAW} on the Bracket.`;
export const DRAW_STANDS_WORDS = "The draw stands.";
export const DRAW_CHECK_BUSY_WORDS = "Not saved: this tournament was busy. Nothing was changed. Try again.";

/**
 * THE ROUNDS COMPLETING CLOSES OVER A PUBLISHED DRAW (the same ruling, part 2): the open rounds before the knockout, by id. Complete
 * moves no draw and asks none, since a knockout called off decides nothing; but reopened it is played, so they are left owed a check.
 */
export function closedWithoutAsking(
  event: { bracketMode: string; bracketDraw: string },
  /** Every stage, in order, as it stands before Complete closes them. */
  stages: ReadonlyArray<{ id: string; type: string; closedAt: Date | string | null }>,
): string[] {
  const knockout = stages.findIndex((s) => isKnockoutRound(s.type));
  if (knockout < 0 || !event.bracketDraw || event.bracketMode === "flights") return [];
  return stages.slice(0, knockout).filter((s) => isPlayingRound(s.type) && s.closedAt === null).map((s) => s.id);
}

/**
 * A DIVISION INTO FLIGHTS OWED A CHECK (Golf Product Lead, 24 Dec 2026, item 4 of the tenth sheet). Complete closes the last open round and
 * asks nothing, so a player who had left stays in a flight that a close would have taken him out of. The mark is on the KNOCKOUT'S OWN
 * round, and only Complete puts it there (`flightsNotFixedYet`): one on a round before it says a score came in, which moves no division.
 */
export function flightsOwedACheck(event: { bracketMode: string; bracketDraw: string }, stages: ReadonlyArray<{ type: string; drawOwedAt: Date | string | null }>): boolean {
  return event.bracketMode === "flights" && !!event.bracketDraw && stages.some((s) => isKnockoutRound(s.type) && s.drawOwedAt !== null);
}

/** Whether there is a draw for **Check the draw** to check: one the scores decide, or a published division owed its own check. */
export function drawMayBeChecked(
  event: { status: string; bracketMode: string; bracketDraw: string },
  /** Every stage, in order. */
  stages: ReadonlyArray<{ type: string; closedAt: Date | string | null; drawOwedAt: Date | string | null }>,
): boolean {
  return drawFollowsTheScores(event, stages) || (flightsOwedACheck(event, stages) && drawIsPublished(event, stages));
}

/** How many players a draw holds: the people in its first round, a bye being nobody. */
function drawnInto(view: BracketView): number {
  let n = 0;
  for (const m of view.rounds[0]?.matches ?? []) n += (m.a.playerId ? 1 : 0) + (m.b.playerId ? 1 : 0);
  return n;
}

/** The same count, for whoever asks whether a flight holds anybody (`services/tournament.ts`) or has a Final (the report). */
export function playersInDraw(view: BracketView): number {
  return drawnInto(view);
}

/**
 * THE ONLY PLAYER A DRAW HOLDS, and the tie she stands in alone (ruling of 24 Dec 2026), or null for every other draw. The other
 * half of the tie is a place nobody can ever stand in: a plate's place that is waiting for a loser is not one, because somebody
 * will, and nor is any place of a draw that is still waiting for its players (`waitsForPlayers`). Never asked by counting who is
 * known. Whether the draw is a FLIGHT is the caller's to know: one player in a plate, or in the only bracket, is not this.
 */
export function lonePlayerIn(view: BracketView): { key: string; playerId: string; name: string; recorded: boolean } | null {
  const first = view.rounds[0]?.matches ?? [];
  if (first.length !== 1 || view.waitsForPlayers) return null;
  const { key, a, b, winnerId } = first[0];
  const [her, other] = a.playerId ? [a, b] : [b, a];
  if (!her.playerId || other.playerId || !other.bye) return null;
  return { key, playerId: her.playerId, name: her.name, recorded: winnerId === her.playerId };
}

/**
 * The key word for the flight at `index` (0 = the top flight). See `BracketKind`:
 * the first two keep the names their stored results already carry.
 */
export function flightKind(index: number): BracketKind {
  if (index <= 0) return "winners";
  if (index === 1) return "consolation";
  return `flight${index + 1}`;
}

/**
 * The stored draw: qualifier ids in seeding order, or null for "not drawn yet".
 *
 * Null on anything it cannot read — empty, malformed, not an array, an array of
 * no usable ids. That is deliberate: falling back to seeding from live
 * standings is exactly what the app did before there was a stored draw, so a
 * corrupt value degrades to the old behaviour rather than to an empty bracket.
 * A knockout that silently loses its field is a worse failure than one that
 * re-derives it.
 */
export function parseBracketDraw(json: string): string[] | null {
  if (!json) return null;
  try {
    const arr = JSON.parse(json) as unknown;
    if (!Array.isArray(arr)) return null;
    const ids = arr.filter((v): v is string => typeof v === "string" && v.trim() !== "");
    return ids.length ? ids : null;
  } catch {
    return null;
  }
}

/** Who goes through, as the organizer set it: the kind and its number. */
export interface DrawSetting {
  by: "overall" | "perFlight";
  top: number;
}

/** The setting in use, off the tournament's own columns: the one number its kind reads, never the other. */
export function settingInUse(event: { qualifyMode: string; qualifyOverall: number; qualifyPerGroup: number }): DrawSetting {
  return event.qualifyMode === "overall" ? { by: "overall", top: event.qualifyOverall } : { by: "perFlight", top: event.qualifyPerGroup };
}

export const sameSetting = (a: DrawSetting | null, b: DrawSetting | null): boolean => a?.by === b?.by && a?.top === b?.top;

/**
 * The draw, ready to store. Order is the whole point — it IS the seeding.
 *
 * A DRAW MADE ON A ROUND SCORED BY HAND KEEPS THE SETTING IT WAS MADE WITH (ruling, 20 Dec 2026), last in the list, where
 * `parseBracketDraw` passes over it. Nothing on the players says which it was: of three flights of two, the top 6 overall
 * and the top 2 of each are six players both. `keepPublishedDraw` asks it at a close.
 */
export function serializeBracketDraw(playerIds: string[], setting: DrawSetting | null = null): string {
  return JSON.stringify(setting ? [...playerIds, { by: setting.by, top: setting.top }] : playerIds);
}

/** The setting a stored draw was made with, or null where it does not say: one made on scores, or before the app wrote it down. */
export function drawMadeWith(json: string): DrawSetting | null {
  if (!json) return null;
  try {
    const arr = JSON.parse(json) as unknown;
    const last: unknown = Array.isArray(arr) ? arr[arr.length - 1] : null;
    if (typeof last !== "object" || last === null) return null;
    const { by, top } = last as { by?: unknown; top?: unknown };
    return (by === "overall" || by === "perFlight") && typeof top === "number" ? { by, top } : null;
  } catch {
    return null;
  }
}

/**
 * WHAT THE BYES ARE, for a field of `n` in one draw — said in numbers.
 *
 * The Bracket screen said "where the numbers are not 4, 8, 16 or 32, the top
 * seeds get byes", which over a field of 129 reads as though 64 or 128 would
 * have byes too and says nothing about this draw (2026-10-23). This says the
 * draw: its size, how many byes, and how many ties the first round holds.
 */
export function byeLine(n: number): string {
  if (n < 2) return "";
  const size = bracketSizeFor(n);
  const byes = size - n;
  if (byes === 0) return `That is a full draw of ${size}, so nobody has a bye.`;
  const ties = n - size / 2;
  return `That is a draw of ${size}: the top ${byes} ${byes === 1 ? "seed has a bye" : "seeds have a bye"}, and the other ${n - byes} players meet in ${ties === 1 ? "the one tie" : `${ties} ties`} of the first round.`;
}

/** Smallest power of two that holds `n` players, minimum 2. */
export function bracketSizeFor(n: number): number {
  let size = 2;
  while (size < n) size *= 2;
  return size;
}

/**
 * WHAT A CLUB CALLS EACH ROUND OF ITS KNOCKOUT — the one place a round is named.
 *
 * The panel's ruling of 2026-10-23 (golf professional, tournament director,
 * designer, QA; `docs/bracket-panel-2026-10-23.md`): a club's draw sheet reads
 * "Round 1, Round 2, … Quarter-finals, Semi-finals, Final", never "Round of
 * 256". And a field that is not a power of two plays a PRELIMINARY ROUND for
 * its extra entries first — 129 entrants is one tie, 128 v 129, and then a
 * Round 1 of 128 — so the round numbers count from the first round the whole
 * field is in.
 *
 * Every reader takes its words from here, through the view `buildBracket`
 * makes: the drawing, the report ("Round 1: X beat Y 3&2"), a player's line,
 * the boards. It needs the FIELD as well as the sheet, because 129 and 256 are
 * both a sheet of 256 and only one of them has a preliminary round; so the
 * entrants are a required argument, and the compiler lists every caller.
 *
 * It used to be derived from the sheet alone ("Round of 128", "Quarterfinals")
 * and called a 129-player draw's lone preliminary tie "Round of 256".
 */
export function roundLabels(size: number, entrants: number): string[] {
  const total = Math.log2(size);
  const preliminary = hasPreliminaryRound(size, entrants);
  const labels: string[] = [];
  for (let r = 0; r < total; r += 1) {
    const remaining = total - r;
    if (r === 0 && preliminary) labels.push("Preliminary round");
    else if (remaining === 1) labels.push("Final");
    else if (remaining === 2) labels.push("Semi-finals");
    else if (remaining === 3) labels.push("Quarter-finals");
    else labels.push(`Round ${preliminary ? r : r + 1}`);
  }
  return labels;
}

/**
 * WHETHER A DRAW'S FIRST ROUND IS A PRELIMINARY ROUND, or a round of the draw
 * with byes in it.
 *
 * The panel's ruling (golf professional and tournament director, 2026-10-23):
 * "Call the first round a Preliminary round when FEWER players play in it than
 * sit it out; when equal, it is Round 1 with byes." With N entrants on a sheet
 * of S, 2N − S play in the first round and S − N sit it out, so it is a
 * preliminary round exactly when 2N − S < S − N, i.e. 3N < 2S — under two
 * thirds of the sheet.
 *
 *   129 of 256   2 play, 127 sit out    Preliminary round (one tie, 128 v 129)
 *    20 of 32    8 play,  12 sit out    Preliminary round of 4 ties
 *    22 of 32   12 play,  10 sit out    Round 1, with 10 byes
 *    24 of 32   16 play,   8 sit out    Round 1, with 8 byes
 *   100 of 128  72 play,  28 sit out    Round 1, with 28 byes
 *
 * A draw sheet marks nobody as having had a "bye" for not needing a
 * preliminary round; a bye in a Round 1 is marked, on the seed's first real
 * tie. (Equality, 3N = 2S, never falls on a power-of-two sheet.) A sheet of two
 * — one or two players — is a final.
 */
export function hasPreliminaryRound(size: number, entrants: number): boolean {
  const playing = 2 * entrants - size;
  const sittingOut = size - entrants;
  return size > 2 && entrants < size && playing < sittingOut;
}

/**
 * "Winner of A v B" — what a place in the draw is called while the tie that
 * fills it is drawn and not yet played (the panel, 2026-10-23: "TBD" says
 * nothing a golfer can act on; the two names say who to look out for). The
 * one wording: the slot's name and a player's own line ("v the winner of A v
 * B") both read it. "" when the feeding tie is not itself between two known
 * players.
 */
export function winnerOfWords(feeder: Pick<BracketMatch, "a" | "b"> | undefined): string {
  if (!feeder || !feeder.a.playerId || !feeder.b.playerId) return "";
  return `Winner of ${feeder.a.name} v ${feeder.b.name}`;
}

/**
 * Build a full bracket view for any number of seeded players (index 0 = seed 1).
 *
 * The bracket sizes itself to the field, rounding up to the next power of two;
 * the unfilled seeds become byes and auto-advance. `winners` maps match key ->
 * winning playerId (organizer picks). Rounds after the first are populated by
 * advancing chosen winners.
 */
/**
 * A stored winner, honoured only if that player is actually in the match.
 *
 * Winners are keyed positionally (`consolation-0-1`), and a plate field is
 * rebuilt from the losers known so far — so the field GROWS as results come
 * in, and slot `consolation-0-1` can be a semi-final between two players one
 * minute and a quarter-final between two different players the next. The
 * stored winner was applied regardless, so a player advanced out of a match he
 * was not in while his real match read unplayed.
 *
 * Discarding a winner that no longer matches its slot is the conservative
 * answer: the organizer is shown an unrecorded match and can enter it again,
 * which is recoverable. Advancing the wrong player is not.
 */
function claimedWinner(
  stored: string | undefined,
  aId: string | null,
  bId: string | null,
): string | null {
  if (!stored) return null;
  return stored === aId || stored === bId ? stored : null;
}

/**
 * What the next round's empty place is called: the winner of the tie feeding it,
 * or, where that tie is a plate's waiting seat against a bye, whoever fills the
 * seat, because nobody plays a bye.
 */
function waitingWords(feeder: BracketMatch): string {
  if (feeder.a.waiting && feeder.b.bye) return feeder.a.name;
  if (feeder.b.waiting && feeder.a.bye) return feeder.b.name;
  return winnerOfWords(feeder);
}

/**
 * WHY NOBODY CAN BE RECORDED AS WINNING THIS TIE YET, or null when somebody can.
 *
 * A tie is won on the course or conceded (Rule 3.2), and that takes two
 * players. Found 2026-10-23 on a knockout of 129: the round of 128 drew the
 * top seed against "TBD" — the winner of the one preliminary tie, 128 v 129,
 * not yet played — and the Bracket manager let the secretary press his name.
 * He went through to the round of 64 over a tie with nobody in it, and every
 * one of the 127 byes carried a "Result e.g. 3&2" box inviting a margin for a
 * match that never exists. A player's own report has refused this since it was
 * written; the organizer's door never asked.
 *
 * The ONE answer for every door: the organizer's (`setBracketWinner`), a
 * player's report (`tieReportRefusal`) and the screen, which offers the names
 * and the result box only on a tie this says may be decided. A bye still goes
 * through on its own, in the first round, without anybody pressing anything.
 */
export function tieNotReady(m: Pick<BracketMatch, "a" | "b">): string | null {
  if (!m.a.playerId || !m.b.playerId) return "Both players in that tie aren't known yet.";
  return null;
}

/**
 * NOBODY EVER PLAYS THIS TIE: a first-round bye, or the only player of a flight (`lonePlayerIn`), each against a place nobody can stand
 * in. A margin is holes up with holes to play, against an opponent (Rule 3.2a(3)), so there is none to record here, whoever is through.
 * A place still "TBD" is not one: somebody will stand in it.
 */
export function tieHadNoMatch(m: Pick<BracketMatch, "a" | "b">): boolean {
  return Boolean(m.a.bye || m.b.bye);
}
/** What a margin sent beside such a tie is told (Golf Product Lead, 24 Dec 2026, seventeenth sheet, 5a). */
export const NOBODY_PLAYED_THAT_TIE = "Nobody played that tie, so there is no margin to record.";

export function buildBracket(
  kind: BracketKind,
  /** In seeding order. A plate's may hold places still waiting on a loser (`plateField`). */
  seeded: DrawSeat[],
  winners: Record<string, string>,
): BracketView {
  const byId = new Map<string, Player>();
  const seedById = new Map<string, number>();
  seeded.forEach((seat, i) => {
    if (isWaiting(seat)) return;
    byId.set(seat.id, seat);
    seedById.set(seat.id, i + 1);
  });

  /**
   * "Bye" for a slot that can never be filled, "TBD" for one waiting on a
   * result (2026-10-08), and a waiting seat by name in a plate. Both were "TBD", so a field of five read "Alder 1 v
   * TBD" for the top seed's bye — an opponent still to be decided, when there
   * is none and never will be. Walked as the tournament grid's knockout of five:
   * three of the four first-round lines said TBD and only one was a match.
   */
  const slotFor = (playerId: string | null, bye = false, waiting = ""): BracketSlot => {
    if (!playerId) return bye ? { playerId: null, seed: null, name: "Bye", bye: true } : { playerId: null, seed: null, name: waiting || "TBD" };
    const p = byId.get(playerId);
    return {
      playerId,
      seed: seedById.get(playerId) ?? null,
      name: p ? p.name : "—",
    };
  };

  /** The opening place of one seed: its player, the tie it waits on, or (past the field) a bye. */
  const openingSlot = (seedNum: number): BracketSlot => {
    const seat = seeded[seedNum - 1];
    if (seat && isWaiting(seat)) return { playerId: null, seed: seedNum, name: seat.waitingOn, waiting: true };
    // A missing seed is a bye — unless the whole field is missing, which is a
    // draw not yet made, not a bracket of byes.
    return slotFor(seat?.id ?? null, seeded.length > 0);
  };

  const size = bracketSizeFor(seeded.length);
  const order = seedOrder(size);
  const labels = roundLabels(size, seeded.length);

  const rounds: BracketRound[] = [];

  /**
   * A BYE IS NOT A WIN, and in the last round it must not read as one.
   *
   * `bracketSizeFor(1)` is 2, so a one-player bracket's only round IS the
   * final: the lone player was auto-advanced against nobody and crowned
   * champion of a match that was never played. Two live paths reached it every
   * time. A PLATE is built from the first round's losers, so the moment the
   * first first-round result was recorded the plate held exactly one player
   * and the screen printed the name of the player who had just been knocked
   * out, under a trophy. And SPLIT mode — the default — with two qualifiers
   * gives each half one player, so both brackets declared a champion before a
   * single knockout match was played.
   *
   * An organizer who records a result explicitly still gets it: `claimedWinner`
   * runs first and is untouched, so a genuine walkover is still a win. What
   * this removes is the app deciding one on its own.
   */
  const lastRound = labels.length - 1;

  // Opening round: one match per pair in the seed order. Missing seeds are byes.
  const first: BracketMatch[] = [];
  for (let i = 0; i < size / 2; i += 1) {
    const a = openingSlot(order[i * 2]);
    const b = openingSlot(order[i * 2 + 1]);
    const key = `${kind}-0-${i}`;
    // Against a WAITING seat nobody has won anything yet (`tieNotReady`): a
    // stored winner there is of a tie the draw no longer holds.
    let winnerId = a.waiting || b.waiting ? null : claimedWinner(winners[key], a.playerId, b.playerId);
    if (!winnerId && lastRound > 0) {
      if (b.bye) winnerId = a.playerId;
      else if (a.bye) winnerId = b.playerId;
    }
    first.push({ key, roundIndex: 0, matchIndex: i, a, b, winnerId });
  }
  rounds.push({ label: labels[0], roundIndex: 0, matches: first });

  /**
   * PAST THE FIRST ROUND THERE IS NO SUCH THING AS A BYE (2026-10-12).
   *
   * An empty place in a later round used to be called a bye, and its opponent
   * sent through unopposed, whenever the tie feeding it "had two empty places".
   * That was meant for a tie between two byes. It is equally true of a tie that
   * is simply waiting on the round before it, and that is the only kind there
   * is: a bracket is sized to its field (`bracketSizeFor`), so more than half
   * its places are filled, and the seeding pairs every missing seed with a
   * present one. No first-round tie is ever between two byes. So every time
   * the old test said "bye" past the first round, it was wrong:
   *
   *  - an ordinary knockout of eight, with nothing played, drew its Final as
   *    "Bye v Bye";
   *  - with one half of a draw played and the other not started, the finalist
   *    was drawn against a Bye;
   *  - and in a draw of sixteen or more, a player whose quarter ran a round
   *    ahead was ADVANCED through a semi-final nobody had played, and stood in
   *    the final until the other quarter caught up.
   *
   * A place past the first round is somebody, or it is "TBD"; and a tie there
   * is decided by a recorded result and by nothing else (Rule 3.2: a match is
   * won on the course or conceded, not by the draw being slow). The byes a
   * short field needs are all in the first round, where they have always been
   * handled, above.
   */
  // Every later round is fed by the winners of the one before it.
  for (let round = 1; round < labels.length; round += 1) {
    const prev = rounds[round - 1].matches;
    const matches: BracketMatch[] = [];
    for (let i = 0; i < prev.length / 2; i += 1) {
      const aId = prev[i * 2].winnerId;
      const bId = prev[i * 2 + 1].winnerId;
      const key = `${kind}-${round}-${i}`;
      matches.push({
        key,
        roundIndex: round,
        matchIndex: i,
        a: slotFor(aId, false, waitingWords(prev[i * 2])),
        b: slotFor(bId, false, waitingWords(prev[i * 2 + 1])),
        // Only between two players (`tieNotReady`): a stored winner whose
        // opponent is not known — the tie before it taken back — is not a win.
        winnerId: aId && bId ? claimedWinner(winners[key], aId, bId) : null,
      });
    }
    rounds.push({ label: labels[round], roundIndex: round, matches });
  }

  const finalMatch = rounds[rounds.length - 1]?.matches[0];
  const champion = finalMatch?.winnerId ? slotFor(finalMatch.winnerId) : null;

  return { kind, rounds, champion, preliminary: hasPreliminaryRound(size, seeded.length) };
}

/**
 * KNOCKOUT PLACES ARE READ OFF THE DRAW, AND ONLY THE DRAW, FROM ONE DAY
 * (`KNOCKOUT_PLACES_FROM_THE_DRAW_FROM`, `rule-dates.ts`), in every tournament
 * not already completed (12 Dec 2026). Before it, a knockout with its Final
 * still to play gave the places of the round before the draw, and a
 * disqualified player kept the place he had won. Places are worked out on every
 * read, so a tournament completed before the line keeps what its board and its
 * season were published on; one reopened loses its day and reads the new rule.
 */
export function knockoutPlacesRuleFor(event: { status: string; completedAt: Date | null }): "from-the-draw" | "as-published" {
  return completedBefore(event, KNOCKOUT_PLACES_FROM_THE_DRAW_FROM) ? "as-published" : "from-the-draw";
}

/**
 * A TITLE WON BY A PLAYER SINCE DISQUALIFIED IS NOBODY'S (Rule 1.3c; 12 Dec 2026).
 * The Final stands as it was played, so the knockout is over, but no panel, print
 * or report may name him champion, and the app does not hand the title to the
 * player he beat: that is for the Committee to say.
 */
export const TITLE_VACANT_WORDS = "For the Committee to decide";
export function vacateTitle(view: BracketView, disqualified: ReadonlySet<string>): BracketView {
  if (!view.champion?.playerId || !disqualified.has(view.champion.playerId)) return view;
  return { ...view, champion: null, titleVacant: true };
}


/**
 * HOW MANY GO INTO A PLATE: the first-round ties actually played, since the
 * plate takes their losers (2026-10-16). A draw of n is sized to the next power
 * of two, and the top seeds' byes are ties nobody loses — so 16 send 8, 12 send
 * 4 (four byes), and 2 send 1. The Bracket screen counted the plate at the draw,
 * where it is empty, and showed 0 over sixteen qualifiers.
 */
export function plateEntrants(drawSize: number): number {
  if (drawSize < 2) return 0;
  const sheet = 2 ** Math.ceil(Math.log2(drawSize));
  return drawSize - sheet / 2;
}
