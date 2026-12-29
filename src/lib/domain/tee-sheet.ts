/**
 * The tee sheet as a saved thing.
 *
 * A draw that lives only in the organizer's browser is a draft nobody agreed
 * to: regenerated on every visit, gone on refresh, invisible to the field.
 * Saving it makes it a fact — who plays with whom, off which tee, at what
 * time — and publishing it is the separate act of telling the field, because
 * a draft draw is the organizer's until they say otherwise.
 *
 * Stored as one JSON unit: a sheet is replaced wholesale on regenerate and
 * read as a unit, never queried relationally.
 */

export interface TeeSheetGroup {
  name: string;
  startHole: number;
  /** Shotgun overflow: "A", "B", "C" … when groups share a start hole (`startLetter`). */
  half?: string;
  /** Display time, e.g. "8:10 AM". */
  time: string;
  playerIds: string[];
}

export interface TeeSheet {
  /** ISO timestamp of when the organizer saved it. */
  savedAt: string;
  /** tee | split | shotgun — display only; the truth is in the slots. */
  startType: string;
  groups: TeeSheetGroup[];
  /** The players somebody put in their group by hand, in the order they were put. Never an id that is in no group. */
  byHand: string[];
}

/**
 * How a saved sheet's field went off, for the builder to start a re-draw from.
 *
 * `startType` was stored on every sheet and read back by nothing, so Re-draw
 * on a shotgun sheet opened on "One tee" — and moving two players quietly
 * changed how the whole field starts. One tee is the answer where there is
 * no sheet, or the stored word is not a way of starting.
 */
export function startStyleOf(stored: string | null | undefined): "tee" | "split" | "shotgun" {
  return stored === "split" || stored === "shotgun" ? stored : "tee";
}

/** The hand marks that mean something: each player who is in a group, once, in the order given. */
export function marksOf(marks: readonly string[], groups: readonly TeeSheetGroup[]): string[] {
  const placed = new Set(groups.flatMap((g) => g.playerIds));
  return [...new Set(marks)].filter((id) => placed.has(id));
}

/** Parse stored JSON. Null for anything that isn't a sheet — never throws. */
export function parseTeeSheet(json: string): TeeSheet | null {
  if (!json.trim()) return null;
  try {
    const raw = JSON.parse(json) as TeeSheet;
    if (!raw || !Array.isArray(raw.groups)) return null;
    const groups = raw.groups
      .filter((g) => g && Array.isArray(g.playerIds))
      .map((g) => ({
        name: String(g.name ?? ""),
        startHole: Number.isInteger(g.startHole) && g.startHole >= 1 ? g.startHole : 1,
        half: typeof g.half === "string" && /^[A-Z]{1,2}$/.test(g.half) ? g.half : undefined,
        time: String(g.time ?? ""),
        playerIds: g.playerIds.filter((id) => typeof id === "string" && id.length > 0),
      }));
    return {
      savedAt: typeof raw.savedAt === "string" ? raw.savedAt : "",
      startType: typeof raw.startType === "string" ? raw.startType : "tee",
      groups,
      // A sheet stored before there were marks has none.
      byHand: marksOf(Array.isArray(raw.byHand) ? raw.byHand : [], groups),
    };
  } catch {
    return null;
  }
}

/**
 * THE MOST PLAYERS A GROUP TAKES: four. A group takes four at most; nobody puts
 * a fifth player into a group on the morning, and a sheet with five in one is
 * refused at save and publish (`groupSizeRefusal`, the one sentence). A single
 * stays allowed (an odd field or a withdrawal leaves one; the committee appoints
 * a marker, Rule 3.3b). A group drawn as a twosome still has room for two.
 */
export const GROUP_MOST = 4;

/**
 * THE ONE SIZE CHECK, for save and for publish: the first group holding more than
 * four of `field`, in words with the way out, or null. Only players in `field` are
 * counted (a withdrawn player still stored in a draft is not); a stranger is refused
 * by `validateTeeSheet`, once, in its own words.
 */
