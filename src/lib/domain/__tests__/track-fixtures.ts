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

/** The machine is told the same day as `eventNext`, as the app tells it: it says whether golf is being played today (`playDayOf`). */
const on = (f: TournamentFacts, today: string): TournamentFacts => ({ ...f, today });

/** `eventNext` for facts, or null for a casual round. */
export function eventNextOfFacts(f: TournamentFacts, over: Partial<EventNextFacts> = {}, today = TRACK_TODAY): EventNext | null {
  return eventNext({ status: tournamentStatus(on(f, today)), facts: nextFactsOf(f, over), today, day: dayWords });
}

/** The track for facts, or null for a casual round. */
export function trackOfFacts(f: TournamentFacts, over: Partial<EventNextFacts> = {}, today = TRACK_TODAY): LifecycleTrack | null {
  const next = eventNextOfFacts(f, over, today);
  return next ? trackFrom(next, tournamentStatus(on(f, today))) : null;
}
