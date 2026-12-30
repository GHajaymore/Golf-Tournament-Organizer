import { bracketSizeFor } from "./bracket";
import { flightHasGone } from "./flight-of-one";
import { flightLabel } from "./flight-label";
import { lowerIndexFirst } from "./lower-index";
import { nameKey } from "./tournament-name";

/**
 * A KNOCKOUT IN SEVERAL FLIGHTS: dividing a big match-play field into brackets
 * before a ball is struck.
 *
 * A club match play with a hundred entries is not one bracket of 128 with
 * twenty-eight byes. It is flighted — a Championship flight for the low
 * handicaps, then a First flight, a Second — and each flight is its own
 * straight knockout: lose and you are out (Ajay, 2026-10-11: "it should be pure
 * knockouts"). Until this module the app's only step past one bracket was
 * `split`, two flights by qualifying rank (`bracket.ts`).
 *
 * This is the arithmetic and nothing else: how a field of N can be divided,
 * who goes where by a stated criterion, and what happens when the organizer
 * moves somebody. It draws no matches — each flight's players, in seed order,
 * are handed to `buildBracket` exactly as a single bracket's are, so byes fall
 * to the top seeds by the same general numerical draw the Committee Procedures
 * set out for match play (Section 5G(1)).
 *
 * TWO THINGS IT REFUSES TO MAKE, because a knockout cannot contain them:
 *
 *  - a flight of ONE. One player has nobody to play; `matrix.test.ts` has held
 *    "no flight of one" since the day a two-player event was drawn into two.
 *    A cut made again, or players who leave, can still LEAVE a flight with one:
 *    she may then be moved, or recorded as its winner (`flight-of-one.ts`).
 *  - a bye against a bye. A bracket's size is the next power of two above its
 *    field, so it always has more players than byes, and every first-round tie
 *    has at least one person in it.
 *
 * WHAT IT DOES NOT DO: a plate. Nobody drops from one flight into another;
 * `plate` mode in `bracket.ts` is a different arrangement and stays what it is.
 */

/** How the field is divided. */
export type FlightCriterion =
  /** Lowest handicap index first: the Championship flight is the best players. */
  | "handicap"
  /** The tournament's own flights: each one becomes a bracket, whatever its size. */
  | "flights"
  /** Dealt at random, so every bracket is a cross-section. Repeatable from its seed. */
  | "random"
  /** By a qualifying round the club has ALREADY played. Never required: this is a knockout from entry. */
  | "qualifying";

export const FLIGHT_CRITERIA: Array<{ key: FlightCriterion; label: string; blurb: string }> = [
  { key: "handicap", label: "By handicap", blurb: "Lowest handicaps in the Championship flight, then the First flight, and so on. The usual way." },
  { key: "flights", label: "By the flights you already have", blurb: "Each of the tournament's flights becomes its own bracket." },
  { key: "random", label: "Evenly, at random", blurb: "Every bracket a cross-section of the field. The same draw every time you look at it." },
  { key: "qualifying", label: "By qualifying score", blurb: "Best qualifiers in the Championship flight. Only where a qualifying round has been played." },
];

/**
 * "By the flights you already have" once a qualifying round has placed the field (the Golf Professional's ruling G3, 22 Dec
 * 2026): each flight is seeded by the medal, not by handicap, so the choice says so where it is made. Not where a round scored
 * by hand decides the order, which is handicap order (build 2's ruling), nor before anybody has played.
 */
export const FLIGHTS_SEEDED_BY_QUALIFYING = "Each of your flights is its own knockout, seeded by the qualifying scores.";

export function isFlightCriterion(v: string): v is FlightCriterion {
  return v === "handicap" || v === "flights" || v === "random" || v === "qualifying";
}

/** One entrant, with what each criterion needs. */
export interface FlightEntrant {
  id: string;
  name: string;
  /** Null when the club has not given one: such a player sorts after everybody who has. */
  handicapIndex: number | null;
  /** The tournament flight they are already in, by name; null or "" for none. */
  flight?: string | null;
  /** 1 = best. Null when no qualifying round has placed them. */
  qualifyingRank?: number | null;
}

