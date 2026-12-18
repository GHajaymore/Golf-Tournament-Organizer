import "server-only";
import { redirect } from "next/navigation";
import { primaryOrganizationFor } from "@/lib/services/organization";
import { headers } from "next/headers";
import { getSession, type Session } from "./auth";
import { canAccessScreen, landingScreenFor } from "./roles";
import { signInUrlFor } from "./domain/safe-next";
import { loadEventState, settingsOf, type EventState } from "./services/tournament";
import { keepingPreview } from "./services/screens-shown";
import { canSeeLeaderboard, STANDINGS_SCREENS } from "./tournament-settings";
import { prisma } from "./db";
import { screenAppliesToMatch } from "./nav";
import { getPlayerViewer, type PlayerViewer } from "./player-viewer";
import { holdsGuestCookie } from "./guest-auth";
import { mayPlayThroughLink } from "./domain/player-link";
import { isMatch } from "./tournament-shape";
import { AFTER_DELETE } from "./domain/deleted-words";

/**
 * The sign-in URL, remembering where this request was trying to go.
 *
 * The path comes from the headers `middleware.ts` sets, because a server
 * component cannot see its own URL. If those headers are missing — a route the
 * matcher excludes, or a render outside a request — this degrades to the plain
 * sign-in page, which is exactly what happened before and is never wrong, only
 * less helpful.
 */
async function signInUrl(): Promise<string> {
  try {
    const h = await headers();
    const path = h.get("x-pathname");
    if (!path) return "/";
    return signInUrlFor(path, h.get("x-search") ?? "");
  } catch {
    return "/";
  }
}

export async function requireSession(): Promise<Session> {
  const session = await getSession();
  /**
   * Sends them back afterwards instead of dropping them on the landing page.
   *
   * An organizer texts a player a link to the tee sheet; the player is not
   * signed in, and used to arrive at the marketing page with no trace of where
   * they had been going. On a phone, at a course, that is where you lose them.
   */
  if (!session) redirect(await signInUrl());
  return session;
}

/**
 * THE PLAYER APP'S DOOR (J39/J40): an account, or a guest's player link
 * (`player-viewer.ts`). A browser holding a link that no longer opens is sent
 * to /p, which says so ("This link no longer works"), not to a sign-in page
 * the guest has no account for.
 */
export async function requirePlayerViewer(): Promise<PlayerViewer> {
  const viewer = await getPlayerViewer();
  if (viewer) return viewer;
  if (await holdsGuestCookie()) redirect("/p?ended=1");
  redirect(await signInUrl());
}

/**
 * A PLAYER SCREEN OF THE EVENT ITSELF (board, card, match, rules): a guest
 * whose entry is pending or waitlisted is sent to Today's waiting card
 * (security review SF-3). The layout draws the waiting card in place of the
 * page, but a layout does not stop its page segment being rendered — a soft
 * navigation or a hand-made RSC request would still carry the page's payload —
 * so the page itself refuses. The same rule as the writes (`mayPlayThroughLink`).
 */
export async function requirePlayingViewer(): Promise<PlayerViewer> {
  const viewer = await requirePlayerViewer();
  if (guestIsWaiting(viewer)) redirect("/me");
  return viewer;
}

/** A guest viewer whose entry is not (yet) in the field: Today's waiting card, nothing else (S5, SF-3). */
export function guestIsWaiting(viewer: PlayerViewer): boolean {
  return !!viewer.guest && !mayPlayThroughLink(viewer.guest.status);
}

/**
 * The club-wide player screens (events, calendar, season) are an ACCOUNT's:
 * a guest's link is one event, so a guest is sent to its Today.
 */
export async function requireAccountViewer(): Promise<Session> {
  const viewer = await requirePlayerViewer();
  if (viewer.guest) redirect("/me");
  return viewer;
}

/**
 * A session plus a selected tournament. Someone who has signed up but has no
 * tournament yet holds a valid session with no event — every screen inside the
 * app shell needs one, so send them to the picker to create or choose it.
 */
