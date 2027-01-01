import { screenMetadata } from "@/lib/screen-metadata";
import { requireScreen } from "@/lib/page-helpers";
import { loadEventState, settingsOf } from "@/lib/services/tournament";
import { needsStrokesNoteFor } from "@/lib/services/committee-figure";
import { NeedsStrokesNote } from "@/components/NeedsStrokesNote";
import { teesForEvent, rosterTeeId } from "@/lib/services/handicaps";
import { ladiesTeeFor, ladiesTeeOn, teeIdFor } from "@/lib/domain/handicap";
import { redirect } from "next/navigation";
import { RegistrationClient } from "@/components/RegistrationClient";
import { DisqualifyPanel } from "@/components/DisqualifyPanel";
import { isLaunched } from "@/lib/domain/lifecycle-state";
import { tracksPerRound, type AttendanceMode } from "@/lib/domain/attendance";
import { entryNeedsEmail } from "@/lib/tournament-settings";
import { brandForEvent, formattingForEvent } from "@/lib/services/organization";
import { rosterForEvent } from "@/lib/services/roster";
import { handicapBodyForEvent } from "@/lib/services/integrations";
import { bodyInProse, bodyShortLabel } from "@/lib/domain/handicap-body";
import { phoneRequiredFor } from "@/lib/plans";
import { fieldLimitFor } from "@/lib/services/waitlist";
import { fieldCapFor } from "@/lib/services/limits";
import { SetupFlowFooter } from "@/components/SetupFlowRail";
import { setupRailFor, screenLocksFor } from "@/lib/services/tournament-status";
import { recentChanges } from "@/lib/services/recent-changes";
import { measuredHeldBy } from "@/lib/services/confirm-again";
import { measuredHeldWords } from "@/lib/domain/confirm-again";
import { RecentChanges } from "@/components/RecentChanges";
import { flightLabel } from "@/lib/domain/flight-label";
import { awaitingApproval, formatDeadline, parseDeadlineIso } from "@/lib/registration";
import { isGuest } from "@/lib/domain/entry-standing";
import { figureRefusal } from "@/lib/domain/committee-figure";
import { hasKnockoutStage, isPlayingRound } from "@/lib/stage-types";
import { isStablefordRound } from "@/lib/domain/week-basis";
import { everyRoundCounts } from "@/lib/domain/league-of";
import { indexFigure } from "@/lib/domain/handicap-label";
import { prisma } from "@/lib/db";
import { zoneOfEvent } from "@/lib/services/club-clock";
import { formatClock } from "@/lib/domain/locale";
import { closedRoundsMissedBy, fieldFactsFor } from "@/lib/services/field-change";
import { personKey } from "@/lib/domain/entry-member";
import { FIELD_CHANGES, addFlightPick, fieldBanner, fieldDoors, fieldLockSaid, flagsUnplaced, placementWindow, reserveOffered, unplacedWords } from "@/lib/domain/field-change";
import { WithdrawnList } from "@/components/WithdrawnList";
import { acrossRoundsRefusal } from "@/lib/services/round-change";
import { playersRoomFor } from "@/lib/services/players-room";
import { EntriesRoom, type EntriesRoomFacts } from "@/components/players/EntriesRoom";
import { dockFor, eventBand } from "@/lib/domain/event-rows";
import { shutTo } from "@/lib/domain/shut-doors";
import { archiveRefusalFor } from "@/lib/services/club-archive";
import { eventNextFor } from "@/lib/services/event-next";
import { strandedEntrantCount } from "@/lib/services/round-codes";
import { PLAYER_TABS, howInHome, playerTabHref, unplacedPlacedOn } from "@/lib/domain/players-tabs";
import { PlayersTabs } from "@/components/players/PlayersTabs";

export const metadata = screenMetadata("/registration");

/** "08:12", the club's own clock, for "asked 08:12" on a waiting guest's row. */
function clubClock(at: Date, zone: string, locale: string): string {
  return formatClock(at, locale, { hour: "2-digit", minute: "2-digit", timeZone: zone || undefined });
}

