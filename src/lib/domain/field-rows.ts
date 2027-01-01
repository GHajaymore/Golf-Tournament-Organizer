import { STANDING_TAG, isGuest } from "./entry-standing";
import { hasIndex, indexLabel } from "./handicap-label";

/**
 * WHAT EACH ROW OF THE ONE LIST OF PLAYERS SAYS (S3 of K7, piece E2; the UI/UX Lead's design of 27 Dec 2026, sections 2, 3 and 6).
 *
 * The old Entries screen had three tables (the field, the waiting list, pending approval), each with its own cells. The new room has
 * one list, so what a row says is decided once, here: its three figures, its marks and their order, the order of the rows, what a
 * filter shows and what a search finds. `FieldList` and `FieldRow` draw it and decide nothing.
 *
 * NO RULE IS NEW. A missing index is `hasIndex` and its word in a cell is `indexLabel`'s; a guest is `isGuest`; the tees a player
 * plays with no set of their own are the words the page already hands down (`inheritedTee`). Pure: no clock, no database.
 */

/** Where an entry stands, as `Player.status` holds it. */
export type FieldStatus = "confirmed" | "waitlisted" | "pending" | "withdrawn" | "disqualified";

/** One entry, as the Entries page hands it down. */
export interface FieldPlayer {
  id: string;
  name: string;
  status: FieldStatus;
  handicap: number;
  /** "9" or "18": which index the figure is. */
  handicapType?: string;
  /** ghin | manual | none. "none" is nobody having claimed a figure, which is not a scratch handicap. */
  handicapSource?: string;
  /** The seed, where the format seeds; 0 for none yet. */
  seed: number;
  email?: string;
  /** The set this entry plays from. Null is no set of their own. */
  teeId?: string | null;
  /** The tees this player plays with no set of their own, and whose decision that is: "Red (ladies')". */
  inheritedTee?: string;
  flight?: string;
  /** As stored (`Player.standing`); read only through `entryStanding`. */
  standing?: string;
  phone?: string;
  /** The club a visitor plays from; "" for none. */
  homeClub?: string;
  /** When this entry came off the waitlist, as an ISO string. */
  promotedAt?: string | null;
  /** "Don't show my name on public pages". */
  publicNameWithheld?: boolean;
  /** Another entry of this name, or "". */
  sameNameAs?: string;
  /** A guest who entered themselves and waits: when they asked, who invited them, and the figure they gave. */
  asked?: { at: string; by: string; gave: string };
}

/** The four figures over the list: each shows its own rows. */
export type FieldFilter = "confirmed" | "waitlisted" | "pending" | "no-handicap";

export type FieldMark = "withdrawn" | "disqualified" | "pending" | "waitlisted" | "no-handicap" | "guest";

/** The words of each mark: the app's own names (design, section 4). A mark is always words, never a colour alone. */
export const FIELD_MARK_WORDS: Record<FieldMark, string> = {
  withdrawn: "Withdrawn",
  disqualified: "Disqualified",
  pending: "Pending approval",
  waitlisted: "Waitlisted",
  "no-handicap": "No handicap",
  guest: STANDING_TAG.guest,
};

/** The search box is drawn from this many rows up: under it the whole field is on one screen. */
export const SEARCH_FROM = 13;

/** Still in the field, or asking to be: a withdrawn or disqualified player is neither. */
const inTheField = (p: { status: FieldStatus }): boolean => p.status === "confirmed" || p.status === "waitlisted" || p.status === "pending";

/**
 * A row's marks, in the order they are read: where the entry stands, what it owes, who it is. A player out of the field owes nobody
 * strokes, so "No handicap" is not said of one.
 */
export function fieldMarks(p: FieldPlayer): FieldMark[] {
  const marks: FieldMark[] = [];
  if (p.status !== "confirmed") marks.push(p.status);
  if (inTheField(p) && !hasIndex(p)) marks.push("no-handicap");
  if (isGuest(p)) marks.push("guest");
  return marks;
}

export interface FieldRowsInput {
  players: readonly FieldPlayer[];
  /** The sets a player may be given, to name the one an entry holds. */
  tees: readonly { id: string; name: string }[];
  /** The event's own set, for a player with none of their own and nothing inherited. */
  defaultTeeName: string;
  /** The format seeds: the rows are in seed order and the first cell is the seed. */
  seeded: boolean;
  /** Is there a choice of tees a player at all? Without one the list says nothing of tees. */
  showTees: boolean;
  /** Does the event have flights? */
  showFlight: boolean;
  /** What a player in the field and in no flight is said to have, where they should be in one: "No flight", or in a cup "No team yet". */
  noFlight?: string;
}

