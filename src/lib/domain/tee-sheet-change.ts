/**
 * MAY THE TEE SHEET BE CHANGED NOW — the one rule for the J12 tee-sheet rows
 * (state machine PR 7c; the proposal's section 3, "Tee sheet", lock scope
 * `teeSheet`; the main session's ruling of 12 Nov as Technical Director and
 * Golf Pro).
 *
 * Until this, the tee sheet's writers asked nothing about the tournament
 * (`saveTeeSheet`, `setTeeSheetPublished`) or asked a field rule that has no
 * view of the sheet (`place-in-group`, for `placeInTeeGroup`, `moveInTeeSheet`
 * and `replaceInTeeSheet`). So a COMPLETED tournament's sheet could still be
 * rewritten and re-published, and a re-publish told players of a new time on a
 * tournament whose results are final. Every writer now asks `teeSheetChangeAllowed`.
 *
 * THE ROW (before the draw · after the draw · after scores in the round · completed):
 *
 *   open · open · open · REFUSE
 *
 *   - BEFORE AND AFTER THE DRAW: open. A sheet nobody has been sent is a draft.
 *   - A PUBLISHED SHEET: the change is made and SAID (`warn`): players were
 *     already sent their time, and how many players' times changed (a push reaches only those with notifications on). It
 *     is a warning, not a refusal: a no-show at 9:00 is the everyday case.
 *   - TAKING A PUBLISHED SHEET BACK (S4 slice 3; unpublishing, or saving it as a draft): its players are sent one notice that a
 *     new time will follow. REFUSED once the round holds any score (the Golf Product Lead, 9 Dec, point 6): the field is out
 *     playing from it, so its times are corrected on the sheet, which tells only the players it moves. And refused once any
 *     GROUP has started (the Golf Product Lead, 23 Dec): its time has come at the club, or a card of it is in (`shownSheetStays`).
 *     A round moved to another day has nobody out, so its sheet can be taken back.
 *   - AFTER SCORES IN THIS ROUND: otherwise open, and the GROUPS decide. A round with scores
 *     does not shut its whole sheet: a no-show at 9:00 while 7:30 is out playing
 *     is the league day this was built for. A group that has teed off or holds a
 *     card is held by `slotLocks` (tee-sheet-moves.ts, the club's clock), which
 *     the moves and the replace already ask; a whole re-draw keeps every such
 *     group as it was (`startedGroupsRefusal`). Later rounds are their own rounds
 *     and are asked on their own facts.
 *   - COMPLETED: refused, every change. Results are final (Rule 20.2e); Reopen on
 *     the dashboard is the deliberate way out.
 *
 * THE STEP is the ROUND's, derived from its facts (`teeSheetStepOf`) and never
 * handed in beside them. No committee correction is ever named: the only refusal
 * is completion (Reopen is its way out), and a sheet in play that somebody tries to take back.
 *
 * Pure: no prisma, no clock. The server's door is `services/tee-sheet-change.ts`;
 * the Teams screen draws its controls from `teeSheetDoors`.
 */
import { isFinished } from "./lifecycle-state";
import { teeTimeNotices } from "./tee-time-notice";
import type { SlotLocks } from "./tee-sheet-moves";
import { parseTeeSheet, type TeeSheet } from "./tee-sheet";
import type { RoundFacts, TournamentFacts, WayOut } from "./tournament-status";

/** What each of the tee sheet's writers does, as the rule is asked it. */
export const TEE_SHEET_CHANGES = ["save", "publish", "unpublish", "place", "move", "replace"] as const;
export type TeeSheetChange = (typeof TEE_SHEET_CHANGES)[number];

/** The ask. A save says whether it publishes, REQUIRED: a save that publishes tells players, one that does not hides the sheet. */
export type TeeSheetChangeAsk = { kind: "save"; publish: boolean } | { kind: Exclude<TeeSheetChange, "save"> };

/** The column a round's sheet stands in (the header). */
export const TEE_SHEET_STEPS = ["before-draw", "after-draw", "after-scores", "completed"] as const;
export type TeeSheetStep = (typeof TEE_SHEET_STEPS)[number];

/** What a taken change leaves to say: players already told, or the sheet hidden from them. */
export type TeeSheetWarn = "told" | "hidden";