export async function requireEventSession(opts: { listOfEvents?: boolean } = {}): Promise<Session> {
  const session = await requireSession();
  if (!session.eventId) redirect("/choose");
  // The event they had open was deleted somewhere else: a list to pick from, saying so, and never another event's screen in its place.
  // Staff only: a player's own screens write nothing of the club's. `stay=1`: with one event left the picker sends them to its screen.
  if (session.openEventDeleted && !opts.listOfEvents && session.role !== "player")
    redirect((await opensTheList(session)) ? AFTER_DELETE : "/choose?stay=1");
  return session;
}

/** May this person open the Events list? The list is an Organizer's, and a casual round has none. `/choose` is everybody's. */
async function opensTheList(session: Session): Promise<boolean> {
  if (!canAccessScreen(session.viewRole, "tournaments")) return false;
  const left = await prisma.event.findUnique({ where: { id: session.eventId }, select: { shape: true } });
  return !isMatch(left?.shape);
}

/**
 * A CLUB SCREEN, which needs a club rather than a tournament.
 *
 * `requireScreen` sends anyone without an active tournament to `/choose`, and
 * that is right for the tournament's own screens — there is nothing to show.
 * It is wrong for the club's: Members, Season standings and Club settings
 * belong to the organization and outlive every tournament it ever runs, and
 * routing them through `requireEventSession` is what made a brand-new club
 * invent a tournament before it could write down who its members are.
 *
 * Same role check, different prerequisite. Somebody who runs no club at all —
 * a player invited to somebody else's tournament — still goes to `/choose`,
 * because a club screen with no club is the empty case `/choose` exists for.
 */
export async function requireOrgScreen(
  key: string,
): Promise<{ session: Session; organizationId: string }> {
  const session = await requireSession();

  /**
   * THE ROLE ON A SESSION IS DERIVED FROM EVENT ACCESS, and a brand-new club
   * has no events.
   *
   * `getSession` reads `accessibleEvents`, and returns `role: "player"` when
   * that list is empty — which is right for somebody who has been invited to
   * nothing, and wrong for the secretary who has just created a club and not
   * yet a tournament. So the screen check refused them their own club's
   * settings, and the redirect sent them to `/choose` to make a tournament:
   * the exact loop this change exists to break. Found by walking a fresh
   * society sign-up on 2026-09-11, after the rest of it was already working.
   *
   * WITH A TOURNAMENT OPEN, nothing changes — the role check is the one every
   * other console screen makes, so a player inside somebody's tournament still
   * cannot reach that club's settings.
   *
   * WITHOUT ONE, the permission comes from the club instead:
   * `organizationsForOrganizer` returns only organizations this person owns or
   * administers, so membership of the returned club IS the authorization. It
   * is a narrower test than the role check, not a looser one.
   */
  if (session.eventId && !canAccessScreen(session.viewRole, key)) {
    redirect(deniedLanding(session.viewRole, key));
  }
  // The club's screens are off a casual round's sidebar too — see below.
  await refuseTournamentScreenOnCasualRound(session.eventId, key);
  const organizationId = await primaryOrganizationFor(session);
  if (!organizationId) redirect("/choose");
  return { session, organizationId };
}

/**
 * WHERE A REFUSED VISIT GOES — the role's landing screen, SAYING WHY.
 *
 * It went there in silence. Walked as an assistant on 2026-09-26, five screens
 * that role can open link into two it cannot — "change on Tournament details",
 * "Unlock the tournament", "Correct the course's card", "Club settings" — and
 * each click landed on the dashboard with nothing said: a link that looks
 * broken, on the one screen an assistant arrives at to do their job.
 *
 * Fixed HERE rather than at each link, because the links are many, spread over
 * ten components, and a new one will be written next week by somebody who
 * never read this. The landing screen reads `?denied=` and names the screen
 * and who holds it (`DeniedNotice`). It carries the screen KEY, never a message:
 * the notice prints the name of a screen it knows, so a crafted link cannot put
 * words on the page.
 */
