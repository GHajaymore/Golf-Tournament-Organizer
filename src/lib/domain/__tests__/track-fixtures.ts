/**
 * The track for hand-made `TournamentFacts` (navigation slice S2): the tests that used to build it from
 * `lifecycleTrack(status, tournamentJob(...))` build it here, from `eventNext`, the one rule. Pure, no database, invented names.
 * The club's day is TOLD (`today`), never read.
 */
import { tournamentStatus, type TournamentFacts } from "../tournament-status";
import { eventNext, type EventNext, type EventNextFacts } from "../event-next";
import { trackFrom, type LifecycleTrack } from "../lifecycle-track";
import { shortDate } from "../round-dates";

export const TRACK_TODAY = "2026-11-20";
const dayWords = (iso: string) => shortDate(iso, "en-GB");

/** What `eventNext` is told besides the machine's facts: a closed field, no prizes offered, the tees chosen. */
export function nextFactsOf(f: TournamentFacts, over: Partial<EventNextFacts> = {}): EventNextFacts {
  return {
    eventId: "e1",
    name: "zz-track Quillstone Autumn Medal",
    awaitingApproval: 0,
    entriesClose: "",
    nextSheet: null,
    board: null,
    startOn: f.startOn,
    endOn: f.endOn,
    confirmed: f.confirmed,
    entries: { state: "closed", closesOn: "" },
    rounds: f.rounds.map((r) => ({ id: r.id, day: "", teeSheetSaved: r.teeSheetSaved, teeSheetPublished: false })),
    finish: { offered: false, placing: 0, placingAwarded: 0 },
    teesChosen: true,
    groups: f.groups,
    unplacedInFlights: f.unplacedInFlights,
    ...over,
  };
}

/** `eventNext` for facts, or null for a casual round. */
export function eventNextOfFacts(f: TournamentFacts, over: Partial<EventNextFacts> = {}, today = TRACK_TODAY, redesign = false): EventNext | null {
  return eventNext({ status: tournamentStatus(f), facts: nextFactsOf(f, over), today, day: dayWords, redesign });
}

/** The track for facts, or null for a casual round. */
export function trackOfFacts(f: TournamentFacts, over: Partial<EventNextFacts> = {}, today = TRACK_TODAY, redesign = false): LifecycleTrack | null {
  const next = eventNextOfFacts(f, over, today, redesign);
  return next ? trackFrom(next, tournamentStatus(f)) : null;
}