export function groupSizeRefusal(sheet: TeeSheet, field: ReadonlySet<string>): string | null {
  for (const g of sheet.groups) {
    const inField = g.playerIds.filter((id) => field.has(id)).length;
    if (inField > GROUP_MOST) {
      const over = inField - GROUP_MOST;
      return `${g.name || "A group"} has ${inField} players. A group takes four at most. Move ${over === 1 ? "one" : `${over}`} to another group.`;
    }
  }
  return null;
}

/** "3 players have no group." for a refusal, the Publish box and the line under it: how many of a round's field a sheet leaves out. */
export function noGroupWords(n: number): string {
  return n === 1 ? "1 player has no group." : `${n} players have no group.`;
}

/** The way out, for one player or more: "Put each in a group". */
export const putInAGroup = (n: number) => `Put ${n === 1 ? "them" : "each"} in a group`;

/** Said when a sheet is kept from players because somebody has no group on it: the count, and the way out. */
export function unplacedRefusal(n: number): string {
  return `${noGroupWords(n)} ${putInAGroup(n)}, or draw the sheet again.`;
}

/**
 * MAY PLAYERS SEE THIS SHEET? Not while anybody in the round's field has no group on it, however it was drawn (golf ruling 1,
 * 28 Dec 2026). The refusal, or null. Nothing else is asked: a stored player who has left the field never holds a sheet back.
 */
export function publishRefusal(sheet: TeeSheet, fieldIds: ReadonlySet<string>): string | null {
  const unplaced = undrawnOn(sheet, [...fieldIds]).length;
  return unplaced > 0 ? unplacedRefusal(unplaced) : null;
}

/**
 * Whether a sheet can be saved, as a draft or to be shown to players.
 *
 * The checks are the ones that make a sheet wrong on the day: a player drawn
 * twice tees off in two places at once; a player who isn't in the field is a
 * name nobody can find. A DRAFT may be half made: groups with nobody in them
 * and players with no group are asked about only when players are to see it.
 */
export function validateTeeSheet(sheet: TeeSheet, fieldIds: ReadonlySet<string>, use: "draft" | "publish"): string[] {
  const problems: string[] = [];
  const seen = new Map<string, string>();
  const unplaced = use === "publish" ? publishRefusal(sheet, fieldIds) : null;
  if (unplaced) problems.push(unplaced);
  // Counted on the field it is given, as `placeInGroup` and the moves count (`sheetFieldFor`).
  const tooMany = groupSizeRefusal(sheet, fieldIds);
  if (tooMany) problems.push(tooMany);
  for (const g of sheet.groups) {
    if (use === "publish" && g.playerIds.length === 0) problems.push(`${g.name || "A group"} has nobody in it.`);
    for (const id of g.playerIds) {
      if (!fieldIds.has(id)) {
        problems.push(`${g.name || "A group"} includes a player who isn't in the confirmed field.`);
        continue;
      }
      const already = seen.get(id);
      if (already) {
        problems.push(`A player appears in both ${already} and ${g.name || "another group"}.`);
      } else {
        seen.set(id, g.name || "a group");
      }
    }
  }
  if (sheet.groups.length === 0) problems.push("The sheet has no groups.");
  return problems;
}

/**
 * Which groups the tee-sheet screen shows: the SHEET OF RECORD once one has
 * been saved, and the draw being made only while the organizer is re-drawing.
 *
 * It always showed the draw — a fresh, seeded shuffle on every visit — even
 * over a published sheet. So the secretary opening Tee sheet on the morning
 * read "Séamus · Group 6 · 8:50" while Séamus had been told Group 1 at 8:10,
 * and the printed cards ("from the saved sheet") on the same page said 8:10
 * too. The one line admitting it — "regenerating here only changes the
 * preview" — reads as a note about pressing a button, not as "these are not
 * the times" (walked 2026-09-27).
 */
export function sheetOnScreen(
  saved: readonly TeeSheetGroup[],
  preview: readonly TeeSheetGroup[],
  redrawing: boolean,
): { source: "saved" | "preview"; groups: readonly TeeSheetGroup[] } {
  return !redrawing && saved.length > 0
    ? { source: "saved", groups: saved }
    : { source: "preview", groups: preview };
}