export function deniedLanding(role: Session["viewRole"], key: string): string {
  return `${landingScreenFor(role)}?denied=${encodeURIComponent(key)}`;
}

/**
 * A TOURNAMENT'S SCREEN, OPENED ON A CASUAL ROUND, goes back to the round.
 *
 * `TOURNAMENT_ONLY_SCREENS` took these out of a casual round's sidebar, and
 * the sidebar was the only thing that read it: typing /event, /stages,
 * /registration, /access or /prizes still opened a tournament's setup on a
 * Sunday fourball (walked 2026-09-30). The host is the round's organizer, so
 * the role check passes; what refuses is the round's SHAPE, asked of the same
 * set the sidebar asks. Ajay, same day: a casual round is a quick competition
 * at the course, and "for deeper planned rounds, there is always a free tier".
 */
async function refuseTournamentScreenOnCasualRound(eventId: string, key: string): Promise<void> {
  if (!eventId || screenAppliesToMatch(key)) return;
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { shape: true } });
  // To the round's one screen, which since 2026-10-06 is `/entry` — the
  // dashboard only forwards a casual round there.
  if (isMatch(event?.shape)) redirect("/entry");
}

/** Guard a screen key against the current view-role. */
export async function requireScreen(key: string): Promise<Session> {
  const session = await requireEventSession({ listOfEvents: key === "tournaments" });
  if (!canAccessScreen(session.viewRole, key)) redirect(deniedLanding(session.viewRole, key));
  await refuseTournamentScreenOnCasualRound(session.eventId, key);
  await refuseStandingsKeptFromPlayers(session, key);
  return session;
}

/**
 * A BOARD KEPT FROM PLAYERS IS KEPT ON EVERY SCREEN THAT CARRIES IT (`STANDINGS_SCREENS`): asked at the one door every console
 * screen comes through, of the settings the menu reads. Home says why (`STANDINGS_HELD`).
 */
async function refuseStandingsKeptFromPlayers(session: Session, key: string): Promise<void> {
  if (!STANDINGS_SCREENS.has(key) || session.viewRole !== "player") return;
  const event = await prisma.event.findUnique({ where: { id: session.eventId } });
  if (event && !canSeeLeaderboard(settingsOf(event), session.viewRole)) redirect(await keepingPreview("/dashboard"));
}

export async function requireState(): Promise<{ session: Session; state: EventState }> {
  const session = await requireEventSession();
  const state = await loadEventState(session.eventId);
  if (!state) redirect("/choose");
  return { session, state };
}

/**
 * A CASUAL ROUND IS ONE SCREEN, AND IT IS NOT THE DASHBOARD (Ajay, 2026-10-06): its card, where it stands, the money and the
 * round's settings are all on `/entry`, so the dashboard only sends it there. ONE RULE, ASKED TWICE: by the layout straight
 * after the round's own row, because a whole console used to be worked out for an answer that was thrown away (14 Dec 2026);
 * and by the dashboard itself, because moving between screens does not draw the layout again.
 */
export async function casualHome(pathname: string | null, shape: string | null | undefined): Promise<void> {
  if (pathname === "/dashboard" && isMatch(shape)) redirect(await keepingPreview("/entry"));
}

/**
 * Setup config is frozen once the event is launched, unless the organizer
 * unlocked it.
 *
 * DELEGATES NOW, and the name stays because a dozen server components call it.
 * The rule moved to `domain/lifecycle-state` because this file is
 * `server-only` — so `LifecycleBar`, a client component, could not call it and
 * wrote the same sentence out by hand instead. That is the whole mechanism by
 * which one rule became five copies.
 */
/*
 * `isSetupLocked` LIVED HERE until the state machine's PR 5b. Every set-up
 * screen now asks its scope's lock (`screenLocksFor` / `scopeLockFor` in
 * services/tournament-status.ts), the same answer the actions refuse with.
 * Deleted rather than left beside it: a dead twin is a second copy waiting to
 * be used.
 */

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}
