/**
 * GROUPS MADE BY HAND: every rule of placing players on a tee sheet nobody has been shown.
 *
 * Pure: it is told the field, who plays together, the size and which groups have begun, and the shuffle's numbers come from the
 * caller. It returns a new sheet, or the sentence that refuses. The times stay with the groups, as in `tee-sheet-moves.ts`.
 *
 * WHO MOVES TOGETHER is a unit: one player, or a side (a match whose two sides fit one group is one unit). A unit is placed whole.
 * Two sides that play each other and do not fit one group are `opponents`, and go out in groups next to each other.
 */

import { orderGroups, groupBySides, startSlots, type StartStyle } from "./draw";
import { flightCountFor } from "./grouping";
import { requestClusters } from "./pairing-requests";
import { GROUP_MOST, marksOf, placeInGroup, type TeeSheet } from "./tee-sheet";
import { applyMove, type SlotLocks } from "./tee-sheet-moves";
import type { Group } from "./types";

export interface ManualUnit {
  ids: readonly string[];
  /** The player's name, or the side's. */
  name: string;
}

export interface ManualWorld {
  /** The round's field (`sheetFieldFor(...).ids`). */
  field: ReadonlySet<string>;
  /** Everybody who can be placed, once. */
  units: readonly ManualUnit[];
  /** Pairs of places in `units`: sides that play each other. */
  opponents: readonly (readonly [number, number])[];
  /** The size chosen for a group, 2 to 4. */
  size: number;
  /** The groups that have begun (`slotLocks`). */
  locks: SlotLocks;
}

type Answer = { ok: true; sheet: TeeSheet } | { ok: false; says: string };

/** How the groups go off, as the draw controls ask it. */
interface SlotOptions {
  firstTee: string;
  interval: number;
  holes: number;
  hour24?: boolean;
}

const nameOf = (sheet: TeeSheet, i: number) => sheet.groups[i].name || `Group ${i + 1}`;
const homeOf = (sheet: TeeSheet, id: string) => sheet.groups.findIndex((g) => g.playerIds.includes(id));
const playing = (unit: ManualUnit, world: ManualWorld) => unit.ids.filter((id) => world.field.has(id));
/** The players of a unit who are in the field and in no group. */
const waiting = (sheet: TeeSheet, unit: ManualUnit, world: ManualWorld) => playing(unit, world).filter((id) => homeOf(sheet, id) < 0);
/** The units in the order they came: the deal that is counted and not kept. */
const asListed = (world: ManualWorld) => world.units.map((_, i) => i);
/** How many of the field are in a group: somebody who has left it leaves a place. */
const inGroup = (sheet: TeeSheet, i: number, world: ManualWorld) => sheet.groups[i].playerIds.filter((id) => world.field.has(id)).length;

/* ---------------------------------------------------------------- the slots */

const blankGroups = (n: number): Group[] => Array.from({ length: n }, (_, i) => ({ id: `g-${i}`, name: "", playerIds: [] }));

/**
 * The sheet to start from: as many groups as Fill needs to send this field out, each with its time and hole, and nobody in them. The
 * automatic draw's own number is where it begins. Fill can need one more (sides that play each other) or one fewer (a player on
 * their own who joins a side).
 */
export function emptyGroupsFor(world: ManualWorld, style: StartStyle, opts: SlotOptions): TeeSheet {
  const units = world.units.map((u) => playing(u, world)).filter((ids) => ids.length > 0 && ids.length <= GROUP_MOST);
  const singles = units.filter((ids) => ids.length === 1).flat();
  const sides = units.filter((ids) => ids.length > 1);
  const drawn = sides.length ? groupBySides(sides, singles, world.size).length : flightCountFor(singles.length, { mode: "perFlight", value: world.size });
  const sheetOf = (count: number): TeeSheet => ({
    savedAt: "",
    startType: style,
    groups: startSlots(blankGroups(count), style, opts).map((s, i) => ({ name: `Group ${i + 1}`, startHole: s.startHole, half: s.half, time: s.time, playerIds: [] })),
    byHand: [],
  });
  const enough = (count: number) => sheetOf(count + groupsShort(sheetOf(count), world));
  const used = deal(enough(drawn), world, asListed(world)).sheet.groups.filter((g) => g.playerIds.length > 0).length;
  return enough(used);
}

