import { describe, expect, it } from "vitest";
import { validateTeeSheet, type TeeSheet } from "../domain/tee-sheet";
import { settleSheet, type SlotLocks } from "../domain/tee-sheet-moves";
import {
  addGroup,
  clearAll,
  emptyGroupsFor,
  fillTheRest,
  groupsShort,
  opponentsApartLine,
  placeUnit,
  reshuffle,
  sideSplitRefusal,
  takeBackFill,
  takeOut,
  type ManualUnit,
  type ManualWorld,
} from "../domain/tee-sheet-manual";
import { formGroups } from "../domain/grouping";
import { seededRandom } from "../domain/seeded-random";

/**
 * A TEE SHEET MADE BY HAND, AT EVERY FIELD SIZE, GROUP SIZE, START AND KIND OF SIDE (M1, 28 Dec 2026).
 *
 * The matrix's cell for `tee-sheet-manual.ts`, in a file of its own as the other tee-sheet cells are. What is held is the golf
 * rulings of 8 and 28 Dec, never what the code answers: every figure below is counted off a flat list of ids, or worked by the
 * arithmetic written beside it. The functions under test are pressed, and are never asked for an expectation.
 *
 *   1   after Fill, with the groups it says it is short of, the whole field is on the sheet once and it may be shown
 *   2   nobody is ever in two groups, whatever was pressed, in whatever order
 *   3   a side is never split
 *   4   a player placed by hand stays in their group and their place in it, and keeps the mark
 *   5   four at most in a group, a side included, with no exception (28 Dec, ruling 2); Fill never takes a group past the size
 *       chosen, but for one side bigger than it, which has a group to itself, and one three in twos where the players on their own
 *       are odd (8 Dec, ruling 2: a single has no marker)
 *   6   times, holes, letters and names never move
 *   7   a group that has begun is untouched by everything
 *   8   every state on the way is a good draft, and may be shown exactly when nobody is unplaced and no group is empty
 *   9   nobody goes out alone who need not: a single has no marker (8 Dec, ruling 2; Rule 3.3b)
 *   10  two sides that play each other and do not fit one group are each whole, in groups next to each other (8 Dec, ruling 4)
 */

const FIELDS = [1, 2, 3, 4, 5, 6, 7, 8, 13, 16, 28];
const SIZES = [2, 3, 4];
const STARTS = ["tee", "split", "shotgun"] as const;
const SEEDS = [1, 2, 3];
/** The hole count turns with the seed: it moves only the slots, so each start is met on nine and on eighteen without dealing twice. */
const holesOf = (seed: number) => (seed === 2 ? 18 : 9);
const MOST = 4;

/* ------------------------------------------------------------- the fields */

type Shape = "alone" | "pairs" | "a match of two pairs" | "threes and singles" | "three a side" | "four a side";
const SHAPES: Shape[] = ["alone", "pairs", "a match of two pairs", "threes and singles", "three a side", "four a side"];
/** How many go together, over and over until the field is used up: what is left at the end is a short side. */
const LENGTHS: Record<Shape, number[]> = {
  alone: [1],
  pairs: [2],
  "a match of two pairs": [4],
  "threes and singles": [3, 1],
  "three a side": [3],
  "four a side": [4],
};

function worldOf(n: number, size: number, shape: Shape): ManualWorld {
  const ids = Array.from({ length: n }, (_, i) => `zz-p${String(i + 1).padStart(2, "0")}`);
  const units: ManualUnit[] = [];
  for (let at = 0, k = 0; at < n; k += 1) {
    const take = LENGTHS[shape][k % LENGTHS[shape].length];
    units.push({ ids: ids.slice(at, at + take), name: `zz side ${k + 1}` });
    at += take;
  }
  const opponents: [number, number][] = [];
  // The first against the second, the third against the fourth: only where the two together are more than one group takes.
  if (shape === "three a side" || shape === "four a side") {
    for (let i = 0; i + 1 < units.length; i += 2) if (units[i].ids.length + units[i + 1].ids.length > MOST) opponents.push([i, i + 1]);
  }
  return { field: new Set(ids), units, opponents, size, locks: {} };
}