/** One bracket of a plan. */
export interface FlightBracket {
  name: string;
  /** In seed order: the first is the top seed, and the byes are theirs first. */
  playerIds: string[];
  /** Places in the bracket: the next power of two at or above the field, at least two. */
  size: number;
  /** Places nobody fills. Always fewer than the players. */
  byes: number;
  /** Rounds to win it: a bracket of 16 is four. */
  rounds: number;
  /**
   * Left with fewer than two by a cut made again after the field was divided (G4, 22 Dec 2026, `planHolding`), by players who
   * left (`planWithoutLeavers`) or by its last player moved out (24 Dec 2026): kept as it is until the organizer divides the
   * field again or puts somebody in it. Only the app writes it; a plan stored with a flight of one and no such mark is still
   * no plan. One with NOBODY in it keeps its number, because the results of the flights after it are filed under theirs.
   */
  cutShort?: true;
  /**
   * Who a cut made again after the field was divided took out of this flight (G4, 22 Dec 2026, `planHolding`), so staff are
   * told "Eve missed the cut as it now stands, so Eve is no longer in Flight B's draw" after the write has taken him out.
   * Kept through a move, a reseed or a rename; gone when the organizer divides the field again, and nobody now in the flight
   * is in it. Only the app writes it, and it never puts anybody in a draw.
   */
  cutOut?: string[];
}

/** What a flight keeps of the cut through a move, a reseed or the round trip through the stored plan. */
interface FlightMarks {
  cutShort?: boolean;
  cutOut?: readonly string[];
}
const marksOf = (b: FlightBracket): FlightMarks => ({ cutShort: !!b.cutShort, cutOut: b.cutOut });

/** One way to divide a field, before anybody is put in it. */
export interface FlightShape {
  /** Players in each bracket, first bracket first. Adds up to the field. */
  counts: number[];
  /** Places left empty across every bracket. */
  byes: number;
  /** The shape an organizer is shown first. Exactly one per list. */
  recommended: boolean;
  /** In a club's words: "6 flights of 16 and one of 4". */
  label: string;
}

/**
 * The most brackets a shape may have and still be the one recommended. Past
 * eight a club is running more prize tables than rounds; such shapes are still
 * offered, never suggested.
 */
export const MOST_FLIGHTS_SUGGESTED = 8;

/** Bracket sizes a field is divided into. A flight of four is two rounds; of 64, six. */
const FLIGHT_SIZES = [64, 32, 16, 8] as const;

const ORDINALS = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth", "Ninth", "Tenth", "Eleventh", "Twelfth"];

/**
 * What the brackets are called, top first, the way a club writes them on the
 * sheet: the Championship flight, then the First, the Second. One bracket has
 * no flights to tell apart and is simply the draw.
 */
export function flightNames(count: number): string[] {
  if (count <= 0) return [];
  if (count === 1) return ["Main draw"];
  const out = ["Championship flight"];
  // Past the twelfth the words run out, and a flight is numbered the way every screen numbers one.
  for (let i = 1; i < count; i += 1) out.push(i <= ORDINALS.length ? `${ORDINALS[i - 1]} flight` : flightLabel("", i));
  return out;
}

function bracketOf(name: string, playerIds: string[], marks: FlightMarks = {}): FlightBracket {
  const size = bracketSizeFor(playerIds.length);
  const cutOut = [...new Set(marks.cutOut ?? [])].filter((id) => !playerIds.includes(id));
  return {
    name,
    playerIds,
    size,
    byes: size - playerIds.length,
    rounds: Math.log2(size),
    ...(marks.cutShort && playerIds.length < 2 ? { cutShort: true as const } : {}),
    ...(cutOut.length > 0 ? { cutOut } : {}),
  };
}

function byesFor(counts: number[]): number {
  return counts.reduce((n, c) => n + (bracketSizeFor(c) - c), 0);
}

/**
 * Full flights of `size` from the top, and the players left over as a last,
 * smaller flight of their own.
 *
 * That is how a club does it — "six flights of sixteen and one of four" — and
 * it wastes no places: the full flights have no byes at all. A remainder of
 * ONE or TWO is the exception. One cannot be a flight, and two is a single
 * match called a flight; either is shared with the flight above, the two
 * splitting what they hold between them.
 */
export function topDownCounts(n: number, size: number): number[] {
  if (n < 2 || size < 2) return [];
  const full = Math.floor(n / size);
  const rest = n - full * size;
  if (full === 0) return [n];
  const counts: number[] = Array.from({ length: full }, () => size);
  if (rest === 0) return counts;
  if (rest >= 3) return [...counts, rest];
  const shared = size + rest;
  counts.pop();
  return [...counts, Math.ceil(shared / 2), Math.floor(shared / 2)];
}