/**
 * Whether two sheets send the same people off the same tee at the same time —
 * names aside, since "Group 3" is a label and not a fact anybody acts on.
 */
export function sameSheet(a: readonly TeeSheetGroup[], b: readonly TeeSheetGroup[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((g, i) => {
    const h = b[i];
    return (
      g.startHole === h.startHole &&
      (g.half ?? "") === (h.half ?? "") &&
      g.time === h.time &&
      g.playerIds.length === h.playerIds.length &&
      g.playerIds.every((id, j) => id === h.playerIds[j])
    );
  });
}

/** A sheet's printed time ("12:45 PM", "8:10 AM", "13:05") as minutes after midnight, or null. */
export function minutesOfTeeTime(display: string): number | null {
  const m = /^\s*(\d{1,2}):(\d{2})\s*([AaPp][Mm])?\s*$/.exec(display);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2]);
  const ampm = m[3]?.toUpperCase();
  if (ampm === "PM" && h < 12) h += 12;
  if (ampm === "AM" && h === 12) h = 0;
  return h < 24 && min < 60 ? h * 60 + min : null;
}

/**
 * THE FIRST TEE AND THE INTERVAL A RE-DRAW STARTS FROM — the saved sheet's own.
 *
 * A re-draw opened at 8:00 and ten minutes whatever the sheet said, so changing
 * one thing about a sheet off at 12:45 at nine-minute intervals meant typing
 * both back in, and a re-draw saved without noticing moved the whole field to
 * the morning (the eve of the first real tournament, 2026-10-17). Read off the
 * first two groups from the same tee; a time this cannot read leaves the
 * default, which is what happened before.
 */
export function drawTimesFrom(saved: readonly TeeSheetGroup[]): { firstTee?: string; interval?: number } {
  const first = saved[0];
  const start = first ? minutesOfTeeTime(first.time) : null;
  if (start === null) return {};
  const pad = (n: number) => String(n).padStart(2, "0");
  const out: { firstTee?: string; interval?: number } = { firstTee: `${pad(Math.floor(start / 60))}:${pad(start % 60)}` };
  const next = saved.slice(1).find((g) => g.startHole === first.startHole && (g.half ?? "") === (first.half ?? ""));
  const then = next ? minutesOfTeeTime(next.time) : null;
  if (then !== null && then > start) out.interval = then - start;
  return out;
}

/**
 * THE LINE UNDER THE DRAW CONTROLS — what the organizer is looking at, and
 * whether the players have it.
 *
 * Found on the eve of the first real tournament (2026-10-17): straight after
 * "Save & publish" it read "Published to players — this is a new draw, not the
 * saved sheet, until you save it." The draw on screen WAS the sheet just
 * published; the line asked only whether the controls were open, not whether
 * what they showed differed from what was saved. Asked of the groups now.
 */
export function sheetStatusLine(s: { published: boolean; onScreenIsSaved: boolean }): string {
  const what = s.published ? "Published to players" : "Saved as a draft";
  return s.onScreenIsSaved
    ? `${what} — this is the sheet ${s.published ? "they have" : "you saved"}.`
    : `${what} — the draw below is new and not saved. ${s.published ? "Players still have the published sheet" : "The saved sheet is unchanged"} until you save this one.`;
}

/**
 * THE HOLE A MATCH WENT OFF: the start of the group the sheet puts its players in, as a position on the card; 1 where
 * there is no sheet or none of them is on it. Read off the SAVED sheet, published or not: saving it is the committee
 * saying where each group starts, and publishing only tells the field. Players split over two groups (a sheet changed
 * by hand) take the group most of them are in.
 */
export function startHoleOfMatch(sheet: TeeSheet | null, playerIds: readonly string[]): number {
  let best = 1;
  let most = 0;
  for (const g of sheet?.groups ?? []) {
    const here = g.playerIds.filter((id) => playerIds.includes(id)).length;
    if (here > most) {
      most = here;
      best = g.startHole;
    }
  }
  return best;
}

/** The group a player is drawn in, for "your tee time" on their dashboard. */
export function groupForPlayer(sheet: TeeSheet, playerId: string): TeeSheetGroup | null {
  return sheet.groups.find((g) => g.playerIds.includes(playerId)) ?? null;
}