/* --------------------------------------------- counting, by no route of the code's */

const count = (s: TeeSheet) => s.groups.map((g) => g.playerIds.length);
const onSheet = (s: TeeSheet) => s.groups.flatMap((g) => g.playerIds);
const homes = (s: TeeSheet, id: string) => s.groups.flatMap((g, i) => g.playerIds.filter((x) => x === id).map(() => i));
const homesOfSide = (s: TeeSheet, u: ManualUnit) => [...new Set(u.ids.flatMap((id) => homes(s, id)))];
const slot = (g: TeeSheet["groups"][number]) => `${g.name}|${g.time}|${g.startHole}|${g.half ?? ""}`;
const slots = (s: TeeSheet) => s.groups.map(slot);
const people = (s: TeeSheet) => s.groups.map((g) => g.playerIds.join(","));

/** The nth group's place, by hand: 8:00 and ten minutes a group; two tees go off together; a shotgun is one time and a hole each. */
function placeOf(style: (typeof STARTS)[number], holes: number, i: number, groups: number): string {
  const wait = style === "tee" ? i : style === "split" ? (i - (i % 2)) / 2 : 0;
  const minutes = 8 * 60 + wait * 10;
  if (minutes >= 12 * 60) throw new Error("the sweep has run past noon: say PM by hand");
  const time = `${(minutes - (minutes % 60)) / 60}:${String(minutes % 60).padStart(2, "0")} AM`;
  // On nine holes there is no 10th tee, so the second tee is the 5th.
  const hole = style === "tee" ? 1 : style === "split" ? (i % 2 === 0 ? 1 : holes === 9 ? 5 : 10) : (i % holes) + 1;
  const letter = style === "shotgun" && groups > holes ? "ABCD"[(i - (i % holes)) / holes] : "";
  return `Group ${i + 1}|${time}|${hole}|${letter}`;
}

/** Frozen through and through, so a function that writes on the sheet it was handed throws. */
function still(s: TeeSheet): TeeSheet {
  s.groups.forEach((g) => {
    Object.freeze(g.playerIds);
    Object.freeze(g);
  });
  Object.freeze(s.groups);
  Object.freeze(s.byHand);
  return Object.freeze(s);
}

const optsOf = (holes: number) => ({ firstTee: "08:00", interval: 10, holes });
const withMore = (s: TeeSheet, more: number, style: (typeof STARTS)[number], holes: number) => {
  let out = s;
  for (let i = 0; i < more; i += 1) out = addGroup(out, style, optsOf(holes));
  return still(out);
};

/** What is wrong with a sheet at ANY moment: twice, a stranger, a side in two groups, five in a group, a mark on nobody. */
function wrongWith(s: TeeSheet, w: ManualWorld): string[] {
  const out: string[] = [];
  const all = onSheet(s);
  if (new Set(all).size !== all.length) out.push("somebody is in two groups (2)");
  if (all.some((id) => !w.field.has(id))) out.push("somebody from outside the field (1)");
  if (w.units.some((u) => homesOfSide(s, u).length > 1)) out.push("a side is split (3)");
  if (count(s).some((n) => n > MOST)) out.push("more than four in a group (5)");
  if (new Set(s.byHand).size !== s.byHand.length || s.byHand.some((id) => !all.includes(id))) out.push("a hand mark twice, or on somebody in no group (4)");
  const split = sideSplitRefusal(s, w.units);
  if (split !== null) out.push(`a sheet with no side split is refused: ${split}`);
  const draft = validateTeeSheet(s, w.field, "draft");
  if (draft.length > 0) out.push(`refused as a draft: ${draft[0]} (8)`);
  const mayShow = all.length === w.field.size && count(s).every((n) => n > 0);
  if ((validateTeeSheet(s, w.field, "publish").length === 0) !== mayShow) out.push(`publish says ${mayShow ? "no to a whole sheet" : "yes to a part-built one"} (8)`);
  return out;
}

