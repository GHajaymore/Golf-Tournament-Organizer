// The money side of a skins game: what goes in, what comes out, and who
// hands what to whom.
//
// Kept apart from playSkins() on purpose. That engine decides who won which
// hole and knows nothing about money; this one turns its result into an
// amount. Two reasons: the same pot arithmetic will serve other side games,
// and money bugs are a different kind of bug — they are found by arithmetic,
// not by golf, so they get their own tests.
//
// Everything here works in WHOLE CENTS as integers. A pot split three ways in
// floating point produces 16.666666666666668, and a settlement sheet that
// does not add up is worse than no settlement sheet at all.

import { holeNumber } from "./hole-number";
import type { SkinsOutcome } from "./skins";

/** A player's stake and their share. All amounts are integer cents. */
export interface PotShare {
  playerId: string;
  /** Skins claimed outright. */
  skins: number;
  /** What they take from the pot. */
  wonCents: number;
  /** What they put in. */
  stakeCents: number;
  /** wonCents - stakeCents. Negative means they are down on the week. */
  netCents: number;
}

export interface PotResult {
  /** buyIn x players in. A week stands alone: nothing joins it from last week. */
  potCents: number;
  stakeCents: number;
  playerCount: number;
  /** Skins actually claimed by somebody. */
  claimedSkins: number;
  /** Skins nobody won outright. Their value is already inside the pot the
   *  winners share, so this is for display rather than money set aside. */
  unclaimedSkins: number;
  /** Always zero. Kept so a reader does not go looking for a carry. */
  carryCents: number;
  /**
   * What each player won and is up or down. EMPTY while `provisional`: the next card can change every amount, so none is
   * worked out (`money-layout.ts`: final only, never live). Held here, not in each screen, so no reader can print one early.
   */
  readonly shares: readonly PotShare[];
  /** Everybody in the pot and the skins he holds so far, in play or settled. Golf, not money, so it never waits. */
  readonly skinsByPlayer: readonly { playerId: string; skins: number }[];
  /** True while any hole is still unplayed or an entrant's card can still change (disputed, or not returned yet), so the sheet is provisional. */
  provisional: boolean;
}

/**
 * The split and settle helpers now live in `domain/money.ts`, owned by neither
 * this feature nor the expense ledger that also settles through them. Re-
 * exported here so every existing caller and test is untouched, and so there
 * remains exactly one implementation of each.
 */
import { potCents as potOf, splitExactly } from "./money";
export { splitExactly, settle, type Transfer } from "./money";

/**
 * Turn a played skins game into money.
 *
 * EACH WEEK SETTLES ON ITS OWN. Nothing rolls into next week: the pot goes
 * out to whoever won a hole that day, and the players settle before they
 * leave. A league that carried money forward would be asking this week's
 * field to play for last week's stake money, some of which was put in by
 * people who are not there.
 *
 * So the pot divides by the skins actually WON, not by every skin available.
 * If nine holes were played and only seven were won outright, those seven
 * share the lot.
 *
 * Note this is not the same as the carry *inside* a week, which is the whole
 * character of skins and is untouched: tie a hole and its value rolls into
 * the next one until somebody wins a hole alone. That happens in playSkins.
 *
 * If nobody wins a single hole all day, there is nothing to divide by, and
 * inventing a winner would be worse than the obvious answer: everyone gets
 * their own stake back.
 */
/**
 * HOW MANY HOLES OF THIS POT ARE STILL OUT, given every entrant's card.
 *
 * A skin is decided BETWEEN the entrants, so a hole is played when all of them
 * have returned it — not when one of them has. The service asked whether ANY
 * entrant had a score on a hole, which on a field where fifteen have finished
 * and one is on the 12th tee reported all eighteen holes as played. The pot
 * then settled, fed "You're owed", and offered real handovers to be marked
 * settled while a player was still on the course. Found on 2026-09-19 by
 * looking at a seeded club's Money screen, where the round's own panel said
 * "Nothing settled yet" two cards above the pot that had.
 *
 * `money-layout.ts` opens with the rule this breaks — final only, never live —
 * and the question it says to ask is "can the amount still change", not "has
 * something happened". A player with holes to play can win a skin, which
 * changes what everybody else holds.
 *
 * AN ENTRANT WITH NO CARD AT ALL IS NOT SEEN HERE: this reads cards, and a
 * player who has not teed off has none. Whether they are still to come is the
 * CALLER's question, asked beside this one (`waitingToStart` in
 * `services/skins-pot.ts`, of `roundFieldFor`, as every other pot asks it).
 * The organizer closing the round, or the tournament, releases a no-show.
 */
