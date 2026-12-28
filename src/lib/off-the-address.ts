/**
 * A WORD THAT CAME IN ON THE ADDRESS FOR ONE ANSWER (`?dated=2`), TAKEN OFF ONCE IT HAS BEEN ANSWERED, so a reload says or opens nothing
 * a second time. The rest of the address, a preview's words among it, stays.
 *
 * ONCE THE ROUTER IS AWAKE, and with nothing for the state: its own `replaceState` then keeps the browser's record of the page AND takes
 * the clean address for its own. Both were measured, 28 Dec 2026. Asked at once, as a page arrives, the router is still asleep and that
 * record is lost: Back to this page changed the address and left the screen on the other room. Handed the record, the router keeps the old
 * address, and the next save on the page puts the word back.
 *
 * Answers, at once, whether any of the words was there.
 */
export function takeOffAddress(...words: readonly string[]): boolean {
  const without = () => {
    const url = new URL(window.location.href);
    const there = words.filter((word) => url.searchParams.has(word));
    for (const word of there) url.searchParams.delete(word);
    return there.length > 0 ? `${url.pathname}${url.search}${url.hash}` : null;
  };
  if (without() === null) return false;
  setTimeout(() => {
    const to = without();
    if (to !== null) window.history.replaceState(null, "", to);
  });
  return true;
}
