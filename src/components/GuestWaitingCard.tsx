import { getGuestSession } from "@/lib/guest-auth";
import { guestPassTag } from "@/lib/domain/player-link";
import { GuestWaitingCardView } from "./GuestWaitingCardView";

/**
 * THE WAITING SCREEN, ITS SERVER HALF (Security Lead review, 9 Dec 2026). It names WHICH PASS is looking — the
 * live pass this browser's own cookie holds, the same once-per-request answer the layout's viewer was made from — and
 * hands it to the card (`GuestWaitingCardView`), which shows a code held in page memory only when it was held for that
 * pass. On a shared phone, a second guest who types their own code at `/register` after the first pressed Forget
 * lands here by a soft navigation, with the first guest's code still in memory; this is what keeps it off their screen.
 * The pass id and version are what the cookie already names; never the code (it is not on the server to give).
 */
export async function GuestWaitingCard({ eventName, dates, extra }: { eventName: string; dates: string; extra?: string }) {
  const guest = await getGuestSession();
  return <GuestWaitingCardView eventName={eventName} dates={dates} extra={extra} pass={guest ? guestPassTag(guest.passId, guest.version) : null} />;
}
