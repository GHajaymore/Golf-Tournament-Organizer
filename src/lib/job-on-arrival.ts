/**
 * THE JOB A PRESS DOOR SENT SOMEBODY HERE FOR (`/dashboard?job=publish`), TAKEN OFF THE ADDRESS once it has been answered, so a reload
 * opens nothing a second time. The rest of the address, a preview's words among it, stays. Whoever answers the job calls this: the
 * status card, or Home's Dock where the new Home is shown.
 *
 * ONCE THE ROUTER IS AWAKE, and with nothing for the state: its own `replaceState` then keeps the browser's record of the page AND takes
 * the clean address for its own. Both were measured, 28 Dec 2026. Asked at once, before the router is awake, that record is lost, and Back
 * to this page changed the address and left the screen on the room she had come from. Handed the record, the router keeps the old
 * address: the next save on Home put the word back, and Back then opened the box again.
 *
 * Answers, at once, whether the word was there. The page a browser goes Back to is drawn as it was first asked for, so it may still say she was
 * sent here to publish; the address, which this has cleaned, is what says whether that is still to do.
 */
export function takeJobOffAddress(): boolean {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("job")) return false;
  setTimeout(() => {
    const now = new URL(window.location.href);
    if (!now.searchParams.has("job")) return;
    now.searchParams.delete("job");
    window.history.replaceState(null, "", `${now.pathname}${now.search}${now.hash}`);
  });
  return true;
}
