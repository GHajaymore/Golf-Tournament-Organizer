import Link from "next/link";
import { headers } from "next/headers";
import { localCurrency, requestCountry } from "@/lib/domain/local-currency";
import { requireSession } from "@/lib/page-helpers";
import { prisma } from "@/lib/db";
import { parseHoleArray } from "@/lib/courses";
import { pickedCardNote } from "@/lib/domain/picked-card";
import { hasIndex, indexFigure } from "@/lib/domain/handicap-label";
import { eighteenHoleFigure } from "@/lib/domain/stored-index";
import { NewMatchForm } from "@/components/NewMatchForm";
import { LOGO_SIZE } from "@/components/Logo";
import { Lockup } from "@/components/Lockup";
import { Icon } from "@/components/Icon";
import { NOINDEX } from "@/lib/site";
import { tournamentClashFor } from "@/lib/services/tournament-clash";
import { organizationIdsForPlayer } from "@/lib/services/organization";
import { TournamentClashNotice } from "@/components/TournamentClashNotice";
import { golfRegisterForOrganization, golfTermsForEvent } from "@/lib/services/organization";
import { clubDayInWords } from "@/lib/domain/club-clock";
import { casualRoundKinds, countryRegister, golfTermsFor } from "@/lib/domain/golf-terms";
import { GolfTermsProvider } from "@/components/GolfTermsProvider";
import { themeForEvent } from "@/lib/services/organization";
import { themeCss, playerColorScheme, DEFAULT_CLUB_THEME } from "@/lib/themes";

export const metadata = { title: "Set up a round", robots: NOINDEX };

/**
 * Two people, one round, one screen.
 *
 * It sits outside the (app) shell on purpose. Every screen in there runs
 * through `requireEventSession`, which needs a tournament to already exist —
 * and the whole point of this one is that it is where a match comes from. Same
 * reason `/choose` lives out here.
 */