/** The slice of a round this rule reads (`RoundFacts`), so the round judged is the state machine's own. */
export type TeeSheetRound = Pick<RoundFacts, "id" | "label" | "hasResult" | "teeSheetSaved" | "teeSheetPublished">;

export interface TeeSheetChangeFacts {
  /** Stored status: draft | registration | ready | live | completed. */
  status: string;
  round: TeeSheetRound;
}

export type TeeSheetVerdict =
  | { ok: true; scope: "teeSheet"; step: TeeSheetStep; warn: TeeSheetWarn | null; groupsDecide: boolean }
  | { ok: false; scope: "teeSheet"; step: TeeSheetStep; says: string; wayOut: WayOut };

const REOPEN: WayOut = { says: "Reopen it on the dashboard", href: "/dashboard" };

/** A completed tournament's tee sheet, refused. */
export const COMPLETED_TEE_SHEET = "The tournament is completed, so its tee sheets are final. An Organizer can reopen it on the dashboard.";

/** Taking back a published sheet its players are already playing from. */
export function scoredSheetStaysOut(roundLabel: string): string {
  return `${roundLabel || "This round"} has scores, so its tee sheet stays published. Correct the times on the sheet instead: only the players whose time changes are sent it.`;
}
const CORRECT_THE_SHEET: WayOut = { says: "Correct the times on the sheet", href: "/foursomes" };

/** The round's facts out of the tournament's — the state machine's reading, never a second one. */
export function teeSheetChangeFactsOf(f: Pick<TournamentFacts, "status" | "rounds">, roundId: string): TeeSheetChangeFacts | null {
  const round = f.rounds.find((r) => r.id === roundId);
  return round ? { status: f.status, round } : null;
}

/** The column, from the facts alone (header). */
export function teeSheetStepOf(f: TeeSheetChangeFacts): TeeSheetStep {
  if (isFinished(f.status)) return "completed";
  if (f.round.hasResult) return "after-scores";
  if (f.round.teeSheetSaved === true) return "after-draw";
  return "before-draw";
}

/** What a change to a PUBLISHED sheet leaves to say (null for an unpublished sheet, and for publishing what is already out). */
function warnFor(ask: TeeSheetChangeAsk, published: boolean): TeeSheetWarn | null {
  if (!published) return null;
  switch (ask.kind) {
    case "save":
      return ask.publish ? "told" : "hidden";
    case "unpublish":
      return "hidden";
    case "publish":
      return null;
    case "place":
    case "move":
    case "replace":
      return "told";
  }
}

/**
 * MAY THIS CHANGE BE MADE TO THE ROUND'S SHEET NOW — the one rule. The step
 * from the facts, the warning from the sheet's published state; the table in
 * the header. `groupsDecide` is set where the per-group locks still hold a
 * change back (a round with scores).
 */
export function teeSheetChangeAllowed(facts: TeeSheetChangeFacts, ask: TeeSheetChangeAsk): TeeSheetVerdict {
  const step = teeSheetStepOf(facts);
  if (step === "completed") return { ok: false, scope: "teeSheet", step, says: COMPLETED_TEE_SHEET, wayOut: REOPEN };
  const warn = warnFor(ask, facts.round.teeSheetPublished);
  if (warn === "hidden" && facts.round.hasResult) return { ok: false, scope: "teeSheet", step, says: scoredSheetStaysOut(facts.round.label), wayOut: CORRECT_THE_SHEET };
  return { ok: true, scope: "teeSheet", step, warn, groupsDecide: step === "after-scores" && ask.kind !== "publish" && ask.kind !== "unpublish" };
}

/** How many players a change to a published sheet tells — the notice's own diff (`teeTimeNotices`), so the count is the push. */
export function toldCount(previous: TeeSheet | null, next: TeeSheet): number {
  return teeTimeNotices(previous, next, false).length;
}

/**
 * The warning, said after a change to a published sheet: players were sent their time; how many players' times
 * changed. It never says how many were TOLD — a push reaches only a player with an email and notifications on, and
 * a demo club's reaches nobody (`push.ts`) — so the count is of times changed, and the alert is said as a may.
 */
