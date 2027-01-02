import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/page-helpers";
import { cookies, headers } from "next/headers";
import { verify } from "@/lib/auth";
import { chooseGreeting } from "@/lib/domain/choose-greeting";
import { playerLanding } from "@/lib/domain/signup-choice";
import { enterTournament } from "@/app/actions/auth";
import { ClubHome, SignOut } from "@/components/ClubHome";
import { clubHomeShown } from "@/lib/domain/console-merges";
import { homeFor } from "@/lib/roles";
import { safeNextPath } from "@/lib/domain/safe-next";
import { prisma } from "@/lib/db";
import { accessibleEvents } from "@/lib/services/access";
import { NOINDEX } from "@/lib/site";

// Behind a session, and it lists the tournaments this person can reach.
export const metadata = { title: "Choose a tournament", robots: NOINDEX };
import { roleName } from "@/lib/roles";
import { casualRoundKinds, golfRegister, golfTermsFor } from "@/lib/domain/golf-terms";
import { LOGO_SIZE } from "@/components/Logo";
import { Lockup } from "@/components/Lockup";
import { RoundGoneOnPhone } from "@/components/RoundGoneOnPhone";
import { CreateFirstTournament } from "@/components/CreateFirstTournament";
import { CreateEvent } from "@/components/create/CreateEvent";
import { CreateGround } from "@/components/create/CreateGround";
import "@/components/card/card.css"; // the create's sheets come with the page, never with the part (docs/claude/design.md)
import "@/components/room/room.css";
import "@/components/create/create.css";
import "@/components/club-home.css";
import { createContextsFor } from "@/lib/services/create-contexts";
import { screensShownFor } from "@/lib/services/screens-shown";
import { orgProfile } from "@/lib/domain/org-profile";
import { OrgSetupChecklist } from "@/components/OrgSetupChecklist";
import { orgSetupFactsFor, organizationsFor, organizationsForOrganizer } from "@/lib/services/organization";
import { myAsks } from "@/lib/services/join-requests";
import { orgSetupState } from "@/lib/domain/org-setup";
import { isMatch } from "@/lib/tournament-shape";
import { Icon } from "@/components/Icon";
import { sinceWords } from "@/lib/domain/since";
import { tellApart } from "@/lib/domain/tournament-name";
import { copySeasonsFor } from "@/lib/services/copy-season";
import { DELETED_COOKIE, OPEN_EVENT_DELETED_LINE } from "@/lib/domain/deleted-words";
import { DeletedNotice } from "@/components/DeletedNotice";

