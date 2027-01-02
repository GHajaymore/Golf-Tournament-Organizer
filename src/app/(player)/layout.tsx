import { throwWhenTheTestAsks } from "@/lib/e2e-force-error";
import { byAddress } from "@/lib/domain/my-entry";
import Link from "next/link";
import { Suspense } from "react";
import { DeniedNotice } from "@/components/DeniedNotice";
import { deniedScreenNames } from "@/lib/nav";
import { ArchiveBanner } from "@/components/ArchiveBanner";
import { archiveRefusalFor } from "@/lib/services/club-archive";
import { requirePlayerViewer, guestIsWaiting } from "@/lib/page-helpers";
import { GuestWaitingCard } from "@/components/GuestWaitingCard";
import { playerViewSwitch } from "@/lib/player-viewer";
import { PLAYER_LINK_WORDS } from "@/lib/domain/player-link";
import { GuestForget, PlayerViewSwitchLine } from "@/components/GuestLinkControls";
import { prisma } from "@/lib/db";
import { SHOWN_EVENT_ATTRIBUTE } from "@/lib/domain/shown-event";
import { hasLeftTheField } from "@/lib/domain/left-the-field";
import { playerAppShut } from "@/lib/domain/lifecycle-state";
import { brandForEvent, themeForEvent } from "@/lib/services/organization";
import { themeCss, playerColorScheme, DEFAULT_CLUB_THEME } from "@/lib/themes";
import { CurrencyProvider } from "@/components/ClubFormatting";
import { formattingForEvent, golfRegisterForEvent } from "@/lib/services/organization";
import { GolfTermsProvider } from "@/components/GolfTermsProvider";
import { golfTermsFor } from "@/lib/domain/golf-terms";
import { roleName } from "@/lib/roles";
import { DEFAULT_LOCALE } from "@/lib/domain/locale";
import { DEFAULT_CURRENCY } from "@/lib/domain/money-format";
import { OrgBrand } from "@/components/OrgBrand";
import { NOINDEX } from "@/lib/site";

// Every player screen — their card, their board, their money, their messages.
// Declared on the layout so a screen added later inherits it.
export const metadata = { robots: NOINDEX };
import { PlayTabs } from "@/components/PlayTabs";
import { usesExpenses } from "@/lib/services/expenses";
import { membershipFor, unreadTotal } from "@/lib/services/messaging";
import { BackLink } from "@/components/BackLink";

// The brand box never shrinks below what it holds, because the wordmark cannot
// (a smaller box let its "HQ" run under Messages at 320). On a tab root it holds
// the wordmark alone (about 150px); one level deeper, the Back link too (about
// 216px). Asking 216 on a tab root wrapped the controls to a second row at 375
// and 320 and pushed "Finish my card" under the tab bar, so that room is asked
// only where the Back link is drawn. Short of it, the controls wrap.
const PLAYER_BRAND_ROOM = "[data-player-brand]{min-width:150px}[data-player-brand]:has(>a){min-width:216px}";
import { PlayerSignOut } from "@/components/PlayerSignOut";
import { Icon } from "@/components/Icon";
import { TournamentSwitcher } from "@/components/TournamentSwitcher";
import { clubEventsFor } from "@/lib/services/club-events";
import { switcherFor } from "@/lib/domain/tournament-switcher";
import { PlaySuspendedBanner } from "@/components/PlaySuspendedBanner";
import { SuspensionAlarm } from "@/components/SuspensionAlarm";
import { playStatusOf } from "@/lib/domain/play-status";
import { headers } from "next/headers";
import { playerFrameShown } from "@/lib/domain/console-merges";
import { PLAYER_FRAME_CSS } from "@/components/player-frame-sheet";
import { PlayerBar } from "@/components/PlayerBar";

