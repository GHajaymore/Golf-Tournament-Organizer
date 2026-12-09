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

/** Keep the code the answer to Ask to play carried, for the pass that answer named. No pass, nothing kept. */
export function holdGuestCode(code: string | null, pass: string | null): void {
  held = code && code.length > 0 && pass && pass.length > 0 ? { code, pass } : null;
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
}
