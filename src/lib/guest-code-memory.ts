/**
 * THE GUEST'S OWN CODE, HELD IN THE PAGE AND NOWHERE ELSE (J39/J40 PR 3B, C3.3).
 *
 * `registerAsGuest` answers with the code once. It is kept here, in this module's memory, so the waiting screen can
 * show "Save this code" across the 20-second refresh and across the client-side move from the sign-up page to Today.
 * It is NEVER server-rendered (the RSC payload of a polled `/me` holds no code), never put in storage, a cookie or an
 * address. A full reload drops the display, never the entry: the cookie still holds the guest in, and staff can show
 * the link from the guest's row.
 *
 * HELD FOR ITS OWN PASS, AND DROPPED ON THE WAY OUT (Security Lead review, 9 Dec 2026). Module memory outlives a
 * soft navigation, and Forget me on this phone, Sign out and a code typed at `/register` are all soft navigations. So
 * on a shared phone a second guest's waiting card used to show the FIRST guest's code, which opens that entry once it
 * is confirmed. Now the code is held beside its pass (`guestPassTag`), the card asks for the viewer's own pass and gets
 * nothing for any other (and the other pass's code is dropped there and then); and Forget and Sign out drop it first.
 */
let held: { code: string; pass: string } | null = null;

/**
 * THE OTHER TABS OF THIS PHONE (Security Lead follow-up, 11 Dec 2026). A second open tab has its own module memory, so a
 * code taken or cleared in one tab used to stay on the other's open card. The tab that takes or clears a code now says so
 * on a `BroadcastChannel`, and every other tab drops what it holds. THE MESSAGE IS THE WORD "gone" AND NOTHING ELSE: no
 * code, no pass, no name. Where there is no `BroadcastChannel` nothing is sent or heard, and the pass binding and the
 * card's own check (which draw a code only for the viewer's own pass) are what remain.
 */
const CHANNEL = "ng-guest-code";
const GONE = "gone";
let channel: BroadcastChannel | null | undefined;
const listeners = new Set<() => void>();

function theChannel(): BroadcastChannel | null {
  if (channel !== undefined) return channel;
  channel = null;
  try {
    if (typeof BroadcastChannel === "undefined") return null;
    const c = new BroadcastChannel(CHANNEL);
    c.onmessage = (e: MessageEvent) => {
      if (e.data !== GONE) return;
      held = null;
      listeners.forEach((f) => f());
    };
    (c as unknown as { unref?: () => void }).unref?.();
    channel = c;
  } catch {
    channel = null;
  }
  return channel;
}

function tellOtherTabs(): void {
  try {
    theChannel()?.postMessage(GONE);
  } catch {
    /* a closed or refused channel: this tab's own drop still stands */
  }
}

/** Be told when ANOTHER tab of this phone took or cleared a code (the code is already dropped here). Returns the way to stop. */
export function onGuestCodeGone(listener: () => void): () => void {
  theChannel();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Keep the code the answer to Ask to play carried, for the pass that answer named. No pass, nothing kept. */
export function holdGuestCode(code: string | null, pass: string | null): void {
  held = code && code.length > 0 && pass && pass.length > 0 ? { code, pass } : null;
  // Another tab may be holding an earlier guest's code: it is told to drop it (the word only, never this code).
  tellOtherTabs();
}

/** The code held for THIS pass, or null. A code held for any other pass is dropped, never shown. */
export function heldGuestCode(pass: string | null): string | null {
  if (!held) return null;
  if (!pass || held.pass !== pass) {
    held = null;
    return null;
  }
  return held.code;
}

/**
 * A page brought back from the back/forward cache (`pageshow` with `persisted`): its memory came back with it, and the
 * phone may be in other hands. The code is dropped. Answers whether it was such a page.
 */
export function dropOnRestore(e: { persisted: boolean }): boolean {
  if (!e.persisted) return false;
  held = null;
  return true;
}

/** Forget me on this phone, Sign out: the code leaves with the person. */
export function dropGuestCode(): void {
  held = null;
  tellOtherTabs();
}