export function holesUnplayedIn(
  cards: readonly (readonly (number | null | undefined)[])[],
  holeCount: number,
): number {
  const played = cards.filter((c) => c.some((s) => s != null));
  if (played.length === 0) return holeCount;
  let out = 0;
  for (let h = 0; h < holeCount; h += 1) {
    if (played.some((c) => c[h] == null)) out += 1;
  }
  return out;
}

/** An entrant of a pot with no score on holes another entrant has scored: those holes by number, and who has a score on one. */
export type SkinsShort = { name: string; holes: number[]; scoredBy: string[] };

/**
 * WHOSE BLANK HOLES A CLOSE WOULD COUNT AS NO SCORE (Golf Pro, 2 Jan 2027): closed, a blank cannot win the skin, so an entrant blank on a
 * hole of the pot's own range that another has scored is named. `nobodyScored`: entrants, and not one score on it. Told cards and a range only.
 */
export function skinsHolesUneven(entrants: readonly { name: string; card: readonly (number | null | undefined)[] }[], range: { from: number; to: number }): { short: SkinsShort[]; nobodyScored: boolean } {
  const holes = Array.from({ length: range.to - range.from }, (_, i) => range.from + i);
  const scorersOf = (h: number) => entrants.filter((e) => e.card[h] != null).map((e) => e.name);
  const short = entrants.flatMap((e) => {
    const blank = holes.filter((h) => e.card[h] == null && scorersOf(h).length > 0);
    return blank.length === 0 ? [] : [{ name: e.name, holes: blank.map((h) => h + 1), scoredBy: [...new Set(blank.flatMap(scorersOf))] }];
  });
  return { short, nobodyScored: entrants.length > 0 && holes.every((h) => scorersOf(h).length === 0) };
}

/**
 * THE SAME OF EVERY SKINS GAME IN THE ROUND AT ONCE: any friend may start a second one, so somebody short in two is named once, with every
 * hole. Nobody has a score in the "round", or only in one "game" of it. Holes as the card prints them: 10 to 18 on a back nine.
 */
export function skinsGamesUneven(games: readonly ReturnType<typeof skinsHolesUneven>[], firstHole: number): { short: SkinsShort[]; nobodyScored: false | "round" | "game" } {
  const all = games.flatMap((g) => g.short);
  const short = [...new Set(all.map((s) => s.name))].map((name) => {
    const his = all.filter((s) => s.name === name);
    const holes = [...new Set(his.flatMap((s) => s.holes))].sort((a, b) => a - b);
    return { name, holes: holes.map((h) => holeNumber(h - 1, firstHole)), scoredBy: [...new Set(his.flatMap((s) => s.scoredBy))] };
  });
  const none = games.filter((g) => g.nobodyScored).length;
  return { short, nobodyScored: none === 0 ? false : none === games.length ? "round" : "game" };
}

