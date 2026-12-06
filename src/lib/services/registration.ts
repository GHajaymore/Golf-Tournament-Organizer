import { byAddress } from "../domain/my-entry";
import "server-only";
import { prisma } from "../db";
import { brandForEvent, type EventBrand } from "./organization";
import { clubLookForEvent } from "./club-look";
import { entriesOpen, formatDeadline, parseDeadlineIso } from "../registration";
import type { Event } from "@prisma/client";
import { archiveRefusalFor } from "./club-archive";
import { clubDay } from "../domain/club-clock";
import { approvalModeOf, type ApprovalMode } from "../domain/registration-intake";
import { fieldLimitFor } from "./waitlist";
import { entryLinkBudget } from "../domain/rate-limit";
import { phoneRequiredFor } from "../plans";
import { isPlayingRound } from "../stage-types";
import { resolveLocale } from "../domain/locale";
import { golfRegister, golfTermsFor } from "../domain/golf-terms";

/**
 * What the public /register/[token] page is allowed to know.
 *
 * The hard rule here is the same one /live keeps: a bogus token and a closed
 * registration must be indistinguishable. So this returns a view ONLY when the
 * link is genuinely live — open, before the deadline, for a real token — and
 * null for every other case lumped together (unknown token, switched off,
 * deadline passed, manually closed). The page renders one neutral "not open"
 * state for null and never leaks the event's existence.
 *
 * When it does return a view it carries only what a prospective entrant should
 * see: the club's brand, the event's public facts, and whether the field is
 * full (so the form can say "waitlist only"). No emails, no roster, no counts
 * beyond spots-left — the same discipline as the /live audit.
 */

export interface PublicRegistrationView {
  /** Never the raw id — only the token the visitor already has. */
  token: string;
  eventName: string;
  dates: string;
  /** "Course, City", whichever parts exist. */
  venue: string;
  /**
   * What will actually be played: "Stableford", "3 rounds · Four-Ball,
   * Foursomes", or "Format to be confirmed" — built from the ROUNDS by
   * `roundsLabelOf`, never from the event's coarse match/stroke flag.
   *
   * The name is kept because the form's prop is called this; what it holds
   * changed, and the sentence that used to be here ("Match play | Stroke
   * play") was the defect stated as documentation.
   */
  formatLabel: string;
  regDeadline: string;
  /** How this tournament writes a date — so "closes …" matches the event's own date. */
  locale: string;
  /** True when the field is full: a new entry would join the waitlist. */
  waitlistOnly: boolean;
  /** Remaining confirmed places, or null for an unlimited field. */
  spotsLeft: number | null;
  /** auto | approve — approve mode changes what "what happens next" says. */
  approvalMode: ApprovalMode;
  /** This tournament asks for a mobile number and refuses without one. */
  requirePhone: boolean;
  brand: EventBrand | null;
  /**
   * The club's word for who runs it — "organizer" or "organiser"
   * (`golf-terms.ts`). The public form is the first page a stranger reads in
   * the club's voice, and it said "organizer" to a Scottish club's entrants
   * after the rest of the app had learned not to (walked 2026-09-28).
   */
  organizer: string;
  /** The club's name, for the one line under the member form and the guest button ("Not a member of ‹club›?"). */
  clubName: string;
  /**
   * J39/J40 PR 3B: whether the GUEST BUTTON is open (`guestEntryRefusal`): the organizer's switch, entries
   * open on the club's day, and a club that is not archived. False for every event whose organizer has not
   * ticked "Let guests enter themselves" (the member page then says nothing about guests).
   */
  guestEntry: boolean;
}

/**
 * THE ONE JUDGEMENT OF "ARE ENTRIES OPEN ON THE LINK", asked by the member page, by the closed-link page and by the
 * typed entry code (one rule, one place): `entriesOpen`, told the club's day.
 */