/**
 * ONE MORE GROUP, in the next place the start gives that no group has. The groups that are there keep their own times, holes and
 * letters: past a shotgun's hole count only the new one is lettered.
 */
export function addGroup(sheet: TeeSheet, style: StartStyle, opts: SlotOptions): TeeSheet {
  const taken = new Set(sheet.groups.map((g) => `${g.time}|${g.startHole}|${g.half ?? ""}`));
  let place = sheet.groups.length;
  let slot = startSlots(blankGroups(place + 1), style, opts)[place];
  while (taken.has(`${slot.time}|${slot.startHole}|${slot.half ?? ""}`)) {
    place += 1;
    slot = startSlots(blankGroups(place + 1), style, opts)[place];
  }
  // A sheet taken back keeps the names it was printed with, so there may be a Group 4 among three groups.
  const highest = Math.max(sheet.groups.length, ...sheet.groups.map((g) => Number(/^Group (\d+)$/.exec(g.name)?.[1] ?? 0)));
  return { ...sheet, groups: [...sheet.groups, { name: `Group ${highest + 1}`, startHole: slot.startHole, half: slot.half, time: slot.time, playerIds: [] }] };
}

/* ----------------------------------------------------------------- placing */

/** May this unit go in this group? The one answer, for the picker, the press and the menu; when it may not, the sentence to say. */
export function roomFor(sheet: TeeSheet, groupIndex: number, unit: ManualUnit, world: ManualWorld): { ok: true } | { ok: false; says: string } {
  if (!sheet.groups[groupIndex]) return { ok: false, says: "That group isn’t on the sheet." };
  const members = playing(unit, world);
  if (members.length > GROUP_MOST) {
    return { ok: false, says: `This side has ${members.length} players. A group takes four at most. Take one out of the side on Teams.` };
  }
  if (world.locks[groupIndex]) return { ok: false, says: `${world.locks[groupIndex]} Nobody moves into it.` };
  const coming = members.filter((id) => homeOf(sheet, id) !== groupIndex).length;
  const places = GROUP_MOST - inGroup(sheet, groupIndex, world);
  if (coming <= places) return { ok: true };
  if (places <= 0) return { ok: false, says: `${nameOf(sheet, groupIndex)} is full. Choose a group with room.` };
  return { ok: false, says: `${nameOf(sheet, groupIndex)} has ${places} ${places === 1 ? "place" : "places"}. ${unit.name} need ${coming}.` };
}

/**
 * The next group to put somebody in, or null: one that has not begun and is short of the size chosen, else one with a place. Looked for
 * from the one `after`, and then from the top: groups of three go on to the next, and do not come back to the first for a fourth.
 */
export function nextGroupWithRoom(sheet: TeeSheet, world: ManualWorld, after = -1): number | null {
  const order = sheet.groups.map((_, i) => (after + 1 + i) % sheet.groups.length).filter((i) => !world.locks[i]);
  const short = (most: number) => order.find((i) => inGroup(sheet, i, world) < most);
  return short(Math.min(world.size, GROUP_MOST)) ?? short(GROUP_MOST) ?? null;
}

/** Put a unit in a group by hand: from no group, or from another one. Its players carry the hand mark from then on. */
export function placeUnit(sheet: TeeSheet, ids: readonly string[], toGroup: number, world: ManualWorld): Answer {
  const name = world.units.find((u) => ids.every((id) => u.ids.includes(id)))?.name ?? "These players";
  const room = roomFor(sheet, toGroup, { ids, name }, world);
  if (!room.ok) return room;
  let next = sheet;
  const placed = ids.filter((id) => homeOf(sheet, id) >= 0);
  if (placed.length > 0) {
    const moved = applyMove(next, { kind: "side", playerIds: placed, toGroup }, world.field, world.locks);
    if (!moved.ok) return moved;
    next = moved.sheet;
  }
  for (const id of ids.filter((x) => !placed.includes(x))) {
    const put = placeInGroup(next, id, toGroup, world.field);
    if (!put.ok) return put;
    next = put.sheet;
  }
  return { ok: true, sheet: { ...next, byHand: marksOf([...next.byHand, ...ids], next.groups) } };
}

/* -------------------------------------------------- taking players out again */

