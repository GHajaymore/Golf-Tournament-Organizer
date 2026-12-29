import Link from "@/components/RoomLink";
import { screenMetadata } from "@/lib/screen-metadata";
import { formattingFor } from "@/lib/domain/locale";
import { TournamentFormatting } from "@/components/TournamentFormatting";
import { requireScreen } from "@/lib/page-helpers";
import { roundCodeName } from "@/lib/domain/round-label";
import { loadEventState, settingsOf } from "@/lib/services/tournament";
import { strandedEntrantCount } from "@/lib/services/round-codes";
import { isKnockoutRound, isPlayingRound } from "@/lib/stage-types";
import { PlaySettings } from "@/components/PlaySettings";
import { keepsNoSet, teesForEvent } from "@/lib/services/handicaps";
import { CourseLibrary } from "@/components/CourseLibrary";
import { courseLibraryFor } from "@/lib/services/course-library-view";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { EventSetupClient } from "@/components/EventSetupClient";
import { ScopeLockBanner } from "@/components/ScopeLockBanner";
import { SetupFlowFooter } from "@/components/SetupFlowRail";
import { setupRailFor, tournamentStatusFor, screenLocksFor } from "@/lib/services/tournament-status";
import { railSpeaks } from "@/lib/domain/setup-flow";
import { SetupChecklist } from "@/components/SetupChecklist";
import { MoreInfo } from "@/components/MoreInfo";
import { SettingsNav, SettingsSectionAnchor, type SettingsSection } from "@/components/SettingsNav";
import { statusChecklist, clubBrandingState } from "@/lib/services/checklist";
import { isMatch } from "@/lib/tournament-shape";
import { soleVenueCourse } from "@/lib/services/course-resolution";
import { fieldCapFor } from "@/lib/services/limits";
import { acrossRoundsRefusal } from "@/lib/services/round-change";
import { playedFromDoor } from "@/lib/services/tees-in-use";
import { screensShownFor } from "@/lib/services/screens-shown";
import { EventDetails } from "@/components/event/EventDetails";
import { eventBand, eventDock, eventRows, standardSettings, stillOpen, teesStillOwed, type StoredEvent } from "@/lib/domain/event-rows";
import { golfRegister } from "@/lib/domain/golf-terms";
import { markOf } from "@/lib/domain/setup-field";
import { onlySetAt, teesBlankWords } from "@/lib/domain/launch-check";
import { chosenEventTee } from "@/lib/domain/venue";
import { eventNextFor } from "@/lib/services/event-next";
import { organizationAccess } from "@/lib/services/org-access";
import { standardTeesAsked, standingCourses } from "@/lib/services/standing-tees";
import { COPY_WORDS } from "@/lib/domain/copied-course";
import { shutTo } from "@/lib/domain/shut-doors";
import { screenName } from "@/lib/nav";
import { courseGoneForMany } from "@/lib/services/course-gone";


export const metadata = screenMetadata("/event");