async function judgeEntries(event: Event & { organization: { timeZone: string | null } | null }) {
  const confirmedCount = await prisma.player.count({ where: { eventId: event.id, status: "confirmed" } });
  const capacity = await fieldLimitFor(event);
  const entries = entriesOpen({
    registrationOpen: event.registrationOpen,
    eventStatus: event.status,
    deadline: event.regDeadline,
    opens: event.regOpens,
    capacity,
    confirmedCount,
    override: event.registrationOverride,
    now: clubDay(event.organization?.timeZone),
  });
  return { entries, capacity, confirmedCount };
}

/**
 * IS THE SIGN-UP LINK, OR ITS TYPED CODE, OPEN FOR THIS EVENT (C4.4): the same judgement the member page makes,
 * answered as a yes or a no. The typed code asks this BEFORE it redirects anywhere, so a closed code never reaches
 * a page that names its event.
 */
export async function entryLinkIsOpen(eventId: string): Promise<boolean> {
  const event = await prisma.event.findUnique({ where: { id: eventId }, include: { organization: { select: { timeZone: true } } } });
  if (!event || !event.registrationOpen || !event.registrationToken) return false;
  if (await archiveRefusalFor(event.id, "player")) return false;
  return (await judgeEntries(event)).entries.open;
}

/**
 * ARE THIS EVENT'S ENTRIES CLOSED, AND ON WHAT DAY (the secretary's morning reminder, N3): the same judgement again.
 * `closed` only for a published link that is shut by the deadline or by hand; `day` is the closing day in the club's
 * words, "" where it was stopped by hand.
 */
export async function entriesClosedFact(eventId: string): Promise<{ closed: boolean; day: string }> {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: { organization: { select: { locale: true, country: true, golfTerms: true, timeZone: true } } },
  });
  if (!event || !event.registrationOpen) return { closed: false, day: "" };
  const { entries } = await judgeEntries(event);
  if (entries.open || (entries.state !== "closed-deadline" && entries.state !== "closed-manual")) return { closed: false, day: "" };
  const iso = entries.state === "closed-deadline" ? parseDeadlineIso(event.regDeadline) : "";
  return { closed: true, day: iso };
}

/**
 * A REAL TOKEN WHOSE ENTRIES HAVE CLOSED (J39/J40 PR 3B, C4.1; Security Lead, 14 Nov): the event's name and the day,
 * and NOTHING ELSE (no venue, dates, count, organizer's brand or form). Only a 114-bit token comes here, never the
 * 38-bit code (C4.4). Unknown, rotated, deleted, not-yet-open and archived-club tokens are null: they keep today's
 * neutral page, which names nobody. The day is the closing day in the club's own words; "" where the organizer
 * stopped entries by hand.
 */
export async function closedRegistrationFor(token: string): Promise<{ eventName: string; day: string; organizer: string } | null> {
  if (!token) return null;
  const event = await prisma.event.findFirst({
    where: { registrationToken: token },
    include: { organization: { select: { locale: true, country: true, golfTerms: true, timeZone: true } } },
  });
  if (!event || !event.registrationOpen) return null;
  if (await archiveRefusalFor(event.id, "player")) return null;
  const { entries } = await judgeEntries(event);
  if (entries.open) return null;
  if (entries.state !== "closed-deadline" && entries.state !== "closed-manual") return null;
  const locale = resolveLocale(event.organization, event);
  const day = entries.state === "closed-deadline" && parseDeadlineIso(event.regDeadline) ? formatDeadline(event.regDeadline, locale) : "";
  return {
    eventName: event.name,
    day,
    organizer: golfTermsFor(golfRegister(event.organization?.country, event.organization?.golfTerms)).organizer,
  };
}

export function venueOf(course: string, city: string): string {
  return [course, city].map((s) => s.trim()).filter(Boolean).join(", ");
}