/**
 * A published sheet measured against the field as it stands now.
 *
 * `validateTeeSheet` runs when a sheet is published and never again, so the
 * sheet is a snapshot of a field that keeps moving. Withdraw a player on the
 * Wednesday and their id stays in the stored JSON: the group prints with three
 * names and a gap, the player still sees a tee time for a tournament they left,
 * and nothing anywhere says the sheet is out of date. The same drift the
 * messaging design was shaped to avoid — a stored list of people going stale
 * against a membership that changed.
 *
 * Deliberately reports rather than repairs. Rewriting a published sheet
 * underneath a committee is worse than telling them it needs republishing:
 * they may want to move somebody up rather than leave a three-ball, and that
 * is a decision about the draw, not a data-integrity chore.
 */
export interface TeeSheetDrift {
  /** Ids in the sheet that are no longer in the confirmed field. */
  departed: string[];
  /** Confirmed players the sheet does not place anywhere. */
  undrawn: string[];
  /** Groups left short by a departure, by name. */
  shortGroups: string[];
  /** True when the sheet no longer matches the field at all. */
  stale: boolean;
}

export function teeSheetDrift(sheet: TeeSheet, confirmedIds: Set<string>): TeeSheetDrift {
  const departed: string[] = [];
  const shortGroups: string[] = [];
  const drawn = new Set<string>();

  for (const g of sheet.groups) {
    let lost = 0;
    for (const id of g.playerIds) {
      if (confirmedIds.has(id)) {
        drawn.add(id);
      } else {
        departed.push(id);
        lost += 1;
      }
    }
    if (lost > 0) shortGroups.push(g.name || "A group");
  }

  // Someone entered after the sheet went out is as much a mismatch as someone
  // who left: they have no tee time and no way to find out except by asking.
  const undrawn = [...confirmedIds].filter((id) => !drawn.has(id));

  return {
    departed,
    undrawn,
    shortGroups,
    stale: departed.length > 0 || undrawn.length > 0,
  };
}

/**
 * The sheet as it should be read today: departed players dropped.
 *
 * For the screens that only display it — a player's own tee time, the printed
 * sheet — so a withdrawn name never appears in a group. The stored JSON is
 * left alone; this is a view, not a migration.
 */
export function teeSheetAsPlayed(sheet: TeeSheet, confirmedIds: ReadonlySet<string>): TeeSheet {
  return {
    ...sheet,
    groups: sheet.groups.map((g) => ({
      ...g,
      playerIds: g.playerIds.filter((id) => confirmedIds.has(id)),
    })),
  };
}

/**
 * WHAT IS WRONG WITH A PUBLISHED SHEET, in one sentence a secretary can act on.
 *
 * A sheet drawn before a cut and checked after it read "79 drawn players have
 * left the field" (2026-10-10) — nobody had left; they had missed the cut, and
 * "left" is the word for a withdrawal. So the two are counted apart, by the
 * caller's `cutOut` (drawn, still entered, not in the cut's field). And one
 * short group read "leaving short: Group 1"; a long list of them is a number.
 */
export function driftSentence(drift: TeeSheetDrift, cutOut: ReadonlySet<string> = new Set()): string {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const missed = drift.departed.filter((id) => cutOut.has(id)).length;
  const left = drift.departed.length - missed;
  const parts: string[] = [];
  if (missed > 0) parts.push(`${plural(missed, "drawn player has", "drawn players have")} missed the cut.`);
  if (left > 0) parts.push(`${plural(left, "drawn player has", "drawn players have")} left the field.`);
  const g = drift.shortGroups;
  if (g.length === 1) parts.push(`That leaves ${g[0]} short.`);
  else if (g.length > 1 && g.length <= 6) parts.push(`That leaves these groups short: ${g.join(", ")}.`);
  else if (g.length > 6) parts.push(`That leaves ${g.length} groups short.`);
  if (drift.undrawn.length > 0) {
    parts.push(`${plural(drift.undrawn.length, "confirmed player has", "confirmed players have")} no tee time.`);
  }
  return parts.join(" ");
}

/* ------------------------------------------------- day-of changes (PR B) */