/** The sheet with only the players `stays` says yes to. A group that has begun is left whole. */
function keepOnly(sheet: TeeSheet, world: ManualWorld, stays: (id: string) => boolean): TeeSheet {
  const groups = sheet.groups.map((g, i) => (world.locks[i] ? g : { ...g, playerIds: g.playerIds.filter(stays) }));
  return { ...sheet, groups, byHand: marksOf(sheet.byHand, groups) };
}

/** Take players out of their group, back among those still to place. Refused out of a group that has begun. */
export function takeOut(sheet: TeeSheet, ids: readonly string[], world: ManualWorld): Answer {
  const begun = ids.map((id) => world.locks[homeOf(sheet, id)]).find(Boolean);
  if (begun) return { ok: false, says: `${begun} Nobody moves out of it.` };
  return { ok: true, sheet: keepOnly(sheet, world, (id) => !ids.includes(id)) };
}

/** Empty every group that has not begun. The groups stay, with their times. */
export function clearAll(sheet: TeeSheet, world: ManualWorld): TeeSheet {
  return keepOnly(sheet, world, () => false);
}

/** Take back what Fill dealt: everybody nobody placed by hand, out of every group that has not begun. */
export function takeBackFill(sheet: TeeSheet, world: ManualWorld): TeeSheet {
  const marked = new Set(sheet.byHand);
  return keepOnly(sheet, world, (id) => marked.has(id));
}

/** How many players in the field were placed by hand. A mark stays on somebody who has since left it, and is not counted. */
export function placedByHand(sheet: TeeSheet, field: ReadonlySet<string>): number {
  return sheet.byHand.filter((id) => field.has(id)).length;
}

/**
 * WHAT STARTING BY HAND OVER THIS SHEET TAKES AWAY, as it is asked before the press (Golf, 1 Jan 2027): how many groups are emptied and
 * how many players wait for a group again, counted of the field. Null where nobody is in a group: there is nothing to ask.
 */
export function handEmptiesAsk(sheet: TeeSheet, field: ReadonlySet<string>): string | null {
  const inEach = sheet.groups.map((g) => g.playerIds.filter((id) => field.has(id)).length).filter((n) => n > 0);
  const players = inEach.reduce((sum, n) => sum + n, 0);
  if (players === 0) return null;
  return `By hand empties ${inEach.length} ${inEach.length === 1 ? "group" : "groups"}, and ${players} ${players === 1 ? "player goes" : "players go"} back to waiting for a group. Empty them?`;
}

/* ------------------------------------------------------------ fill the rest */

/**
 * Deal the units with nobody placed, in the order given, to the group with the fewest players, the earliest on a tie: thirteen at
 * four go 4, 3, 3, 3, as the automatic draw sends them. Nobody already placed is moved, no unit is split, and no group is taken past
 * the size chosen but for two: a side bigger than it has a group to itself, four at most, and in twos the odd player makes a three.
 *
 * The rest of a side somebody has placed go first, to that group. Then the sides whose opponents are placed, beside them, and the
 * sides that play each other, while there are still two empty groups together. Then the biggest units, so a side is not left out by
 * players who would fit anywhere. Last, whoever was dealt a group to themselves joins one with a place: nobody goes out alone who
 * need not (Golf, 8 Dec 2026, ruling 2). Whether anybody is left out never turns on the order.
 */
