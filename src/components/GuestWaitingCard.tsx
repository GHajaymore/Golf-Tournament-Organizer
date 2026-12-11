import { requirePlayerViewer } from "@/lib/page-helpers";
import { guestPassTag } from "@/lib/domain/player-link";
import { formattingForEvent } from "@/lib/services/organization";
import { zoneOfEvent } from "@/lib/services/club-clock";
import { GuestWaitingCardView } from "./GuestWaitingCardView";

/**
 * THE WAITING SCREEN, ITS SERVER HALF (Security Lead review, 9 Dec 2026). It names WHICH PASS is looking — the
 * viewer the player screens' one door resolves, the same identity the layout drew this card for — and hands it to the
 * card (`GuestWaitingCardView`), which shows a code held in page memory only when it was held for that pass. On a
 * shared phone, a second guest who types their own code at `/register` after the first pressed Forget lands here by a
 * soft navigation, with the first guest's code still in memory; this is what keeps it off their screen. The pass id
 * and version are what the cookie already names; never the code (it is not on the server to give).
 *
 * KEYED BY ITS PASS (QA, #1680). The card reads the code once, when it mounts. A card already open in another tab is
 * refreshed in place by its own Check now and its timer; if the phone's pass changed underneath it (Forget in one tab,
 * the next guest's code in another) the same card would keep the first guest's code on screen. A new pass is a new key,
 * so React draws a new card, which asks for the code again and is given nothing.
 *
 * IT SAYS WHOSE ENTRY IT IS: the name is the pass's own entry's, resolved from the same cookie, and only beside a pass.
 */
export async function GuestWaitingCard({ eventName, dates, extra }: { eventName: string; dates: string; extra?: string }) {
  const viewer = await requirePlayerViewer();
  const { guest } = viewer;
  const pass = guest ? guestPassTag(guest.passId, guest.version) : null;
  // The club's way of writing a time and the club's zone, for "checked at" (S5): the phone's own are not the club's.
  const eventId = guest?.eventId ?? viewer.eventId;
  const [{ locale }, zone] = await Promise.all([formattingForEvent(eventId), zoneOfEvent(eventId)]);
  return <GuestWaitingCardView key={pass ?? "none"} eventName={eventName} dates={dates} extra={extra} pass={pass} name={guest ? viewer.name : null} locale={locale} zone={zone} />;
}