export function skinsPot(
  outcome: SkinsOutcome,
  buyInCents: number,
  playerIds: string[],
  /** Holes at least one entrant has still to return — see `holesUnplayedIn`. */
  holesUnplayed = 0,
  /**
   * An entrant's card can still change on an open round, every hole in or not: it is in dispute, or it is not returned yet
   * (`cardHoldsTheMoney`, Golf Product Lead, 22 Dec 2026, Q2). The service says which, for the words.
   */
  cardCanStillChange = false,
): PotResult {
  const stake = Math.max(0, Math.round(buyInCents));
  const players = [...new Set(playerIds)];
  const potCents = potOf(stake, players.length);

  const claimedSkins = outcome.standings.reduce((a, s) => a + s.skins, 0);
  const unclaimedSkins = Math.max(0, outcome.unclaimed);
  const skinsOf = new Map(outcome.standings.map((s) => [s.playerId, s.skins]));
  const provisional = holesUnplayed > 0 || cardCanStillChange;

  // Divided by the skins actually WON, so the week goes out in full. Holes
  // that were tied and never won are not a share of the pot going begging —
  // their value is already in the hands of whoever won the hole it carried
  // into, and any left at the end simply widen everyone else's slice.
  //
  // Nobody won a hole all day is the one case with nothing to divide by.
  // Inventing a winner would be worse than the obvious answer: each player
  // takes back exactly what they put in.
  const weights =
    claimedSkins > 0
      ? players.map((id) => skinsOf.get(id) ?? 0)
      : players.map(() => 1);
  const amounts = splitExactly(potCents, weights);

  // Nothing is won until nothing can change. See `PotResult.shares`.
  const shares: PotShare[] = provisional ? [] : players.map((id, i) => {
    const wonCents = amounts[i] ?? 0;
    return {
      playerId: id,
      skins: skinsOf.get(id) ?? 0,
      wonCents,
      stakeCents: stake,
      netCents: wonCents - stake,
    };
  });

  return {
    potCents,
    stakeCents: stake,
    playerCount: players.length,
    claimedSkins,
    unclaimedSkins,
    /** Always zero: a week settles on its own and carries nothing forward. */
    carryCents: 0,
    shares,
    skinsByPlayer: players.map((id) => ({ playerId: id, skins: skinsOf.get(id) ?? 0 })),
    provisional,
  };
}

/**
 * Nobody won a hole outright, so every player takes their stake back. Only a
 * FINAL pot says so: before the first card every pot has no skin won.
 *
 * Asked of `claimedSkins`, never of the payouts: in exactly this case every
 * share HAS a payout — its own stake — so "nobody has winnings" is never true
 * and a screen asking it printed each player as a winner of 0 skins.
 */
export function stakesGoBack(result: PotResult): boolean {
  return !result.provisional && result.claimedSkins === 0;
}

export interface NightPurseRow {
  playerId: string;
  /** How many of the night's games they were in. */
  games: number;
  stakeCents: number;
  wonCents: number;
  netCents: number;
}

export interface NightPurse {
  rows: NightPurseRow[];
  /** Everything staked across the night's games. */
  stakeCents: number;
  /** Everything paid out. Equal to `stakeCents` — see below. */
  wonCents: number;
  /** No game still has a hole to play. */
  final: boolean;
}

/**
 * ONE NIGHT'S PURSE: every player's stake, winnings and net across every
 * skins game the round ran, with the totals.
 *
 * A league night runs up to four games, and the question at the bar is not
 * "what did I win in the front-nine net" but "where am I tonight". This adds
 * the games up per player.
 *
 * THE TOTAL LINE IS THE CHECK. Each game pays out exactly what went in
 * (`splitExactly`, and stakes back when nobody wins a hole), so the night's
 * winnings must equal the night's stakes to the cent. A total that does not
 * reconcile is how an organizer stops trusting the whole board, which is why
 * the screen prints both numbers rather than only the rows.
 *
 * Most up first; ties by id so the order is stable. Games not yet entered
 * (no result) are skipped. A game still in play has no shares, so the figures
 * are the finished games' alone and `final` says the night is not over.
 */
export function nightPurse(results: readonly (PotResult | null)[]): NightPurse {
  const rows = new Map<string, NightPurseRow>();
  let stakeCents = 0;
  let wonCents = 0;
  let final = true;
  for (const r of results) {
    if (!r) continue;
    if (r.provisional) final = false;
    for (const s of r.shares) {
      const row = rows.get(s.playerId) ?? {
        playerId: s.playerId,
        games: 0,
        stakeCents: 0,
        wonCents: 0,
        netCents: 0,
      };
      row.games += 1;
      row.stakeCents += s.stakeCents;
      row.wonCents += s.wonCents;
      row.netCents += s.netCents;
      rows.set(s.playerId, row);
      stakeCents += s.stakeCents;
      wonCents += s.wonCents;
    }
  }
  return {
    rows: [...rows.values()].sort(
      (a, b) => b.netCents - a.netCents || a.playerId.localeCompare(b.playerId),
    ),
    stakeCents,
    wonCents,
    final,
  };
}

export type SkinsScope = "full" | "front" | "back";

export function isSkinsScope(v: string): v is SkinsScope {
  return v === "full" || v === "front" || v === "back";
}

