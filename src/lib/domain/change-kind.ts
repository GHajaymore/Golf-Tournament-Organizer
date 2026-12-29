/**
 * WHAT KIND OF CHANGE AN AUDIT LINE IS — for the "Recent changes" lists
 * (Ajay, 2026-09-27: "yes" to giving the audit log a screen).
 *
 * The app writes an audit line for money, results, rounds and settings, and
 * nothing ever showed one: a member withdrawing themselves took the field from
 * 19 to 18 with nothing saying who or when. The lists read these lines back;
 * this sorts each into the heading an organizer would look under.
 *
 * Keyed on the action's own name, which every writer already sets. An action
 * this does not know is "Other" rather than dropped — a new writer's lines
 * still appear, under a heading that says nobody has filed them yet.
 */
export type ChangeKind = "Field" | "Scores & results" | "Rounds" | "Money" | "Settings" | "Other";

/**
 * The app's own note of what a corrected course card still has to work again (`services/card-correction.ts`). Nobody's change,
 * so no list shows it and it has no heading.
 */
export const CARD_CORRECTION_OWED = "card-correction-owed";

/**
 * Changes to WHO IS IN the tournament — what Registration shows.
 *
 * `approved` and `promoted` joined on 2026-09-28: approving an entry and a
 * waiting-list place filling were the two field changes that wrote no line, so
 * "who got the place Ann gave up?" — the question a committee asks after every
 * withdrawal — had no answer on the screen built to give it.
 */
export const FIELD_ACTIONS = [
  "entered", "registered", "added", "removed", "withdrawn", "resize-field", "approved", "promoted",
  // Who asked to be drawn with whom — a fact about the field the draw reads.
  "pairing-request",
  // The committee's ruling, and its undoing (2026-10-08).
  "disqualified", "reinstated",
  // A withdrawal undone, and a late entrant placed in a flight (day-of field changes, PR A).
  "put-back", "placed",
  // The whole club roster put in with one press (journey decision row 5).
  "roster-entered",
  // One player's place on the tee sheet handed to another: a no-show, a cancellation (B43).
  "replaced",
  // A guest's player link (J39/J40): opened on a new phone, handed over, replaced, turned off.
  "player-link.opened", "player-link.handed", "player-link.new", "player-link.off",
  // PR 2 (S8): a guest muted or unmuted in messages.
  "player-link.muted", "player-link.unmuted",
  // PR 3: player link slips printed, and a lost sheet's links replaced in one press.
  "player-link.slips", "player-link.new-for-all",
  // PR 3B: a guest asked to play on the sign-up link, and the organizer's switch for it.
  "guest-entry.asked", "guest-entry.switch",
] as const;