export default async function RegistrationPage() {
  const session = await requireScreen("registration");
  const room = await playersRoomFor(session);
  const howIn = howInHome(room !== null);
  const state = await loadEventState(session.eventId);
  if (!state) redirect("/");
  // The machine's lock on the field (PR 5b) — the one the entry terms ask (`refuseIfLocked(…, "field")`);
  // the field's own day-of doors are `fieldDoors`, below.
  const field = await screenLocksFor(session.eventId, ["field"]);
  const locked = field.locks.length > 0;
  /**
   * THE FIELD'S DOORS — the one field rule (day-of field changes, PR A), from
   * the same facts the actions ask (`fieldFactsFor` → `fieldChangeAllowed`), so
   * no control is offered that its action refuses. Null facts (no tournament)
   * is redirected above; a missing read refuses everything rather than nothing.
   */
  const fieldFacts = await fieldFactsFor(session.eventId);
  const doors = fieldFacts
    ? fieldDoors(fieldFacts)
    : (Object.fromEntries(FIELD_CHANGES.map((c) => [c, "This tournament could not be read."])) as ReturnType<typeof fieldDoors>);
  const underWay = fieldFacts ? fieldBanner(fieldFacts) : null;
  // The rounds each UNPLACED player holds no card in, asked only while the window is "remaining" (B152-c, QA W2): the
  // question before placing is HIS, not the event's. The same reader the audit line uses (`closedRoundsMissedBy`).
  const remainingWindow = fieldFacts ? placementWindow(fieldFacts) : null;
  const missedBy =
    remainingWindow && remainingWindow.kind === "remaining"
      ? Object.fromEntries(await closedRoundsMissedBy(session.eventId, state.confirmed.filter((p) => !p.groupId).map((p) => p.id)))
      : null;
  // A Stableford board keeps a late entrant in its table on the rounds played unless the Committee said ONE competition
  // (`everyRoundCounts`, the stored answer): the question before placing says which of the two he is told.
  const staysRanked =
    state.stages.some((s) => isPlayingRound(s.type) && isStablefordRound(s.scoringBasis, s.format)) && !everyRoundCounts(state.event);
  /**
   * THE UNPLACED FLAG (J04, state machine PR 7a): every confirmed player in no
   * flight, by name, where flights are a division or the pairings — said for as
   * long as it is true, outside a cup too. The "Choose a flight" beside each
   * name is the way to put them in one.
   */
  const unplacedFlag =
    fieldFacts && flagsUnplaced(fieldFacts.family, fieldFacts.flights) ? unplacedWords(state.confirmed.filter((p) => !p.groupId).map((p) => p.name)) : "";
  // Where this screen sits in setting the tournament up. Null for a match.
  const flow = await setupRailFor(session.eventId);
  // What each player is the recorded winner of that was measured, said before he is disqualified (G3).
  const held = isLaunched(state.event.status) ? await measuredHeldBy(session.eventId) : new Map<string, Array<{ what: string; pot: boolean }>>();
  const brand = await brandForEvent(session.eventId);
  const roster = await rosterForEvent(session.eventId);
  // The club's handicap body — GHIN, England Golf, Golf Ireland … — for the
  // "where this player's handicap comes from" words on the add form.
  const body = await handicapBodyForEvent(session.eventId);

  // Flight label per player, for the confirmed-field table (absorbs the old Roster screen).
  const flightByPlayer = new Map<string, string>();
  state.groups.forEach((g, i) => {
    for (const p of state.confirmed) if (p.groupId === g.id) flightByPlayer.set(p.id, flightLabel(g.name, i));
  });

  /**
   * GUESTS WAITING (J39/J40 PR 3B): each with when they asked, who invited them and whether the name is already in the
   * field. Staff only; a waiting row is never public. In a net event the committee's figure is asked at approval.
   */
  const waitingGuests = awaitingApproval(state.players).filter((p) => isGuest(p));
  const guestPasses = waitingGuests.length
    ? await prisma.playerPass.findMany({ where: { eventId: session.eventId, playerId: { in: waitingGuests.map((g) => g.id) } }, select: { playerId: true, entryNote: true, createdAt: true } })
    : [];
  const zone = await zoneOfEvent(session.eventId);
  const formatting = await formattingForEvent(session.eventId);
  const inField = state.players.filter((p) => p.status === "confirmed" || p.status === "waitlisted");
  const keyOf = new Map(state.players.map((p) => [p.id, personKey(p.name)]));
  /** Another entry of this name: said beside the name in every list (QA, 30 Dec 2026), because the entry link tells the entrant nothing. */
  const sameNameAs = (p: { id: string }) => inField.find((q) => q.id !== p.id && keyOf.get(q.id) === keyOf.get(p.id))?.name ?? "";
  const guestRows = waitingGuests.map((g) => {
    const pass = guestPasses.find((x) => x.playerId === g.id);
    return {
      id: g.id,
      name: g.name,
      askedAt: pass ? clubClock(pass.createdAt, zone, formatting.locale) : "",
      invitedBy: pass?.entryNote ?? "",
      declared: g.handicapSource === "none" ? "" : indexFigure(g.handicap),
      sameNameAs: sameNameAs(g),
    };
  });
  // Asked of the one gate: a guest with no figure is refused here exactly when a playing round is scored net.
  const netEvent = figureRefusal(state.stages.filter((s) => isPlayingRound(s.type)).map((s) => s.scoringBasis), "the guest", false) !== null;

  const eventTees = await teesForEvent(state.event.id);
  const roundTee = rosterTeeId(eventTees, state.event);
  // Kept rows only — before launch a withdrawal with no history is deleted, not
  // kept; after launch a confirmed player is always kept (day-of field changes).
  const withdrawn = state.players.filter((p) => p.status === "withdrawn").map((p) => ({ id: p.id, name: p.name }));

  /**
   * WHAT EACH PLAYER PLAYS IF THE ORGANIZER LEAVES THEM ALONE, AND WHY: their
   * flight's set, the course's ladies' set, or the tournament's. Asked of
   * `teeIdFor` — the one resolver the boards use — with no set of the player's
   * own, so the label on this screen cannot name different tees from the card.
   */
  const teeById = new Map(eventTees.map((t) => [t.id, t] as const));
  const playingAt = roundTee ? teeById.get(roundTee)?.courseId : undefined;
  const ladies = ladiesTeeOn(teeById, playingAt);
  const flightTeeOf = new Map(state.groups.map((g) => [g.id, g.teeId]));
  const teePolicy = settingsOf(state.event).teePolicy;
  const inheritedTee = (p: (typeof state.players)[number]): string => {
    const flights = p.groupId ? (flightTeeOf.get(p.groupId) ?? null) : null;
    const hers = ladiesTeeFor(p.gender, ladies);
    const id = teeIdFor(teePolicy, null, flights, roundTee, (t) => !playingAt || teeById.get(t)?.courseId === playingAt, hers);
    const name = teeById.get(id)?.name;
    if (!name) return "";
    const whose = id === roundTee ? "tournament’s" : id === flights ? "flight’s" : id === hers ? "ladies’" : "tournament’s";
    return `${name} (${whose})`;
  };

  /**
   * THE TEES A FLIGHT PLAYS, FOR THE FLIGHT PICKER (B174): the refusal to move a player onto other tees says "choose a flight on
   * the same tees", so each option names its flight's. Asked of `teeIdFor` — no set of a player's own, no ladies' rung (a flight is
   * not a woman) — so a flight claiming none reads as the tournament's, exactly what its players play.
   */
  const flightTee = (flightTeeId: string | null): string | null =>
    teeById.get(teeIdFor(teePolicy, null, flightTeeId, roundTee, (t) => !playingAt || teeById.get(t)?.courseId === playingAt, null))?.name ?? null;

  /**
   * ONE ROW, FOR ALL THREE LISTS (2026-10-11).
   *
   * The table below is drawn three times — the field, the waiting list, the
   * entries waiting for approval — and each list was built by its own copy of
   * this. Only the field's copy carried the tee, so the Tees dropdown on a
   * waiting-list row saved and then showed the round's set again (found by the
   * control crawl: nine choices "lost" on a scramble's waiting list). A field
   * one list is given is now a field every list is given.
   */
  const asRow = (p: (typeof state.players)[number]) => ({
    id: p.id,
    name: p.name,
    handicap: p.handicap,
    handicapType: p.handicapType,
    handicapSource: p.handicapSource,
    seed: p.seed,
    email: p.email,
    phone: p.phone,
    homeClub: p.homeClub,
    flight: flightByPlayer.get(p.id),
    teeId: p.teeId,
    inheritedTee: inheritedTee(p),
    // Serialised, because a Date does not survive the server/client
    // boundary as a Date. The badge is rendered from this on the client so
    // "2 days ago" is relative to the reader's clock, not the server's.
    promotedAt: p.promotedAt ? p.promotedAt.toISOString() : null,
    // "Don't show my name on public pages" (2026-10-24).
    publicNameWithheld: p.publicNameWithheld,
    // Member or guest, as stored (A039); the screen reads it through `entryStanding`.
    standing: p.standing,
    sameNameAs: sameNameAs(p),
  });

  const strokes = await needsStrokesNoteFor(session.eventId, session.viewRole === "admin" || session.viewRole === "assistant");
  const launched = isLaunched(state.event.status);
  const ruling = launched
    ? {
        field: state.confirmed.map((p) => ({ id: p.id, name: p.name, holds: measuredHeldWords(p.name, held.get(p.id) ?? []) })),
        disqualified: state.players.filter((p) => p.status === "disqualified").map((p) => ({ id: p.id, name: p.name })),
        // A league is a field that changes week to week — attendance tracked
        // per round. Not "more than one stroke round": a 36-hole
        // championship is that too, and there a DQ IS for every round.
        season: tracksPerRound(settingsOf(state.event).attendanceMode as AttendanceMode) ? state.event.name : null,
      }
    : null;
  const changes = await recentChanges(session.eventId, { only: "field", take: 20 });

  /** WHAT ONLY THE NEW ROOM DRAWS, and asks the club for nothing while the older screen is the one shown. */
  const inRoom = async (): Promise<EntriesRoomFacts> => {
    const [next, archived, strandedCount] = await Promise.all([eventNextFor(session.eventId, state.today), archiveRefusalFor(session.eventId), strandedEntrantCount(session.eventId)]);
    const dock = next ? dockFor(next, { isAdmin: session.viewRole === "admin", shut: shutTo({ steps: [], job: next.job }, session.viewRole) }) : null;
    return {
      kicker: eventBand(next, "setup-entries", false).kicker,
      // A job that is done on this very page is this page's own: the Dock says it and sends nobody to where they are.
      dock: { line: dock?.line ?? null, press: dock?.press && "href" in dock.press && dock.press.href.split(/[?#]/)[0] !== "/registration" ? dock.press : null },
      archived,
      seeded: hasKnockoutStage(state.stages) && state.confirmed.some((p) => p.seed > 0),
      guests: waitingGuests.map((g) => {
        const row = guestRows.find((r) => r.id === g.id);
        return { ...asRow(g), asked: { at: row?.askedAt ?? "", by: row?.invitedBy ?? "", gave: row?.declared ?? "" } };
      }),
      // HOW PLAYERS GET IN (R6, from R3-1): here while Players is shown (`howInHome`); the Event page stops drawing it by the same answer.
      howIn: howIn === "entries" ? { settings: settingsOf(state.event), strandedCount, askedWeekly: state.stages.length > 1 || settingsOf(state.event).attendanceMode !== "everyone" } : null,
      folds: { published: launched, withdrawn, reinstateDoor: doors.reinstate, ruling, changes, locale: formatting.locale },
      strokes,
    };
  };
  const Screen = room ? EntriesRoom : RegistrationClient;

  return (
    <>
      {/* THE PLAYERS ROOM (R6): the tab strip, only while Players is shown, and under it the room in the new look. */}
      {room && <PlayersTabs tabs={room.tabs} active="entries" search={room.search} />}
      {/* Every door on this screen (the roster pick, a late entry, a CSV import, an approval) lands its
          player here, so the note is said here, after the write, for as long as it is true (lane N). */}
      {!room && <NeedsStrokesNote note={strokes} />}
    <Screen
      room={room ? await inRoom() : null}
      handicapBody={{ id: body.id, label: bodyShortLabel(body), prose: bodyInProse(body), number: body.number }}
      noFormatYet={state.stages.length === 0 && state.confirmed.length === 0}
      // The sets an organizer may put somebody on, and what a blank resolves
      // to, so the column never shows an empty box meaning "the round’s".
      tees={eventTees.map((t) => ({ id: t.id, name: t.name }))}
      teePolicy={settingsOf(state.event).teePolicy}
      // Whether one player's tees may change now, and if not why — the very call `setPlayerTee`
      // refuses with (the rounds rule, `field-tees`), so the Tees column is drawn shut with the
      // sentence rather than offered and then refused (the finding after round G594-1, 10 Nov).
      teesDoor={await acrossRoundsRefusal(session.eventId, { kind: "field-tees" })}
      needsEmail={entryNeedsEmail(settingsOf(state.event))}
      defaultTeeName={
        eventTees.find((t) => t.id === roundTee)?.name
          ? `${eventTees.find((t) => t.id === roundTee)?.name} (tournament’s)`
          : "Tournament’s tees"
      }
      event={{
        name: state.event.name,
        // The capacity the entry actions apply — the plan's field cap over
        // the stored number — so "Confirmed 10 of 10 · Full" here matches what
        // an eleventh entrant is actually told (walked 2026-09-30).
        capacity: await fieldLimitFor(state.event),
        // The terms form edits what the organizer set, not what the plan lets in.
        storedCapacity: state.event.capacity,
        planLimit: await fieldCapFor(state.event.organizationId),
        status: state.event.status,
        regDeadline: state.event.regDeadline,
        regOpens: state.event.regOpens,
          registrationOverride: state.event.registrationOverride,
        inviteMessage: state.event.inviteMessage,
        organizationName: brand?.name,
        dates: state.event.dates,
        course: state.event.course,
        city: state.event.city,
        registrationOpen: state.event.registrationOpen,
        registrationApproval: state.event.registrationApproval,
        // What the add action will insist on, through the one rule it asks, so
        // the form cannot say "required" where the server lets in no mobile.
        requirePhone: phoneRequiredFor(state.event.requirePhone),
        registrationToken: state.event.registrationToken,
        guestEntryOpen: state.event.guestEntryOpen,
        closeWords: parseDeadlineIso(state.event.regDeadline) ? formatDeadline(state.event.regDeadline, (await formattingForEvent(session.eventId)).locale) : "",
        startOn: state.event.startOn,
        locale: (await formattingForEvent(session.eventId)).locale,
        today: state.today,
      }}
      confirmed={state.confirmed.map(asRow)}
      waitlist={state.waitlist.map(asRow)}
      pendingEntries={awaitingApproval(state.players).filter((p) => !isGuest(p)).map(asRow)}
      guestRows={guestRows}
      netEvent={netEvent}
      locked={locked}
      fieldLocks={fieldFacts ? field.locks.map((l) => fieldLockSaid(fieldFacts, l)) : field.locks}
      correction={field.correction}
      doors={doors}
      underWay={underWay}
      flights={state.groups.map((g, i) => ({ id: g.id, label: flightLabel(g.name, i), tee: flightTee(g.teeId) }))}
      // The rounds a late entrant has missed while one is finished and another is left (B152-b); null otherwise.
      remainingMissed={remainingWindow && remainingWindow.kind === "remaining" ? [...remainingWindow.missed] : null}
      missedBy={missedBy}
      staysRanked={staysRanked}
      unplacedFlag={unplacedFlag}
      // Where an unplaced player is put in a flight: here, except in a cup while Players is shown (`unplacedPlacedOn`).
      placeUnplacedHere={fieldFacts ? unplacedPlacedOn(room !== null, fieldFacts.family) === "entries" : true}
      cupTeamsHref={room ? playerTabHref(PLAYER_TABS.find((t) => t.key === "cup")!, room.search) : null}
      addFlight={fieldFacts ? addFlightPick(fieldFacts) : null}
      offerReserve={fieldFacts ? reserveOffered(fieldFacts) : false}
      isAdmin={session.viewRole === "admin"}
      roster={roster}
    />
      {/* THE COMMITTEE'S RULING (2026-10-08). Only once play has begun —
          there is nothing to be disqualified from before it — and outside the
          setup lock, since that is when the lock is on. In the room this and the
          two lists under it are its three folds. */}
      {!room && ruling && <DisqualifyPanel {...ruling} />}
      {/* WHO WITHDREW (2026-10-09, grid cell T45). Removing a player who has
          already played keeps them as withdrawn — "their results are kept" —
          and then they were on no list on this page: not the field, not the
          waitlist, nowhere. A disqualification has its own line above; a
          withdrawal had none. Their scores and any money still stand.
          And since day-of field changes (PR A), each has Put back. */}
      {!room && <WithdrawnList withdrawn={withdrawn} door={doors.reinstate} />}
      {/* WHO CAME AND WENT — the field's lines from the audit log (Ajay,
          2026-09-27). A member who withdraws themselves took the confirmed
          count from 19 to 18 with nothing here saying who or when. */}
      {!room && <div style={{ marginTop: 16 }}>
        <RecentChanges
          title="Recent changes to the field"
          empty="No entries or withdrawals recorded yet."
          rows={changes}
          locale={(await formattingForEvent(session.eventId)).locale}
          showKind={false}
        />
      </div>}
      <SetupFlowFooter flow={flow} href="/registration" />
    </>
  );
}