function deal(sheet: TeeSheet, world: ManualWorld, order: readonly number[]): { sheet: TeeSheet; left: string[] } {
  let cur = sheet;
  const put = (at: number, ids: readonly string[]) => {
    cur = { ...cur, groups: cur.groups.map((g, i) => (i === at ? { ...g, playerIds: [...g.playerIds, ...ids] } : g)) };
  };
  const untouched = (u: ManualUnit) => playing(u, world).every((id) => homeOf(cur, id) < 0);
  const fits = (at: number, unit: ManualUnit) => {
    const shared = cur.groups[at].playerIds.some((id) => world.field.has(id) && !unit.ids.includes(id));
    const most = shared ? Math.min(world.size, GROUP_MOST) : GROUP_MOST;
    return !world.locks[at] && inGroup(cur, at, world) + waiting(cur, unit, world).length <= most;
  };
  const freeFor = (at: number, unit: ManualUnit) => !!cur.groups[at] && inGroup(cur, at, world) === 0 && fits(at, unit);

  for (const unit of world.units.filter((u) => !untouched(u))) {
    const home = homeOf(cur, playing(unit, world).find((id) => homeOf(cur, id) >= 0)!);
    if (fits(home, unit)) put(home, waiting(cur, unit, world));
  }

  const places = cur.groups.map((_, i) => i);
  const matches = [...world.opponents].sort((x, y) => order.indexOf(x[0]) - order.indexOf(y[0])).map(([i, j]) => [world.units[i], world.units[j]]);
  // A side beside its opponents, the later group first: from the last group back, so that no side takes the only place another has.
  const beside = matches
    .filter(([a, b]) => untouched(a) !== untouched(b))
    .map(([a, b]) => (untouched(a) ? [a, b] : [b, a]))
    .map(([out, there]) => ({ out, home: homeOf(cur, playing(there, world).find((id) => homeOf(cur, id) >= 0)!) }));
  for (const { out, home } of beside.sort((x, y) => y.home - x.home)) {
    const at = [home + 1, home - 1].find((i) => freeFor(i, out));
    if (at !== undefined) put(at, waiting(cur, out, world));
  }
  for (const [a, b] of matches.filter(([x, y]) => untouched(x) && untouched(y))) {
    const at = places.find((i) => freeFor(i, a) && freeFor(i + 1, b));
    if (at === undefined) continue;
    put(at, waiting(cur, a, world));
    put(at + 1, waiting(cur, b, world));
  }

  const inAPair = new Set(world.opponents.flat());
  const rest = order.filter((i) => !inAPair.has(i)).map((i) => world.units[i]).filter((u) => playing(u, world).length > 0 && untouched(u));
  for (const unit of rest.sort((x, y) => playing(y, world).length - playing(x, world).length)) {
    const [at] = places.filter((i) => fits(i, unit)).sort((x, y) => inGroup(cur, x, world) - inGroup(cur, y, world) || x - y);
    if (at !== undefined) put(at, playing(unit, world));
  }

  // In twos the automatic draw makes a three of the odd player, where the field has no sides.
  const most = world.size === 2 && world.units.every((u) => playing(u, world).length <= 1) ? 3 : world.size;
  const join = (id: string, from: number) => {
    const company = places.filter((i) => i !== from && !world.locks[i] && inGroup(cur, i, world) > 0 && inGroup(cur, i, world) < most);
    const [at] = company.sort((x, y) => inGroup(cur, x, world) - inGroup(cur, y, world) || x - y);
    if (at === undefined) return;
    cur = { ...cur, groups: cur.groups.map((g, i) => (i === from ? { ...g, playerIds: g.playerIds.filter((x) => x !== id) } : g)) };
    put(at, [id]);
  };
  const dealt = new Set(rest.flatMap((u) => playing(u, world)));
  for (const at of [...places].reverse()) {
    const [only, second] = cur.groups[at].playerIds.filter((id) => world.field.has(id));
    if (only && !second && dealt.has(only)) join(only, at);
  }
  const still = rest.filter((u) => untouched(u)).flatMap((u) => playing(u, world));
  if (still.length === 1) join(still[0], -1);

  return { sheet: cur, left: world.units.flatMap((u) => waiting(cur, u, world)) };
}

/** Fill the rest at random: everybody with no group is dealt to the groups there are. `left` is who no group had room for. */
export function fillTheRest(sheet: TeeSheet, world: ManualWorld, rng: () => number): { sheet: TeeSheet; left: string[] } {
  const units = world.units.map((u, i) => ({ id: String(i), name: u.name, playerIds: [...u.ids] }));
  return deal(sheet, world, orderGroups(units, "random", undefined, rng).map((u) => Number(u.id)));
}

/** Deal again everybody nobody placed by hand. */
export function reshuffle(sheet: TeeSheet, world: ManualWorld, rng: () => number): { sheet: TeeSheet; left: string[] } {
  return fillTheRest(takeBackFill(sheet, world), world, rng);
}

/**
 * How many more groups Fill needs to leave out nobody it can place. Never 0 while somebody is left out whom a group could take: where
 * no number of groups would do (a side whose opponents have full groups on both sides of them) it is 1. A side of five, which no
 * group takes, asks for none.
 */