/**
 * THE ONE POT A CASUAL ROUND HAS, as the key it is stored under.
 *
 * Both facts come from the ROUND AS STORED: its skins are net when the round
 * is, and a nine-hole round's pot is over that nine. Setup writes the pot
 * with this and the money screen reads it with this, because twice they
 * worked the key out separately and twice they disagreed — a level match
 * (gross pot, screen asked net) and a level Stableford (the round is stored
 * net whatever was asked, the pot was written from what was asked). Each time
 * the money screen showed no skins game while the pot held the stakes.
 */
export function roundPotKey(round: { scoringBasis: string; nine: string; holes: number }): { net: boolean; scope: SkinsScope } {
  return {
    net: round.scoringBasis === "net",
    // The nine is a nine-hole round's. One made eighteen keeps the nine it was (it may be put back), and its pot is over all eighteen.
    scope: round.holes === 9 && (round.nine === "front" || round.nine === "back") ? round.nine : "full",
  };
}

/** A pot as a change of the round's holes finds it. */
export interface PotOnTheRound {
  id: string;
  net: boolean;
  scope: string;
  groupKey: string;
  /** Something is agreed on it: a stake, a note of what it is for, or a name in it. An empty row is nobody's game. */
  live: boolean;
  /** A club set its nine on an eighteen-hole round, which was then cut to that nine: put back, it keeps the nine. */
  keepsItsNine: boolean;
}

/** What a change of the round's holes does to its pots. `refused` is said, and then nothing is written. */
export interface PotsOnNewHoles {
  refused: string | null;
  /** Nine made eighteen: played over all eighteen now, whatever nine the row names. */
  overAll: string[];
  /** Eighteen cut to nine: the pots whose nine a club set, remembered for a put-back. */
  keep: string[];
  /** Rows with nothing agreed on them that name no game on the new holes, or the same game as another. */
  drop: string[];
}

export const SCOPE_LABEL: Record<SkinsScope, string> = {
  full: "All 18",
  front: "Front 9",
  back: "Back 9",
};

/** Said on the press that changes the holes, and to everybody in the pot. */
export const SKINS_OVER_ALL_EIGHTEEN = "Skins is now played over all 18 holes.";
/** Said where a round whose nine nobody named is cut to the one its game is on. */
export const ROUND_IS_THE_BACK_NINE = "This round is now the back nine, as its Skins game is.";
export const TWO_SKINS_ON_ONE_NINE = "There are two Skins games on the same nine holes. Remove one of them first.";

/**
 * THE POT FOLLOWS ITS ROUND (ruling 10, 14 Dec 2026). Nine holes made eighteen: every skins pot on the round is played over
 * holes 1 to 18. It kept the front or back nine it had been stored under, so holes 10 to 18 were played and won nothing.
 * Made nine again, the round goes back to the nine it was and the pot with it. A pot a club set to the Front 9 or the Back 9
 * of an eighteen-hole round keeps its nine, so cutting the round to the OTHER nine is refused: the game would have no holes.
 *
 * Two games that would be read as one on the new holes (one net or gross, one group, one nine) are refused too: the screens
 * show one of them, and the money would count it twice.
 */
export function potsOnNewHoles(pots: readonly PotOnTheRound[], to: { holes: number; nine: string }): PotsOnNewHoles {
  const answer: PotsOnNewHoles = { refused: null, overAll: [], keep: [], drop: [] };
  const taken = new Set<string>();
  const nine: SkinsScope = to.nine === "back" ? "back" : "front";
  // The games people are in come first: an empty row gives way to one, never the other way about.
  for (const pot of [...pots].sort((a, b) => Number(b.live) - Number(a.live))) {
    const scope: SkinsScope = isSkinsScope(pot.scope) ? pot.scope : "full";
    const named = scope !== "full";
    const lands = to.holes === 9 ? nine : named && pot.keepsItsNine ? scope : "full";
    const offTheCard = to.holes === 9 && named && scope !== nine;
    const key = JSON.stringify([pot.groupKey, pot.net, lands]);
    if (!pot.live && (offTheCard || taken.has(key))) {
      answer.drop.push(pot.id);
      continue;
    }
    const whose = pot.groupKey ? `${pot.groupKey} — ` : "";
    if (offTheCard) {
      return { refused: `${whose}${SCOPE_LABEL[scope]} Skins has no holes on the ${nine} nine. Change or remove that game first.`, overAll: [], keep: [], drop: [] };
    }
    if (taken.has(key)) return { refused: `${whose}${TWO_SKINS_ON_ONE_NINE}`, overAll: [], keep: [], drop: [] };
    taken.add(key);
    if (to.holes === 9) {
      if (named) answer.keep.push(pot.id);
    } else if (lands === "full") answer.overAll.push(pot.id);
  }
  return answer;
}

