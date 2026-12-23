import { getSession, setActiveEvent } from "@/lib/auth";
import { choosePlayerViewCookie, getGuestSession, holdsGuestCookie } from "@/lib/guest-auth";
import { effectiveAccess } from "@/lib/services/access";
import { openEventPath } from "@/lib/domain/event-address";
import { signInUrlFor } from "@/lib/domain/safe-next";

/**
 * WHERE A TAPPED ALERT LANDS (W4, 18 Dec 2026): `/open/<event id>` makes that event the open one and goes to Today.
 *
 * An alert used to open `/me`, which is whichever event the phone had open last, so "Play is suspended" in one event was
 * tapped open over another that said nothing. The address comes from `openEventPath` and is written by `sendPushTo`.
 *
 * It asks what `enterTournament` asks (`effectiveAccess`, then `setActiveEvent`), and a guest's player link speaks for its
 * own event only. Somebody who may not open the event is told so on `/open`, in the same words whatever the reason, and
 * the event they had open stays open. It writes cookies and nothing else, and it is told no destination: every way out is
 * one of the paths below.
 */
export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
/** The shape of an event's id. Anything else, or nothing, is no event, and no query is made for it. */
const AN_EVENT_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** A relative Location: the address is never built from the host a request says it was sent to. */
const to = (path: string) => new Response(null, { status: 307, headers: { ...HEADERS, Location: path } });

/**
 * Is a person opening this as a page? A browser or the app's router fetching ahead is not, and must change nothing. The
 * router does fetch this address once, after somebody signs in on the way to it: an answer with no body makes it open the
 * address as a page, which is the request that is answered.
 */
function isAPageBeingOpened(headers: Headers): boolean {
  if (headers.has("sec-purpose") || headers.has("purpose") || headers.has("next-router-prefetch") || headers.has("rsc")) return false;
  const dest = headers.get("sec-fetch-dest");
  return dest === null || dest === "document";
}

export async function GET(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  if (!isAPageBeingOpened(request.headers)) return new Response(null, { status: 204, headers: HEADERS });

  const { eventId } = await params;
  if (!AN_EVENT_ID.test(eventId)) return to("/open");

  const [account, guest] = await Promise.all([getSession(), getGuestSession()]);

  // The account first, as on every player screen: one that reaches the event acts as itself there.
  if (account && (await effectiveAccess(account.email, eventId))) {
    await setActiveEvent(eventId);
    // A link to another event would otherwise go on speaking over the event just opened.
    if (guest && guest.eventId !== eventId) await choosePlayerViewCookie("account");
    return to("/me");
  }
  if (guest && guest.eventId === eventId) {
    if (account) await choosePlayerViewCookie("guest");
    return to("/me");
  }
  if (account || guest) return to("/open");
  if (await holdsGuestCookie()) return to("/p?ended=1");
  return to(signInUrlFor(openEventPath(eventId)));
}