export function groupsShort(sheet: TeeSheet, world: ManualWorld): number {
  const leftWith = (more: number) => {
    const extra = blankGroups(more).map(() => ({ name: "", startHole: 1, time: "", playerIds: [] }));
    return deal({ ...sheet, groups: [...sheet.groups, ...extra] }, world, asListed(world)).left;
  };
  const now = leftWith(0);
  let needed = 0;
  let fewest = now.length;
  // Two sides that play each other need two groups together, so one more that helps nobody is not the end of it.
  for (let more = 1; fewest > 0 && more <= needed + 2; more += 1) {
    const left = leftWith(more).length;
    if (left < fewest) {
      fewest = left;
      needed = more;
    }
  }
  const couldGo = world.units.some((u) => playing(u, world).length <= GROUP_MOST && u.ids.some((id) => now.includes(id)));
  return needed === 0 && couldGo ? 1 : needed;
}

/* ------------------------------------------------------------------- sides */

/**
 * Partners in different groups: the sentence that refuses the sheet, or null. One side is named by its players (`name`), more are
 * counted. A partner still to be placed is not apart.
 */
export function sideSplitRefusal(sheet: TeeSheet, sides: readonly ManualUnit[]): string | null {
  const split = sides.filter((side) => new Set(side.ids.map((id) => homeOf(sheet, id)).filter((at) => at >= 0)).size > 1);
  if (split.length === 0) return null;
  if (split.length > 1) return `${split.length} sides are split between groups. Put each side in one group.`;
  return `${split[0].name} are a side, but they are in different groups. Put them in one group.`;
}

/** Sides that play each other and do not go out together: one calm line, or null. A caution; nothing is refused over it. */
export function opponentsApartLine(sheet: TeeSheet, world: ManualWorld): string | null {
  for (const [a, b] of world.opponents.map(([i, j]) => [world.units[i], world.units[j]])) {
    const [at, other] = [a, b].map((u) => sheet.groups.findIndex((g) => playing(u, world).some((id) => g.playerIds.includes(id))));
    if (at < 0 || other < 0 || Math.abs(at - other) <= 1) continue;
    const [g, h] = [sheet.groups[at], sheet.groups[other]];
    // Two groups off one hole at one time (a shotgun's A and B) are out together, wherever they stand on the sheet.
    if (g.time === h.time && g.startHole === h.startHole) continue;
    const [where, there] = g.time === h.time ? [nameOf(sheet, at), nameOf(sheet, other)] : [g.time, h.time];
    return `The ${a.name} play the ${b.name}, but their groups (${where} and ${there}) are not next to each other. Move one so they go out together.`;
  }
  return null;
}

/* ------------------------------------------------------------ still to place */

interface OfferedUnit {
  /** The players of the unit with no group. */
  ids: string[];
  name: string;
  /** The others of the field joined to them by a request, whoever made it, placed or not. */
  askedWith: string[];
}

/** The group a picker is open on (null where none is), and who is ticked to go in it. */
export interface BeingMade {
  group: number | null;
  ticked: readonly string[];
}

/**
 * WHO IS STILL TO PLACE, as whole units in the order of the units, with those who asked for each other brought together at the first
 * of them. First of all come those who asked for somebody in the group being made, or ticked for it. `requests` are the round's own
 * pairs (`requestPairs`), [] where nobody asked.
 */
export function unitsOffered(sheet: TeeSheet, world: ManualWorld, requests: readonly [string, string][], making: BeingMade): OfferedUnit[] {
  const clusters = requestClusters(requests, [...world.field]);
  const rows = world.units.flatMap((unit) => {
    const ids = waiting(sheet, unit, world);
    const asked = clusters.filter((c) => c.some((id) => unit.ids.includes(id)));
    return ids.length === 0 ? [] : [{ ids, name: unit.name, askedWith: asked.flat().filter((id) => !unit.ids.includes(id)) }];
  });
  const going = new Set([...making.ticked, ...(making.group === null ? [] : (sheet.groups[making.group]?.playerIds ?? []))]);
  const first = (row: OfferedUnit) => {
    if (row.askedWith.length > 0 && [...row.ids, ...row.askedWith].some((id) => going.has(id))) return -1;
    return Math.min(...rows.flatMap((r, i) => (r === row || r.ids.some((id) => row.askedWith.includes(id)) ? [i] : [])));
  };
  return rows.map((row) => ({ row, at: first(row) })).sort((x, y) => x.at - y.at).map(({ row }) => row);
}