export default async function EventPage({
  searchParams,
}: {
  /**
   * `?course=<id>` opens that course's card editor.
   *
   * Score entry links here when the round's venue has no card, or when
   * somebody reading the card below spots something wrong. There is one card
   * editor in this app; the alternative to deep-linking it was growing a
   * second one on the entry screen, which is how the event's own card came to
   * disagree with its venue's.
   *
   * `?open=tees` opens that line of the new screen: another room sent the person to answer it.
   */
  searchParams: Promise<{ course?: string; open?: string }>;
}) {
  const session = await requireScreen("event");
  /**
   * WHERE EACH LIFTED BLOCK IS DRAWN (R3-1). A block that has a redesigned room of its own is drawn
   * there and not in this old body, by ONE boolean per block from the one question `screensShownFor`.
   * With the redesign switch off, every room is not shown and every block is drawn here, as ever.
   */
  const shown = await screensShownFor(session);

  /**
   * EVERYTHING THIS SCREEN NEEDS THAT ONLY NEEDS THE SESSION, AT ONCE.
   *
   * This page made TWELVE round-trips one after another, four of them from
   * inside the JSX — `organizationsForOrganizer` twice, `enteredCardCount`
   * and `entitlementForEvent` — where they do not merely cost their own
   * latency but stall the render that is already in progress.
   *
   * Almost none of them depended on each other. They were sequential because
   * `await` on its own line reads naturally, not because anything needed the
   * previous answer: the tees, the setup flow, the access list, the card
   * count and the plan entitlement are all answers to "this event id" and
   * could always have been asked together.
   *
   * Two waves now — this one off the session, the one below off what it
   * returns. Measured on the demo data before and after; see the PR.
   *
   * `loadEventState` is in here with the rest rather than gating them. It can
   * come back null, and then everything else was wasted work — but that path
   * ends in a redirect, so the waste is on a request nobody reads, and paying
   * for it buys the other eleven their parallelism on every request that is
   * actually served.
   */
  const [state, flow, eventTees, params, strandedCount, teesDoor, playedFrom] = await Promise.all([
    loadEventState(session.eventId),
    // The rail, as the state machine draws it (PR 3).
    setupRailFor(session.eventId),
    teesForEvent(session.eventId),
    searchParams,
    /**
     * Entrants with no email address, so the sign-in control can say what
     * turning Round Codes off would cost BEFORE the dropdown is touched.
     *
     * The same function `saveTournamentSettings` counts with, so the screen
     * and the refusal cannot name different numbers — which is the fault this
     * rule already had once, when a duplicated condition in the caller
     * shadowed the real one.
     *
     * In this wave because it needs only the session, like the six above it.
     */
    strandedEntrantCount(session.eventId),
    /**
     * Whether the tournament's tees may change now, and if not why — the very
     * call `setEventDefaultTee` refuses with (the rounds rule, `field-tees`), so
     * Played from is drawn shut with the sentence rather than offered and then
     * refused at Save (round G594-1, 10 Nov).
     */
    acrossRoundsRefusal(session.eventId, { kind: "field-tees" }),
    /**
     * And Played from's own door, which is NOT that one since N6f (the Golf Product Lead, 22 Dec): `setEventDefaultTee`
     * takes the press while a medal is under way, the started round keeping its tees, so the box is shut only by what it
     * would still be refused with whatever is chosen. Who may play other tees keeps `teesDoor`, as `saveTournamentSettings`.
     */
    playedFromDoor(session.eventId),
  ]);
  if (!state) redirect("/");
  const e = state.event;
  /**
   * THE COURSE IT WAS LAST PLAYED AT, NO LONGER IN THE CLUB'S COURSES (P-COPY-CARD): a copy made after the course was removed has no
   * course and no card, and keeps the name as text only. The Course line is empty and asks for one (`courseGoneFrom`).
   */
  const courseGone = (await courseGoneForMany([e])).get(e.id) ?? null;
  // The machine's lock on the details (PR 5b) — the one `saveEvent` asks (`refuseIfLocked(…, "details")`).
  const details = await screenLocksFor(session.eventId, ["details"]);
  const locked = details.locks.length > 0;
  // The state machine's answer (PR 3): the checklist's rows and the journey card's phase.
  const told = await tournamentStatusFor(session.eventId, state.today);
  /**
   * THE COURSE A TOURNAMENT HOLDS ONLY AS A VENUE, shown in the form.
   *
   * Tournaments created before #626 had their club's home course attached as
   * a venue and nothing in `course`/`courseId`, so this form showed an empty
   * "Golf course" over a tournament whose dashboard named the course. Shown
   * here when the event names no course and has no card of its own — the same
   * condition `soleVenueCourse` answers the scoring from — and saving the form
   * then writes the id, which heals the old shape for good.
   */
  const inheritedVenue =
    // Where the players arrange their own, a course left on the event is nobody's answer.
    e.courseMode !== "open" && !e.courseId && !e.course.trim() && !e.customPars.trim() ? soleVenueCourse(e) : null;

  /**
   * And the second wave: the two that genuinely need an answer from the
   * first — both of them the club's id.
   */
  const [library, org] = await Promise.all([
    // The club's own courses, its home course, the card-reading entitlement and the `?course=` check, read
    // in the one place the club's Courses screen reads them (R2). The setup picker used to read a bundled
    // list of four invented layouts, so it offered courses nobody plays and scored against cards that do
    // not exist.
    courseLibraryFor(e.organizationId, e.id, params.course ?? ""),
    prisma.organization.findUnique({
      where: { id: e.organizationId },
      // `kind` so the branding nudge calls the outfit by its own name — a
      // society is not a club. See ChecklistState.orgKind.
      select: {
        defaultCourseId: true,
        logoUrl: true,
        themeSetAt: true,
        kind: true,
        // How this club writes a date and an amount — the default this
        // tournament may override. See domain/locale.ts.
        locale: true,
        currency: true,
        // The club's own golf words, for the new screen's kinds and standards.
        country: true,
        golfTerms: true,
      },
    }),
  ]);
  const { courses, homeCourseId, cardScanAvailable, openCourseId } = library;

  /**
   * How this tournament writes its dates: its own answer, then the club's,
   * then US English. Resolved once here rather than in each component, so two
   * halves of one screen cannot disagree about it.
   */
  const fmt = formattingFor(org, e);


  /**
   * A match keeps the checklist honest about what it actually has.
   *
   * `setupFlowFor` already returns null for one — two people on the first tee
   * have no tournament to set up — but the checklist below it went on offering
   * Flights and Staff & helpers, which the sidebar closed for a match long ago.
   */
  const matchEvent = isMatch(e.shape);


  /**
   * WHAT THIS PAGE CONTAINS, because it is long enough that you cannot see.
   *
   * Measured: 6,221px after folding the tee tables away — 7.7 phone screens —
   * across four independent areas with nothing between them but a gap. An
   * organizer coming to change who can see the leaderboard scrolls past the
   * whole setup form, the journey card and every course the club owns, with
   * no way of knowing that section exists until they arrive at it.
   *
   * `SettingsNav` is the app's existing answer to exactly this. It was built
   * for Club settings at 11,000px, and its own header sets out why a nav
   * rather than collapsing everything: sections already carry their own
   * headings, and several hold unsaved drafts behind a Save button that a
   * disclosure unmounting its children would throw away silently. Both are
   * true here too — which is why the tee tables ARE folded (they hold no
   * draft and carry no heading of their own) and these sections are not.
   *
   * Used on one screen until now. Second reader, same component.
   */
  /**
   * EACH LABEL NAMES THE SECTION, NEVER THE PAGE.
   *
   * `details` read "Tournament details", which is this screen's own `<h1>` and
   * the sidebar's name for it — so the first thing in a control headed "On
   * this page" was the page. It answered "where does this go?" with "here",
   * and it matched no heading in the section it scrolls to, which is
   * "Tournament identity".
   *
   * The other two were right and are the convention: `Courses` is
   * `CourseLibrary`'s own card title and `Players & scoring` is
   * `PlaySettings`'. A jump-to link is a promise about what you will see when
   * you land, so it has to be the words that are actually there.
   *
   * `/organization`, the other screen with one of these, never had the fault —
   * seven sections, not one of them called "Club settings".
   */
  /**
   * WHERE THE COURSE LIBRARY IS DRAWN (R3). With Event shown, the screen picks the course itself (one, or more than one) and
   * the club's own courses live on Courses, so the library is drawn under it only while Courses is not shown to take it: a
   * club can never be left with no way to add a course.
   */
  const eventShown = shown.has("event");
  const courseLibrary = (
    <SettingsSectionAnchor id="courses">
      <CourseLibrary
        courses={courses}
        canEdit={session.viewRole === "admin"}
        // Resolved here rather than in the component: a locked feature has
        // to be visible before somebody photographs a card and uploads it.
        cardScanAvailable={cardScanAvailable}
        // Tournament details picks THIS event's courses; the club's own Courses screen does not.
        eventPick
        homeCourse={homeCourseId}
        // Checked against the club's own courses rather than trusted: this
        // arrives off the query string, and opening an editor for a row that
        // is not theirs would be the screen contradicting every action
        // behind it.
        openCourseId={openCourseId}
      />
    </SettingsSectionAnchor>
  );
  const status = told?.status ?? null;
  const teesMark = status ? markOf("tees", status, chosenEventTee(e) ?? "", null) : null;

  /**
   * EVENT DETAILS IN THE NEW LOOK (RD-07): one card, and nothing of the old screen round it. No second title, no "On this page",
   * no checklist, no Players & scoring card and no set-up footer: the card's dock is the one place that says what is next. What each
   * line says, what is fixed and what is next are read here, from what is stored and from the machine, and handed over as facts.
   */
  if (eventShown) {
    const isAdmin = session.viewRole === "admin";
    const libraryHere = !shown.has("courses");
    const venueIds = courses.filter((c) => c.inEvent).map((c) => c.id);
    const [next, clubCourses, access] = await Promise.all([
      eventNextFor(e.id, state.today),
      standingCourses(e.organizationId, [...venueIds, e.courseId ?? ""]),
      organizationAccess(session),
    ]);
    const event: StoredEvent = {
      name: e.name, playKind: e.playKind, startOn: e.startOn, endOn: e.endOn, dates: e.dates, datesTentative: e.datesTentative,
      format: e.format, course: courseGone !== null ? "" : e.course || inheritedVenue?.name || "", city: e.city || inheritedVenue?.city || "",
      address: e.address, courseMode: e.courseMode, courseId: e.courseId ?? inheritedVenue?.id ?? "",
      playerCountMode: e.playerCountMode,
    };
    const teeCourses = clubCourses.filter((c) => c.id === event.courseId || venueIds.includes(c.id));
    const settings = settingsOf(e);
    const register = golfRegister(org?.country, org?.golfTerms);
    const roundFormats = state.stages.filter((s) => isPlayingRound(s.type)).map((s) => s.format);
    const standard = standardSettings(status?.family ?? "stroke", roundFormats[0] ?? "", register, state.today);
    const coursesHref = libraryHere ? "/event#courses" : "/courses";
    const money = { localeOverride: e.localeOverride, currencyOverride: e.currencyOverride, clubLocale: org?.locale ?? "", clubCurrency: org?.currency ?? "" };
    const published = status !== null && status.step !== "setting-up";
    const rows = eventRows({
      event,
      courseGone,
      register,
      locale: fmt.locale,
      today: state.today,
      regDeadline: e.regDeadline,
      published,
      courses: courses.map((c) => ({ id: c.id, name: c.name })),
      venueIds,
      homeCourseId,
      teeCourses,
      askedOf: standardTeesAsked,
      defaultTeeId: chosenEventTee(e),
      keepsNoSet: keepsNoSet(e),
      onlyTeeId: teeCourses.length === 1 ? onlySetAt(teeCourses[0].id, eventTees.filter((t) => t.courseId === teeCourses[0].id)) : null,
      teesOwed: teesStillOwed({ mark: teesMark, published, on: told?.facts.teesOwed?.on ?? null }),
      teesDoor,
      playedFromDoor: playedFrom,
      settings,
      standard,
      roundFormats,
      money,
      coursesHref,
      entriesName: screenName("/registration"),
    });
    // The tees a round needs may be that round's own to choose: the machine's way out says where (`teesOwedFact`).
    const teesWayOut = next?.launchWayOut ?? null;
    const teesElsewhere = teesMark === "required-before-launch" && teesWayOut && !teesWayOut.href.startsWith("/event") ? teesWayOut : null;
    return (
      <>
        <EventDetails
          key={e.id}
          band={eventBand(next, "setup-details", stillOpen(rows))}
          rows={rows}
          event={event}
          // What the club holds of the course and the tees, as stored (D19-UNTOUCHED-BOX): a press says what it saw of these.
          stored={{ course: e.course, courseId: e.courseId ?? "", courseMode: e.courseMode, card: { pars: e.customPars, strokeIndex: e.customStrokeIndex }, teeId: chosenEventTee(e) }}
          locked={locked}
          locks={details.locks}
          correction={details.correction}
          teesDoor={teesDoor}
          playedFromDoor={playedFrom}
          isAdmin={isAdmin}
          mayKeepTees={access?.canEdit ?? false}
          dock={eventDock(next, { dated: e.startOn !== "", courseOwed: rows.where === "unset", isAdmin, shut: next ? shutTo({ steps: [], job: next.job }, session.viewRole) : [], teesPress: rows.tees.press, teesElsewhere })}
          asked={params.open ?? null}
          marks={{
            name: status ? markOf("name", status, e.name, null) : null,
            date: status ? markOf("dates", status, e.startOn, null) : null,
            course: status ? markOf("course", status, rows.where === "unset" ? "" : rows.where, null) : null,
            tees: teesMark,
          }}
          today={state.today}
          locale={fmt.locale}
          regDeadline={e.regDeadline}
          hasKnockout={state.stages.some((s) => isKnockoutRound(s.type))}
          courses={courses.map((c) => ({ id: c.id, name: c.name, city: c.city, address: "", cardNote: c.cardNote }))}
          venueIds={venueIds}
          addCourseHref={coursesHref}
          coursesAnchor={!libraryHere}
          settings={settings}
          standard={standard}
          roundFormats={roundFormats}
          money={money}
          howInHere={!shown.has("players")}
          shareHere={!shown.has("home")}
          strandedCount={strandedCount}
          asksWeekly={state.stages.length > 1 || settings.attendanceMode !== "everyone"}
          shareToken={e.shareToken}
          rounds={state.stages.map((s) => ({ stageId: s.id, label: roundCodeName(state.stages, s), code: s.accessCode }))}
        />
        {libraryHere && <div style={{ marginTop: 20 }}>{courseLibrary}</div>}
      </>
    );
  }

  const sections: SettingsSection[] = [
    { id: "details", label: "Tournament identity" },
    { id: "courses", label: "Courses" },
    { id: "scoring", label: "Players & scoring" },
  ];
  const teesBlank = teesBlankWords(eventTees);
  // Every step's verdict from the STATE MACHINE, which the rail above draws
  // too, so the list under the rail cannot disagree with the rail above it.
  const checklist = statusChecklist(told?.status.setup.steps ?? [], {
    isMatch: matchEvent,
    ...state,
    branding: clubBrandingState(org),
    orgKind: org?.kind,
  });

  return (
    <>
      <div style={{ marginBottom: 20 }}>
        <div className="page-kicker">Set up</div>
        <h1 className="page-title">Event details</h1>
        {/* ONE JOB NOW, AND THE SUBTITLE SAYS SO.
            It read "Manage your tournaments, or configure the one you're
            running" — an accurate description of a screen doing two things,
            and the plainest evidence that it was. Managing the SET moved to
            /tournaments, which the sidebar's Club group already had the right
            heading for. */}
        {/* Short, the rest an ⓘ away (Ajay, 2026-10-05). */}
        <MoreInfo short="Where it's played, when, and how it's scored." style={{ marginTop: 6 }}>
          To switch between tournaments or start another, go to <Link href="/tournaments">Events</Link>.
        </MoreInfo>
      </div>


      <ScopeLockBanner locks={details.locks} correction={details.correction} isAdmin={session.viewRole === "admin"} />

      {/* The checklist stays, but only once setting up has gone quiet (`railSpeaks`) — the moment setup is complete.

          Two progress lists on one screen is worse than either alone, and
          these two disagree by design: the track above (the lifecycle stepper, the one count since the set-up rail
          was deleted, B5) is ORDERED and says what to do next, the checklist is a flat status board including the
          optional items (staff, club branding) that a guide must not put in anybody's way. While setup is running
          the ordered one wins; afterwards the checklist is what an organizer comes back to. */}
      {!railSpeaks(flow) && (
        <div style={{ marginBottom: 16 }}>
          {/* Folded to one line once the tournament is launched (2026-10-05):
              setup is finished, and the list sat above the settings an
              organizer comes back to change. */}
          {/* Only an Organizer opens this screen, and no row refuses one. */}
          <SetupChecklist items={checklist} shut={[]} currentPath="/event" folded={!!told && told.status.step !== "setting-up"} />
        </div>
      )}

      <SettingsNav sections={sections} />

      <SettingsSectionAnchor id="details">
        {courseGone !== null && (
          <p className="text-muted" style={{ fontSize: 13, margin: "0 0 12px" }}>
            {COPY_WORDS.lastPlayedAt(courseGone)}
          </p>
        )}
        <EventSetupClient
          key={e.id}
          today={state.today}
          hasKnockout={state.stages.some((s) => isKnockoutRound(s.type))}
          roundFormats={state.stages.filter((s) => isPlayingRound(s.type)).map((s) => s.format)}
          locale={fmt.locale}
          locked={locked}
          fieldCap={await fieldCapFor(e.organizationId)}
          initial={{
            name: e.name, playKind: e.playKind, startOn: e.startOn, endOn: e.endOn, dates: e.dates, datesTentative: e.datesTentative,
            format: e.format, course: courseGone !== null ? "" : e.course || inheritedVenue?.name || "", city: e.city || inheritedVenue?.city || "",
            address: e.address, regDeadline: e.regDeadline, regOpens: e.regOpens, capacity: e.capacity,
            playerCountMode: e.playerCountMode, manualPlayerCount: e.manualPlayerCount,
            courseMode: e.courseMode, courseId: e.courseId ?? inheritedVenue?.id ?? "",
          }}
          // What the club holds of each decision, as stored (D19-UNTOUCHED-BOX): a press says what it saw of these.
          stored={{
            course: e.course, courseId: e.courseId ?? "", courseMode: e.courseMode, card: { pars: e.customPars, strokeIndex: e.customStrokeIndex },
            startOn: e.startOn, endOn: e.endOn, format: e.format, playerCountMode: e.playerCountMode,
          }}
          playersCount={state.confirmed.length}
          // The id travels now. It was dropped here, which is the whole reason
          // the tournament's venue was the one thing in the app picked by
          // typing a name — the screen never had anything else to pick by.
          courses={courses.map((c) => ({ id: c.id, name: c.name, city: c.city, address: "", cardNote: c.cardNote }))}
        />
          {/* HOW THIS ONE WRITES ITS DATES AND ITS MONEY.
              In the identity section because that is what it is: the same kind
              of fact as the name and the venue, and the section a reader is
              already in when they notice a date reads wrong. Almost every
              tournament leaves both following the club — see the component. */}
          <div className="card elev-sm" style={{ marginTop: 16 }}>
            <span className="card-kicker">Dates and money</span>
            <TournamentFormatting
              localeOverride={e.localeOverride}
              currencyOverride={e.currencyOverride}
              clubLocale={org?.locale ?? ""}
              clubCurrency={org?.currency ?? ""}
              canEdit={session.viewRole === "admin"}
            />
          </div>
      </SettingsSectionAnchor>

      {/* Always available, never a blocker here. A tournament may not need
          course data to score — gross match play doesn't — and still want it,
          because printed scorecards carry par, yardage and stroke index next
          to the club's logo. */}
      {courseLibrary}

      {/* The event-level "Course card" section used to sit here, and it was
          the same job done twice on one screen — worse, done twice into two
          different places. It wrote the card onto the EVENT
          (`customPars`/`customStrokeIndex`); the Courses section above writes
          it onto the venue. `courseForRound` prefers the venue, so an
          organizer who typed a card here on a tournament that already had a
          venue watched it be silently ignored.
          Nothing is lost: Courses above can look a course up, add one, or
          paste a card, and every one of those produces a real venue with tees
          and a verification state, which the event card never had. */}

      <SettingsSectionAnchor id="scoring">
        <PlaySettings
          mode="tournament"
          settings={settingsOf(e)}
          canEdit={session.viewRole === "admin"}
          strandedCount={strandedCount}
          shareToken={e.shareToken}
          eventName={e.name}
          rounds={state.stages.map((s) => ({
            stageId: s.id,
            label: roundCodeName(state.stages, s),
            code: s.accessCode,
          }))}
          // The sets this course is rated for, so the choice names real tees
          // with their real ratings rather than asking for one blind.
          tees={eventTees.map((t) => ({
            id: t.id,
            // Which course, because a two-venue tournament offers both and
            // clubs name their markers alike — see TeeOption.courseName.
            courseName: t.courseName,
            name: t.name,
            courseRating: t.courseRating,
            slopeRating: t.slopeRating,
            rated: t.rated,
          }))}
          defaultTeeId={chosenEventTee(e)}
          teesDoor={teesDoor}
          playedFromDoor={playedFrom}
          teesBlank={teesBlank}
          teesMark={teesMark}
          howInHere={!shown.has("players")}
          shareHere={!shown.has("home")}
          teesHere={!shown.has("event")}
        />
      </SettingsSectionAnchor>


      <SetupFlowFooter flow={flow} href="/event" />
    </>
  );
}