export function teeSheetWarnWords(warn: TeeSheetWarn, told: number): string {
  if (warn === "hidden") return "Players were already sent their times. The sheet is now hidden from them, and those with notifications on get an alert that a new time will follow.";
  if (told === 0) return "Players were already sent their times. Nobody’s time or start hole moved.";
  return `Players were already sent their times. ${told} ${told === 1 ? "player’s time" : "players’ times"} changed. Those with notifications on get an alert; everyone sees it in TourneyHQ.`;
}

/**
 * A WHOLE RE-DRAW OF A ROUND WITH SCORES keeps every group that has started
 * (`slotLocks`: teed off, or a card in) exactly as it was — the same players,
 * the same time, the same hole — somewhere in the new sheet. The first group
 * that was not kept is the sentence, or null.
 */
export function startedGroupsRefusal(previous: TeeSheet, next: TeeSheet, locks: SlotLocks): string | null {
  const key = (g: TeeSheet["groups"][number]) => `${[...g.playerIds].sort().join("|")}@${g.time}#${g.startHole}`;
  const kept = new Set(next.groups.map(key));
  for (const [index, why] of Object.entries(locks)) {
    const group = previous.groups[Number(index)];
    if (group && !kept.has(key(group))) return `${why} Its players, time and hole stay as they are. Change the groups that have not started.`;
  }
  return null;
}

/**
 * A SHOWN SHEET STAYS SHOWN once any group has started (`slotLocks`, what a move asks): the phones that keep a group's scores
 * take the group from the sheet, and hiding it loses them the group. The first such group's own sentence, one ending and the next step, or null
 * where nobody has started. The step is the page opened again, where the moves are offered; never Save & publish, which a fresh draw over
 * a started group is refused as well (`startedGroupsRefusal`). "Started" is true of all the lock holds: a time that has come, a group out, a group already in.
 */
export function shownSheetStays(locks: SlotLocks): string | null {
  const [why] = Object.values(locks);
  return why ? `${why} The tee sheet stays shown once a group has started. To change a group that has not started, open this page again.` : null;
}

/* ── WHO WAS DRAWN TOGETHER (A078, 24 Dec 2026) ─────────────────────────────────────────────────────────────────────────
 *
 * A round's sheet is one column, written over by every change. A phone may hold scores for a player its keeper WAS drawn with, so
 * the round keeps the groups a change to a SHOWN sheet leaves behind (`Stage.teeGroupsWas`). One maker, whose answer every writer
 * of a sheet spreads into the same update (`actions/tee-sheet.ts`), and one reader.
 */

/** A group that was shown and then broken up, and when. */
type GroupLeft = { at: string; players: string[] };
/** How many a round keeps: the newest. A group left again is moved to the newest place and never written twice, so repeats take no room. */
const GROUPS_KEPT = 300;

/** What the column holds. Anything that cannot be read is no history, and never an error: a card is being saved by whoever asks. */
function groupsWere(raw: string): GroupLeft[] {
  try {
    const found: unknown = JSON.parse(raw || "[]");
    return Array.isArray(found)
      ? found.flatMap((entry: { at?: unknown; players?: unknown } | null): GroupLeft[] =>
          entry && Array.isArray(entry.players) ? [{ at: typeof entry.at === "string" ? entry.at : "", players: entry.players.filter((id): id is string => typeof id === "string") }] : [],
        )
      : [];
  } catch {
    return [];
  }
}

/**
 * THE GROUPS A CHANGE LEAVES BEHIND, for the update that makes it: each group of two or more on a shown sheet that does not stay
 * whole in `next`, and on a hide every one of them. Nothing to add leaves the column alone. `was` is the column as it stands.
 */
export function groupsLeftBehind(
  previous: TeeSheet | null,
  next: TeeSheet | null,
  how: { wasPublished: boolean; hides: boolean; at: string; was: string },
): { teeGroupsWas?: string } {
  if (!how.wasPublished || !previous) return {};
  const staysWhole = (group: readonly string[]): boolean => !how.hides && !!next && next.groups.some((g) => group.every((id) => g.playerIds.includes(id)));
  const left = previous.groups.map((g): GroupLeft => ({ at: how.at, players: [...new Set(g.playerIds)] })).filter(({ players }) => players.length >= 2 && !staysWhole(players));
  if (left.length === 0) return {};
  const leftAgain = ({ players }: GroupLeft): boolean => left.some((g) => g.players.length === players.length && g.players.every((id) => players.includes(id)));
  const kept = groupsWere(how.was).filter((g) => !leftAgain(g));
  return { teeGroupsWas: JSON.stringify([...kept, ...left].slice(-GROUPS_KEPT)) };
}