export interface FieldRowView {
  id: string;
  player: FieldPlayer;
  /** The first cell: the seed where the format seeds and the player has one, else the place in the whole list. */
  place: number;
  name: string;
  /** Under "Hcp": the figure as a golfer writes it, "(9)" for a nine-hole index, `indexLabel`'s word where there is none. */
  hcp: string;
  /** Under "Tees"; "" where the event says nothing of tees. */
  tees: string;
  /** Under "Flight"; "" for none. */
  flight: string;
  /** A phone's second line: "12.4 · White · Flight A". A missing index is not in it: the mark says so. */
  line: string;
  marks: FieldMark[];
  /** No handicap, and in the field: the lit ground, with the words. */
  lit: boolean;
  /** Pending approval: a ring, with the words. */
  ringed: boolean;
  /** Nothing of this entry is changed from its row: it is out of the field, or it waits for a yes or a no. */
  reads: boolean;
  /** The name of the row's press: "Change Tess Marlow", and its place too where another row has that name. */
  changeName: string;
}

/** A name as a search and a sort read it: no case, no accents, one space between words. */
const plain = (words: string): string =>
  words
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

const byName = (a: FieldPlayer, b: FieldPlayer): number => {
  const [x, y] = [plain(a.name), plain(b.name)];
  // Two of one name keep one order between two draws of the page: by the entry's own id.
  return x < y ? -1 : x > y ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

/** The rows in order: the field first (seeds first where the format seeds, then by name), anybody out of it after. */
function inOrder(players: readonly FieldPlayer[], seeded: boolean): FieldPlayer[] {
  const rank = (p: FieldPlayer) => (!inTheField(p) ? 2 : seeded && p.seed > 0 ? 0 : 1);
  return [...players].sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? a.seed - b.seed : 0) || byName(a, b));
}

/** Every player as a row, in the list's order. */
export function fieldRows({ players, tees, defaultTeeName, seeded, showTees, showFlight, noFlight = "" }: FieldRowsInput): FieldRowView[] {
  const shared = new Map<string, number>();
  for (const p of players) shared.set(plain(p.name), (shared.get(plain(p.name)) ?? 0) + 1);
  return inOrder(players, seeded).map((p, i) => {
    const marks = fieldMarks(p);
    const hcp = indexLabel(p);
    // What this player plays if left alone, in the old screen's words: their flight's set, the course's, or the tournament's.
    const own = p.teeId ? tees.find((t) => t.id === p.teeId)?.name : undefined;
    const teeName = showTees ? own || p.inheritedTee || defaultTeeName || "Tournament's tees" : "";
    const flight = showFlight ? p.flight || (p.status === "confirmed" ? noFlight : "") : "";
    const at = i + 1;
    return {
      id: p.id,
      player: p,
      place: seeded && inTheField(p) && p.seed > 0 ? p.seed : at,
      name: p.name,
      hcp,
      tees: teeName,
      flight,
      line: [hasIndex(p) ? hcp : "", teeName, flight].filter(Boolean).join(" · "),
      marks,
      lit: marks.includes("no-handicap"),
      ringed: p.status === "pending",
      reads: p.status !== "confirmed" && p.status !== "waitlisted",
      changeName: (shared.get(plain(p.name)) ?? 0) > 1 ? `Change ${p.name}, number ${at}` : `Change ${p.name}`,
    };
  });
}

/** The row at the place it has kept: its number, and the number its press is told apart by, never change under a finger. */
export const placedAt = (row: FieldRowView, place: number): FieldRowView =>
  row.place === place ? row : { ...row, place, changeName: row.changeName.replace(/, number \d+$/, `, number ${place}`) };

/** The rows a figure shows. "No handicap" is whoever in the field owes one, confirmed or not. */
const passes = (row: FieldRowView, filter: FieldFilter | null): boolean =>
  filter === null || (filter === "no-handicap" ? row.lit : row.player.status === filter);

/** The rows left by the room's filter and by what is typed in the search box: every word typed is in the one name. */
export function fieldShown(rows: readonly FieldRowView[], filter: FieldFilter | null, typed: string): FieldRowView[] {
  const wanted = plain(typed).split(" ").filter(Boolean);
  return rows.filter((row) => passes(row, filter) && wanted.every((word) => plain(row.name).includes(word)));
}

/** The count over the list: "200 players", or while a filter or a search is on, "Showing 3 of 200". */
export function fieldCount(shown: number, all: number, narrowed: boolean): string {
  return narrowed ? `Showing ${shown} of ${all}` : `${all} ${all === 1 ? "player" : "players"}`;
}

/** A search that finds nobody says what was typed. */
export const nobodyMatches = (typed: string): string => `Nobody matches ${typed.trim()}.`;