function describe(counts: number[]): string {
  if (counts.length === 1) return `One bracket of ${counts[0]}`;
  // Runs of the same size, in order: [16,16,16,4] reads "3 flights of 16 and one of 4".
  const runs: Array<{ size: number; times: number }> = [];
  for (const c of counts) {
    const last = runs[runs.length - 1];
    if (last && last.size === c) last.times += 1;
    else runs.push({ size: c, times: 1 });
  }
  const parts = runs.map((r, i) => {
    const many = r.times === 1 ? "one" : String(r.times);
    return i === 0 ? `${r.times === 1 ? "One flight" : `${r.times} flights`} of ${r.size}` : `${many} of ${r.size}`;
  });
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * The ways a field of `n` can be divided, for the organizer to choose between.
 *
 * Always offered: one bracket. Then, for each flight size the field is larger
 * than, full flights from the top with the remainder as a last flight. Each
 * says how many places it leaves empty, because that is what the choice costs:
 * a bye is a player with no match in the first round.
 *
 * ONE is recommended: the fewest empty places among the shapes with no more
 * than eight brackets, and of those the one with the fewest brackets — more
 * rounds of golf for everybody, fewer prize tables. A field too small to
 * divide (under sixteen) is one bracket and nothing else is suggested.
 *
 * Fewer than two players is not a knockout, and the list is empty.
 */
export function proposeShapes(n: number): FlightShape[] {
  if (!Number.isInteger(n) || n < 2) return [];
  const seen = new Set<string>();
  const shapes: Array<Omit<FlightShape, "recommended">> = [];
  const add = (counts: number[]) => {
    if (counts.length === 0 || counts.some((c) => c < 2)) return;
    const key = counts.join(",");
    if (seen.has(key)) return;
    seen.add(key);
    shapes.push({ counts, byes: byesFor(counts), label: describe(counts) });
  };
  add([n]);
  if (n >= 16) for (const size of FLIGHT_SIZES) if (n > size) add(topDownCounts(n, size));

  const eligible = shapes.filter((s) => s.counts.length <= MOST_FLIGHTS_SUGGESTED);
  const best = [...eligible].sort((a, b) => a.byes - b.byes || a.counts.length - b.counts.length)[0] ?? shapes[0];
  return shapes.map((s) => ({ ...s, recommended: s === best }));
}

/**
 * A repeatable shuffle. The draw an organizer is shown must be the draw they
 * get when they press the button, and the one a player sees an hour later, so
 * "at random" is a function of a seed the tournament keeps — never of the
 * clock or of `Math.random`.
 */
export function seededOrder<T>(items: T[], seed: string): T[] {
  // FNV-1a over the seed, then mulberry32: small, well spread, and the same in every engine.
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let state = h >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const byName = (a: FlightEntrant, b: FlightEntrant) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/** Best first by handicap index; a player with none sorts after everybody who has one. */
function byHandicap(a: FlightEntrant, b: FlightEntrant): number {
  return lowerIndexFirst(a.handicapIndex, b.handicapIndex) || byName(a, b);
}

function byQualifying(a: FlightEntrant, b: FlightEntrant): number {
  const ra = a.qualifyingRank ?? null;
  const rb = b.qualifyingRank ?? null;
  if (ra === null && rb === null) return byHandicap(a, b);
  if (ra === null) return 1;
  if (rb === null) return -1;
  return ra - rb || byHandicap(a, b);
}

export interface FlightPlan {
  criterion: FlightCriterion;
  brackets: FlightBracket[];
}

export type FlightPlanResult = { ok: true; plan: FlightPlan } | { ok: false; error: string };

/**
 * Put the field into brackets.
 *
 * `counts` is the shape chosen (from `proposeShapes`, or the organizer's own
 * numbers). It is ignored for `flights`, where the tournament's flights ARE the
 * shape. Inside each bracket the players stand in seed order by the same
 * criterion, so the top seed of every flight is its best player and the byes,
 * if it has any, are theirs.
 *
 * `random` deals the shuffled field round the brackets in turn, so the sizes
 * asked for are kept and no bracket gets a run of the shuffle to itself; the
 * order inside each is then the order dealt. That is a draw BY LOT, not a
 * seeding: the byes fall to whoever the lot dealt first, on the places the
 * numerical draw spreads through every quarter, and the draw prints no seed
 * numbers (`drawsSeeded`; the golf professional's ruling of 2026-10-23,
 * `an-unseeded-draw-gives-byes-by-lot.test.ts`).
 *
 * Refused, with the reason in words an organizer can act on: a shape that does
 * not add up to the field, a bracket of one, `qualifying` when somebody has no
 * qualifying place, and `flights` when a flight holds a single player.
 */
export function planFlights(
  entrants: FlightEntrant[],
  criterion: FlightCriterion,
  counts: number[],
  seed = "",
): FlightPlanResult {
  const ids = new Set(entrants.map((e) => e.id));
  if (ids.size !== entrants.length) return { ok: false, error: "The same player is in the field twice." };
  if (entrants.length < 2) return { ok: false, error: "A knockout needs at least two players." };

  if (criterion === "flights") {
    const order: string[] = [];
    const groups = new Map<string, FlightEntrant[]>();
    for (const e of entrants) {
      const key = (e.flight ?? "").trim();
      if (!groups.has(key)) {
        groups.set(key, []);
        order.push(key);
      }
      groups.get(key)!.push(e);
    }
    if (groups.has("") && groups.size > 1) {
      return { ok: false, error: `${groups.get("")!.length} of the field are in no flight yet. Put them in one, or divide the field another way.` };
    }
    const named = order.filter((k) => k !== "");
    if (named.length === 0) return { ok: false, error: "This tournament has no flights to divide by." };
    const single = named.find((k) => groups.get(k)!.length < 2);
    if (single !== undefined) return { ok: false, error: `${single} has one player, who would have nobody to play.` };
    // Seeded by the qualifying order where a round placed them, by handicap only where none did (the Golf Professional's
    // ruling G3, 22 Dec 2026): dividing by flights changes which draw a player is in, not how the draw is seeded.
    return {
      ok: true,
      plan: { criterion, brackets: named.map((k) => bracketOf(k, [...groups.get(k)!].sort(byQualifying).map((e) => e.id))) },
    };
  }

  if (counts.length === 0 || counts.some((c) => !Number.isInteger(c))) return { ok: false, error: "Say how many players each bracket holds." };
  if (counts.some((c) => c < 2)) return { ok: false, error: "A bracket of one has nobody to play." };
  const total = counts.reduce((a, b) => a + b, 0);
  if (total !== entrants.length) {
    return { ok: false, error: `The brackets hold ${total} and the field is ${entrants.length}.` };
  }
  if (criterion === "qualifying" && entrants.some((e) => (e.qualifyingRank ?? null) === null)) {
    return { ok: false, error: "Not everybody has a qualifying place. Divide by handicap instead, or finish the qualifying round." };
  }

  const names = flightNames(counts.length);
  if (criterion === "random") {
    const dealt: string[][] = counts.map(() => []);
    let at = 0;
    for (const e of seededOrder([...entrants].sort(byName), seed)) {
      // the next bracket that still has room, going round
      let tries = 0;
      while (dealt[at].length >= counts[at] && tries < counts.length) {
        at = (at + 1) % counts.length;
        tries += 1;
      }
      dealt[at].push(e.id);
      at = (at + 1) % counts.length;
    }
    return { ok: true, plan: { criterion, brackets: dealt.map((p, i) => bracketOf(names[i], p)) } };
  }

  const ordered = [...entrants].sort(criterion === "qualifying" ? byQualifying : byHandicap);
  const brackets: FlightBracket[] = [];
  let from = 0;
  counts.forEach((c, i) => {
    brackets.push(bracketOf(names[i], ordered.slice(from, from + c).map((e) => e.id)));
    from += c;
  });
  return { ok: true, plan: { criterion, brackets } };
}

/**
 * The organizer moves one player to another bracket.
 *
 * They go to the FOOT of the bracket they join — its last seed — because the
 * seeding above them was earned by the criterion and a hand-placed player has
 * no claim on a bye; `planReseeded` is there for the organizer who wants otherwise.
 * Both brackets are resized: a flight of sixteen that gains one is a bracket of
 * thirty-two with fifteen byes, and the plan says so rather than hiding it.
 *
 * Refused when it would leave the bracket they come from with one player. Its LAST player may be moved (ruling of 24 Dec
 * 2026): the flight then has nobody in it and has gone, and it keeps its place in the plan, because the results of the
 * flights after it are filed under their numbers. Nobody is moved into a flight that has gone.
 */
export function planWithPlayerMoved(plan: FlightPlan, playerId: string, toIndex: number): FlightPlanResult {
  const fromIndex = plan.brackets.findIndex((b) => b.playerIds.includes(playerId));
  if (fromIndex < 0) return { ok: false, error: "That player is not in this draw." };
  if (toIndex < 0 || toIndex >= plan.brackets.length) return { ok: false, error: "There is no such bracket." };
  if (toIndex === fromIndex) return { ok: true, plan };
  const from = plan.brackets[fromIndex];
  const to = plan.brackets[toIndex];
  if (to.playerIds.length === 0) return { ok: false, error: flightHasGone(to.name) };
  const left = from.playerIds.filter((id) => id !== playerId);
  if (left.length === 1) {
    return { ok: false, error: `${from.name} would be left with one player, who would have nobody to play.` };
  }
  const brackets = plan.brackets.map((b, i) => {
    if (i === fromIndex) return bracketOf(b.name, left, { ...marksOf(b), cutShort: true });
    if (i === toIndex) return bracketOf(b.name, [...b.playerIds, playerId], marksOf(b));
    return b;
  });
  return { ok: true, plan: { ...plan, brackets } };
}

/**
 * The organizer sets a bracket's seeding by hand: the same players, in the
 * order given. Anything else — a player added, dropped or named twice — is
 * refused, so a reseed can never quietly change who is in the flight.
 */
export function planReseeded(plan: FlightPlan, bracketIndex: number, order: string[]): FlightPlanResult {
  const b = plan.brackets[bracketIndex];
  if (!b) return { ok: false, error: "There is no such bracket." };
  // "Each once" is its own test only for a flight that was STORED with somebody in it twice (a plan is
  // never tidied on the way in): there, a list as long as the flight and naming everybody in it can
  // still swap one of the pair for a second copy of somebody else.
  const want = new Set(order);
  if (want.size !== order.length || order.length !== b.playerIds.length || b.playerIds.some((id) => !want.has(id))) {
    return { ok: false, error: "A seeding has to list the same players, each once." };
  }
  const brackets = plan.brackets.map((x, i) => (i === bracketIndex ? bracketOf(x.name, [...order], marksOf(x)) : x));
  return { ok: true, plan: { ...plan, brackets } };
}

/**
 * Rename a bracket. A blank name is refused: a flight nobody can name cannot be put on a sheet. Two spaces for one are the same
 * name, so it is kept with one and compared that way (Golf ruling, 20 Dec 2026).
 */
export function planRenamed(plan: FlightPlan, bracketIndex: number, name: string): FlightPlanResult {
  const clean = name.replace(/\s+/g, " ").trim();
  if (!plan.brackets[bracketIndex]) return { ok: false, error: "There is no such bracket." };
  if (!clean) return { ok: false, error: "Give the bracket a name." };
  if (plan.brackets.some((b, i) => i !== bracketIndex && nameKey(b.name) === nameKey(clean))) {
    return { ok: false, error: `There is already a bracket called ${clean}.` };
  }
  return { ok: true, plan: { ...plan, brackets: plan.brackets.map((b, i) => (i === bracketIndex ? { ...b, name: clean } : b)) } };
}

/**
 * THE PLAN AS THE TOURNAMENT KEEPS IT.
 *
 * One bracket's draw is a flat list of ids, written down by the first recorded
 * result (`parseBracketDraw`). A knockout in flights cannot be kept that way:
 * who is in which flight is the organizer's own arrangement — a criterion, then
 * people moved by hand — and a flat list re-divided on every read would undo
 * every one of those moves. So the whole plan is kept, in the same column, as
 * an object marked `v: 2`; the old reader answers null for it, and this one
 * answers null for a flat list, so neither can mistake the other's value.
 *
 * It is kept from the moment the organizer divides the field, not from the
 * first result: the division IS the draw.
 */
export function serializeFlightPlan(plan: FlightPlan): string {
  return JSON.stringify({
    v: 2,
    criterion: plan.criterion,
    flights: plan.brackets.map((b) => ({
      name: b.name,
      playerIds: b.playerIds,
      ...(b.cutShort ? { cutShort: true } : {}),
      ...(b.cutOut?.length ? { cutOut: b.cutOut } : {}),
    })),
  });
}

/**
 * Null on anything it cannot read as a plan: empty, malformed, a flat list, an
 * unknown criterion, no flights, a flight with no name or fewer than two
 * players. A plan that cannot be read is no plan — the field is shown undivided
 * and the organizer divides it again — which is recoverable. A plan half-read
 * would put people in a draw nobody made.
 *
 * It does NOT tidy what it reads: a player listed twice stays twice, exactly as
 * `parseBracketDraw` leaves a flat draw alone, because removing one would move
 * everybody after them to another seed.
 */
export function parseFlightPlan(json: string | null | undefined): FlightPlan | null {
  if (!json) return null;
  try {
    const raw = JSON.parse(json) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const o = raw as { v?: unknown; criterion?: unknown; flights?: unknown };
    if (o.v !== 2 || typeof o.criterion !== "string" || !isFlightCriterion(o.criterion)) return null;
    if (!Array.isArray(o.flights) || o.flights.length === 0) return null;
    const brackets: FlightBracket[] = [];
    for (const f of o.flights as unknown[]) {
      if (!f || typeof f !== "object") return null;
      const { name, playerIds, cutShort, cutOut } = f as { name?: unknown; playerIds?: unknown; cutShort?: unknown; cutOut?: unknown };
      if (typeof name !== "string" || !name.trim() || !Array.isArray(playerIds)) return null;
      const ids = playerIds.filter((v): v is string => typeof v === "string" && v.trim() !== "");
      if ((ids.length < 2 && cutShort !== true) || ids.length !== playerIds.length) return null;
      // Who a cut made again took out: a mark to read, never a player in the draw, so anything not a list of ids is no mark.
      const out = Array.isArray(cutOut) ? cutOut.filter((v): v is string => typeof v === "string" && v.trim() !== "") : [];
      brackets.push(bracketOf(name.trim(), ids, { cutShort: cutShort === true, cutOut: out }));
    }
    return { criterion: o.criterion, brackets };
  } catch {
    return null;
  }
}

/**
 * Who in the field is in no flight, and who in a flight has left the field.
 *
 * A plan is made on one day and the field moves after it: somebody enters
 * late, somebody withdraws. Neither is tidied silently. A late entrant is in no
 * flight until the organizer puts them in one — the screen says how many — and
 * a player who has withdrawn STAYS in their flight and is beaten by walkover,
 * which is what the Committee Procedures give for a draw already made (6G(2):
 * the opponent wins by default) and what
 * the single-bracket draw has always done.
 */
export function planAgainstField(plan: FlightPlan, fieldIds: string[]): { unplaced: string[]; departed: string[] } {
  const placed = new Set(plan.brackets.flatMap((b) => b.playerIds));
  const field = new Set(fieldIds);
  return {
    unplaced: fieldIds.filter((id) => !placed.has(id)),
    departed: [...placed].filter((id) => !field.has(id)),
  };
}

/**
 * Put a player who is in no flight into one — a late entry. They join at the
 * foot, like anybody moved by hand. Refused for somebody already in the draw,
 * and for a flight with nobody in it any more.
 */
export function planWithPlayerAdded(plan: FlightPlan, playerId: string, toIndex: number): FlightPlanResult {
  if (plan.brackets.some((b) => b.playerIds.includes(playerId))) return { ok: false, error: "That player is already in the draw." };
  if (toIndex < 0 || toIndex >= plan.brackets.length) return { ok: false, error: "There is no such bracket." };
  if (plan.brackets[toIndex].playerIds.length === 0) return { ok: false, error: flightHasGone(plan.brackets[toIndex].name) };
  const brackets = plan.brackets.map((b, i) => (i === toIndex ? bracketOf(b.name, [...b.playerIds, playerId], marksOf(b)) : b));
  return { ok: true, plan: { ...plan, brackets } };
}

/**
 * The plan with each bracket holding the players given for it, in the order given, its size and byes worked again: how a
 * division follows a cut made again (`flightsAsTheCutStands`). A bracket handed the players it holds is kept as it was;
 * one left with fewer than two is marked `cutShort`, so it is read back until the organizer divides the field again. Who
 * was taken out is kept on it (`cutOut`), so the flights panel can say so after the write.
 */
export function planHolding(plan: FlightPlan, playerIds: readonly (readonly string[])[]): FlightPlan {
  const brackets = plan.brackets.map((b, i) => {
    const now = playerIds[i] ?? b.playerIds;
    if (now.length === b.playerIds.length && now.every((id, k) => id === b.playerIds[k])) return b;
    return bracketOf(b.name, [...now], { cutShort: true, cutOut: [...(b.cutOut ?? []), ...b.playerIds.filter((id) => !now.includes(id))] });
  });
  return { ...plan, brackets };
}

/**
 * The plan with the flights that players LEAVING before the draw was published have left short (ruling of 24 Dec 2026): a flight
 * that now holds one player still in the field is a flight of one, and one that holds none has gone. A flight with two or more
 * still to play is left exactly as it stands, whoever has left it still in it, and so is every flight nobody has left.
 *
 * `stillIn` is everybody still in the field. Not asked once the draw stands: from then a player who leaves keeps the place, and
 * the tie is a walkover.
 */
export function planWithoutLeavers(plan: FlightPlan, stillIn: readonly string[]): FlightPlan {
  const field = new Set(stillIn);
  const brackets = plan.brackets.map((b) => {
    const now = b.playerIds.filter((id) => field.has(id));
    if (now.length >= 2 || now.length === b.playerIds.length) return b;
    return bracketOf(b.name, now, { cutShort: true, cutOut: b.cutOut });
  });
  return { ...plan, brackets };
}

/**
 * HOW THE FLIGHTS ARE MADE AGAIN ONCE A CUT MADE AGAIN HAS MOVED WHO IS IN THEM: the one answer, for the panel's press, for the
 * words beside it and for the refusal of a close (review of 24 Dec 2026, F2).
 *
 * `press` is the one that works: "divide" is Divide again, "draw" is Draw again (a division at random), and "start" is Start again,
 * where the flights cannot be made again as they were and the organizer chooses afresh. `counts` is what the press sends.
 *
 * The shape kept is the one the organizer chose, so it is looked for in what each flight held: its players who are still in the
 * field; those with the places of whoever the cut took out; those with the places of whoever has left; and all three. The one
 * offered is the first the server would take, because it is asked the server's own rule (`planFlights`): a press shown here is
 * never one refused. A cut to another number of players fits none of them, and no new shape is made up for the organizer.
 */
export interface DividedAgain {
  press: "divide" | "draw" | "start";
  criterion: FlightCriterion;
  counts: number[];
}

export function dividedAgainAs(plan: FlightPlan, entrants: FlightEntrant[]): DividedAgain {
  const { criterion, brackets } = plan;
  const here = new Set(entrants.map((e) => e.id));
  // A flight that has gone (nobody in it, and nobody's place to give it back) is no part of the shape.
  const places = (cut: boolean, left: boolean): number[] =>
    brackets
      .map((b) => {
        const inIt = b.playerIds.filter((id) => here.has(id)).length;
        const cutOut = cut ? (b.cutOut ?? []).length : 0;
        return inIt + cutOut + (left ? b.playerIds.length - inIt : 0);
      })
      .filter((n) => n > 0);
  const shapes = criterion === "flights" ? [[]] : [places(false, false), places(true, false), places(false, true), places(true, true)];
  const counts = shapes.find((s) => planFlights(entrants, criterion, s).ok);
  if (!counts) return { press: "start", criterion, counts: [] };
  return { press: criterion === "random" ? "draw" : "divide", criterion, counts };
}

/**
 * THE FLIGHTS PANEL'S SENTENCE, PICKED BY THE DRAW LOCK'S REASON (J13 finding 2).
 * The panel no longer works out "are the flights fixed" itself: the Bracket hands
 * it `locks.draw` (the machine's one answer, the one its banner draws), and this
 * words it. Null = open: the flights can still be moved until the first result.
 */
export function flightsNote(lockBy: "results" | "completed" | null): string {
  if (lockBy === "results") return "Results are in, so the flights are fixed. Each is its own knockout.";
  if (lockBy === "completed") return "This tournament is completed, so the flights are fixed. Each is its own knockout.";
  return "Each is its own knockout. You can move players, reseed and rename until the first result is recorded.";
}