export default async function ChooseTournamentPage({
  searchParams,
}: {
  searchParams: Promise<{ stay?: string; next?: string }>;
}) {
  const session = await requireSession();
  const { stay, next } = await searchParams;

  // Includes tournaments reached through organization membership, not just
  // those with an explicit per-event account — otherwise a club admin can't
  // see events their colleagues created.
  const access = await accessibleEvents(session.email);
  const events = await prisma.event.findMany({
    where: { id: { in: access.map((a) => a.eventId) } },
    include: { _count: { select: { players: true } }, organization: { select: { name: true, kind: true, country: true, communityNoun: true, golfTerms: true, timeZone: true, locale: true, seasonStartsOn: true, seasonEndsOn: true } } },
    orderBy: { createdAt: "desc" },
  });
  // Two of one name — only completed ones may share it — are told apart by their date (`tellApart`).
  const toldApart = tellApart(events);
  // Null for anybody who runs no organization of their own, which is every
  // player invited to somebody else's tournament.
  const facts = await orgSetupFactsFor(session.email, session.name);
  const setup = facts ? orgSetupState(facts) : null;

  const roleByEvent = new Map(access.map((a) => [a.eventId, a]));
  const accounts = events.map((event) => ({
    id: event.id,
    eventId: event.id,
    role: roleByEvent.get(event.id)?.role ?? "player",
    source: roleByEvent.get(event.id)?.source ?? "event",
    event,
  }));

  // With exactly one tournament there's nothing to choose between, so don't
  // make people click through a list of one — the common case for players.
  // `?stay=1` keeps the picker visible for anyone who wants to create another.
  //
  // No active-event cookie is set here: cookies can only be written from a
  // Server Action or Route Handler, not during a render. It isn't needed
  // either — with a single account, getSession's "most recent tournament"
  // fallback already resolves to this one.
  if (accounts.length === 1 && !stay) {
    /**
     * The remembered destination wins, when there is one.
     *
     * This is where a deep link finally lands: somebody followed a link to the
     * tee sheet, was asked to sign in, and this is the first point at which
     * their one tournament is known. Re-validated rather than trusted — it
     * arrived as a query parameter and could say anything.
     *
     * Only in the single-tournament branch. With several, `next` says nothing
     * about WHICH one was meant, and sending them somewhere on the wrong
     * tournament is worse than showing the picker they would have seen anyway.
     *
     * Falls back to landing BY ROLE. A player with one tournament used to be
     * sent to /dashboard — the organizer's screen, emptied by the role guards —
     * while the player app sat one hand-typed URL away.
     */
    redirect(safeNextPath(next) ?? homeFor(accounts[0].role));
  }

  /**
   * A MEMBER OF A CLUB THAT HAS NOT PUBLISHED ANYTHING YET is not a stranger.
   *
   * Walked 2026-09-28 as a plain member of a British society with no
   * tournaments: this page told them "If an organizer has invited you …
   * otherwise create your own", naming neither the society they belong to nor
   * using its word, while `/me/events` said "Your club has not published any
   * tournaments yet". Only clubs they belong to WITHOUT running them; an owner
   * or admin already gets the setup checklist below, which is their answer.
   */
  const joined = accounts.length === 0
    ? (await organizationsFor(session.email)).filter((m) => m.role !== "owner" && m.role !== "admin")
    : [];
  const club = joined[0]?.organization ?? null;

  /**
   * THE TOURNAMENT THEY HAD OPEN HAS GONE (walked 2026-09-30).
   *
   * A Par tournament is deleted when it completes, or fourteen days after its
   * golf began, and the member playing in it arrived here the next morning to
   * "Welcome to TourneyHQ — your account is ready", the greeting for somebody
   * who has never used it. The signed cookie still names the tournament they
   * had open; a valid id with no row behind it is a tournament that was
   * removed, and that is the one thing worth telling them. Existence only —
   * one they were merely taken out of still exists and is not described so.
   */
  const lastOpen = accounts.length === 0 ? verify((await cookies()).get("ng_active_event")?.value) : null;
  const gone = lastOpen ? !(await prisma.event.findUnique({ where: { id: lastOpen }, select: { id: true } })) : false;
  /**
   * SOMEBODY WHO ONLY PLAYS is not asked to create a tournament (19 Dec 2026):
   * they said so at sign-up, or followed a link into the player app, and they
   * are in nothing and run nothing yet. Their Events says where a club's
   * tournaments will appear and offers a casual round.
   */
  const runsAClub = facts !== null;
  const played = playerLanding({
    next,
    tournaments: accounts.length,
    runsAClub,
    stay: !!stay,
    somethingToTell: gone || !!session.openEventDeleted,
  });
  if (played) redirect(played);
  /** What "Counts for <Season>?" is asked with, for each one this person may copy. */
  const seasons = await copySeasonsFor(accounts.filter((a) => a.role === "admin").map((a) => a.event));
  const greeting = chooseGreeting({ tournaments: accounts.length, lastOpenRemoved: gone, clubName: club?.name ?? null, runsAClub });

  const notices = (
    <>
        <DeletedNotice line={(await cookies()).get(DELETED_COOKIE)?.value ?? ""} />
        {/* The event they had open was deleted somewhere else, and the Events list is not theirs to open (`requireEventSession`). */}
        {session.openEventDeleted && (
          <p role="status" data-open-event-deleted="" style={{ margin: "0 0 14px", fontSize: 14, lineHeight: 1.5 }}>
            {OPEN_EVENT_DELETED_LINE}
          </p>
        )}
    </>
  );
  const list = (
    <>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {accounts.map((a) => (
            <form key={a.id} action={enterTournament.bind(null, a.eventId)}>
              <button
                type="submit"
                className="card elev-sm"
                style={{
                  width: "100%",
                  textAlign: "left",
                  display: "flex",
                  // `.card` is `display: flex; flex-direction: column`, so an
                  // inline `display: flex` sets the display it already had and
                  // leaves the COLUMN in place. This row rendered as a centred
                  // stack — name, meta, then the tag and arrow underneath —
                  // with `space-between` distributing it vertically and
                  // `textAlign: left` overruled by `alignItems: center`.
                  flexDirection: "row",
                  // At 320px a long word in the name and two tags were wider than the phone, and the page scrolled
                  // sideways: the tags go under the name instead.
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "8px 16px",
                  cursor: "pointer",
                  border: "1px solid var(--color-divider)",
                }}
              >
                <div style={{ flex: "1 1 120px", maxWidth: "100%", overflowWrap: "break-word" }}>
                  <div style={{ fontFamily: "var(--font-heading)", fontWeight: 500, fontSize: 17 }}>
                    {a.event.name || "Untitled tournament"}
                  </div>
                  <div className="text-muted" style={{ fontSize: 12, marginTop: 3 }}>
                    {toldApart.get(a.event.id) || a.event.dates || "No dates set"}
                    {a.event.course ? ` · ${a.event.course}` : ""} · {a.event._count.players} players
                    {/* Whose name is worth showing: a tenant shared with other
                        people, so the row says which one. A personal organizer's
                        org name is their own and adds nothing. Asked via the
                        profile rather than compared, so a society gets it too. */}
                    {a.event.organization && orgProfile(a.event.organization.kind, a.event.organization.country, a.event.organization.communityNoun).sharedRoster
                      ? ` · ${a.event.organization.name}`
                      : ""}
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flex: "none", marginLeft: "auto" }}>
                  {/* Makes inherited access legible: "why can I see this?"
                      The sentence that answered it was in a `title`, so on a
                      phone the tag said "via club" and nothing else — and it
                      said CLUB to a society, which is the noun #253 taught the
                      console to stop assuming. Per row, because each of these
                      tournaments belongs to a different outfit; the sentence
                      is under the list, said once. */}
                  {a.source === "organization" && (
                    <span className="tag tag-neutral">
                      <Icon name="buildings" /> via {orgProfile(a.event.organization?.kind, a.event.organization?.country, a.event.organization?.communityNoun).noun}
                    </span>
                  )}
                  <span className={`tag ${a.role === "admin" ? "tag-accent" : "tag-neutral"}`}>{/* Per row: the list can span clubs in two countries. */}
                    {roleName(a.role, golfTermsFor(golfRegister(a.event.organization?.country, a.event.organization?.golfTerms)).organizer)}</span>
                  <Icon name="arrow-right" style={{ color: "var(--color-accent-200)" }} />
                </div>
              </button>
            </form>
          ))}
        </div>

        {/* Said once, under the list, rather than in a tooltip on every row.
            "Why can I see this one?" is asked of a tournament nobody named you
            on — and the answer only appeared on hover, which is no answer at
            all on the device this list is opened on. */}
        {accounts.some((a) => a.source === "organization") && (
          <p className="text-muted" style={{ fontSize: 12, margin: "10px 0 0", lineHeight: 1.5 }}>
            Tournaments marked <b>via</b> are ones you reach through your role in the organization
            that runs them, rather than because somebody added you to that tournament.
          </p>
        )}
    </>
  );
  const create = (await screensShownFor(session)).has("events") ? (
          <CreateGround>
          <CreateEvent
            key={accounts.length}
            door="gate"
            contexts={await createContextsFor(session.email, facts?.country ?? "")}
            first={accounts.length === 0}
            organizationNamed={facts?.named ?? false}
            clubSteps={(setup?.outstanding ?? []).map((s) => ({ key: s.key, title: s.title, href: s.href }))}
            orgKind={facts?.kind ?? ""}
            orgCountry={facts?.country ?? ""}
            orgNoun={facts?.communityNoun ?? ""}
            asks={(await myAsks(session.email)).map((a) => ({ status: a.status, outfit: a.outfit, asked: sinceWords(a.askedAt) }))}
          />
          </CreateGround>
        ) : (
        <CreateFirstTournament
          key={accounts.length}
          first={accounts.length === 0}
          /* Whether "Who's running this?" is a real question — see the prop.
             Every organization has a name from birth, so this is the derived
             one, not the presence of a string. */
          organizationNamed={facts?.named ?? false}
          /* The club answers the first tournament waits on — see the prop.
             The same list the checklist above renders, from the same call, so
             a step cannot be outstanding in one and satisfied in the other. */
          clubSteps={(setup?.outstanding ?? []).map((s) => ({
            key: s.key,
            title: s.title,
            href: s.href,
          }))}
          /* Names the outfit in the app's own words wherever this screen
             mentions it — "Name your society", "Change it later on Society
             settings". Empty resolves to `personal`, which is what somebody
             with no organization yet is about to be given. */
          orgKind={facts?.kind ?? ""}
          orgCountry={facts?.country ?? ""}
          orgNoun={facts?.communityNoun ?? ""}
          /* THE BEST STARTING POINT A CLUB HAS IS ONE OF ITS OWN — see the
             prop. Only ones this person ORGANIZES, because `cloneEvent`
             refuses anything else and a list must not offer what the action
             will refuse; and never a casual round, which is a game of golf
             rather than a template for a competition. Newest first, because
             the tournament somebody repeats is nearly always the last one. */
          copyable={accounts
            .filter((a) => a.role === "admin" && !isMatch(a.event.shape))
            .map((a) => ({ id: a.event.id, name: a.event.name, toldApart: toldApart.get(a.event.id) ?? "", season: seasons.get(a.event.id) }))}
          /* Only asked when there is more than one — see the prop. Each one
             carries its own plan, so the retention warning follows the pick. */
          organizations={await organizationsForOrganizer(session.email)}
          /* WHAT THEY HAVE ALREADY ASKED, so the answer survives a reload.
             The ask itself was built in #433 and the "you have asked" state
             lived only in the component — so somebody who refreshed was
             offered the button again and met "you have already asked" as an
             error. The service to answer it properly existed from that day and
             nothing called it, which is exactly the class
             `every-service-is-reached.test.ts` was written to catch. */
          // Each with how long ago it was asked, in words, worked out HERE:
          // the component is rendered again in the browser and must not do
          // the arithmetic a second time, a moment later.
          asks={(await myAsks(session.email)).map((a) => ({ status: a.status, outfit: a.outfit, asked: sinceWords(a.askedAt) }))}
        />
        );
  // The new look (page 87), behind its own switch: off, everything below is today's screen, untouched.
  if (clubHomeShown((await headers()).get("x-search") ?? "")) return <ClubHome greeting={greeting} name={session.name} notices={notices} setup={setup} count={accounts.length} list={list} create={create} />;

  return (
    <main
      style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        padding: "64px 24px",
        background:
          "radial-gradient(1100px 650px at 85% -140px, var(--color-accent-900), transparent 62%), " +
          "radial-gradient(900px 500px at -10% 110%, var(--color-accent-2-900), transparent 55%), " +
          "var(--color-bg)",
        color: "var(--color-text)",
      }}
    >
      <div style={{ width: "min(640px, 100%)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 32 }}>
          {/* The one lockup — not the mark in a tinted tile, which was a third
              treatment of "the logo" beside the sidebar's and the landing's. */}
          <Lockup size={LOGO_SIZE.md} />
          <SignOut size={12} />
        </div>

        {/* Your account sits with your name — where a person looks for their own
            details — not as a second header button, which stacked untidily
            beside the logo on a phone (walked 2026-10-03). */}
        <div className="page-kicker">
          Signed in as {session.name} &middot; <Link href="/account">Your account</Link>
        </div>
        <h1 style={{ fontSize: 32, margin: "8px 0 4px" }}>
          {greeting.title}
        </h1>
        <p className="text-muted" style={{ fontSize: 14, margin: "0 0 28px" }}>
          {greeting.line}
        </p>
        {/* A quick round the club deleted under a phone that was scoring it: the phone's copy, until Done. */}
        <RoundGoneOnPhone />
        {/* The last event deleted: the line says what went and to create one to carry on, once (`deleteEvent`, GPL ruling 11 Dec 2026). */}
        {notices}
        {/* Their own way on for anybody who runs no club, whether or not one has them on its list yet. */}
        {(club || (accounts.length === 0 && !runsAClub)) && (
          <p style={{ margin: "-12px 0 28px" }}>
            <Link href="/me/events" className="btn btn-secondary">
              <Icon name="calendar-check" /> See your events
            </Link>
          </p>
        )}

        {/* The organization checklist lives HERE, and this is the only place
            it can. Every screen in the (app) shell goes through
            requireEventSession, which bounces anybody without an active
            tournament straight back to this page — so an organizer who has
            just signed up can reach nothing else. This app is event-first: the
            club settings hang off a tournament rather than the other way
            round.

            It renders nothing at all for somebody who runs no organization (a
            player invited to a tournament) and nothing once everything that
            applies is done, so the common case is unchanged.

            `currentPath` matters here specifically: the "Create your first
            tournament" step points at `/choose?stay=1`, which is THIS page —
            and `CreateFirstTournament`, the form that does it, is a few lines
            below. The row stays and still counts; it just stops offering a
            click that reloads the page under it. */}
        {setup && (
          <div style={{ marginBottom: 18 }}>
            <OrgSetupChecklist state={setup} currentPath="/choose" />
          </div>
        )}

        {list}

        {/* OFFERED BEFORE THE TOURNAMENT BUILDER, and above it on the page.
            Not because it matters more, but because it is the request this
            screen was worst at: somebody who wants to play one person over
            eighteen holes had to answer "what shape of tournament is this?"
            with three options, none of which is a match, and then find their
            way through entries, flights and a format picker to a fixture whose
            two players they knew before they started. Walked end to end on
            2026-09-07, that was six screens; this is one.

            It is a LINK, not a form. Everything the match screen asks — two
            names, holes, whether shots are given — belongs together on one
            page, and half of it inline here would be the same decision split
            across two places again. */}
        <Link
          href="/match/new"
          className="card elev-sm"
          style={{
            marginTop: 18,
            display: "flex",
            // See the tournament button above: `.card` is a COLUMN, and an
            // inline `display: flex` does not undo that. Without this the
            // icon, the wording and the arrow stacked vertically, centred.
            flexDirection: "row",
            alignItems: "center",
            gap: 14,
            textDecoration: "none",
            color: "var(--color-text)",
            border: "1px solid var(--color-divider)",
          }}
        >
          <div
            style={{
              width: 38,
              height: 38,
              flex: "none",
              display: "grid",
              placeItems: "center",
              borderRadius: 10,
              background: "color-mix(in srgb, var(--color-accent-2) 16%, transparent)",
            }}
          >
            <Icon name="sword" style={{ color: "var(--color-accent-2-200)", fontSize: 18 }} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: "var(--font-heading)", fontWeight: 500, fontSize: 16 }}>
              Just playing a round?
            </div>
            {/* Kept in step with the same door on the tournament switcher and
                with the screen itself — three places describing one screen is
                three places to drift, and all three said "two players" the day
                that stopped being true. */}
            <div className="text-muted" style={{ fontSize: 12, marginTop: 3, lineHeight: 1.5 }}>
              {/* In the golf of this person's club, from its country: the
                  British line was said to everybody until 2026-10-24. */}
              {casualRoundKinds(golfTermsFor(golfRegister(facts?.country)))}. Up to eight players, one round, no tournament
              needed.
            </div>
          </div>
          <Icon name="arrow-right" style={{ color: "var(--color-accent-200)", marginLeft: "auto", flex: "none" }} />
        </Link>

        {/* The other thing a player at the course does — see RoundCodeDoor. */}
        {accounts.length === 0 && <RoundCodeDoor />}

        {/* Keyed on the count so the form remounts (and collapses) once the
            first tournament exists, instead of staying open from its initial
            "no tournaments yet" state. */}
        {/* THE ONE CREATE, while the Events screen is shown (R5): three questions in place of today's form. Switched off, the picker's own form below is drawn unchanged. */}
        {create}

      </div>
    </main>
  );
}