/**
 * WHAT A MEMBER WILL ACTUALLY PLAY, for the public entry form.
 *
 * This read `event.format` — one coarse value for a whole tournament, "Stroke
 * play" or "Match play" — and told four of the seeded club's seven tournaments
 * with rounds something their own rounds contradict. Two of them contradict
 * their own NAME, which is how visible it is:
 *
 *   Thursday Evening League          said "Stroke play"   is 7 x Stableford
 *   Twilight Nine - Midweek Stableford  said "Stroke play"   is Stableford
 *   Four-Ball & Foursomes Invitational  said "Stroke play"   is Four-Ball + 2 x Foursomes
 *   Festival of Formats              said "Stroke play"   is 11 different formats
 *
 * This is the screen somebody reads BEFORE deciding to enter, and a member who
 * signs up for "stroke play" and arrives to play foursomes with a partner has
 * been told the wrong thing by the club. A tournament does not have a format;
 * its rounds do — so the label is built from them.
 *
 * NO ROUNDS IS A REAL ANSWER AND GETS A REAL SENTENCE. The club opens entries
 * before deciding the format all the time — the seeded club has a tournament
 * literally called "Format To Follow" — and "Stroke play" there was the app
 * inventing a commitment nobody had made. "Format to be confirmed" is what is
 * true, and it is also what the organizer would say if asked.
 *
 * Distinct formats in PLAY ORDER, because that is the order they are played
 * in and a member reads the first one as the first round. Capped at three with
 * a count after it: eleven formats is a paragraph, not a label.
 */
export function roundsLabelOf(rounds: readonly { type: string; format: string }[]): string {
  const played = rounds.filter((r) => isPlayingRound(r.type));
  if (played.length === 0) return "Format to be confirmed";

  const names: string[] = [];
  for (const r of played) {
    const name = (r.format || r.type).trim();
    if (name && !names.includes(name)) names.push(name);
  }
  if (names.length === 0) return "Format to be confirmed";
  if (played.length === 1) return names[0];

  const shown = names.slice(0, 3).join(", ");
  const rest = names.length - 3;
  return `${played.length} rounds · ${shown}${rest > 0 ? ` and ${rest} more` : ""}`;
}

/**
 * Resolve a public registration link, or null if it isn't live.
 *
 * Null is deliberately overloaded — see the module note. Callers must not try
 * to distinguish the reasons; that distinction is the oracle we're refusing to
 * build.
 */
export async function openRegistrationView(token: string): Promise<PublicRegistrationView | null> {
  // An empty token can't come from the route (the segment is always present),
  // but guard anyway: matching registrationToken = "" would hit every event
  // that never opened registration.
  if (!token) return null;

  // findFirst, not findUnique: registrationToken's uniqueness is enforced by a
  // partial index (unique where <> '') the schema can't express as @unique, so
  // it isn't a where-unique input. The empty-token guard above is what keeps
  // this from matching an arbitrary un-opened event.
  const event = await prisma.event.findFirst({
    where: { registrationToken: token },
    // The rounds come with the event because the entry form names what will be
    // played — see `roundsLabelOf`. Ordered by position so the formats are
    // listed in the order they are played.
    include: {
      stages: { select: { type: true, format: true }, orderBy: { position: "asc" } },
      organization: { select: { locale: true, country: true, golfTerms: true, timeZone: true } },
    },
  });
  if (!event || !event.registrationOpen) return null;

  // The same open/closed/full judgement the organizer console shows, so the two
  // never disagree. A passed deadline or a manual close both come back as "not
  // accepting", which folds into the same null the console-side switch does.
  /**
   * THE CAPACITY THE ACTION WILL APPLY, not the stored one — the same reason
   * `requirePhone` below goes through the plan. A club moved down to Par keeps
   * the unlimited field it set on a higher tier; `register` caps it at ten
   * (`fieldLimitFor`), and this page, reading the stored 0, said "Open for
   * entries" to the eleventh person and then told them they were on the
   * waitlist (walked 2026-09-30).
   */
  const { entries, capacity, confirmedCount } = await judgeEntries(event);
  if (!entries.open) return null;
  const status = entries.status;

  const brand = await brandForEvent(event.id);
  const unlimited = capacity <= 0;

  return {
    token,
    eventName: event.name,
    dates: event.dates,
    venue: venueOf(event.course, event.city),
    formatLabel: roundsLabelOf(event.stages),
    regDeadline: event.regDeadline,
    locale: resolveLocale(event.organization, event),
    waitlistOnly: status.waitlisting,
    spotsLeft: unlimited ? null : Math.max(0, capacity - confirmedCount),
    approvalMode: approvalModeOf(event.registrationApproval),
    // Through the one rule the action asks, so the public form asks for
    // exactly what the action will insist on.
    requirePhone: phoneRequiredFor(event.requirePhone),
    brand,
    organizer: golfTermsFor(golfRegister(event.organization?.country, event.organization?.golfTerms)).organizer,
    // The club's name only where its plan shows it (Par shows nothing of the club): `clubLook`.
    clubName: (await clubLookForEvent(event.id)).displayName,
    // Entries are open (above), so the guest button is the switch, asked of a club that is not archived (`guestEntryRefusal`).
    guestEntry: event.guestEntryOpen && !(await archiveRefusalFor(event.id, "player")),
  };
}