/** Can this field go out with nobody alone, no side split and no group past `size` but for one big side? Worked from the sides alone. */
function nobodyNeedGoAlone(w: ManualWorld): boolean {
  const single = w.units.filter((u) => u.ids.length === 1).length;
  // Singles pair off among themselves; an odd one makes a three, where the size takes three, or joins a side with a place left.
  if (single % 2 === 0 || (single >= 3 && w.size >= 3)) return true;
  return w.units.some((u) => u.ids.length > 1 && u.ids.length < w.size);
}

/**
 * The cells the second red row below names (kind, size, field), kept out of the sweep so that another fault there is still seen.
 * THE BUILDER IS TO EMPTY THIS LIST with the change that cures the row, so that the sweep holds these cells too.
 */
const LEFT_ALONE: [Shape, number, number][] = [];

type Marks = "nobody" | "one group" | "half the sides" | "everybody";
const MARKS: Marks[] = ["nobody", "one group", "half the sides", "everybody"];

/** The secretary's own presses, into groups chosen by counting heads here. The last group first, so the marks are not where Fill begins. */
function byHand(start: TeeSheet, w: ManualWorld, marks: Marks, most: number, more: (s: TeeSheet) => TeeSheet): TeeSheet {
  if (marks === "nobody") return start;
  const chosen = marks === "half the sides" ? w.units.filter((_, i) => i % 2 === 0) : w.units;
  let s = start;
  for (const u of chosen) {
    const open = s.groups.map((g, i) => ({ i, room: Math.max(most, u.ids.length) - g.playerIds.length })).filter((g) => g.room >= u.ids.length);
    let at = marks === "one group" ? open.find((g) => g.i === s.groups.length >> 1)?.i : open.at(-1)?.i;
    if (at === undefined && marks === "one group") break;
    if (at === undefined) {
      s = more(s);
      at = s.groups.length - 1;
    }
    const put = placeUnit(s, u.ids, at, w);
    if (!put.ok) throw new Error(`a side with room was refused: ${put.says}`);
    s = still(put.sheet);
  }
  return s;
}