/**
 * THE POTS A GROUP ACTUALLY HAS, read off the stored rows (2026-10-09, T69).
 *
 * A pot is keyed on (round, net, scope, group), so asking for one fixed pair
 * finds an EMPTY pot beside a real one under another pair — exactly what the
 * Side games screen did. `offerDefault` gives a group with no pot yet the
 * net full-round game to start; a bet that exists only as rows passes false.
 */
export function potsOfGroup(
  rows: readonly { groupKey: string; net: boolean; scope: string }[],
  groupKey: string,
  offerDefault: boolean,
): { net: boolean; scope: SkinsScope }[] {
  const games = rows
    .filter((p) => p.groupKey === groupKey)
    .map((p) => ({ net: p.net, scope: isSkinsScope(p.scope) ? p.scope : ("full" as SkinsScope) }));
  return games.length || !offerDefault ? games : [{ net: true, scope: "full" }];
}

/**
 * A POT'S CARD WHILE THE ORGANIZER KEEPS THE STANDINGS: the pot, its stakes and who is in it as ever, and of what it paid only
 * the reader's own line. Another player's skins, the holes he took and who pays whom name who is up, so they wait.
 */
export function ownSkinsOnly<
  V extends {
    result: PotResult | null;
    transfers: readonly unknown[];
    holes: ReadonlyArray<{ playerId: string | null }>;
  },
>(view: V, mine: ReadonlySet<string>): V {
  const shares = (view.result?.shares ?? []).filter((s) => mine.has(s.playerId));
  const skinsByPlayer = (view.result?.skinsByPlayer ?? []).filter((s) => mine.has(s.playerId));
  return {
    ...view,
    // A reader with no line of his own in it is shown the pot and its people, and no working.
    result: view.result && skinsByPlayer.length > 0 ? { ...view.result, shares, skinsByPlayer } : null,
    transfers: [],
    holes: view.holes.map((h) => (h.playerId && !mine.has(h.playerId) ? { ...h, playerId: null } : h)),
  };
}

/**
 * What a club calls one of its games, in one place.
 *
 * A league night runs four — front and back, each gross and net — and every
 * screen that lists them has to name them the same way, or the board and the
 * money page disagree about which game a player won. One reader, so they
 * cannot drift.
 *
 * On a nine-hole round the scope is meaningless (see `scopeRange`), so the
 * name does not claim a nine that was never sliced. The round's holes are
 * REQUIRED: the money lines left them out, and a nine-hole night's only game
 * was "Front 9 Skins" there and "Skins" on every other screen.
 */
export function skinsGameLabel(net: boolean, scope: SkinsScope, roundHoles: number): string {
  const money = net ? "Net" : "Gross";
  if (roundHoles === 9 || scope === "full") return `Skins (${money})`;
  return `${SCOPE_LABEL[scope]} Skins (${money})`;
}

/**
 * Which holes a pot is played over, as an index range into the round's card.
 *
 * A league playing eighteen may run its skins on the front only, so the scope
 * is the pot's own decision rather than the round's hole count.
 *
 * On a NINE-hole round the card already is the nine being played — a
 * nine-hole card has no back nine to slice, and treating "back" as holes
 * 10-18 there would select nothing and score no skins at all. So a nine-hole
 * round ignores the scope and plays the card it has.
 */
export function scopeRange(scope: SkinsScope, roundHoles: number): { from: number; to: number } {
  if (roundHoles === 9) return { from: 0, to: 9 };
  if (scope === "front") return { from: 0, to: 9 };
  if (scope === "back") return { from: 9, to: 18 };
  return { from: 0, to: 18 };
}
