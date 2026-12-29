import { throwWhenTheTestAsks } from "@/lib/e2e-force-error";
import { Suspense } from "react";
import { NOINDEX } from "@/lib/site";
import { DeniedNotice } from "@/components/DeniedNotice";
import { ArchiveBanner } from "@/components/ArchiveBanner";
import { ArchiveReadOnly } from "@/components/ArchiveReadOnly";
import { archiveRefusalFor, paymentDueNoticeFor } from "@/lib/services/club-archive";
import Link from "@/components/RoomLink";
import { golfRegisterForEvent, golfRegisterForOrganization } from "@/lib/services/organization";
import { GolfTermsProvider } from "@/components/GolfTermsProvider";
import { golfTermsFor } from "@/lib/domain/golf-terms";
import { Sidebar } from "@/components/Sidebar";
import { MobileTopBar } from "@/components/MobileTopBar";
import { MobileTabBar } from "@/components/MobileTabBar";
import { EventContextBar } from "@/components/EventContextBar";
import { BackToTheRound } from "@/components/BackToTheRound";
import { ConsolePlayStatus } from "@/components/ConsolePlayStatus";
import { LifecycleStepperLazy } from "@/components/LifecycleStepperLazy";
import { NowFactsProvider } from "@/components/next/now-facts";
import { ConsoleFrameLazy } from "@/components/shell/ConsoleFrameLazy";
import { PhoneBarLazy, PhoneFootLazy } from "@/components/shell/PhoneFrameLazy";
import { PublishedLine } from "@/components/next/PublishedLine";
import { launchShellFor } from "@/lib/services/launch-shell";
import { publishLinesFor } from "@/lib/services/publish-lines";
import { navFlagsOf } from "@/lib/domain/default-board-is";
import { previewModeOf } from "@/lib/console-url";
import { playStepFor, trackFrom } from "@/lib/domain/lifecycle-track";
import { shutTo } from "@/lib/domain/shut-doors";
import { ARCHIVED_SAYS, publishHandedTo } from "@/lib/domain/now-press";
import { mergesShown } from "@/lib/domain/console-merges";
import { isOwner } from "@/lib/owner";
import { headers } from "next/headers";
import { eventNextFor } from "@/lib/services/event-next";
import { nextOnHome } from "@/lib/domain/event-next";
import { navForRole, deniedScreenNames } from "@/lib/nav";
import { lifecycleNav } from "@/lib/nav-lifecycle";
import { shellNav } from "@/lib/nav-shell";
import { clubOnly, phoneNav } from "@/lib/nav-phone";
import { KEEPS_SIDEBAR } from "@/lib/shell-here";
import { docksShown } from "@/lib/domain/console-merges";
import { loadEventState } from "@/lib/services/tournament";
import { tournamentStatusFor } from "@/lib/services/tournament-status";
import { STEP_TAG } from "@/lib/domain/tournament-status";
import { barStatusOf } from "@/lib/domain/next-press";
import { roundNameFor } from "@/lib/domain/round-label";
import { casualHome, requireSession, initialsOf } from "@/lib/page-helpers";
import { prisma } from "@/lib/db";
import { SHOWN_EVENT_ATTRIBUTE } from "@/lib/domain/shown-event";
import { brandForEvent, themeForEvent, formattingForEvent } from "@/lib/services/organization";
import { DEFAULT_LOCALE } from "@/lib/domain/locale";

/**
 * Every organizer screen, in one declaration.
 *
 * On the LAYOUT rather than on twenty-two pages, so a console screen added
 * later inherits it instead of having to remember. Nothing here is reachable
 * without a session, so a crawler cannot read it — but a page that redirects
 * can still be listed by URL, and a rule stated once at the boundary is the
 * shape that does not rot.
 */
