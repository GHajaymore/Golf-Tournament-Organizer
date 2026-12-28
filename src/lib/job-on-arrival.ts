/**
 * THE JOB A PRESS DOOR SENT SOMEBODY HERE FOR (`/dashboard?job=publish`), TAKEN OFF THE ADDRESS once it has been answered, so a reload
 * opens nothing a second time. The rest of the address, a preview's words among it, stays. Whoever answers the job calls this: the
 * status card, or Home's Dock where the new Home is shown.
 *
 * THE BROWSER'S OWN RECORD OF THE PAGE IS KEPT (`history.state`). Written over with nothing, Back to this page changed the address and
 * left the screen on the room she had come from (measured 28 Dec 2026, `home-one-press.spec.ts`).
 *
 * Answers whether the word was there. The page a browser goes Back to is drawn as it was first asked for, so it may still say she was
 * sent here to publish; the address, which this has cleaned, is what says whether that is still to do.
 */
export function takeJobOffAddress(): boolean {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("job")) return false;
  url.searchParams.delete("job");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  return true;
}