/**
 * The way into somebody else's round, for a player standing at the course.
 *
 * A player given a round code but never added by email lands on /choose with
 * nothing to enter — accessibleEvents only knows people an organizer put on
 * the roster. This is their way in: the existing /play code entry, not a new
 * sign-up path. Shown only in the empty state, where "I was sent a code" is
 * the likeliest reason someone sees no events.
 *
 * DIRECTLY UNDER "Just playing a round?" (2026-10-04). It sat at the foot of
 * the page, below the whole tournament form, so the two things a player does
 * at the first tee — start a round, join one — were a screen and a half apart
 * at 393px, with the one they needed second out of sight.
 */
function RoundCodeDoor() {
  return (
          <div
            style={{
              marginTop: 12,
              // Clear of the tournament card below, which starts at its edge.
              marginBottom: 18,
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
            }}
          >
            <div>
              {/* SAYS WHAT IT IS, BECAUSE THE READER IS ALREADY SIGNED IN.
                  "Given a round code? … Join with a round code" reads as a
                  second way to sign in, which is baffling to somebody who just
                  did — raised on 2026-09-11 from this screen, and a fair
                  reading of what it said.

                  It is not a sign-in at all. `/play` runs on a PLAY SESSION,
                  minted by `createPlaySession` from the code itself and
                  entirely separate from the account cookie — which is the
                  whole point of it: a code puts somebody on one round's card
                  without an organizer having added them by email. So the words
                  now name the situation ("someone else's round") and say
                  plainly that the account is not what gets you there. */}
              <div style={{ fontSize: 14, fontWeight: 600 }}>Playing in somebody else&rsquo;s round?</div>
              <div className="text-muted" style={{ fontSize: 12, marginTop: 2 }}>
                A round code from their organizer puts you straight onto that round&rsquo;s card. It works on
                its own — you don&rsquo;t need to be on the roster, and it has nothing to do with this account.
              </div>
            </div>
            <Link href="/play" className="btn btn-secondary" style={{ flex: "none" }}>
              <Icon name="flag" /> Enter a round code
            </Link>
          </div>
  );
}
