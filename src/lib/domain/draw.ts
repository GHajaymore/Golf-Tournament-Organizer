/**
 * The draw: who plays together, in what order they go off, and from where.
 *
 * Three decisions that the tee sheet had collapsed into one. They are
 * genuinely independent, and conflating them is why a second round could not
 * be drawn properly:
 *
 *   1. Grouping    — who is in each group (see grouping.ts, plus byStandings
 *                    here, which is the one that needs a leaderboard).
 *   2. Draw order  — the order those groups go off the first tee.
 *   3. Start style — one tee, split tees, or a shotgun.
 *
 * Round one has no standings, so grouping is by handicap, seed or draw and the
 * order is arbitrary. From round two on, both change, and the conventions are
 * fixed enough to be worth encoding rather than leaving to a drag-and-drop:
 * you play with the people nearest you on the board, and the leaders go off
 * last. Getting that wrong is not a cosmetic problem — it decides who plays in
 * front of the crowd and who finishes in the dark.
 */

import { flightCountFor, flightSizes } from "./grouping";
import type { Group, Player } from "./types";
import { holesPlayed } from "./handicap";

/** Where a player stands, 1 = leading. */
export interface Standing {
  playerId: string;
  /** Leaderboard position. Ties share a position, as on a real board. */
  position: number;
}

export type DrawOrder = "as-formed" | "leaders-last" | "leaders-first" | "random";

export type StartStyle = "tee" | "split" | "shotgun";

export interface DrawOrderInfo {
  key: DrawOrder;
  label: string;
  blurb: string;
  /** Whether this order is meaningless without a leaderboard. */
  needsStandings: boolean;
}

export const DRAW_ORDERS: DrawOrderInfo[] = [
  {
    key: "leaders-last",
    label: "Leaders out last",
    blurb:
      "The standard final-round draw. The last group on the tee is the last group on the green, so the tournament finishes where the lead is.",
    needsStandings: true,
  },
  {
    key: "leaders-first",
    label: "Leaders out first",
    blurb:
      "Leaders away early. Used when weather is coming, or when the prizegiving needs the contenders in before the field.",
    needsStandings: true,
  },
  {
    key: "as-formed",
    label: "As grouped",
    blurb: "Keep the order the groups came out in. Sensible for a first round, where there is nothing to seed off.",
    needsStandings: false,
  },
  {
    key: "random",
    label: "Random draw",
    blurb: "Shuffle the running order. Nobody can claim the sheet was arranged.",
    needsStandings: false,
  },
];

/** A position lookup that puts anyone unranked at the back. */
export function positionLookup(standings: Standing[]): (playerId: string) => number {
  const map = new Map(standings.map((s) => [s.playerId, s.position]));
  // Someone who missed the first round has no position. They cannot be given
  // 0 — that would draw them out with the leaders.
  return (id) => map.get(id) ?? Number.MAX_SAFE_INTEGER;
}

/**
 * A group's place in the draw is its best-placed player.
 *
 * This is the convention on every tour sheet: a group containing the leader is
 * the leading group, whoever else is in it.
 */
export function groupPosition(group: Group, positionOf: (playerId: string) => number): number {
  if (group.playerIds.length === 0) return Number.MAX_SAFE_INTEGER;
  return Math.min(...group.playerIds.map(positionOf));
}

/**
 * Put the groups in their running order.
 *
 * Sorting is stable on the incoming order, so groups level on position stay in
 * the sequence the grouping produced rather than being reshuffled on every
 * render.
 */
