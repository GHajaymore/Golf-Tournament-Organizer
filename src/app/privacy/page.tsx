import type { Metadata } from "next";
import { launchState } from "@/lib/services/signins-switch";
import { cookies, headers } from "next/headers";
import Link from "next/link";
import { privacyContact } from "@/lib/domain/privacy-contact";
import { PLANS, PAR_LIFESPAN_DAYS } from "@/lib/plans";
import { ARCHIVE_MONTHS } from "@/lib/domain/club-archive";
import { editionSwaps, landingEdition, US_OVERRIDE_COOKIE } from "@/lib/landing/edition";
import { inDialect } from "@/lib/landing/dialect";
import { pageShareMeta } from "@/lib/landing/share-meta";
import { LANDING_CSS } from "@/lib/landing/styles";
import { LandingEffects } from "@/components/LandingEffects";
import { editionNote, iconSprite, landingFooter, landingNav } from "@/components/landing/chrome";

/**
 * The privacy policy, reachable without an account.
 *
 * Public on purpose: most of the people described by the data in this app
 * never signed up for it. A club uploads its member roster and those members
 * become players in a tournament without ever seeing a login screen, so a
 * policy behind the login would be unreadable by exactly the people it is
 * about. It is also a hard requirement for the app stores.
 *
 * Every statement here is checked against what the code actually does. Where
 * something is not implemented it is not promised. The deletion it describes is
 * built (2026-09-29): `par-sweep` and the daily `/api/cron/expire-rounds`, for
 * clubs on Par's terms — and its numbers and plan names are read from
 * `plans.ts`, so this page cannot drift from the rule it states.
 *
 * Dressed as the front door since 2026-09-30: the footer's "Privacy" link had
 * landed on the app's dark serif page, with no way back but a text link, and
 * read as a different site. The words follow the visitor's edition as `/` does.
 */

/**
 * THE DAY THE POLICY LAST CHANGED, said twice on the page: over the newest entry under "Changes", and at its foot. Change it here and
 * both follow. When a later change is described, write this day out in the entry it belonged to and give the new entry this name
 * (`every-outside-service-is-on-the-privacy-page.test.ts` holds the two together).
 */
const PRIVACY_CHANGED_ON = "27 December 2026";

const PRIVACY_DESCRIPTION =
  "What TourneyHQ collects about organizers and players, why, who it is shared with, and how to have it removed.";