/**
 * The player's app.
 *
 * A separate shell from the console on purpose. An organizer works at a desk
 * and wants density — every column, bulk edits, keyboard flow. A player is
 * one-handed on a phone, in sun, halfway down a fairway, and wants three
 * numbers and a big target. One responsive layout serving both is why the
 * mobile app felt like a shrunken console: the structure was the console's.
 *
 * So the console keeps its sidebar and its 34px controls, and this gets four
 * tabs and nothing else. Underneath they share the same services and the same
 * scoring engine — the split is in presentation only, which is what keeps the
 * two from disagreeing about who is winning.
 *
 * THE CLUB'S THEME, LIKE THE CONSOLE — reversed 2026-09-24. The player app
 * briefly wore a fixed hand-hung scoreboard (design D, 2026-09-19), the same
 * green field at every club. Ajay's call now is that the player app is
 * colour-changeable from the org console just like the console and the public
 * board: one club theme, chosen once in settings, drives all three. So this
 * shell renders `themeCss` for the event's club — the note above
 * `playerColorScheme` in themes.ts has always described this "one ground
 * everywhere" model, and it is true again. A club that wants the scoreboard
 * look simply picks a dark ground; `auto` still gives a phone in daylight the
 * light ground on the course, which is what the sunlight argument was about.
 */