export function orderGroups(
  groups: Group[],
  order: DrawOrder,
  positionOf: (playerId: string) => number = () => Number.MAX_SAFE_INTEGER,
  rng: () => number = Math.random,
): Group[] {
  const out = [...groups];

  if (order === "as-formed") return out;

  if (order === "random") {
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  const decorated = out.map((g, i) => ({ g, i, pos: groupPosition(g, positionOf) }));
  decorated.sort((a, b) => (a.pos === b.pos ? a.i - b.i : a.pos - b.pos));
  // leaders-last is the same sort read backwards, but reversing the array
  // would also reverse the tiebreak. Sorting descending keeps ties in their
  // original order either way.
  if (order === "leaders-last") {
    decorated.sort((a, b) => (a.pos === b.pos ? a.i - b.i : b.pos - a.pos));
  }
  return decorated.map((d) => d.g);
}

/**
 * Group the field by leaderboard position — you play with the players nearest
 * you on the board.
 *
 * Deliberately not part of formGroups: every rule there works off attributes a
 * player carries with them, and this one needs a round to have been played.
 * Folding it in would mean every caller had to supply standings it may not
 * have. Only the SORT is different, though — how the sorted field is then cut
 * into groups is the same question the other four rules ask, and it is asked
 * in one place (`flightCountFor` + `flightSizes`) rather than twice.
 *
 * IT USED TO BE ASKED TWICE, AND THE SECOND ANSWER DREW A FIVE-BALL. This cut
 * the board into fixed slices of `size` and then folded a trailing single into
 * the group in front, on the sound principle that nobody plays a one-ball. But
 * a field one more than a multiple of the group size leaves exactly one, so
 * nine players in fours came out 4 + 5 and five players in fours came out as a
 * single group of five. There is no such thing as a five-ball in a
 * competition: four is the maximum group, the tee sheet saved and published
 * without a word, and the summary read "1 5-ball" in the same voice it uses
 * for "7 foursomes". The other four rules on the same screen returned 3 + 3 +
 * 3 for that field, which is what it should always have been.
 *
 * Sizes come out non-increasing, and on a board that is the convention rather
 * than a coincidence: the leaders are in the fullest group, and the short
 * group is at the bottom of the leaderboard — which under "leaders out last"
 * is the first group off the tee, exactly where every club puts it.
 *
 * The one place a group can exceed `size` is a field in twos with an odd
 * number in it, which must contain one three-ball. That is `flightCountFor`
 * refusing to leave anyone on their own, and a three-ball is the right answer
 * to it.
 */
export function groupByStandings(
  players: Player[],
  positionOf: (playerId: string) => number,
  size: number,
  makeId: (index: number) => string = (i) => `group-${i}`,
): Group[] {
  const per = Math.max(2, Math.round(size) || 2);
  const ordered = players
    .map((p, i) => ({ p, i, pos: positionOf(p.id) }))
    .sort((a, b) => (a.pos === b.pos ? a.i - b.i : a.pos - b.pos))
    .map((d) => d.p);

  const n = ordered.length;
  const groups: Group[] = [];
  let taken = 0;
  for (const chunk of flightSizes(n, flightCountFor(n, { mode: "perFlight", value: per }))) {
    groups.push({
      id: makeId(groups.length),
      name: `Group ${groups.length + 1}`,
      playerIds: ordered.slice(taken, taken + chunk).map((p) => p.id),
    });
    taken += chunk;
  }

  return groups;
}

/**
 * TEE GROUPS MADE FROM WHOLE SIDES — for a round played in sides.
 *
 * Found 2026-09-26 running a Scramble the way a newcomer would: the tee sheet
 * dealt the eight players out one by one, so both sides were split across both
 * tee times — Dev and Finn off at 8:00, their partners Ada and Eve at 8:10. In a
 * scramble a side hits ONE ball between them; a sheet like that cannot be
 * played, and nothing on the screen said so. Every team format has the same
 * rule on the course — partners play together — so this is not scramble-only.
 *
 * So the unit is the side. Sides are packed into groups whole: two four-ball
 * pairs make a four-ball, a scramble side of four is a group on its own. A side
 * larger than `size` still goes out together as one group rather than being
 * cut — the one case a group may exceed the size asked for, and the right one.
 *
 * Players on no side are still placed, in groups of their own after the sides,
 * so nobody silently disappears from the sheet; the Teams screen is where they
 * get a side.
 */
export function groupBySides(
  sides: readonly (readonly string[])[],
  others: readonly string[],
  size: number,
  makeId: (index: number) => string = (i) => `group-${i}`,
): Group[] {
  const per = Math.max(2, Math.round(size) || 2);
  const groups: Group[] = [];
  const push = (playerIds: string[]) =>
    groups.push({ id: makeId(groups.length), name: `Group ${groups.length + 1}`, playerIds });

  let current: string[] = [];
  for (const side of sides) {
    if (side.length === 0) continue;
    // Never split a side: if it will not fit beside the group being built,
    // that group goes out as it is and the side starts the next one.
    if (current.length > 0 && current.length + side.length > per) {
      push(current);
      current = [];
    }
    current = [...current, ...side];
    if (current.length >= per) {
      push(current);
      current = [];
    }
  }
  if (current.length > 0) push(current);

  for (let i = 0; i < others.length; i += per) push(others.slice(i, i + per));
  return groups;
}

/**
 * A MATCH GOES OUT AS ONE GROUP (2026-10-17, the cup rehearsal).
 *
 * The units `groupBySides` packs, for a round played side against side: one
 * per match, both of its sides. Left to the sides alone, a cup's four-ball
 * sheet dealt two pairs of the SAME team into one group — a group that plays
 * nobody — and their opponents into another. At a cup the four who play each
 * other go out together. Sides in no match keep their own unit, after the
 * matches, so nobody leaves the sheet.
 */
export function sidesByMatch(
  sides: ReadonlyArray<{ id: string; playerIds: readonly string[] }>,
  matches: ReadonlyArray<{ teamAId: string; teamBId: string }>,
): string[][] {
  const byId = new Map(sides.map((s) => [s.id, s.playerIds]));
  const placed = new Set<string>();
  const units: string[][] = [];
  for (const m of matches) {
    if (placed.has(m.teamAId) || placed.has(m.teamBId)) continue;
    const a = byId.get(m.teamAId);
    const b = byId.get(m.teamBId);
    if (!a || !b) continue;
    placed.add(m.teamAId);
    placed.add(m.teamBId);
    units.push([...a, ...b]);
  }
  for (const s of sides) if (!placed.has(s.id)) units.push([...s.playerIds]);
  return units;
}

export interface StartSlot {
  groupId: string;
  /** Display time, e.g. "8:10 AM". Empty for a shotgun, which has one time. */
  time: string;
  /** The hole this group starts on. */
  startHole: number;
  /** Shotgun only, and only when the field outgrows the course: "A", "B", then "C" … (`startLetter`). */
  half?: string;
}

/**
 * The letter after a shotgun start hole for its `wave`-th group (0-based): A, B, C … Z, AA, AB …
 * ONE function, so no two groups on a hole can share a label ("1B" twice was B103).
 */
export function startLetter(wave: number): string {
  let n = Math.max(0, Math.floor(wave));
  let out = "";
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

/**
 * The warning for a field bigger than a shotgun usually holds, or "" when it fits. A WARNING, never a
 * refusal (Golf Pro, 22 Nov): the draw goes ahead and the extra groups are labelled C, D ….
 */
export function shotgunOverWarning(groups: number, holes?: number | null, players?: number): string {
  const n = holesPlayed(holes);
  const room = n * 2;
  if (groups <= room) return "";
  // The groups the draw actually made, the same count `startSlots` labels from: a hole gets a C once both its A and B are taken.
  const thirds = Math.min(n, groups - room);
  const who = players === undefined ? `${groups} groups` : `${players} players in ${groups} groups`;
  return `${who} is more than a shotgun usually holds (two groups on each of ${n} holes); ${thirds} ${thirds === 1 ? "hole" : "holes"} will have a third group.`;
}

/**
 * Add `mins` to an "HH:MM" clock time, returning it the way the club writes a
 * time: "8:10 AM" on the 12-hour clock, "08:10" on the 24-hour one — see
 * `usesTwentyFourHourClock`. The result is STORED on the sheet, so it is
 * written in the club's form here rather than converted on every screen.
 */
export function addMinutes(clock: string, mins: number, hour24 = false): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(clock.trim());
  const base = m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : 8 * 60;
  const t = (((base + mins) % (24 * 60)) + 24 * 60) % (24 * 60);
  let h = Math.floor(t / 60);
  const mm = String(t % 60).padStart(2, "0");
  if (hour24) return `${String(h).padStart(2, "0")}:${mm}`;
  const ap = h < 12 ? "AM" : "PM";
  h = h % 12 || 12;
  return `${h}:${mm} ${ap}`;
}

/**
 * Hand each group a time and a starting hole.
 *
 * The groups arrive already in draw order, so this only decides the clock and
 * the tee — the two are coupled, which is the whole reason they are worked out
 * together:
 *
 *  - tee:     one group every interval off the 1st.
 *  - split:   two groups every interval, off the 1st and the 10th. Halves the
 *             time to get a field away, which is why most club events use it.
 *  - shotgun: everyone starts at once, one group per hole. Past the course's
 *             hole count groups double up as 1A/1B — a real and common
 *             arrangement, not an error — and past two a hole, 1C, 1D … (B103).
 */
export function startSlots(
  groups: Group[],
  style: StartStyle,
  opts: { firstTee?: string; interval?: number; holes?: number; hour24?: boolean } = {},
): StartSlot[] {
  const firstTee = opts.firstTee ?? "08:00";
  const interval = Math.max(1, opts.interval ?? 10);
  const holes = holesPlayed(opts.holes);
  const clock = (mins: number) => addMinutes(firstTee, mins, opts.hour24 ?? false);

  if (style === "shotgun") {
    return groups.map((g, i) => {
      const startHole = (i % holes) + 1;
      const wave = Math.floor(i / holes);
      return {
        groupId: g.id,
        time: clock(0),
        startHole,
        ...(groups.length > holes ? { half: startLetter(wave) } : {}),
      };
    });
  }

  if (style === "split") {
    // A nine-hole course has no 10th tee, so a split there is off 1 and 5 —
    // the nearest thing to halfway round.
    const secondTee = holes === 9 ? 5 : 10;
    return groups.map((g, i) => ({
      groupId: g.id,
      time: clock(Math.floor(i / 2) * interval),
      startHole: i % 2 === 0 ? 1 : secondTee,
    }));
  }

  return groups.map((g, i) => ({
    groupId: g.id,
    time: clock(i * interval),
    startHole: 1,
  }));
}

/**
 * WHOLE SIDES IN BOARD ORDER — a pairs round drawn by position (2026-10-10).
 *
 * A side's place is its best-placed member's, which for sides kept from the
 * previous round is the side's own place. Unplaced sides follow, in the order
 * they came; `groupBySides` then packs them into groups without splitting one,
 * and `orderGroups` decides leaders out first or last.
 */
export function sidesByStandings(
  sides: readonly (readonly string[])[],
  positionOf: (playerId: string) => number,
): string[][] {
  return sides
    .map((s, i) => ({ s: [...s], i, pos: Math.min(...s.map(positionOf)) }))
    .sort((a, b) => (a.pos === b.pos ? a.i - b.i : a.pos - b.pos))
    .map((d) => d.s);
}