export const metadata = { robots: NOINDEX };
import { DEFAULT_CURRENCY } from "@/lib/domain/money-format";
import { CurrencyProvider } from "@/components/ClubFormatting";
import { ClubClockAdopter } from "@/components/ClubClockAdopter";
import { OrgProfileProvider } from "@/components/OrgProfileProvider";
import { DistanceUnitProvider } from "@/components/DistanceUnitProvider";
import { clubDistanceUnit } from "@/lib/domain/distance-unit";
import { cardCss, themeCss, DEFAULT_CLUB_THEME } from "@/lib/themes";
import { settingsOf } from "@/lib/services/tournament";
import { TEAM_FORMAT_NAMES } from "@/lib/formats";
import { myPlayerIds } from "@/lib/services/me";
import { isMatch } from "@/lib/tournament-shape";
import { isOrgKind, orgProfile } from "@/lib/domain/org-profile";
import { organizationsForOrganizer } from "@/lib/services/organization";
import { RoundGoneOnPhone } from "@/components/RoundGoneOnPhone";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await throwWhenTheTestAsks();
  const session = await requireSession();
  const initials = initialsOf(session.name);
  const event = await prisma.event.findUnique({
    where: { id: session.eventId },
    // The organization's KIND rides along on a query that already runs, so the
    // sidebar can call the settings screen what it actually is without costing
    // a second round trip on every page in the console.
    // `country` rides along with it, because it decides what that kind is
    // CALLED: a community is a society in Britain and a league in the United
    // States. One query, both facts, so the word and the kind cannot come
    // from different places and disagree.
    // And `communityNoun` with them, which BEATS the country: the country is
    // only ever a good guess, and a US outfit that has always called itself a
    // society is not wrong about its own name.
    // And `timeZone`, so a club that has none can take its organizer's — see
    // `ClubClockAdopter`.
    include: { organization: { select: { kind: true, country: true, communityNoun: true, timeZone: true } } },
  });
  // The request as the middleware saw it: a layout cannot read its own address.
  const asked = await headers();
  // A casual round's dashboard only sends it to its one screen, so that is settled before any of the console is worked out. Not
  // where the event they had open has been deleted: the page says that first (`requireEventSession`).
  if (!session.openEventDeleted) await casualHome(asked.get("x-pathname"), event?.shape);
  // Whether this person is also in the field, which decides whether the play
  // shell is offered. Most club tournaments are run by someone playing in them.
  const ownEntries = event ? (await myPlayerIds(event.id, session.email)).size : 0;

  /**
   * WHICH ROUND the sidebar's round section is about.
   *
   * The five screens under that heading — tee sheet, score entry, leaderboard,
   * bracket, this week — all describe ONE round, and until this they sat under
   * headings that never said which. On a tournament whose rounds are each a
   * different format, "Leaderboard" with no round named is an incomplete
   * sentence.
   *
   * `loadEventState` is the ONLY honest source: `currentPlayedRoundIndex`
   * inside it is what every board on every screen already reads. The cheap
   * alternative — the latest round whose `playedOn` has passed — is a second
   * reader of a settled question and would disagree with the boards on exactly
   * the tournaments where it matters: a round dated today nobody has teed off
   * in, a round played early.
   *
   * It costs nothing on the 13 console pages that load this state themselves,
   * because it is `cache`d per request and theirs is the same call. It is a
   * real extra load on the others, and that is the price of the sidebar
   * agreeing with the screen beside it rather than guessing.
   *
   * Suffix is the round's FORMAT, falling back to its stage type — the same
   * pair `dashboard` and `teams` already pass to this function, so the sidebar
   * cannot name a round differently from the screens it links to.
   *
   * IT IS `boardStage`, NOT `activeStage`, AND THE DIFFERENCE IS THE WHOLE
   * POINT OF THIS HEADING. `EventState` carries THREE round answers, because
   * three different questions are being asked:
   *
   *   activeStage        the match-points chain's position — prefers a round
   *                      still IN PROGRESS over the last one played
   *   boardStage         the later of that and the last round with something
   *                      on it — what every BOARD shows
   *   nextUnplayedRound  the first round nobody has started — what a tee
   *                      sheet is drawn for
   *
   * Written first with `activeStage`, which was wrong and would have built
   * exactly the defect the comment above congratulates itself on avoiding: a
   * heading naming one round with the leaderboard directly beneath it showing
   * another. `boardStage` exists BECAUSE four boards each wrote
   * `activeStage ?? stages[0]` and all showed Week 1 of a three-week league
   * with cards in on Week 3.
   *
   * So the heading takes the board's answer. `/leaderboard` reads only
   * `boardStage`, `/entry` reads it too, and those are the two screens under
   * this heading somebody will compare it against.
   *
   * `/foursomes` is the known exception and is not a disagreement: a tee sheet
   * is drawn for a round nobody has played yet, so it is FORWARD-looking by
   * design and reads all three. A heading that refused to name a round
   * whenever the tee sheet pointed elsewhere would be silent almost always,
   * which trades a small honest imprecision for a large useless one.
   */
  const roundState = event ? await loadEventState(event.id) : null;
  // THE MENU'S THREE QUESTIONS, ASKED ONCE (R10b; `navFlagsOf`, which the dashboard asks too): is there a knockout (Qualification
  // previews who advances, so without one it reports "0 players qualify"), is there a cup (a team cup's screen, only where there
  // is a cup session), is it a league ("This week" earns a slot once there is more than one round to be a week OF; one round is a
  // medal). Screens the tournament governs (leaderboard, score entry) are filtered out of the sidebar here rather than shown and
  // then bounced. Off the rounds already loaded above, so the menu and the boards read the same ones.
  const stageTypes = (roundState?.stages ?? []).map((s) => s.type);
  const { hasKnockout, hasCup, hasWeeks } = navFlagsOf(stageTypes);
  // Teams only appear once a round is actually set to a team format, so the
  // many tournaments that never play one are not shown a link to an empty
  // screen.
  const teamRounds = (roundState?.stages ?? []).filter((s) => TEAM_FORMAT_NAMES.includes(s.format)).length;
  /**
   * THE CHIP ON EVERY CONSOLE SCREEN — the state machine's step (PR 3), on the
   * club's day (`state.today`). Request-cached: the dashboard, Tournament
   * details and Rounds & formats ask the same question under it for nothing.
   */
  const told = event && roundState ? await tournamentStatusFor(event.id, roundState.today) : null;
  /**
   * THE LIFECYCLE STEPPER (B03), from the same status as the chip, drawn for every event home: there is no switch (the Golf Product
   * Lead, 10 Dec 2026, under Ajay's "no need to keep two different versions"). The middleware hands the query over, as a layout cannot
   * read it, for the engineer's building rooms only (`mergesShown`). Which screen it sits on is the stepper's own question
   * (`usePathname`): this layout is not drawn again as an organizer moves between its screens.
   */
  /**
   * WHAT IS NEXT, ASKED ONCE (navigation slice S2): `eventNext` (`domain/event-next.ts`) is the one answer, and the track, the
   * menu and Suspend play all read it. A casual round has none (`eventNext` is null), so it keeps its one screen and no track.
   */
  const next = event && roundState && told ? await eventNextFor(event.id, roundState.today) : null;
  /** The redesign's screens this request is shown (`mergesShown`): a room once it is "on"; a building room with `?stepper=1&build=1`, never in production. */
  const merges = mergesShown(asked.get("x-search") ?? "", { owner: isOwner(session.email) });
  // Where the new Home is shown the track says what its card says: while play is suspended, Resume play (`nextOnHome`).
  const track = next && told ? trackFrom(merges.has("home") ? nextOnHome(next) : next, told.status) : null;
  // THE TRACK IS DRAWN FOR THE ORGANIZER'S VIEW ONLY (F5): a player, or an organizer Viewing as Player, sees no stepper, so none of
  // its stops (Rounds & formats, Tee times & draw) is offered on a screen they may not open. The menu still follows the track for
  // every role (`lifecycleNav` relocates a player's doors, e.g. the Team cup beside the board).
  // Nor while the event they had open has been deleted elsewhere: the list says so, and no other event's bar or Launch stands over it.
  const trackDrawn = track && session.viewRole !== "player" && !session.openEventDeleted ? track : null;
  // SUSPEND PLAY IS OFFERED ON THE DAY, NEVER WHILE UPCOMING (A6): the shell tells it the phase, so `play-status.ts` keeps its one rule.
  const playStep = playStepFor(next);
  const boardRound = roundState?.boardStage ?? null;
  const roundName = boardRound
    ? roundNameFor(roundState!.playRounds, boardRound)
    : undefined;

  /**
   * The club this person runs, asked for only when there is no tournament to
   * answer from — so the ordinary console request costs nothing extra.
   */
  const ownedOrgs = event ? [] : await organizationsForOrganizer(session.email);
  const orgKindNow = event?.organization.kind ?? ownedOrgs[0]?.kind ?? "";
  // From the SAME source as the kind, in the same order — a country read from
  // the tournament's club while the kind came from the organizer's own would
  // name one outfit after another.
  const orgCountryNow = event ? event.organization.country : (ownedOrgs[0]?.country ?? "");
  // From the same source and in the same order as the two above, for the same
  // reason: a noun read from the tournament's club while the kind came from
  // the organizer's own would name one outfit after another.
  const orgNounNow = event ? event.organization.communityNoun : (ownedOrgs[0]?.communityNoun ?? "");

  const flatSections = navForRole(session.viewRole, event ? settingsOf(event) : undefined, {
    hasTeamRound: teamRounds > 0,
    hasKnockout,
    hasCup,
    hasWeeks,
    isPlayerToo: ownEntries > 0,
    isMatch: isMatch(event?.shape),
    /**
     * The outfit's own word for itself, from the club rather than from the
     * tournament — or the sidebar reads "Club settings" to a society that has
     * not created a tournament yet, which is the same two-names fault the
     * browser tab had.
     */
    outfit: isOrgKind(orgKindNow)
      ? orgProfile(orgKindNow, orgCountryNow, orgNounNow)
      : undefined,
    // A club with no tournament yet still has club settings to reach.
    orgAdminWithoutEvent: !event && ownedOrgs.length > 0,
    roundName,
  });
  /**
   * THE MENU FOLLOWS THE LIFECYCLE wherever the stepper is drawn (the console structure review, 9 Nov). Its sections are the
   * track's own stops; which screens it lists is still `navForRole`'s answer above, rearranged (`lifecycleNav`). No track (a
   * casual round, no tournament open): `navForRole`'s menu. The redesign's screens reach it only where one is shown
   * (`merges`, above).
   */
  const sections = track ? lifecycleNav(flatSections, track, { roundName, merges, role: session.viewRole }) : flatSections;
  // Club branding replaces the TourneyHQ mark in the sidebar for every
  // tournament this organization runs (with attribution kept on free plans).
  const brand = session.eventId ? await brandForEvent(session.eventId) : null;
  // The club's word for who runs it — organizer or organiser — for the role
  // name in the sidebar, the phone tab bar and the refused-screen notice.
  // From the same club as the kind and the noun above: the tournament's, or the
  // one this organizer runs when no tournament is open.
  const register = session.eventId
    ? await golfRegisterForEvent(session.eventId)
    : ownedOrgs[0]
      ? await golfRegisterForOrganization(ownedOrgs[0].id)
      : "us";
  const organizer = golfTermsFor(register).organizer;
  // Applied inline on the wrapper so the club's colours arrive with the
  // server-rendered HTML. Injected later, the first paint would flash the
  // default orange before settling — a visible flicker of the wrong brand.
  const theme = session.eventId ? await themeForEvent(session.eventId) : DEFAULT_CLUB_THEME;
  // A stylesheet rather than an inline style attribute: "follow the device"
  // needs a media query, and an inline custom property outranks any rule, so
  // inlining would pin such a club to whichever mode happened to render.
  // themeCss emits only values it generated itself — see SAFE_CSS_VALUE.
  // The card's roles beside it, once for the console, and only under a room that wears the card (RoomCard): no other screen reads them.
  // The desktop frame (RD-15) reads the same roles, and is the only other thing that does: sent only while it may be drawn.
  /**
   * A CASUAL ROUND HAS NO CONSOLE (Ajay, 2026-10-06: "casual round should be
   * just one screen"). Its screen is `/entry`, which keeps the card, says where
   * it stands and the money, and holds everything else behind its More. A
   * sidebar and a tab bar of "Dashboard · Board · Scores" beside it were four
   * doors to one room. The event bar stays — it names the round and is the way
   * out to the rest of the app — and the round's other pages lead back.
   */
  const casualShell = isMatch(event?.shape);
  // THE FRAME IS THE CONSOLE'S, NOT A ROOM'S (the review of 14 Dec): once any room is shown, every organizer screen has the bar, and the rail
  // wherever an event is open, so no page swaps one whole frame for another. Not a casual round (one screen) and not a player.
  const frame = merges.size > 0 && !casualShell && session.viewRole !== "player" ? shellNav(sections, trackDrawn, flatSections, session.viewRole === "admin") : null;
  // The phone's half of the same frame (RD-16): the same rooms and doors, with the tabs picked by where the event is.
  // With the open event deleted elsewhere no room of it is offered: each would only send her back to the list.
  const phone = frame ? phoneNav(session.openEventDeleted ? clubOnly(frame) : frame, trackDrawn) : null;
  // WHERE THE FRAME'S NOW STANDS ASIDE: the Docks of the rooms this request is shown, and no others (`docksShown`). Plain words, for the browser.
  const docked = docksShown(merges);
  const themeStyleSheet = themeCss(theme, "#club-theme") + cardCss(theme, '#club-theme [data-look="card"]') + (frame ? cardCss(theme, "#club-theme .sh-frame") : "");
  // Beside the theme, for the same reason: one club decision, a dozen readers.
  const fmt = session.eventId
    ? await formattingForEvent(session.eventId)
    : { locale: DEFAULT_LOCALE, currency: DEFAULT_CURRENCY };
  const archived = session.eventId
    ? await archiveRefusalFor(session.eventId, session.viewRole === "player" ? "player" : "organizer")
    : null;
  const paymentDue = event ? await paymentDueNoticeFor(event.organizationId, session.userId) : null;
  const previewMode = previewModeOf(asked.get("x-search") ?? "");
  /**
   * THE ONE NOW PRESS (S2; replaces the shell's Launch): `NowPress`, drawn inside the stepper, presses `job.door`. When the job is
   * publishing, the Organizer's press opens the launch dialog in place, read from the machine as before (`launchShellFor`: the
   * same action, refusal and gate as the card's press, the three lists from `launchListsOf`). Only an Organizer is
   * handed the dialog; staff may follow a link; nobody may press on a read-only archive.
   */
  // Offered whenever the machine's next action is Launch, the job or not (`LaunchOffer`): the shell has always offered it on every set-up screen.
  const archivedWords = archived ?? (event?.archivedAt ? ARCHIVED_SAYS : null);
  // Whether anybody is handed it is the one answer Home asks too (`publishHandedTo`).
  const publishable = publishHandedTo({ launchOffered: next?.launchOffered === true, organizer: session.viewRole === "admin", archived: archivedWords });
  const publishDialog =
    track && publishable && event && roundState && told
      ? await launchShellFor({ event, state: roundState, told, settings: settingsOf(event) })
      : null;
  // THE NEW PUBLISH BOX'S LINES (K7, H2): worked here once, by the one rule, and only where the new Home is shown and the box is
  // handed to somebody. Every screen of today's asks nothing and is handed null.
  const publishBox =
    publishDialog && merges.has("home") && event && roundState && told && next
      ? await publishLinesFor({
          eventId: event.id,
          state: roundState,
          told,
          stops: next.stops,
          launch: { enabled: publishDialog.action.enabled, refusal: publishDialog.action.disabledBecause, wayOut: publishDialog.action.wayOut },
        })
      : null;
  const press = {
    mayPress: session.viewRole !== "player",
    archived: archivedWords,
    homeShown: merges.has("home"),
    publish: publishDialog ? { label: publishDialog.action.label, summary: publishDialog.summary, launchOpen: publishDialog.launchOpen, lists: publishDialog.lists, drawn: publishDialog.drawn, enabled: publishDialog.action.enabled, refusal: publishDialog.action.disabledBecause, wayOut: publishDialog.action.wayOut, box: publishBox } : null,
    previewMode,
    // The track's doors that refuse this person (an assistant, Event details): what is next is still said, without its button.
    shut: track ? shutTo(track, session.viewRole) : [],
  };

  const sidebar = (
    <Sidebar
      sections={sections}
      name={session.name}
      role={session.role}
      viewRole={session.viewRole}
      initials={initials}
      brand={brand}
      organizer={organizer}
    />
  );

  return (
    <CurrencyProvider currency={fmt.currency} locale={fmt.locale}>
    {/* What kind of outfit this is, beside its currency and its theme — one
        fact about the organization read by a dozen screens that name it. A
        society is not a club, and the console said so in eight places. */}
    <OrgProfileProvider
      kind={orgKindNow || undefined}
      country={orgCountryNow || undefined}
      noun={orgNounNow || undefined}
    >
    {/* The club's golf words — cart or buggy, league or society — for every
        client component in the console. See GolfTermsProvider. */}
    <GolfTermsProvider register={register}>
    {/* The CLUB's distance unit, from the same country — what a form for a
        new course says. A screen showing one course's card overrides it with
        that course's own unit. See DistanceUnitProvider. */}
    <DistanceUnitProvider unit={clubDistanceUnit(orgCountryNow)} club={clubDistanceUnit(orgCountryNow)}>
    <div
      id="club-theme"
      // The event these screens are drawn for: every press says it, and the server refuses one made from a screen showing another
      // event than the open one (`domain/shown-event.ts`).
      {...{ [SHOWN_EVENT_ATTRIBUTE]: session.eventId }}
      // Drives `color-scheme` in globals.css. Native form chrome — the date
      // picker especially — is the one thing custom properties can't reach,
      // and a black calendar popup on a white page is the tell that a light
      // theme was bolted on.
      data-appearance={theme.appearance}
      // The event bar folds to one line on a phone while the stepper is drawn (lifecycle-stepper.css).
      data-stepper={trackDrawn ? "" : undefined}
      style={{
        display: "flex",
        minHeight: "100vh",
        background: "var(--color-bg)",
        color: "var(--color-text)",
        fontFamily: "var(--font-body)",
      }}
    >
      <style dangerouslySetInnerHTML={{ __html: themeStyleSheet }} />
      {/* The club’s currency, beside its theme — one club decision read by
          every screen that writes an amount. */}
      {/* THE DESKTOP FRAME (RD-15) on every console screen once any room is shown: the bar always, the rail where an event is open.
          The sidebar stays only for the addresses in `KEEPS_SIDEBAR`. With every room still building `frame` is null and this is the
          sidebar alone, as it was. */}
      {!casualShell &&
        (frame ? (
          <ConsoleFrameLazy
            old={Object.keys(KEEPS_SIDEBAR).length > 0 ? sidebar : null}
            bar={{ brand, club: frame.club, help: frame.help, account: { rows: frame.menu, name: session.name, initials, role: session.role, viewRole: session.viewRole, organizer } }}
            rail={trackDrawn && event ? { event: { name: event.name, dates: event.dates }, canSwitch: session.viewRole === "admin", nav: { home: frame.home, groups: frame.groups, more: frame.more }, track: trackDrawn, press, docked } : null}
          />
        ) : (
          sidebar
        ))}
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        {/* The mark at every width on a casual round, where no sidebar carries it. With the new frame the phone's top bar is its own. */}
        {phone ? (
          <PhoneBarLazy brand={brand} event={trackDrawn && event ? { name: event.name, dates: event.dates } : null} track={trackDrawn} canSwitch={session.viewRole === "admin"} nav={phone} />
        ) : (
          <MobileTopBar always={casualShell} />
        )}
        {event && !session.openEventDeleted && (
          <EventContextBar
            name={event.name}
            dates={event.dates}
            course={event.course}
            city={event.city}
            status={
              told
                ? barStatusOf(told.status, next)
                : { step: "setting-up", chip: "Setting up", tag: STEP_TAG["setting-up"], detail: "", dot: false }
            }
            canSwitch={session.viewRole === "admin"}
            compact={casualShell}
            // The stepper's head says the chip; the bar does not say it twice (the panel, 9 Nov).
            chip={!trackDrawn}
          />
        )}
        <main
          className={casualShell ? "app-main app-main-casual" : "app-main"}
          // One phone-shaped column on a casual round, at any width: it is one
          // screen of golf, not a console to spread across a monitor.
          style={{ flex: 1, minWidth: 0, padding: "26px 30px", maxWidth: casualShell ? 640 : 1220, ...(casualShell ? { width: "100%", margin: "0 auto" } : {}) }}
        >
          {/* A refused visit says why — see `deniedLanding`. Suspense because it
              reads the search params, which a layout cannot. */}
          <Suspense fallback={null}>
            <DeniedNotice organizer={organizer} names={deniedScreenNames()} />
          </Suspense>
          {/* A lapsed club's tournament is a read-only archive: said on every
              screen, before anything is pressed (`domain/club-archive.ts`). */}
          <ArchiveBanner sentence={archived} resubscribe={session.role === "admin"} />
          {/* A quick round deleted under a phone that was scoring it: the phone keeps the card, said so, until Done. */}
          <RoundGoneOnPhone />
          {paymentDue && (
            <p role="alert" style={{ margin: "0 0 14px", fontSize: 14, lineHeight: 1.5, color: "var(--color-danger)" }}>
              {paymentDue} <Link href="/organization#plan">Go to Your plan</Link>
            </p>
          )}
          <ConsolePlayStatus eventId={session.eventId} viewRole={session.viewRole} step={playStep} event={event} />
          {casualShell && <BackToTheRound />}
          {trackDrawn && <LifecycleStepperLazy key={`track-${session.eventId}`} track={trackDrawn} press={press} />}
          {session.viewRole === "admin" && <PublishedLine />}
          {/* A club with no time zone takes this organizer's, once. Only for
              somebody who may change it; the action re-checks that. */}
          {event && event.organization.timeZone === "" && session.role === "admin" && <ClubClockAdopter />}
          {/* AND THE SCREEN ITSELF IS READ-ONLY, in one place (2026-11-09): every
              control that writes is disabled under the banner, on every screen
              of the archived tournament, so no press reaches an action that
              would refuse it. Links, prints, exports and Club settings — where
              the way out is — stay open (`domain/archive-read-only.ts`). */}
          {/* KEYED BY THE EVENT (its own key: the track beside it has another, and two siblings of one key are drawn over again): a refresh that finds another event open (a second tab) starts the screen afresh, so nothing typed
              for one event is left in a box on another's screen, where the press would be a right one for the wrong words. */}
          <ArchiveReadOnly key={session.eventId} archived={archived !== null}>
            {/* THE PUBLISH BOX'S FACTS, HANDED DOWN TO HOME'S DOCK (K7, H2): only where the new Home is shown. Off, the tree is today's. */}
            {merges.has("home") ? <NowFactsProvider publish={press.publish} previewMode={previewMode}>{children}</NowFactsProvider> : children}
          </ArchiveReadOnly>
        </main>
      </div>
      {/* THE PHONE'S FOOT (RD-16): the Now line, the tabs and More, the last thing in the page. Without the new frame, the tab bar as it was. */}
      {!casualShell &&
        (phone ? (
          <PhoneFootLazy nav={phone} track={trackDrawn} press={press} who={{ name: session.name, role: session.role, viewRole: session.viewRole, organizer }} docked={docked} />
        ) : (
          <MobileTabBar
            sections={sections}
            name={session.name}
            role={session.role}
            viewRole={session.viewRole}
            initials={initials}
            brand={brand}
            organizer={organizer}
          />
        ))}
    </div>
    </DistanceUnitProvider>
    </GolfTermsProvider>
    </OrgProfileProvider>
    </CurrencyProvider>
  );
}