export const metadata: Metadata = {
  // "Privacy", not "Privacy — TourneyHQ": the root layout now appends the
  // product with a template, and carrying it here too rendered
  // "Privacy — TourneyHQ · TourneyHQ".
  title: "Privacy",
  description: PRIVACY_DESCRIPTION,
  // Its own, because a canonical inherited from the root would tell a crawler
  // this page is a duplicate of the landing page.
  alternates: { canonical: "/privacy" },
  // And its own link preview, or it is shared as the landing page (share-meta.ts).
  ...pageShareMeta({ path: "/privacy", title: "Privacy", description: PRIVACY_DESCRIPTION }),
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="lg-sec">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

export default async function PrivacyPage() {
  /**
   * Resolved per render rather than at module load, so the address follows the
   * deployment's configuration rather than whatever was set when this module
   * was first evaluated. `privacyContact` refuses a reserved address, so an
   * unset variable and an example one both land in the same branch below.
   */
  const contact = privacyContact(process.env.PRIVACY_CONTACT_EMAIL);
  const [h, jar] = await Promise.all([headers(), cookies()]);
  const { local, shown, overridden } = landingEdition(
    h.get("x-vercel-ip-country"),
    jar.get(US_OVERRIDE_COOKIE)?.value === "1",
  );
  const kept = [PLANS.society.name, PLANS.club.name, PLANS.enterprise.name];

  const page = (
    <div className="thq" lang={shown.locale}>
      <style dangerouslySetInnerHTML={{ __html: LANDING_CSS }} />
      <LandingEffects />
      {iconSprite()}
      {landingNav("privacy", await launchState())}

      <main className="legal">
      <section className="fq-hero">
        <div className="wrap">
          <span className="label">Privacy</span>
          <h1 className="h1">What we keep, <span className="o">and why.</span></h1>
          <p className="lead">
            What we collect, why, who else sees it, and how to have it removed. Written to describe
            what the software actually does, not what sounds reassuring.
          </p>
        </div>
      </section>
      <div className="wrap lg-body">

      <Section title="Who holds your data">
        <p>
          TourneyHQ is used by golf clubs, leagues, golf groups and event organizers to run competitions. When a
          club enters you into a tournament, <strong>the club decides</strong> what to collect and
          why. We store and process it on their behalf and act on their instructions.
        </p>
        <p>
          In data-protection terms the club is the <em>controller</em> and TourneyHQ is the{" "}
          <em>processor</em>. In practice that means: if you want your details corrected or removed,
          your club can do it directly, and that is usually the fastest route. If they cannot,{" "}
          {contact.kind === "address" ? (
            <>
              write to us at <a href={`mailto:${contact.email}`}>{contact.email}</a> and we will act
              on it.
            </>
          ) : (
            <>ask your club to raise it with us, and we will act on it.</>
          )}
        </p>
        <p>
          <strong>You may be in here without ever having signed up.</strong> That is normal for club
          golf — an organizer enters the field from the club&rsquo;s own membership records. It does
          not reduce your rights below, and it is why this page is readable without an account.
        </p>
      </Section>

      <Section title="What is collected">
        <p>About players in a tournament, from the club:</p>
        <ul>
          <li>Name</li>
          <li>Email address and phone number, where the club provides them</li>
          <li>Handicap index, and whether it is a 9 or 18-hole index</li>
          <li>Scores, results and any note attached to a card</li>
          <li>Weekly availability, in leagues that ask</li>
        </ul>
        <p>About people who sign in to run an event:</p>
        <ul>
          <li>Email address and name</li>
          <li>A password, stored only as a hash — we cannot read it</li>
        </ul>
        <p>About the club itself: its name, town or region, colors and logo.</p>
        <p>
          If an organizer opens self-service registration, whatever a person types into that form —
          typically the same name, contact details and handicap.
        </p>
      </Section>

      <Section title="If you register your interest">
        <p>
          Before TourneyHQ opens, the <Link href="/interest">register your interest</Link> form asks for
          your name, email address, club or golf group, which best describes you, and, if you choose, a
          phone number, how many members it has and a note. <strong>We hold this ourselves</strong>, not on any club&rsquo;s
          behalf: it is copied to our inquiries mailbox and kept in our records so we can tell you when
          TourneyHQ opens, send the discount code you were promised, answer any question you asked, and
          call you if you left a number.
        </p>
        <p>
          If you arrived by one of our links or advertisements, the link&rsquo;s campaign label
          (which post or advertisement you followed) and the name of the site that sent you are kept
          with your registration, so we can tell which ones work. They are read from the web address
          you arrived at; nothing is stored on your device and nothing is shared.
        </p>
        <p>
          If you register through a form inside Facebook, Instagram or LinkedIn instead, that platform
          passes us what you typed in it, and we keep it in the same way; the platform&rsquo;s own
          privacy policy covers what it keeps.
        </p>
        <p>
          It is used for nothing else and never sold. Write to us and we will delete it, whenever you
          ask.
        </p>
      </Section>

      <Section title="What is not collected">
        <p>
          No payment card details. When a club pays for a plan it pays on Stripe&rsquo;s own page, and
          the card goes to Stripe, never to us. Money in a tournament &mdash; entry fees, skins,
          payouts &mdash; is worked out and recorded, never taken. No location tracking: the
          app never asks a device where it is. No advertising identifiers, no advertising trackers, and no
          analytics cookies.
        </p>
        <p>
          Sign-in and abuse limits are counted against a <strong>hashed</strong> identifier. The code
          that stores those counts never receives the original value.
        </p>
      </Section>

      <Section title="Cookies">
        <p>
          One cookie signs you in and keeps you signed in. It holds a signed reference to your
          account and the time you signed in, and nothing else. A second, similar cookie is used when a player joins a round with
          a code instead of an account. Another remembers this browser for up to 400 days, so that a
          sign-in from a new one can be asked for a code, and a player&rsquo;s link can say when it
          has been opened somewhere else.
        </p>
        <p>They are not used to track you between sites or to build a profile.</p>
      </Section>

      <Section title="Who else sees it">
        <p>Only what is needed to run the service:</p>
        <ul>
          <li>
            <strong>Vercel</strong> — hosting. Serves the app and keeps standard server logs. Where
            page counts are switched on, Vercel also counts visits to each page — the page&rsquo;s
            address, the referring site, the country, and the kind of browser and device. It uses no
            cookies and does not recognise anyone from one day to the next. Any link token in an
            address is removed before it is counted. When somebody signs up for an account, and only
            then, Vercel&rsquo;s bot check (BotID) runs a script in the browser that checks the
            sign-up comes from a person using a real browser rather than an automated script; its
            answer is sent to Vercel with the sign-up.
          </li>
          <li>
            <strong>Our database provider</strong> — stores the tournament data described above.
          </li>
          <li>
            <strong>Stripe</strong> — only when a club pays for a plan. Stripe receives the
            club&rsquo;s name and the email address of the person who buys, and takes the payment.
            No player&rsquo;s details are sent.
          </li>
          <li>
            <strong>Sentry</strong> — error reports, where they are switched on. When a page fails on
            our server, a report of the fault is sent: the address of the page, with any link token
            and email address removed, and the technical details of the error. No cookies and no IP
            address are included.
          </li>
          <li>
            <strong>Resend</strong> — email. It delivers every email TourneyHQ sends &mdash; among
            them sign-in codes and new sign-in alerts, password resets, invitations, notices about an
            entry or a request to join, early-list codes and archive notices. It receives each address
            and the email itself. That includes the copy of a register-your-interest form sent to our
            inquiries mailbox, which carries what the form was given: name, email address, phone
            number, club or golf group, role, size and note.
          </li>
          <li>
            <strong>Twilio</strong> — text messages, where they are switched on. When an organizer
            sends a message by text, Twilio receives each recipient&rsquo;s phone number and the
            message.
          </li>
          <li>
            <strong>Your browser&rsquo;s push service</strong> — only on a device where somebody turns
            notifications on. Each notice goes through the service that device&rsquo;s browser uses
            (Google&rsquo;s, Apple&rsquo;s, Microsoft&rsquo;s or Mozilla&rsquo;s), encrypted so that the service cannot
            read it.
          </li>
          <li>
            <strong>Your browser&rsquo;s speech service</strong> — only when somebody presses the
            microphone to say a score or a question. The browser may send the recording to its maker
            (Google or Apple, for example) to turn it into words. We receive only the words.
          </li>
          <li>
            <strong>Zippopotam.us</strong> — to fill in the town when an organizer types a course in
            by hand, and only then. Typing a US zip code there sends that zip code to Zippopotam.us,
            and, like any request a browser makes, the organizer&rsquo;s IP address. It answers with
            a town and state; we keep only the town and address the organizer saves with the event.
          </li>
          <li>
            <strong>Anthropic</strong> — only for the features your club switches on, and only when
            someone uses them:
            <ul>
              <li>
                <em>Reading a scorecard from a photo.</em> The photograph is sent, along with the
                name of the player whose scores are being read. A photograph of a card may also show
                other players&rsquo; names and scores, and handwriting.
              </li>
              <li>
                <em>AI-written commentary.</em> Current standings, which include player names, are
                sent to generate a line of text.
              </li>
              <li>
                <em>Describing a tournament in words.</em> Only the sentence the organizer types is
                sent. No player data is included.
              </li>
              <li>
                <em>Drafting an announcement.</em> A summary of the event is sent: its name, the
                size of the field, the rounds, the leading players by name with their scores or
                points, and, where a league runs skins, who is up or down on the season and by how
                much. Contact details are never included.
              </li>
            </ul>
            Nothing is sent unless the feature is enabled and someone uses it. Photographs are sent
            to be read and are not stored by us; only the scores a person confirms are kept.
          </li>
        </ul>
        <p>We do not sell personal data, and we do not share it for advertising.</p>
      </Section>

      <Section title="Public leaderboards">
        <p>
          An organizer can publish a leaderboard on a link anyone can open, for a clubhouse screen or
          to share with a field. It shows what a leaderboard shows: names, scores and standings. It
          does not show email addresses or phone numbers.
        </p>
        <p>
          Whether to publish one is the organizer&rsquo;s decision, and they can stop sharing it at
          any time.
        </p>
      </Section>

      <Section title="How long it is kept">
        <p>
          <strong>On {PLANS.free.name}, the free plan</strong>, a tournament is deleted for good — its
          entries, cards, results and money — when its organizer marks it Completed, or{" "}
          {PAR_LIFESPAN_DAYS} days after its first round is played, whichever comes first. This applies
          to clubs that joined after the free plan&rsquo;s terms were introduced on 29 September 2026; a
          free club that joined before then keeps its tournaments as the paid plans do.
        </p>
        <p>
          <strong>On {kept.join(", ").replace(/, ([^,]*)$/, " and $1")}</strong>, tournament data is
          kept until the club deletes it or asks us to. When a paid plan ends, every tournament the
          club has is kept read-only for {ARCHIVE_MONTHS} more months and then deleted for good, unless
          the club chooses a plan again first &mdash; see the <Link href="/terms">terms</Link>.
        </p>
        <p>
          A casual round is deleted 24 hours after it is set up unless its organizer keeps it. On{" "}
          {PLANS.free.name}, for clubs that joined after those terms were introduced, it cannot be kept.
        </p>
        <p>
          An organizer can remove a player, or a member from the club roster, at any time. A
          club&rsquo;s owner can delete the whole club from Club settings, and everything it holds goes
          at once &mdash; including the record of any texts sent and emails that failed.
        </p>
      </Section>

      <Section title="Your rights">
        <p>
          Depending on where you live you may have the right to see the personal data held about you,
          have it corrected, have it deleted, or object to how it is used.
        </p>
        <p>
          <strong>If you have a TourneyHQ account, you can delete it yourself</strong> from{" "}
          <Link href="/account">Your account</Link>. Your sign-in and all your access go at once. What a club holds
          about you &mdash; entries, scores, roster details, money records and messages &mdash; stays with that club,
          which can remove it; ask them as below.
        </p>
        <p>
          <strong>Ask your club first</strong> — they hold the relationship and can act immediately.
          If that does not resolve it,{" "}
          {contact.kind === "address" ? (
            <>
              write to <a href={`mailto:${contact.email}`}>{contact.email}</a> and we will action it,
              and tell the club we have.
            </>
          ) : (
            <>ask your club to raise it with us, and we will action it.</>
          )}
        </p>
      </Section>

      <Section title="Children">
        <p>
          Junior competitions are part of club golf, and a club may enter players under 18. Where it
          does, the club is responsible for having the right permission from a parent or guardian.
          TourneyHQ collects nothing extra from a junior player, and no account is needed to appear
          in a field or on a leaderboard.
        </p>
      </Section>

      <Section title="Security">
        <p>
          Traffic is encrypted in transit. Passwords are stored only as hashes. Access to a
          tournament is scoped to the organization that owns it, and checked on the server rather
          than only hidden in the interface.
        </p>
        <p>No system is perfect; if you believe you have found a problem, please tell us.</p>
      </Section>

      <Section title="Changes">
        <p>
          If this policy changes in a way that affects what is collected or who it is shared with, the
          date below changes and the change is described here rather than made quietly.
        </p>
        <p>
          <strong>{PRIVACY_CHANGED_ON}:</strong> four more services are listed. Each was already in use
          and should have been listed when it began: Resend, which delivers our email; Twilio, which
          delivers texts; the push service a browser uses for notifications; and Zippopotam.us, which
          finds a town from a zip code for a course typed in by hand. So are the speech service a browser
          uses when somebody presses the microphone, and the cookie that remembers a
          browser. Vercel&rsquo;s entry describes
          the bot check it makes when somebody signs up. And the course form&rsquo;s &ldquo;Use my
          current location&rdquo; button is removed: until this change, pressing it sent the
          device&rsquo;s latitude and longitude, with its IP address, to BigDataCloud to find a town.
          The app now never asks a device where it is.
        </p>
        <p>
          <strong>21 October 2026:</strong> the register-your-interest form is described: what it
          asks, that we hold it ourselves, and that it is deleted on request. And a paid plan that ends
          keeps its tournaments read-only for {ARCHIVE_MONTHS} months, then deletes them, in place of
          30 days followed by the free plan&rsquo;s terms.
        </p>
        <p>
          <strong>3 October 2026:</strong> Vercel&rsquo;s cookie-free page counts are described, for
          when they are switched on; &ldquo;no third-party analytics&rdquo; becomes &ldquo;no
          analytics cookies&rdquo;, which is what stays true either way. A club&rsquo;s owner can
          delete the club, and all it holds, from Club settings; and anybody with an account can delete
          it from Your account.
        </p>
        <p>
          <strong>2 October 2026:</strong> Stripe is listed, for clubs that pay for a plan, and
          Sentry, for error reports; a paid plan that ends keeps its tournaments for 30 days.
        </p>
        <p>
          <strong>30 September 2026:</strong> &ldquo;How long it is kept&rdquo; now describes the
          deletion on the free plan, which is built and running; the icon stylesheet on a public CDN is
          no longer listed, because the icons are now part of the page and nothing is fetched from it.
        </p>
        <p className="lg-date">Last updated {PRIVACY_CHANGED_ON}.</p>
      </Section>

      <p className="lg-back">
        <Link href="/">Back to TourneyHQ</Link>
      </p>
      </div>
      </main>

      {landingFooter("privacy", editionNote(local, overridden))}
    </div>
  );

  return inDialect(page, editionSwaps(shown));
}