/** Whether the club ever SHOWED these two in one group of the round: on the sheet as it stands, or on one a change left behind. */
export function onceDrawnTogether(stage: { teeSheet: string; teeSheetPublished: boolean; teeGroupsWas: string }, a: string, b: string): boolean {
  const shown = stage.teeSheetPublished ? (parseTeeSheet(stage.teeSheet)?.groups.map((g) => g.playerIds) ?? []) : [];
  return [...shown, ...groupsWere(stage.teeGroupsWas).map((g) => g.players)].some((group) => group.includes(a) && group.includes(b));
}

/** Whether this player has, or had, a place in the round: on the sheet as it stands, shown or not, or in a group a change left behind. */
export function onceOnTheSheet(stage: { teeSheet: string; teeGroupsWas: string }, id: string): boolean {
  return !!parseTeeSheet(stage.teeSheet)?.groups.some((g) => g.playerIds.includes(id)) || groupsWere(stage.teeGroupsWas).some((g) => g.players.includes(id));
}

/**
 * WHOSE SCORES A CHANGE CAN STRAND, by id: those who had company on the shown sheet, lost some of it, and are not in the place they
 * had. A whole group given another time keeps its scorer, and the players somebody left have not moved.
 */
export function movedOutOfTheirGroup(previous: TeeSheet | null, next: TeeSheet | null): string[] {
  if (!previous || !next) return [];
  const placeOf = (g: TeeSheet["groups"][number]): string => `${g.name}@${g.time}#${g.startHole}`;
  return previous.groups.flatMap((was) => {
    if (was.playerIds.length < 2) return [];
    return was.playerIds.filter((id) => {
      const now = next.groups.find((g) => g.playerIds.includes(id));
      if (!now) return true;
      return was.playerIds.some((other) => !now.playerIds.includes(other)) && placeOf(now) !== placeOf(was);
    });
  });
}

/**
 * WHAT A MOVE CAN COST ON THE DAY OF PLAY (golf ruling, 23 Dec 2026, section 4), said under what the players were sent: on the
 * round's own day, or for a round with none. A secretary moves players all week, and a warning on every press is one nobody reads.
 * `moved`: names. `day`: the round's. `today`: the CLUB's (`clubToday`), told and never read off a clock here.
 */
export function movedPlayersNote({ moved, day, today }: { moved: readonly string[]; day: string; today: string }): string {
  if (moved.length === 0 || (day !== "" && day !== today)) return "";
  const told = "You will be told on Score entry if that happens.";
  return moved.length === 1
    ? `If ${moved[0]} had already teed off, scores entered for ${moved[0]} on the old group's phone will not be saved. ${told}`
    : `If any player moved had already teed off, scores entered for them on their old group's phone will not be saved. ${told}`;
}

/** EVERY CHANGE'S REFUSAL AS A SENTENCE for one round, or null where open — what the screen draws its controls from. */
export type TeeSheetDoors = Record<TeeSheetChange, string | null>;

export function teeSheetDoors(facts: TeeSheetChangeFacts): TeeSheetDoors {
  const door = (ask: TeeSheetChangeAsk) => {
    const v = teeSheetChangeAllowed(facts, ask);
    return v.ok ? null : v.says;
  };
  return {
    save: door({ kind: "save", publish: false }),
    publish: door({ kind: "publish" }),
    unpublish: door({ kind: "unpublish" }),
    place: door({ kind: "place" }),
    move: door({ kind: "move" }),
    replace: door({ kind: "replace" }),
  };
}

/** The line Recent changes shows for a change to a published sheet: by count, so no name is stored. */
export function teeSheetChangedLine(roundLabel: string, told: number): string {
  const r = roundLabel ? `${roundLabel} tee sheet` : "The tee sheet";
  return `${r} changed after it was published: ${told} ${told === 1 ? "player’s time" : "players’ times"} changed.`;
}
