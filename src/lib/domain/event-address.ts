/**
 * THE ADDRESS THAT OPENS ONE EVENT (W4, 18 Dec 2026).
 *
 * A phone has one event open at a time, so "/me" means whichever event that is. An alert is about one event, and its tap
 * has to open that one: this is the address it carries. `sendPushTo` (`services/push.ts`) writes it into every alert from
 * the event the alert is about; `src/app/open/[eventId]/route.ts` answers it, after asking whether this person may open
 * that event. The id in it opens nothing by itself.
 *
 * NOT FOR A LINK ON A SCREEN: the route changes which event is open, so it answers a page being opened and nothing that
 * fetches ahead. `the-event-address-has-one-writer.test.ts` refuses a second writer.
 */
export function openEventPath(eventId: string): string {
  return `/open/${encodeURIComponent(eventId)}`;
}
