/**
 * THE WORDS A WAITING GUEST READS IN THE PLAYER'S APP, and the name of their way out: a leaf, no imports.
 *
 * `GuestWaitingCardView` and `GuestForget` are in the scripts of every player screen (the layout draws them), so what they import
 * is what every player's phone downloads. While these words lived in `guest-entry.ts` and `player-link.ts` each of those screens
 * was sent both files' whole word lists, the sign-up form's and the organizer's panel's with them: 6 KB, 2.6 KB compressed
 * (measured in the build of CI run 51731996152). Both files read their entries from here, so `GUEST_WORDS` and
 * `PLAYER_LINK_WORDS` are what they were and each sentence is still written once.
 * `the-console-shell-stays-light.test.ts` holds the two components to this file and this file a leaf.
 */

/** The guest's own way out, in the header: it takes the place of Sign out. */
export const FORGET_ME_ON_THIS_PHONE = "Forget me on this phone";

export const GUEST_WAITING_WORDS = {
  noSignal: "No signal just now. We'll keep trying.",
  checkNow: "Check now",
  waitingLead: "You've asked to play as a guest. The organizer needs to say yes.",
  /** Before the guest's own name, on their waiting card. */
  askingAs: "Asking to play as",
  /** The way out, under the name. It names the header's own button, so it takes that button's words. */
  notYou: `Not you? Press ${FORGET_ME_ON_THIS_PHONE}, then ask again from the sign-up link.`,
  atTheCourse: "At the course? Show this screen at the desk.",
  lastChecked: (time: string) => `Last checked ${time}`,
  saveCode: "Save this code. It is how you get back in:",
  keepToYourself: "Keep it to yourself.",
} as const;