export default async function NewMatchPage() {
  const session = await requireSession();

  /**
   * The currency of wherever the round is being set up — the first tee, as a
   * rule — with US dollars one tap away on the form. See `local-currency.ts`.
   */
  const h = await headers();
  const localCur = localCurrency(requestCountry(h.get("x-vercel-ip-country"), h.get("accept-language")));
  // The same country, for the golf words of a golfer with no club yet.
  const here = requestCountry(h.get("x-vercel-ip-country"), h.get("accept-language"));

  // Whether they are due to play a real tournament round today. Read before
  // the roster query so the warning is decided on the same request that
  // renders the form.
  const clash = await tournamentClashFor(session.email);

  /**
   * The club's own courses, if there are any.
   *
   * Read from the organizations this person belongs to rather than from an
   * active tournament, because there may not be one — somebody who has just
   * signed up and wants to play their mate on Sunday has no event at all, and
   * a query hanging off one would send them to the picker screen instead.
   */
  /**
   * THE CLUBS THIS PERSON PLAYS IN, not the ones they staff.
   *
   * This read `OrganizationMember` directly, which holds club OFFICERS and
   * nobody else — no code path anywhere puts an ordinary roster member in it.
   * So the picker below, and the course list, were offered to the committee
   * and to no one else, on the one screen built for somebody who has no
   * committee. Four blank boxes for everybody who actually plays.
   *
   * `organizationIdsForPlayer` carries the reasoning and the limits of matching
   * a person to a club by email. It must stay the SAME scope the setup action
   * re-reads a picked `memberId` against — see `match-setup.ts` — or a member
   * picked off this list is silently recorded as a guest and the link that
   * makes the handicap the club's own is lost on every round.
   */
  const clubIds = await organizationIdsForPlayer(session.email);
  /**
   * The golf words: this person's club's, else the country they are standing
   * in — the same fallback the currency takes. "A match, stroke play or a
   * foursome" in the US, "a medal or a fourball" in Britain.
   */
  const register = clubIds[0] ? await golfRegisterForOrganization(clubIds[0]) : countryRegister(here);
  const words = golfTermsFor(register);
  const courses = await prisma.course.findMany({
    where: { organizationId: { in: clubIds } },
    orderBy: { name: "asc" },
    select: {
      id: true, name: true, city: true, pars: true, strokeIndex: true,
      source: true, verifiedAt: true, verifiedBy: true,
      // Whose course it is: the day its card was checked is that club's day, in its notation.
      organization: { select: { locale: true, timeZone: true } },
    },
  });

  /**
   * The club's members, so the people you actually play with are a tap.
   *
   * Typing four names and four handicaps is the slow part of setting a round
   * up, and it is slow every single time for the same regular four. The club
   * already knows them and knows their index.
   *
   * THE HANDICAP TRAVELS WITH THE NAME, and that is the point rather than a
   * convenience: an index typed from memory is the commonest way a net round
   * is scored wrong, and it is wrong invisibly — the card looks fine and the
   * shots are in the wrong places. The roster's value is the club's own.
   *
   * Read from the organizations this person belongs to, the same scope the
   * courses above use. Capped, because this list is sent to the browser and a
   * society with two thousand members should not ship all of them to set up a
   * fourball — the field is a filter-as-you-type, and a name that is not in
   * the first slice is still enterable as a guest.
   */
  const members = await prisma.member.findMany({
    where: { organizationId: { in: clubIds } },
    orderBy: { name: "asc" },
    take: 500,
    select: { id: true, name: true, handicap: true, handicapType: true, handicapSource: true },
  });

  /**
   * Mapped ONCE, so the roster the screen offers and the row it prefills are
   * the same objects.
   *
   * They were built twice, and the two copies disagreed about the type of a
   * handicap — which is the shape of thing that compiles and then hands a
   * number to a text field.
   */
  const roster = members.map((m) => ({
    id: m.id,
    name: m.name,
    // As a string, because that is what the handicap field holds and what
    // `parseHandicap` reads. A plus-handicap is negative in the database and
    // must be shown back as "+2", never as "-2".
    // And as the eighteen-hole index the box asks for: a nine-hole 6.8 went in as
    // an eighteen's and gave half the strokes (H13 7). A nine-hole round halves it back.
    // Nobody has given one: the box stays empty and the form says so (`scratchNote`). It offered "0", and the round
    // stored a scratch golfer nobody had declared.
    handicap: hasIndex(m) ? indexFigure(eighteenHoleFigure(m)) : "",
  }));

  /**
   * THE GROUND THE PERSON CAME FROM. This screen is reached from the player's `/me`, whose layout
   * paints the event's club theme (`themeForEvent`), or the default when there is no event; this
   * asks the same question the same way, so a member on a light club does not step from a light
   * My golf into a dark form and back. One read, no new press.
   */
  const theme = session.eventId ? await themeForEvent(session.eventId) : DEFAULT_CLUB_THEME;

  return (
    <>
    <style dangerouslySetInnerHTML={{ __html: themeCss(theme, "#match-theme") }} />
    <main
      id="match-theme"
      style={{
        colorScheme: playerColorScheme(theme),
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        padding: "48px 20px 64px",
        background:
          "radial-gradient(1100px 650px at 85% -140px, var(--color-accent-900), transparent 62%), " +
          "radial-gradient(900px 500px at -10% 110%, var(--color-accent-2-900), transparent 55%), " +
          "var(--color-bg)",
        color: "var(--color-text)",
      }}
    >
      <div style={{ width: "min(560px, 100%)" }}>
        <div style={{ marginBottom: 28 }}>
          <Lockup size={LOGO_SIZE.md} />
        </div>

        {/* The heading and the form have to describe the same screen.

            Both of these said "match play, two people" — which was the whole
            of this page, and stopped being true the moment the form learned
            about round types and pairs. A stale heading is not cosmetic here:
            it is the first thing read, so a fourball arriving to be told the
            screen is for two people leaves before scrolling to the list that
            offers exactly what they came for. */}
        <div className="page-kicker">One round, no apparatus</div>
        <h1 style={{ fontSize: 30, margin: "8px 0 4px" }}>Set up a round</h1>

        {/* YOU ARE ALREADY PLAYING ONE OF THESE TODAY — see the component.
            Before the form, because afterwards it is a post-mortem. */}
        {/* In the clashing tournament's club's golf words: it is that club's round. */}
        {clash && <TournamentClashNotice clash={clash} group={(await golfTermsForEvent(clash.eventId)).group} />}
        <p className="text-muted" style={{ fontSize: 14, margin: "0 0 24px", lineHeight: 1.6 }}>
          {casualRoundKinds(words)} — scored properly, with nothing to configure.
          Pick what you&rsquo;re playing and who&rsquo;s in it; everything else has an answer
          already, and every one of them can be changed afterwards.
        </p>

        <GolfTermsProvider register={register}>
        <NewMatchForm
          courses={courses.map((c) => ({
            id: c.id,
            name: c.name,
            city: c.city,
            // Shown, not hidden: a course with no card is still where you are
            // playing, and a level match does not need one.
            hasCard: parseHoleArray(c.pars) !== null && parseHoleArray(c.strokeIndex) !== null,
            // Said the moment the course is picked: missing, incomplete or
            // never checked. See `picked-card.ts`.
            cardNote: pickedCardNote(c, undefined, (d) => clubDayInWords(c.organization.timeZone, c.organization.locale, d)),
          }))}
          myName={session.name}
          localCurrency={localCur}
          /**
           * The organizer's OWN roster row, when they have one.
           *
           * The first name on this screen is prefilled with whoever is setting
           * the round up, and until now that row was a guest like any other —
           * so somebody who has been in their own club's roster for years was
           * labelled "guest, not added to your roster" on their own screen,
           * and had to type an index the club already knows.
           *
           * Matched on the name the session carries, which is the same string
           * that prefills the field, so the row is exactly as much a member as
           * the name in it claims. No match means no match: a personal
           * organization with an empty roster, or somebody whose account name
           * differs from their roster name, gets the guest row they had — and
           * can still pick themselves from the list.
           */
          me={
            roster.find(
              (m) => m.name.trim().toLowerCase() === session.name.trim().toLowerCase(),
            ) ?? null
          }
          members={roster}
        />
        </GolfTermsProvider>

        {/* The way back out. Somebody who wanted a field, flights and a
            sequence of rounds is one click from the screen that builds one —
            this page narrows the app deliberately, and a narrowing with no
            exit is a trap. */}
        <div style={{ marginTop: 24, minWidth: 0 }}>
          <p className="text-muted" style={{ fontSize: 15, margin: "0 0 10px", lineHeight: 1.6 }}>
            <Icon name="users-three" /> Running something bigger — a field, flights, several rounds?
          </p>
          <Link
            href="/choose?stay=1"
            className="btn btn-secondary"
            style={{ minHeight: 44, fontSize: 15 }}
          >
            Create a tournament instead
          </Link>
        </div>
      </div>
    </main>
    </>
  );
}