/**
 * How many sign-ups this link may take in one `register-token` window: the
 * rule (`entryLinkBudget`) given what the link's field can take. Asked by the
 * limiter only once a link's count passes the floor. A bogus token and a link
 * whose entries are off are the same to it — both the floor — so the budget is
 * no better an oracle than the form itself, which already shows an open link.
 */
export async function entryLinkBudgetFor(token: string): Promise<number> {
  const event = token
    ? await prisma.event.findFirst({
        where: { registrationToken: token },
        select: {
          registrationOpen: true,
          capacity: true,
          playerCountMode: true,
          manualPlayerCount: true,
          organizationId: true,
        },
      })
    : null;
  if (!event || !event.registrationOpen) return entryLinkBudget({ live: false });
  return entryLinkBudget({ live: true, fieldLimit: await fieldLimitFor(event) });
}

export interface RegistrationPrefill {
  name: string;
  email: string;
  handicap: number;
  handicapType: string;
  phone: string;
  preferredTee: string;
  /** True when this person already has an entry in this event — the form then
   *  says so instead of inviting a duplicate. */
  alreadyEntered: boolean;
}

/**
 * What we already know about this visitor, matched by email.
 *
 * Two sources, in order: an existing entry in THIS event (they've registered
 * already — say so), then the club roster (they've played here before — fill
 * the form so it's one tap). Returns null for a stranger, whose form starts
 * blank. Matched on email only, the same identity key the rest of the app uses.
 */
export async function registrationPrefillFor(
  token: string,
  email: string,
): Promise<RegistrationPrefill | null> {
  const clean = email.trim().toLowerCase();
  if (!clean) return null;

  const event = await prisma.event.findFirst({
    where: { registrationToken: token },
    select: { id: true, organizationId: true },
  });
  if (!event) return null;

  const existing = await prisma.player.findFirst({
    where: { eventId: event.id, ...byAddress(clean) },
  });
  if (existing) {
    return {
      name: existing.name,
      email: existing.email,
      handicap: existing.handicap,
      handicapType: existing.handicapType,
      phone: existing.phone,
      preferredTee: existing.preferredTee,
      alreadyEntered: true,
    };
  }

  const member = await prisma.member.findFirst({
    where: { organizationId: event.organizationId, email: { equals: clean, mode: "insensitive" } },
  });
  if (member) {
    return {
      name: member.name,
      email: member.email || clean,
      handicap: member.handicap,
      handicapType: member.handicapType,
      phone: member.phone,
      preferredTee: member.preferredTee,
      alreadyEntered: false,
    };
  }

  return null;
}