/** A group a player could be put in, with how many of the field are in it now. */
export interface GroupWithRoom {
  /** Its place on the sheet — what the action is told. */
  index: number;
  name: string;
  time: string;
  startHole: number;
  half?: string;
  /** Players in it who are still in the field. */
  players: number;
  /** It is out on the course: its starting time has come at the club (`markTeedOff`), or it has begun (`markBegun`). */
  teedOff?: boolean;
  /** Why it has begun, in the words of `slotLocks` ("Group 2 has a card in."). */
  begun?: string;
}

/**
 * HAS THIS TIME ON A SHEET COME? By the club's wall clock (`clubWallClock`), on the round's own day (Rule 5.3a); on a later
 * day every time has. A round with no day, and a time that cannot be read on the day itself, have not.
 */
export function teeTimeHasCome(time: string, roundDay: string, now: { day: string; minutes: number }): boolean {
  if (!roundDay) return false;
  if (now.day !== roundDay) return now.day > roundDay;
  const at = minutesOfTeeTime(time);
  return at !== null && now.minutes >= at;
}

/**
 * WHICH GROUPS ARE ALREADY OUT (panel review of #1029, must-fix 1). A group
 * whose starting time has come on the round's day, by the club's wall clock,
 * has teed off (Rule 5.3a); on a later day every group has. They stay
 * selectable — whether a late arrival may join a group on the course is the
 * Committee's call, not the app's — but are marked and listed LAST, so the
 * groups still to go come first. `roundDay` "" (no day) marks nobody.
 */
export function markTeedOff(groups: readonly GroupWithRoom[], roundDay: string, now: { day: string; minutes: number }): GroupWithRoom[] {
  return outLast(groups.map((g) => ({ ...g, teedOff: teeTimeHasCome(g.time, roundDay, now) })));
}

/** The same for a stored sheet, by the one rule for which of its groups have begun (`slotLocksFor`): on a sheet never shown the clock starts nobody. */
export function markBegun(groups: readonly GroupWithRoom[], begun: Readonly<Record<number, string>>): GroupWithRoom[] {
  return outLast(groups.map((g) => ({ ...g, teedOff: g.index in begun, begun: begun[g.index] })));
}

function outLast(groups: readonly GroupWithRoom[]): GroupWithRoom[] {
  return [...groups.filter((g) => !g.teedOff), ...groups.filter((g) => g.teedOff)];
}

/**
 * WHAT A WITHDRAWAL LEAVES OF A GROUP, in the club's golf words: "Group 3 goes
 * out as a twosome. Leave it, or put someone in on the Tee sheet." Null when
 * the group is still four strong. `round` is "" on a one-round tournament.
 */
export function shortGroupLineIn(
  round: string,
  short: { name: string; left: number },
  terms: { groupOfTwo: string; groupOfThree: string },
  room: string,
): string | null {
  if (short.left >= GROUP_MOST) return null;
  const how =
    short.left === 3
      ? `goes out as a ${terms.groupOfThree}`
      : short.left === 2
        ? `goes out as a ${terms.groupOfTwo}`
        : short.left === 1
          ? "goes out with one player"
          : "has nobody left in it";
  return `${round ? `${round}, ${short.name}` : short.name} ${how}. Leave it, or put someone in on ${room}.`;
}

/**
 * The 3-argument form `actions/tournament.ts` still calls (that file is held by another builder). The room is named here as the
 * menu names it (`nav.ts`, "/foursomes"; `tee-sheet-placement.test.ts` holds the two together) so this module imports no menu.
 * RETIRE it when tournament.ts passes `screenName("/foursomes")` to `shortGroupLineIn`.
 */
export function shortGroupLine(round: string, short: { name: string; left: number }, terms: { groupOfTwo: string; groupOfThree: string }): string | null {
  return shortGroupLineIn(round, short, terms, "Tee times & draw");
}

/** Said after the drift banner when the sheet leaves players with no tee time, pointing at "Put in a group". */
export const DRIFT_PLACE_LINE = "Players with no tee time can go in a group below.";