describe("a tee sheet made by hand, at every field size, group size, start and kind of side", () => {
  const seen = { cells: 0, manyGroups: 0, lettered: 0, oddSide: 0, eight: 0, begun: 0, pastTheSize: 0, short: 0, shown: 0, waits: 0, neighbours: 0 };

  for (const shape of SHAPES) {
    it(`${shape}: hand marks, then Fill`, () => {
      const wrong: string[] = [];
      for (const n of FIELDS) for (const size of SIZES) for (const style of STARTS) for (const marks of MARKS) for (const seed of SEEDS) {
        const holes = holesOf(seed);
        const w = worldOf(n, size, shape);
        const cell = `${n} players in ${size}s, ${style}, ${holes} holes, ${marks} by hand, seed ${seed}`;
        const say = (what: string | string[]) => [what].flat().forEach((x) => wrong.push(`${cell}: ${x}`));
        const empty = still(emptyGroupsFor(w, style, optsOf(holes)));
        if (onSheet(empty).length > 0) say("the empty sheet has somebody in it");
        empty.groups.forEach((g, i) => slot(g) !== placeOf(style, holes, i, empty.groups.length) && say(`group ${i + 1} begins at ${slot(g)} (6)`));

        // One seed in three the groups are packed to four by hand, whatever the size chosen: she may, and Fill then adds nobody there.
        const marked = byHand(empty, w, marks, seed === 3 ? MOST : size, (s) => withMore(s, 1, style, holes));
        const mine = [...marked.byHand];
        say(wrongWith(marked, w));

        const short = groupsShort(marked, w);
        const ready = withMore(marked, short, style, holes);
        const dealt = fillTheRest(ready, w, seededRandom(seed));
        const s = still(dealt.sheet);
        say(wrongWith(s, w));

        // 1. Everybody once. The one who may still wait is a side whose opponents she placed by hand with nobody's room beside them.
        const waiting = [...w.field].filter((id) => !onSheet(s).includes(id));
        if ([...dealt.left].sort().join() !== [...waiting].sort().join()) say("Fill does not say who it left out (1)");
        const across = new Set(w.opponents.flatMap(([a, b]) => [[a, b], [b, a]]).flatMap(([a, b]) => (mine.includes(w.units[b].ids[0]) ? w.units[a].ids : [])));
        if (waiting.some((id) => !across.has(id))) say(`${waiting.length} left out, with the groups it asked for (1)`);
        if (waiting.length === 0) {
          const shown = settleSheet(s, w.field, {}, false).sheet;
          if ([...onSheet(shown)].sort().join() !== [...w.field].sort().join()) say("the field is not on the sheet that would be shown, once each (1)");
          const no = validateTeeSheet(shown, w.field, "publish");
          if (no.length > 0) say(`refused to players: ${no[0]} (1)`);
          seen.shown += 1;
        } else seen.waits += 1;
        // It asks for no group it could do without: with one fewer somebody more is left.
        if (short > 0) {
          const fewer = fillTheRest(withMore(marked, short - 1, style, holes), w, seededRandom(seed)).left.length;
          if (fewer <= waiting.length) say(`asked for ${short} more groups and needed fewer (1)`);
          seen.short += 1;
        }

        // 4. She put them there: the same group, the same place in it, the same marks.
        ready.groups.forEach((g, i) => g.playerIds.forEach((id, at) => s.groups[i].playerIds[at] !== id && say(`${id}, placed by hand, was moved (4)`)));
        if (s.byHand.join() !== mine.join()) say("Fill changed the hand marks (4)");
        // 5. A group Fill added to is within the size, or is one side and nobody else. In twos, where the players
        // on their own are odd in number, the odd one makes a three with two of the others: once, and never else. Those in a group
        // she packed past two herself are not counted: the rest pair off, or they do not. (Five, with one alone and two together by
        // hand: the two left over are even, and it is still 3 and 2.)
        const onTheirOwn = (id: string) => w.units.some((u) => u.ids.length === 1 && u.ids[0] === id);
        const packed = ready.groups.filter((g) => g.playerIds.length > 2).flatMap((g) => g.playerIds);
        let threes = size === 2 && [...w.field].filter((id) => onTheirOwn(id) && !packed.includes(id)).length % 2 === 1 ? 1 : 0;
        s.groups.forEach((g, i) => {
          if (g.playerIds.length === ready.groups[i].playerIds.length || g.playerIds.length <= size) return;
          if (threes === 1 && g.playerIds.length === 3 && g.playerIds.every(onTheirOwn)) threes = 0;
          else if (!w.units.some((u) => g.playerIds.every((id) => u.ids.includes(id)))) say(`Fill made a group of ${g.playerIds.length} (5)`);
        });
        // 6. The slots.
        if (slots(s).join() !== slots(ready).join() || slots(ready).slice(0, empty.groups.length).join() !== slots(empty).join()) say("a time, hole, letter or name changed (6)");
        if (new Set(s.groups.map((g) => `${g.time}|${g.startHole}|${g.half ?? ""}`)).size !== s.groups.length) say("two groups are off one tee at one time (6)");

        // 9, for a sheet nobody touched. The cells left out are the red row's below, one by one.
        if (marks === "nobody" && n >= 5 && !LEFT_ALONE.some(([sh, z, m]) => sh === shape && z === size && m === n) && nobodyNeedGoAlone(w) && count(s).includes(1)) say(`somebody goes out alone: ${count(s)} (9)`);
        // Dealt to the fewest first, players on their own come out level, the longer groups first: n shared over the groups there are.
        if (marks === "nobody" && shape === "alone") {
          const g = s.groups.length;
          const level = s.groups.map((_, i) => (n - (n % g)) / g + (i < n % g ? 1 : 0));
          if (count(s).join() !== level.join()) say(`${count(s)}, not ${level} (9)`);
        }

        // 10. Each side whole, in two groups that are neighbours; and the caution has nothing to say of them.
        for (const [a, b] of w.opponents) {
          if (mine.includes(w.units[a].ids[0]) && mine.includes(w.units[b].ids[0])) continue;
          const [x, y] = [homesOfSide(s, w.units[a]), homesOfSide(s, w.units[b])];
          if (x.length === 0 || y.length === 0) continue;
          if (x.length !== 1 || y.length !== 1 || Math.abs(x[0] - y[0]) !== 1) say(`two sides that play each other are in groups ${x} and ${y} (10)`);
          if (opponentsApartLine(s, { ...w, opponents: [[a, b]] }) !== null) say("neighbours are called apart (10)");
          seen.neighbours += 1;
        }

        // 7. The first group with players has begun: Fill, Reshuffle, Clear and Take back all leave it as it is.
        const begun = marked.groups.findIndex((g) => g.playerIds.length > 0);
        if (begun >= 0) {
          const locks: SlotLocks = { [begun]: "zz teed off." };
          const shut = { ...w, locks };
          const after = [fillTheRest(ready, shut, seededRandom(seed)).sheet, reshuffle(s, shut, seededRandom(seed + 10)).sheet, clearAll(s, shut), takeBackFill(s, shut)];
          [ready, s, s, s].forEach((from, k) => after[k].groups[begun].playerIds.join() !== from.groups[begun].playerIds.join() && say(`a group that has begun changed, press ${k + 1} (7)`));
          seen.begun += 1;
        }

        seen.cells += 1;
        seen.manyGroups += s.groups.length > 1 ? 1 : 0;
        seen.lettered += s.groups.some((g) => g.half === "B") ? 1 : 0;
        seen.oddSide += w.units.some((u) => u.ids.length !== w.units[0].ids.length) ? 1 : 0;
        seen.eight += w.opponents.some(([a, b]) => w.units[a].ids.length + w.units[b].ids.length === 8) ? 1 : 0;
        seen.pastTheSize += count(marked).some((c) => c > size) ? 1 : 0;
      }
      expect(wrong.slice(0, 12), `${wrong.length} wrong`).toEqual([]);
    });
  }

  it("CONTROL: the sweep met more than one group, letters, an odd side, eight in a match, a begun group, a hand-packed one, a wait and a whole sheet", () => {
    expect(seen.cells).toBe(FIELDS.length * SIZES.length * STARTS.length * MARKS.length * SEEDS.length * SHAPES.length);
    for (const [what, times] of Object.entries(seen)) expect(times, `the sweep never met: ${what}`).toBeGreaterThan(20);
  });

  /**
   * ANY ORDER OF PRESSES. Twenty presses a walk, drawn from a seed: put, move, take out, fill, reshuffle, clear, take back, one more
   * group, and half way a group begins. Whether a put may go is worked here, from heads counted off the sheet.
   */
  const pressed = { put: 0, refused: 0, fill: 0, reshuffle: 0, clear: 0, "take out": 0, "take back": 0, "one more": 0, begun: 0 };
  for (const shape of SHAPES) {
    it(`${shape}: any presses in any order leave a sheet that is right`, () => {
      const wrong: string[] = [];
      for (const n of FIELDS) for (const size of SIZES) for (const style of STARTS) for (const seed of SEEDS) {
        const rng = seededRandom(seed * 1000 + n * 10 + size);
        const pick = (m: number) => Math.min(m - 1, Math.floor(rng() * m));
        let w = worldOf(n, size, shape);
        let s = still(emptyGroupsFor(w, style, optsOf(9)));
        const trail: string[] = [];
        const say = (what: string) => wrong.push(`${n} players in ${size}s, ${style}, seed ${seed}, after ${trail.slice(-4).join(", ")}: ${what}`);
        for (let step = 0; step < 20; step += 1) {
          const before = s;
          const stays = new Set(s.byHand);
          const begun = Object.keys(w.locks).map(Number);
          const press = (["put", "put", "put", "take out", "fill", "reshuffle", "clear", "take back", "one more"] as const)[pick(9)];
          if (step === 10) {
            const at = s.groups.findIndex((g) => g.playerIds.length > 0);
            if (at >= 0) {
              w = { ...w, locks: { [at]: "zz has a card in." } };
              pressed.begun += 1;
              begun.push(at);
            }
          }
          const u = w.units[pick(w.units.length)];
          const to = pick(s.groups.length);
          trail.push(press === "put" ? `${u.name} to ${to + 1}` : press);
          if (press === "put") {
            const from = homesOfSide(s, u);
            const others = s.groups[to].playerIds.filter((id) => !u.ids.includes(id)).length;
            const may = !begun.includes(to) && !from.some((i) => begun.includes(i)) && others + u.ids.length <= MOST;
            const put = placeUnit(s, u.ids, to, w);
            if (put.ok !== may) say(`${may ? "a side with room was refused" : "a side was let in that may not go"}`);
            if (put.ok) {
              s = put.sheet;
              if (!u.ids.every((id) => homes(s, id).join() === String(to) && s.byHand.includes(id))) say("the side is not where it was put, with its marks");
              // Nobody but the side is touched.
              const rest = (x: TeeSheet) => x.groups.map((g) => g.playerIds.filter((id) => !u.ids.includes(id)).join(","));
              if (rest(before).join("|") !== rest(s).join("|")) say("somebody else was moved by a put");
              pressed.put += 1;
            } else {
              if (put.says.length === 0) say("refused with no words");
              pressed.refused += 1;
            }
          } else if (press === "take out") {
            const from = homesOfSide(s, u);
            const out = takeOut(s, u.ids, w);
            if (out.ok === from.some((i) => begun.includes(i))) say("taking out asks the group that has begun, and only it (7)");
            if (out.ok) {
              s = out.sheet;
              if (u.ids.some((id) => homes(s, id).length > 0 || s.byHand.includes(id))) say("taken out and still there");
              if (onSheet(s).length !== onSheet(before).length - (from.length > 0 ? u.ids.length : 0)) say("a take out took somebody else");
              pressed[press] += 1;
            }
          } else {
            s =
              press === "fill" ? fillTheRest(s, w, rng).sheet
              : press === "reshuffle" ? reshuffle(s, w, rng).sheet
              : press === "clear" ? clearAll(s, w)
              : press === "take back" ? takeBackFill(s, w)
              : addGroup(s, style, optsOf(9));
            pressed[press] += 1;
          }
          still(s);
          wrongWith(s, w).forEach(say);
          // 6. No press but One more group changes a slot, and it only adds.
          if (slots(s).slice(0, before.groups.length).join() !== slots(before).join() || s.groups.length !== before.groups.length + (press === "one more" ? 1 : 0)) say("a slot changed (6)");
          if (new Set(slots(s)).size !== s.groups.length) say("two groups with one place (6)");
          // 7. A group that has begun.
          for (const i of begun) if (people(s)[i] !== people(before)[i]) say("a group that has begun changed (7)");
          if (press === "clear" && s.groups.some((g, i) => g.playerIds.length > 0 && !begun.includes(i))) say("Clear left somebody");
          if (press === "take back" && onSheet(s).some((id) => !stays.has(id) && !begun.includes(homes(s, id)[0]))) say("Take back left somebody nobody placed");
          if (press === "fill" || press === "reshuffle" || press === "take back") {
            // 4. The same group, in the same order among themselves: Reshuffle lifts out whoever Fill had dealt in before them.
            const hand = (x: TeeSheet) => x.groups.map((g) => g.playerIds.filter((id) => stays.has(id)).join(",")).join("|");
            if (hand(s) !== hand(before) || s.byHand.join() !== before.byHand.join()) say(`${press} moved somebody placed by hand, or a mark (4)`);
            if (press === "fill" && s.groups.some((g, i) => before.groups[i].playerIds.some((id, at) => g.playerIds[at] !== id))) say("Fill moved somebody already placed (4)");
          }
        }
      }
      expect(wrong.slice(0, 12), `${wrong.length} wrong`).toEqual([]);
    });
  }

  it("CONTROL: the walks made every press, met refusals, and had a group begin", () => {
    for (const [what, times] of Object.entries(pressed)) expect(times, `no walk ever met: ${what}`).toBeGreaterThan(100);
  });

  /* --------------------------------------------- the two ways of drawing agree */

  /** The sheet as the screen would make it with nobody placed: the groups the field needs, any it is short of, and Fill. */
  const filled = (w: ManualWorld, seed = 1) => {
    const start = emptyGroupsFor(w, "tee", optsOf(18));
    return fillTheRest(withMore(start, groupsShort(start, w), "tee", 18), w, seededRandom(seed)).sheet;
  };
  const drawn = (n: number, size: number) =>
    formGroups([...worldOf(n, size, "alone").field].map((id, i) => ({ id, name: id, handicap: 10, seed: i + 1 })), "random", { mode: "perFlight", value: size }, (i) => `g${i}`, seededRandom(1)).map((g) => g.playerIds.length);

  it("in threes and in fours Fill sends out the same sizes as the automatic draw, for every field from 1 to 40 (8 Dec, ruling 2)", () => {
    const apart: string[] = [];
    for (let n = 1; n <= 40; n += 1) for (const size of [3, 4]) {
      if (count(filled(worldOf(n, size, "alone"))).join() !== drawn(n, size).join()) apart.push(`${n} in ${size}s: ${count(filled(worldOf(n, size, "alone")))}, drawn ${drawn(n, size)}`);
    }
    expect(apart).toEqual([]);
    expect(drawn(13, 4), "CONTROL: the draw itself is 4, 3, 3, 3").toEqual([4, 3, 3, 3]);
  });
  it("RED: an odd field in twos goes out as the automatic draw sends it, five as 3 and 2, and nobody alone (8 Dec, ruling 2)", () => {
    // Five in twos: 2 and 2 and one over. The draw makes a three of the last; a group of one has no marker.
    expect(drawn(5, 2), "CONTROL: the automatic draw").toEqual([3, 2]);
    expect([3, 5, 7, 13].map((n) => count(filled(worldOf(n, 2, "alone"))).join())).toEqual(["3", "3,2", "3,2,2", "3,2,2,2,2,2"]);
  });
  it("RED: a player with no side is not sent out alone where a side has a place for them (invariant 9)", () => {
    // Five in pairs, in threes: 2, 2 and one over, and a pair with one more is three. So 3 and 2; Fill deals 2, 2, 1.
    const alone: string[] = [];
    for (const shape of SHAPES) for (const size of SIZES) for (const n of FIELDS.filter((x) => x >= 5)) {
      const w = worldOf(n, size, shape);
      const s = filled(w);
      if (nobodyNeedGoAlone(w) && count(s).includes(1)) alone.push(`${shape}, ${n} in ${size}s: ${count(s)}`);
    }
    expect(alone).toEqual([]);
  });

  it("one partner placed by hand: Fill brings the other to that group, or leaves them waiting; never to another", () => {
    const wrong: string[] = [];
    const met = { joined: 0, waits: 0 };
    for (const n of FIELDS.filter((x) => x >= 4)) for (const size of SIZES) for (const company of [0, 1, 2, 3]) for (const seed of SEEDS) {
      const w = worldOf(n, size, "pairs");
      const [first, ...rest] = w.units;
      // The group she put them in, with `company` others of the field beside them: whole pairs, or one of a pair more.
      const beside = rest.flatMap((u) => u.ids).slice(0, company);
      let s = still(emptyGroupsFor(w, "tee", optsOf(18)));
      for (const id of [first.ids[0], ...beside]) {
        const put = placeUnit(s, [id], 0, w);
        if (!put.ok) throw new Error(put.says);
        s = still(put.sheet);
      }
      const after = fillTheRest(withMore(s, 2, "tee", 18), w, seededRandom(seed));
      for (const u of w.units) if (homesOfSide(after.sheet, u).length > 1) wrong.push(`${n} in ${size}s with ${company} beside: ${u.name} split`);
      if (Math.max(...count(after.sheet)) > MOST) wrong.push(`${n} in ${size}s with ${company} beside: a fifth`);
      const mate = homes(after.sheet, first.ids[1]);
      // She was one of `company + 1`: her partner makes one more, and may where that is still within the size (a pair alone always may).
      const room = company === 0 || company + 2 <= size;
      if (room && mate.join() !== "0") wrong.push(`${n} in ${size}s with ${company} beside: a partner with a place was not brought to it`);
      if (mate.length === 0 && !after.left.includes(first.ids[1])) wrong.push(`${n} in ${size}s: a partner left out and not said`);
      met[mate.length === 0 ? "waits" : "joined"] += 1;
    }
    expect(wrong).toEqual([]);
    expect(met.joined).toBeGreaterThan(20);
    expect(met.waits, "CONTROL: a full group was met").toBeGreaterThan(20);
  });
});
