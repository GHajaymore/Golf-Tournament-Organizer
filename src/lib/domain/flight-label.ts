import { teeIdFor } from "./handicap";

/**
 * WHAT A FLIGHT IS CALLED, ON EVERY SCREEN (2026-10-08).
 *
 * A flight has a name. Generating flights stores "A", "B", … (`grouping.ts`),
 * and an organizer may rename one to whatever the club calls it —
 * "Championship", "Seniors", "Ladies" — through `renameGroup`. The Flights
 * screen showed that name. The leaderboard, the public board, the player's
 * own board, the dashboard's flight standings, Registration and Score entry
 * all printed "Flight 1", "Flight 2" by position instead, and messaging
 * printed "Flight " + the name. Four readers, three answers: a member in the
 * club's "Seniors" flight read "Flight 2" beside their name and had no way to
 * know that was them.
 *
 *   ""            → "Flight 1"    nothing set: the position, as before
 *   "A", "2", "AB" → "Flight A"   a bare letter or number is not a name on
 *                                its own — "A" in a column of names reads
 *                                as an initial
 *   "Seniors"     → "Seniors"    the club's own word, as it typed it
 *
 * `index` is the flight's place among the event's FLIGHTS (never a match
 * carrier — see `Group.isCarrier`), counted from 0.
 */
export function flightLabel(name: string | null | undefined, index: number): string {
  const n = (name ?? "").trim();
  if (!n) return `Flight ${index + 1}`;
  if (/^[A-Za-z0-9]{1,2}$/.test(n)) return `Flight ${n}`;
  return n;
}

/**
 * WHICH TEES A FLIGHT PLAYS, FOR THE FLIGHT PICKER (B174).
 *
 * The refusal to move a player onto a flight on other tees says "choose a flight on the same tees"; the picker has to
 * show which flight is on which. Asked of `teeIdFor` — the one resolver the boards use — with no set of a player's own
 * and no ladies' set (a flight is not a woman), so the name here is the set every player placed in it would play, a
 * flight claiming none falling to the tournament's, as on the card. Null where no set resolves.
 */
export function flightTeeName(args: {
  policy: string;
  flightTeeId: string | null | undefined;
  roundTeeId: string | null;
  tees: ReadonlyMap<string, { name: string; courseId?: string | null }>;
  playingAt: string | null | undefined;
}): string | null {
  const id = teeIdFor(args.policy, null, args.flightTeeId, args.roundTeeId, (t) => !args.playingAt || args.tees.get(t)?.courseId === args.playingAt, null);
  return args.tees.get(id)?.name ?? null;
}

/** "Flight B · White tees"; just the flight's name where no tee set is known. */
export function flightOptionLabel(label: string, teeName: string | null | undefined): string {
  const n = (teeName ?? "").trim();
  if (!n) return label;
  return `${label} · ${/\btees?$/i.test(n) ? n : `${n} tees`}`;
}