/** The one caution under a chosen group that is already out: two short sentences. */
export function teedOffCaution(g: Pick<GroupWithRoom, "name" | "time" | "begun">): string {
  const when = g.time ? ` at ${g.time}` : "";
  return `${g.begun ?? `${g.name} teed off${when}.`} The Committee decides if a late arrival may join.`;
}

/**
 * THE GROUPS WITH ROOM FOR ONE MORE, counted against the field as it stands: a
 * player who has left the field leaves a place, though their id stays in the
 * stored sheet (`teeSheetAsPlayed` is the view; nothing here rewrites history).
 */
export function groupsWithRoom(sheet: TeeSheet, fieldIds: ReadonlySet<string>): GroupWithRoom[] {
  return sheet.groups
    .map((g, index) => ({
      index,
      name: g.name || `Group ${index + 1}`,
      time: g.time,
      startHole: g.startHole,
      half: g.half,
      players: g.playerIds.filter((id) => fieldIds.has(id)).length,
    }))
    .filter((g) => g.players < GROUP_MOST);
}

/** The players in the field whom the sheet places nowhere — a late entry, a reserve who moved in. */
export function undrawnOn(sheet: TeeSheet, fieldIds: readonly string[]): string[] {
  const drawn = new Set(sheet.groups.flatMap((g) => g.playerIds));
  return fieldIds.filter((id) => !drawn.has(id));
}

/**
 * PUT ONE NAMED PLAYER INTO ONE GROUP (day-of field changes, PR B) — the office
 * practice of writing a late entry or a reserve into a group that has room.
 * Nobody else moves, no time changes and no group is re-made: only the one id
 * is added to the one group. Refused, in words, for a player outside the
 * round's field, a player already drawn (moving a placed player stays a
 * re-draw), a group not on the sheet, and a full group.
 */
export function placeInGroup(
  sheet: TeeSheet,
  playerId: string,
  groupIndex: number,
  fieldIds: ReadonlySet<string>,
): { ok: true; sheet: TeeSheet; group: TeeSheetGroup } | { ok: false; says: string } {
  if (!fieldIds.has(playerId)) return { ok: false, says: "That player isn’t in this round’s field." };
  const already = sheet.groups.find((g) => g.playerIds.includes(playerId));
  if (already) return { ok: false, says: `They are already in ${already.name || "a group"}. To move them, re-draw the sheet.` };
  const target = Number.isInteger(groupIndex) ? sheet.groups[groupIndex] : undefined;
  if (!target) return { ok: false, says: "That group isn’t on the sheet." };
  const name = target.name || `Group ${groupIndex + 1}`;
  if (target.playerIds.filter((id) => fieldIds.has(id)).length >= GROUP_MOST) {
    return { ok: false, says: `${name} is full. Choose a group with room.` };
  }
  const group = { ...target, playerIds: [...target.playerIds, playerId] };
  return { ok: true, sheet: { ...sheet, groups: sheet.groups.map((g, i) => (i === groupIndex ? group : g)) }, group };
}

/**
 * THE LAST STARTING TIME ON A SHEET, as written ("10:40 AM"), or null when no
 * group's time can be read. Every group counts, an emptied one too: its time is
 * still a slot a late entry could be written into.
 */
export function lastTeeTime(sheet: TeeSheet): string | null {
  let last: { time: string; at: number } | null = null;
  for (const g of sheet.groups) {
    const at = minutesOfTeeTime(g.time);
    if (at !== null && (!last || at > last.at)) last = { time: g.time.trim(), at };
  }
  return last?.time ?? null;
}

/**
 * THE GROUP A WITHDRAWAL LEAVES SHORT, and how many of the field are left in
 * it — for "Group 3 goes out as a twosome". Null when the player was in no
 * group. `fieldAfter` is the field once they have gone.
 */
export function groupLeftShort(sheet: TeeSheet, playerId: string, fieldAfter: ReadonlySet<string>): { name: string; left: number } | null {
  const at = sheet.groups.findIndex((g) => g.playerIds.includes(playerId));
  if (at < 0) return null;
  const g = sheet.groups[at];
  return { name: g.name || `Group ${at + 1}`, left: g.playerIds.filter((id) => id !== playerId && fieldAfter.has(id)).length };
}