const MONEY_PREFIXES = ["expense.", "fund.", "money.", "pot.", "skins.", "sidegame.", "contest.", "bet.", "prize.", "match.money"];
const SCORE_ACTIONS = [
  "score", "confirm", "confirm-batch", "dispute", "reopen", "match.clear", "clear-round-scores",
  "single-match", "third-place", "league-playoff-hole",
  // Scores a phone sent for a pair no longer in the match, and the organizer saying the notice has been read (23 Dec 2026).
  "old-pair.sent", "old-pair.read",
  // The same for a player no longer in the group of the phone that sent them (24 Dec 2026).
  "scores-not-taken", "scores-not-taken.read",
  // A conceded match IS its result. Found filed under "Other" by
  // `every-change-has-a-heading.test.ts`, 2026-09-28.
  "match.forfeit", "match.forfeit.undo",
  // The scores of a conceded match made a winner, the concession standing again once they no longer do, and one that stands over
  // a card the side that conceded has won (24 Dec 2026).
  "match.concession.beneath", "match.concession.again", "match.concession.stands",
  // A result a player's phone sent as the match was being conceded: not taken, and the club is told (24 Dec 2026).
  "match.result-not-taken",
  // Scores sent over a concession that gave the side that conceded a nine, or made the card level, where a Nassau reads it (25 Dec 2026).
  "match.late-scores",
  // A desk changed a confirmed match, so it has to be confirmed again: said to whoever confirmed it (27 Dec 2026).
  "match.confirmation-off",
  // A match worked again because its round was given the course it was played on (19 Dec 2026).
  "match.course-chosen",
  // A league pair that did not turn up, and the match put back (ruling 7): it is the match's result too.
  "league.absent", "league.absent.undo",
  // A champion taken off the board by a reopening, to be confirmed again (`domain/confirm-again.ts`).
  "honours.confirm-again",
  // A champion put on the club's board, and taken off it.
  "champion.confirmed", "champion.removed",
  // Who won the play-off for first place, the tournament's or a flight's, and the same put back on countback.
  "first-place.play-off", "first-place.countback",
  // Who keeps a group's card, moved by a take-over or a hand-over (2026-11-04).
  "keeper.takeover", "keeper.handover",
  // The app's note of which days a round was scored on (`score-day.ts`): never drawn (`recentChanges`), filed with the scores it is about.
  "score-day",
];
const ROUND_ACTIONS = [
  // "cut-waits": a round finished, and why its cut was not made.
  "round-closed", "cut-applied", "cut-waits", "regenerate-flights", "flight.rename", "play-suspended", "play-resumed",
  // Completing a tournament ended a suspension still in force (Golf's ruling 4, 28 Dec 2026).
  "play-suspension-ended",
  // Who won the play-off or the draw for the last place at a cut.
  "cut-tie-settled",
  // Round-day set-up: where the holes are cut, and the time allowed.
  "pin-sheet", "pace-set",
  // Who enters a round's scores, and its end-of-round check (2026-11-04).
  "round.scoring",
  // The event's answer to who keeps the card, which moves the rounds that followed it (R4b-2).
  "event.scoring",
  // A term of a round changed after play — allowance, split, basis, tees — with what was
  // worked out again; and a drawn round's format changed (J12, state machine PR 7b).
  "round.recomputed", "round.format",
  // A published round now played at another course (20 Dec 2026).
  "round.course-changed",
  // A player with no handicap index given strokes after a round's first card, with the reason (lane N).
  "strokes-corrected",
  // The course of a round scored with none, chosen afterwards, with every player's strokes before and after.
  "round.course-chosen",
  // And the note that a round was scored with none, when the tournament's courses changed under it.
  "round.scored-with-no-course",
  // A published tee sheet changed (or taken back): by count, never by name (J12, state machine PR 7c).
  "tee-sheet.changed",
];
const SETTINGS_ACTIONS = [
  "rotate-share-token", "rotate-registration-token", "league-settings", "league-absent-pair", "round-codes-on",
  // The copy's first line: who made it from which tournament, games and all (2026-10-24).
  "copy-tournament",
  // Who may read the final report, who sees its amounts, and a player's name
  // withheld from public pages (2026-10-24).
  "report.settings", "player.public-name",
  // The tournament's own moments (state machine PR 5b; panel 8.0 F1): who launched,
  // completed or reopened it — and the committee correction that opens one locked
  // part of setup, with its reason (TD Q2).
  "tournament-launched", "tournament-completed", "tournament-reopened", "committee-correction",
  // Somebody who left the club's staff no longer runs this event, and who organizes it now (14 Dec 2026).
  "staff.ended",
  // The tournament's course: another one chosen, a typed one given another name, or one removed from the club's list (20 Dec 2026).
  "course.changed", "course.renamed", "course.removed",
];

export function changeKind(action: string): ChangeKind {
  const a = action.trim();
  if ((FIELD_ACTIONS as readonly string[]).includes(a)) return "Field";
  if (MONEY_PREFIXES.some((p) => (p.endsWith(".") ? a.startsWith(p) : a === p))) return "Money";
  // "knockout." — a player's report of their tie, and staff approving or
  // turning it down, are all about a result.
  if (SCORE_ACTIONS.includes(a) || a.startsWith("card.") || a.startsWith("knockout.")) return "Scores & results";
  // "cup." — the team cup's target, holder and session lineups.
  if (ROUND_ACTIONS.includes(a) || a.startsWith("cup.")) return "Rounds";
  if (SETTINGS_ACTIONS.includes(a)) return "Settings";
  return "Other";
}