export default async function PlayLayout({ children }: { children: React.ReactNode }) {
  await throwWhenTheTestAsks();
  /**
   * AN ACCOUNT, OR A GUEST'S PLAYER LINK (J39/J40). A guest viewer is one
   * entry in one event with no address: every by-address reader below answers
   * nobody for it, and the club-wide part (the switcher) is not drawn; messages
   * are the link's own entry's (PR 2). A browser holding both a sign-in and a
   * link is offered the other, never merged (S4).
   */
  const session = await requirePlayerViewer();
  const viewSwitch = await playerViewSwitch();
  const guest = session.guest;
  // The new frame (page 83): one switch, read here on the server. Off, everything below is today's markup.
  const frame = playerFrameShown((await headers()).get("x-search") ?? "");
  const brand = session.eventId ? await brandForEvent(session.eventId) : null;
  // The club's word for who runs it — organizer or organiser (`golf-terms.ts`).
  const register = session.eventId ? await golfRegisterForEvent(session.eventId) : "us";
  const organizer = golfTermsFor(register).organizer;
  // The event's club theme — the same resolution the console and the public
  // board use, so all three surfaces recolour together from one club setting.
  const theme = session.eventId ? await themeForEvent(session.eventId) : DEFAULT_CLUB_THEME;
  /**
   * The fifth tab appears only where the tournament is actually splitting
   * costs — a league that never buys a round together keeps its four.
   *
   * EXACTLY WHEN THE PAGE WILL OPEN (2026-09-19). Staff used to see it
   * regardless, "so somebody can add the FIRST expense" — but `usesExpenses`
   * reads the tournament's money SETTING, not whether anything has been spent,
   * and the Money page redirects to Today whenever it is false. So for staff
   * on a tournament without money the tab was a door that bounced them back.
   * The setting is turned on in the console; once it is, everyone has the tab.
   *
   * And not while WATCHING: the page redirects anyone who is neither in the
   * field nor on the ledger, so the tab would do the same to a spectator.
   * `watching` is filled in below, once the switcher has been worked out.
   */
  const isStaff = session.role === "admin" || session.role === "assistant";
  const moneyOn = session.eventId ? await usesExpenses(session.eventId) : false;

  /**
   * IS THIS TOURNAMENT OPEN TO ITS PLAYERS YET.
   *
   * Launching locked setup and nothing else, so a player could reach the board
   * and their own card in a tournament the club was still building. Answered
   * here because this shell wraps every player screen — the reasoning the
   * metadata above is declared on, "so a screen added later inherits it".
   *
   * UNTIL ENTRIES ARE TAKEN. Once the sign-up link is published there is
   * something true to tell a player — you are in, you are on the waiting list,
   * you are not entered — and shutting the app deletes those sentences. It was
   * "draft only", keyed on a status nobody moves since the three setting-up
   * statuses became one (G1, 2026-10-31). `playerAppShut` carries the rule and
   * the reasoning; staff are never shut out.
   */
  const gateEvent = session.eventId
    ? await prisma.event.findUnique({
        where: { id: session.eventId },
        select: { name: true, dates: true, status: true, legacyStatus: true, accessGated: true, registrationOpen: true, playSuspendedAt: true, playSuspendedNote: true },
      })
    : null;
  const shut = gateEvent ? playerAppShut(gateEvent, isStaff) : false;
  // A guest whose entry is not confirmed: Today's waiting card only (S5).
  const guestWaiting = guestIsWaiting(session);
  const archived = session.eventId ? await archiveRefusalFor(session.eventId, "player") : null;

  /**
   * Messages sit in the header, not the tab bar.
   *
   * PlayTabs says four and means it — "if a fifth is ever needed, something
   * here should have to leave" — and nothing here should. A chat icon with an
   * unread count is also simply where people look for messages on a phone, so
   * respecting that rule cost nothing.
   */
  // A guest too (J39/J40 PR 2): their link's own entry; a waiting guest gets none (S5).
  const ctx = session.eventId ? await membershipFor(session, session.eventId) : null;
  const unread = ctx ? await unreadTotal(ctx) : 0;
  // Which tournament every tab is showing, and the way to the others. The same
  // rows the events list renders, so the two cannot disagree about a door.
  const switcher = guest ? switcherFor([], null, false) : switcherFor(await clubEventsFor(session.email), session.eventId ?? null, isStaff);
  /**
   * Watching, but with money on the record — a player who withdrew or was
   * disqualified after paying into a pot (2026-10-08). They are not in the
   * field, and they may still owe: the Money page reads them (`roundMoneyFor`),
   * so the tab is theirs. See `hasLeftTheField`.
   */
  const leftWithMoney =
    moneyOn && !!switcher.current?.watching && !!session.eventId
      ? (
          await prisma.player.findMany({
            where: { eventId: session.eventId, ...byAddress(session.email) },
            select: { status: true },
          })
        ).some((p) => hasLeftTheField(p.status))
      : false;
  /**
   * The club's currency, for the player half too.
   *
   * The organizer layout has provided this since the money work; this one
   * never did, so every amount a PLAYER saw fell back to the default while
   * the same club's organizer screens were correct. One club showing two
   * currencies to its two halves is worse than either being wrong alone.
   */
  const fmt = session.eventId
    ? await formattingForEvent(session.eventId)
    : { locale: DEFAULT_LOCALE, currency: DEFAULT_CURRENCY };
  // Drawn once, by today's header or by the new frame's bar (`PlayerBar`): the same two presses in either look.
  const viewsAsStaff = session.viewRole === "admin" || session.viewRole === "assistant";
  const leave = guest ? <GuestForget frame={frame} /> : <PlayerSignOut name={session.name} frame={frame} />;
  const messages = ctx && (
          <Link
            href="/me/messages"
            aria-label={unread > 0 ? `Messages, ${unread} unread` : "Messages"}
            className="btn btn-secondary"
            style={{ fontSize: 13, position: "relative", padding: "6px 10px" }}
          >
            <Icon name="chat-circle-dots" style={{ fontSize: 17 }} />
            {unread > 0 && (
              <span
                aria-hidden
                style={{
                  position: "absolute",
                  top: -6,
                  right: -6,
                  minWidth: 20,
                  height: 20,
                  lineHeight: "20px",
                  borderRadius: 999,
                  background: "var(--color-accent-300)",
                  color: "var(--color-on-accent)",
                  fontSize: 13,
                  fontWeight: 700,
                  display: "grid",
                  placeItems: "center",
                  padding: "0 4px",
                }}
              >
                {unread > 9 ? "9+" : unread}
              </span>
            )}
          </Link>
  );

  return (
    <CurrencyProvider currency={fmt.currency} locale={fmt.locale}>
    {/* The club's golf words for the player half too — see GolfTermsProvider. */}
    <GolfTermsProvider register={register}>
    <div
      id="player-theme"
      className={frame ? "pf" : undefined}
      // Which event these screens are drawn for, said by every press, as on the console (`domain/shown-event.ts`): an organizer enters
      // money and answers from here too.
      {...{ [SHOWN_EVENT_ATTRIBUTE]: session.eventId }}
      style={{
        colorScheme: playerColorScheme(theme),
        minHeight: "100vh",
        background: "var(--color-bg)",
        color: "var(--color-text)",
        fontFamily: "var(--font-body)",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <style dangerouslySetInnerHTML={{ __html: themeCss(theme, "#player-theme") + PLAYER_BRAND_ROOM + (frame ? PLAYER_FRAME_CSS : "") }} />

      {/* Off the printout with the tab bar — see the note on PlayTabs. A
          player printing their card was getting the club lockup, the messages
          button and a sign-out control on the paper. */}
      {frame ? (
        <PlayerBar switcher={switcher} name={gateEvent?.name ?? ""} brand={brand} staffSide={viewsAsStaff ? `Go to the ${organizer}’s side` : null} messages={messages}>
          {leave}
        </PlayerBar>
      ) : (
      <header
        className="no-print"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          // Wraps only when the controls and the brand's minimum room (PLAYER_BRAND_ROOM) cannot share a row
          // (320px); at 393px the header stays one row,
          // so the card and its button keep the first screen.
          flexWrap: "wrap",
          // Pays back the top inset that viewportFit:"cover" opts into.
          padding: "calc(14px + env(safe-area-inset-top, 0px)) calc(16px + env(safe-area-inset-right, 0px)) 14px calc(16px + env(safe-area-inset-left, 0px))",
          borderBottom: "1px solid var(--color-divider)",
          position: "sticky",
          top: 0,
          zIndex: 20,
          background: "color-mix(in srgb, var(--color-bg) 92%, transparent)",
          backdropFilter: "blur(12px)",
          WebkitBackdropFilter: "blur(12px)",
        }}
      >
        {/* Brand on a tab root; a way back on anything deeper. Inside an
            installed PWA there is no browser chrome, so without this a
            sub-screen is a room with no door. */}
        {/* The brand never shrinks below the Back link and the wordmark (about
            216px): the wordmark cannot shrink, so a smaller box let its "HQ"
            run under Messages at 320. Short of that room the controls wrap to
            a second row; the club-name line inside keeps minWidth 0 and its
            ellipsis. */}
        <div data-player-brand style={{ display: "flex", alignItems: "center", gap: 10, flex: "1 1 0" }}>
          <BackLink />
          <OrgBrand brand={brand} />
        </div>
        {/* The way back for someone who is both — an organizer who also plays
            should not have to sign out to run their own tournament. Rendered
            only for staff; a player has nothing to switch to. */}
        <div data-player-controls style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0, marginLeft: "auto" }}>
          {messages}
          {viewsAsStaff && (
            <Link
              href="/dashboard"
              className="btn btn-secondary"
              style={{ fontSize: 13, whiteSpace: "nowrap" }}
            >
              <Icon name="gear" /> {roleName("admin", organizer)}
            </Link>
          )}
          {/* Last, and an icon, because it is the control you want findable and
              never want to hit by accident. The shell had none at all: a player
              signing in on a phone passed round a fourball, or on the clubhouse
              iPad, left the next person signed in as them. */}
          {/* A guest has no account to sign out of: "Forget me on this phone"
              clears the link from this browser only, and revokes nothing. */}
          {leave}
        </div>
      </header>
      )}

      {/* A browser holding a sign-in AND a player link: the other, offered beside (S4). */}
      {viewSwitch.other && (
        <PlayerViewSwitchLine
          line={
            viewSwitch.other.kind === "account"
              ? PLAYER_LINK_WORDS.viewingAsGuest(session.name)
              : PLAYER_LINK_WORDS.alsoHoldsLink(viewSwitch.other.name)
          }
          button={viewSwitch.other.kind === "account" ? PLAYER_LINK_WORDS.backToAccount : PLAYER_LINK_WORDS.openTheLink}
          to={viewSwitch.other.kind}
        />
      )}

      {!frame && <TournamentSwitcher switcher={switcher} />}

      <main
        // Started afresh when another event is open: see the console's layout.
        key={session.eventId}
        style={{
          flex: 1,
          width: "100%",
          maxWidth: 620,
          margin: "0 auto",
          padding: "18px calc(16px + env(safe-area-inset-right, 0px)) 92px calc(16px + env(safe-area-inset-left, 0px))",
        }}
      >
        {shut ? (
          /* A CLOSED DOOR THAT SAYS SO. Not a 404 and not an empty board: the
             tournament exists and this player was given a way in, so the only
             true thing to say is that the club has not finished building it.

             WITH AN H1, because every screen in this app carries one —
             `e2e/layout.spec.ts` demands it on every route and
             `verify-lifecycle.mjs` walks the player app at each stage asking
             for it. The first draft used a styled span and turned 30 checks
             red, which is the cheapest way this could have been learnt. */
          <div className="card elev-sm" style={{ gap: 10, textAlign: "center", padding: "28px 20px" }}>
            <h1 className="page-title" style={{ fontSize: 17, margin: 0 }}>
              {gateEvent?.name ?? "This tournament"} hasn&rsquo;t opened yet
            </h1>
            <p className="text-muted" style={{ fontSize: 13, lineHeight: 1.6, margin: 0 }}>
              Your club is still setting it up. Nothing to do — it opens here when ready.
            </p>
            <p className="text-muted" style={{ fontSize: 13, lineHeight: 1.6, margin: 0 }}>
              Playing in something else today? Use the switcher above.
            </p>
          </div>
        ) : guestWaiting ? (
          /* S5: A PENDING OR WAITLISTED GUEST'S LINK OPENS THIS AND NOTHING ELSE.
             No card, no board, no money until the entry is confirmed; every
             write refuses them on the server too (`myPlayerIdsFor`). */
          <GuestWaitingCard eventName={gateEvent?.name ?? "Your event"} dates={gateEvent?.dates ?? ""} extra={PLAYER_LINK_WORDS.waiting} />
        ) : (
          <>
            {/* A console screen a member followed a link to says why it did not
                open — see `deniedLanding`. */}
            <Suspense fallback={null}>
              <DeniedNotice organizer={organizer} names={deniedScreenNames()} />
            </Suspense>
            {/* Above everything, on every screen: a player scoring on the 14th
                is looking at their card, not at Today. */}
            {!frame && <PlaySuspendedBanner status={playStatusOf(gateEvent)} organizer={organizer} />}
            {/* A lapsed club's tournament: paused and read-only, said before
                anybody taps a card (`domain/club-archive.ts`). */}
            <ArchiveBanner sentence={archived} resubscribe={false} />
            {/* The siren when it happens while the screen is open. */}
            {session.eventId && <SuspensionAlarm screen="player" suspended={playStatusOf(gateEvent).suspended} />}
            {children}
            {/* In the frame it stands LAST, held over the tabs (design 5.1): arriving while a score is being pressed it moves nothing
                above it, and it stays in sight as she scrolls. Not on paper. */}
            {frame && (
              <div className="no-print pf-held">
                <PlaySuspendedBanner status={playStatusOf(gateEvent)} organizer={organizer} />
              </div>
            )}
          </>
        )}
      </main>

      {/* A member with no place in the field has no stake in its pots, and
          that is true of somebody WAITING for one as much as of a spectator.
          Both named, because `watching` stopped covering the waiting list when
          the two were separated — see `isWaiting`. */}
      <PlayTabs
        guest={!!guest}
        // A guest's money (their side-game exposure) comes with the design's later PRs: no tab until then.
        showMoney={!guest && moneyOn && (!switcher.current?.watching || leftWithMoney) && !switcher.current?.waiting}
      />
    </div>
    </GolfTermsProvider>
    </CurrencyProvider>
  );
}
