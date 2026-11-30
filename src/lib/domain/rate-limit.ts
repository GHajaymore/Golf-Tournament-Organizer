/**
 * How many attempts an identifier gets, and what the person who runs out is told.
 *
 * Three endpoints in this app are reachable with no session at all, and each
 * one of them checks a secret that a computer can simply try over and over:
 *
 *   - a Round Code, which is 8 characters from a 27-symbol alphabet
 *   - a password
 *   - an email address, for "send me a reset link"
 *
 * 27^8 is about 282 billion, which sounds like plenty until you notice that
 * only a handful of those codes are live at any moment and that nothing was
 * stopping an attacker from trying a thousand a second. A redeemed code hands
 * over the whole field's names and scores, so the code's length is not the
 * control here — the limit on attempts is. That is the entire security story
 * for /play, which is why this module exists.
 *
 * Everything below is arithmetic and wording, with no storage and no clock of
 * its own: `now` is passed in. The counting itself lives in src/lib/rate-limit.ts,
 * which keeps the counters in Postgres. That split is deliberate — the rules
 * are the part worth testing, and they are untestable if they are welded to a
 * database.
 *
 * WHAT IS KEYED ON, AND WHY IT IS NOT THE IP ADDRESS
 * --------------------------------------------------
 * Every limit here is keyed on the secret being guessed — the round code, or
 * the email address — never on the caller's IP. An IP is the wrong key twice
 * over:
 *
 *   - It is trivially spoofable at the edge. `x-forwarded-for` is a header an
 *     attacker writes, so a per-IP budget is a budget an attacker resets by
 *     changing a string.
 *   - It is shared. A golf club's wifi puts an entire field behind one NAT
 *     address, so a per-IP limit would lock out a fourball because the group
 *     ahead of them fumbled the code on the first tee.
 *
 * Keying on the code means guesses against a given code are capped however
 * they arrive and from wherever. Keying on the email means one account's login
 * budget is one account's, and a stranger hammering somebody else's address
 * cannot spend yours. The cost of that choice, stated plainly: a distributed
 * attacker trying one guess against each of a million *different* codes is not
 * slowed down by this at all. That is a different attack from the one that
 * actually threatens a round code, and it wants a different control.
 *
 * THAT CONTROL (2026-11-12) is `round-code-client`: a SECOND limit, additional to
 * the per-code one and never instead of it, on the client address, counting only
 * FAILED lookups, so a shared wifi address is never blocked by players who got it
 * right, and a spoofed header can only dodge the second limit, never the first.
 *
 * ONE CODE BOX (2026-11-17): a code typed in any box goes through one door
 * (`openAnyCode`, services/code-door.ts), and the budget is CHOSEN BY THE SHAPE of
 * the code, never by the box: an 8-character round code takes the `round-code` rows,
 * a 12-character player link code the `player-link-*` rows (never a per-code key).
 * Both shapes take the same gate steps (PR B): the client's budget, a platform alarm
 * (`eight-char-alarm`, `player-link-alarm`) and a slow pace while it stands.
 * Every one of them says the same sentence (`CODE_WORDS.tooMany`).
 */

import { EMAIL_CODE_WORDS } from "./email-code";
import { CODE_WORDS } from "./code-shape";
import { GUEST_WORDS } from "./guest-entry";

/** The throttled entry points. One budget per kind, per identifier. */
export type RateLimitKind =
  | "signin"
  | "signin-client"
  | "claim-password"
  | "password-reset"
  | "email-code-send"
  | "entry-code-send"
  | "code-send-client"
  | "round-code"
  | "round-code-client"
  | "player-link-client"
  | "player-link-alarm"
  | "player-link-slow"
  | "eight-char-alarm"
  | "eight-char-slow"
  | "link-slips"
  | "guest-entry-device"
  | "guest-entry-cookieless"
  | "guest-mint-alarm"
  | "guest-mint-slow"
  | "discount-check"
  | "register-token"
  | "register-email"
  | "card-photo"
  | "join-request"
  | "interest"
  | "course-search"
  | "course-search-staff"
  | "ai-check"
  | "guest-post"
  | "push-device"
  | "announcement-post";

export interface RateLimitPolicy {
  /** Attempts allowed inside one window. The (limit + 1)th is refused. */
  readonly limit: number;
  readonly windowMs: number;
}

const MINUTE = 60_000;

export const RATE_LIMITS: Record<RateLimitKind, RateLimitPolicy> = {
  /** Password guessing. Five is well above what a person who knows their own
   *  password ever needs, and far below what guessing one requires. */
  signin: { limit: 5, windowMs: 15 * MINUTE },
  /** The SECOND sign-in limit (2026-11-13): one CLIENT trying passwords against
   *  MANY addresses (password spraying), which the per-address limit cannot see.
   *  Counts only FAILED sign-ins; a correct password gives its attempt back, so a
   *  clubhouse's one wifi address full of members signing in costs nothing.
   *  Twenty failures in fifteen minutes is four people each mistyping five times;
   *  for a script it is eighty guesses an hour from one IPv6 /64 instead of
   *  unlimited. See `clientGuessGate`. */
  "signin-client": { limit: 20, windowMs: 15 * MINUTE },
  /** Setting a first password on a pre-provisioned email. Same shape of risk
   *  as signin — it is reachable without a session and it names an account. */
  "claim-password": { limit: 5, windowMs: 15 * MINUTE },
  /** Reset requests send mail. Unlimited, they are a way to have this app
   *  bomb somebody's inbox and burn the sending domain's reputation, so the
   *  window is longer even though the limit is the same. */
  "password-reset": { limit: 5, windowMs: 60 * MINUTE },
  /** A six-digit code sent to prove an address (`services/email-code.ts`),
   *  keyed on the address. It sends mail to whoever owns it, so three in
   *  fifteen minutes: a person who asked twice and then once more. Each code
   *  takes five tries, so this also caps guessing at fifteen in the window. */
  "email-code-send": { limit: 3, windowMs: 15 * MINUTE },
  /** The code mailed to prove an address before an entry on a public link
   *  (2026-11-13), keyed on the address. Roomier than `email-code-send` on
   *  purpose: a society member entering a whole calendar of tournaments in one
   *  evening (the case `register-email` was made per tournament for) takes a
   *  code for each. Twenty an hour still caps how many mails one stranger's
   *  address can be made to receive. */
  "entry-code-send": { limit: 20, windowMs: 60 * MINUTE },
  /** Codes SENT by one client, to anybody (2026-11-13): sign-up, claim and entry
   *  codes can be caused by a stranger for any address, and an address's own
   *  limits cap one address, not one client making many. Sixty in fifteen minutes
   *  matches `round-code-client` (a clubhouse wifi on an entry morning); counted
   *  on every send, never given back. See `clientGuessGate`. */
  "code-send-client": { limit: 60, windowMs: 15 * MINUTE },
  /** Round codes are typed off a printed card by people standing on a tee in
   *  the rain, so the allowance is deliberately roomier than a password's —
   *  ten wrong entries is a group that needs to ask, not an attack. It still
   *  turns "a thousand guesses a second" into "forty an hour". */
  "round-code": { limit: 10, windowMs: 15 * MINUTE },
  /** The SECOND round-code limit (2026-11-12): one CLIENT trying MANY codes, which
   *  the per-code limit cannot see (it caps guesses per code, so an enumerator
   *  spends one guess on each of a million codes and is never slowed). Counts
   *  only FAILED lookups, never successes, so forty players on a club's one wifi
   *  address all entering the one real code count nothing. Sixty failures in
   *  fifteen minutes (Tournament Director, 12 Nov: a clubhouse's one wifi address
   *  must survive an event morning of mistypes), still only 240 an hour for a
   *  script against an 8-character code instead of a thousand a second. See `clientGuessGate`. */
  "round-code-client": { limit: 60, windowMs: 15 * MINUTE },
  /** A GUEST'S PLAYER LINK, opened or typed at /p (J39/J40, the review's S2). Keyed on the
   *  CLIENT, never on the code: an enumerator spends one guess on each of a billion codes, so a
   *  per-code budget would never slow it, and it would store an unkeyed hash of a 60-bit secret.
   *  Counts only FAILED opens: a link that opens gives its attempt back and nothing is ever
   *  cleared, so alternating one real link with guesses still counts every guess. Twenty in
   *  fifteen minutes is a household mistyping a slip; for a script it is 80 an hour against
   *  2^60. Where no client address can be read, one shared fallback bucket. See `clientGuessGate`. */
  "player-link-client": { limit: 20, windowMs: 15 * MINUTE },
  /** THE PLATFORM ALARM (S2c): failed opens across the whole app in an hour. Past it an error is
   *  reported AND every open is slowed to `player-link-slow`'s pace per client: distributed
   *  guessing from many addresses is the attack a per-client budget cannot see. */
  "player-link-alarm": { limit: 200, windowMs: 60 * MINUTE },
  /** While the alarm stands: three failed opens per client in fifteen minutes — twelve an hour
   *  against the usual eighty (security review SF-2: one a minute was sixty, barely slower). A
   *  guest with the right link still opens it (a success gives its attempt back). */
  "player-link-slow": { limit: 3, windowMs: 15 * MINUTE },
  /** THE 8-CHARACTER SHAPE'S PLATFORM ALARM (one code box PR B; Security Lead, 14 Nov): failed round
   *  and entry code lookups across the whole app in an hour. A round code is TYPED by a whole field off
   *  a card, so the link's 200 would be too tight; 300 is about fifty 60-player outings mistyping in
   *  the same hour. Past it an error is reported once and every client is slowed to `eight-char-slow`.
   *  The Security Lead re-sets the figure from measurement when an honest hour passes 150. */
  "eight-char-alarm": { limit: 300, windowMs: 60 * MINUTE },
  /** While the 8-character alarm stands: twelve failed lookups per client network in fifteen minutes
   *  (not the link's three). One clubhouse is ONE network and a 60-player morning makes about six honest
   *  failures in its busy quarter-hour, so twelve never locks it out, yet it cuts a guesser from 240 an
   *  hour to 48. While the alarm stands, a right code typed when the network holds 12 or fewer
   *  failures opens and gives its attempt back; from the 13th failure every code from that
   *  network is refused until the window turns (15 minutes at most). */
  "eight-char-slow": { limit: 12, windowMs: 15 * MINUTE },
  /** PLAYER LINK SLIPS printed (J39/J40 PR 3): six presses an hour per staff member per event. A
   *  sheet holds every guest's link at once, so a bulk print is budgeted and on the record by name;
   *  a morning reprints new slips two or three times at most. Keyed on the staff user + the event. */
  "link-slips": { limit: 6, windowMs: 60 * MINUTE },
  /** A GUEST ENTERS THEMSELVES (J39/J40 PR 3B, S9): three entries an hour per BROWSER per event, keyed on a keyed hash of
   *  the `ng_device` value plus the event. It only bounds re-entry after a decline; a partner enters on their own phone. */
  "guest-entry-device": { limit: 3, windowMs: 60 * MINUTE },
  /** The same door for a request with NO valid device cookie (C1.7; Security Lead, 14 Nov, D3): ten an hour per client
   *  network plus event, counting ONLY requests that arrive without the cookie. A phone arrives holding one (it is set on
   *  the way to the form), so a whole outing on one wifi costs this nothing; only a script that drops cookies meets it. */
  "guest-entry-cookieless": { limit: 10, windowMs: 60 * MINUTE },
  /** MAKING A DEVICE COOKIE (B96): `startGuestEntry` mints a signed `ng_device` for a browser that holds none. A phone
   *  mints once, so a whole outing on one wifi is never refused while the platform alarm is quiet; the alarm counts every
   *  mint and, past 300 an hour across the app, each client network is held to `guest-mint-slow` (twelve per fifteen
   *  minutes, the code door's own figures), so a script collecting cookies is slowed to 48 an hour per network. */
  "guest-mint-alarm": { limit: 300, windowMs: 60 * MINUTE },
  "guest-mint-slow": { limit: 12, windowMs: 15 * MINUTE },
  /** Discount codes, tried at sign-up or on a club's plan panel. A code is
   *  eight characters from 31, so this is not about guessing one — it is about
   *  a script trying to, and ten typos in fifteen minutes is a person who
   *  should check the email the code came in. */
  "discount-check": { limit: 10, windowMs: 15 * MINUTE },
  /**
   * Open registration, keyed on the shared link's token — the coarse flood cap.
   *
   * A public sign-up form invites two abuses: one script hammering a single
   * link, and a slow trickle of junk entries. This budget caps the first. It is
   * deliberately roomy — a society outing where forty people sign up in the hour
   * after the link goes out is the whole point of the feature, not an attack —
   * so the number is set well above a realistic burst and only bites a scripted
   * flood. The per-email budget below is what stops one person submitting over
   * and over; the two together are the "token and/or email" the design asks for.
   *
   * SIXTY IS THE FLOOR, NOT THE BUDGET (2026-11-10). A link's budget grows with
   * what its field can take — `entryLinkBudget`, the one answer — because a
   * club that opens entries at a set time fills a 64-player Birdie field in
   * minutes, and a fixed sixty turned the sixty-first member away with places
   * still left (round G583-1). Only an open link earns more than this.
   */
  "register-token": { limit: 60, windowMs: 15 * MINUTE },
  /**
   * Open registration, keyed on the entrant's email — the per-person cap.
   *
   * One address has no reason to register many times: the action de-duplicates,
   * so a second attempt with the same email is already a no-op. A handful an
   * hour absorbs a genuine double-tap or a typo-and-retry; beyond that it is
   * someone poking at the form, and they wait.
   */
  //
  // PER TOURNAMENT, not per address (2026-10-10) — see `entryLimitKey`. Keyed
  // on the email alone, the "no reason to register many times" above was true
  // of one tournament and false of a season: a society member entering the
  // calendar the evening it went up was told "Too many registration attempts"
  // at the seventh event, by a cap written for a double-tap.
  "register-email": { limit: 6, windowMs: 60 * MINUTE },
  /** Reading a scorecard photograph costs money per call, so this is a
   *  spend limit as much as an abuse one. Forty an hour covers a full field
   *  entered in one sitting, with re-takes, and stops a stuck loop running up
   *  a bill nobody authorised. */
  "card-photo": { limit: 40, windowMs: 60 * MINUTE },
  /**
   * Asking a club to let you in. It sends mail to somebody who did not ask to
   * hear from you, which is the same risk `password-reset` guards — a way to
   * make this app pester a stranger's inbox.
   *
   * Tight on purpose: a person asks their own club to add them once, perhaps
   * twice if they mistype the name. Three an hour is already generous, and the
   * unique row per person per outfit means the second ask updates the first
   * rather than sending a second mail.
   */
  "join-request": { limit: 3, windowMs: 60 * MINUTE },
  /**
   * Registering interest before launch (2026-10-21), keyed on the address
   * given. It mails inquiries@, so a loop on one address is a loop on our inbox;
   * three an hour covers a person correcting a typo twice.
   */
  interest: { limit: 3, windowMs: 60 * MINUTE },
  /**
   * Looking a course up in the LIVE directory, for anybody who is not an
   * organizer (2026-10-03). The directory allows 500 requests a day for the
   * whole app, and a "use server" export is callable by anyone signed in, so a
   * member setting up a Sunday fourball gets a personal budget rather than the
   * app's. Thirty an hour is far more than choosing one course takes — the
   * picker waits for typing to settle and only asks when the stored catalogue
   * had nothing — and past it the search quietly falls back to the catalogue.
   */
  "course-search": { limit: 30, windowMs: 60 * MINUTE },
  /**
   * The same look-ups, by somebody running a tournament (2026-10-11).
   *
   * They had NO budget — "organizers search as before" — and being an
   * organizer costs a sign-up: anybody can make a club and a tournament and is
   * then its admin. So the exemption exempted everybody who wanted it, and one
   * account could spend the whole app's day. Four times a player's: a
   * secretary adding a season's away courses in one sitting does not come near
   * it. Searching and importing both draw on it — see `directoryBudget`.
   */
  "course-search-staff": { limit: 120, windowMs: 60 * MINUTE },
  /**
   * The owner's Check AI (2026-11-03): one real request per AI job, paid for.
   * One press a minute — enough to check after an account swap, not enough
   * for a stuck button to run up a bill.
   */
  "ai-check": { limit: 1, windowMs: MINUTE },
  /** A guest's posts through a player link (J39/J40 PR 2; S8), keyed on the PASS, never cleared:
   *  a forwarded link must not flood the round's thread. Twenty in fifteen minutes is more than a
   *  person writes between shots; the organizer can also Mute or Turn off the link. */
  "guest-post": { limit: 20, windowMs: 15 * MINUTE },
  /** Turning a phone's alerts on or off (2026-11-14, the #1133 security review F-1 and F-3), keyed on
   *  WHO is asking: a guest's pass, or an account's address (`pushDeviceBudgetKey`). A save files a row
   *  every later notice is sent to, so unlimited saves let one link holder make the server write to
   *  hosts of their choosing on every organizer press. Ten in fifteen minutes is a person turning
   *  alerts on and off five times over; counted on every press, never cleared. */
  "push-device": { limit: 10, windowMs: 15 * MINUTE },
  /** A STAFF MEMBER POSTING AN ANNOUNCEMENT (B153), keyed on the staff user + the event. Thirty an hour: a busy day
   *  (frost delay, tee times, buggies, results, the dinner) is a dozen notices at the most, so a secretary never meets
   *  it, while a stolen session or a stuck loop cannot fill a tournament with rows. Counted on every post that passes
   *  the payload check, never cleared. */
  "announcement-post": { limit: 30, windowMs: 60 * MINUTE },
};

/**
 * The counting period an instant falls in.
 *
 * Fixed windows aligned to the epoch, not a window that starts at the first
 * attempt. The reason is storage, not taste: a bucket derived from the clock
 * can be computed identically by any number of serverless instances without
 * their having to agree on anything first, so the database write is a bare
 * "add one to this row" with no read, no transaction and no lock. A window
 * anchored to the first attempt needs read-then-write, and two instances doing
 * that at once both read zero.
 *
 * The known cost of a fixed window: attempts straddling a boundary can reach
 * 2 × limit inside one window-length — the tail of one bucket plus the head of
 * the next. That is a constant factor on a small number, not an open door, and
 * it is the same property the in-memory limiter this replaced had.
 */
export interface CountingWindow {
  /** Window index since the epoch. Part of the storage key. */
  bucket: number;
  startsAt: number;
  endsAt: number;
}

export function windowFor(policy: RateLimitPolicy, now: number): CountingWindow {
  const bucket = Math.floor(now / policy.windowMs);
  return {
    bucket,
    startsAt: bucket * policy.windowMs,
    endsAt: (bucket + 1) * policy.windowMs,
  };
}

/**
 * The storage key for one identifier's current window.
 *
 * Takes an already-hashed identifier, and this module never sees the raw one.
 * The counter table would otherwise be a log of every email address that tried
 * to sign in and every round code anybody guessed — a readable list of live
 * secrets sitting next to the data they unlock. Hashing costs nothing here
 * because the key only ever has to match itself.
 *
 * `kind` is in the key so the four budgets stay separate: being locked out of
 * password reset must not lock you out of signing in with the password you
 * already know.
 */
export function bucketKeyFor(kind: RateLimitKind, hashedIdentifier: string, now: number): string {
  const { bucket } = windowFor(RATE_LIMITS[kind], now);
  return `${kind}:${hashedIdentifier}:${bucket}`;
}

export interface RateLimitDecision {
  allowed: boolean;
  /** Whole seconds until the window turns over. 0 when allowed. */
  retryAfterSeconds: number;
  /** What to show the caller. Empty when allowed. Never mentions whether the
   *  account or code exists — see `throttleMessage`. */
  message: string;
  /** True only for `unavailableDecision()`: the counter could not be read or written, so this refusal is not a limit being reached (B163). */
  unavailable?: true;
}

const ALLOWED: RateLimitDecision = { allowed: true, retryAfterSeconds: 0, message: "" };

/**
 * Allow or refuse, given how many attempts this identifier has now made.
 *
 * `attempts` counts the attempt being decided, so the limit is reached at
 * `attempts === limit` and the next one is refused. Counting the current
 * attempt is what makes this safe under a race: the store increments first and
 * asks afterwards, so two instances that both write get two different numbers
 * back and at most one of them is under the line.
 */
export function decideRateLimit(
  kind: RateLimitKind,
  attempts: number,
  now: number,
  /** The budget, when it is not the kind's fixed one — only `register-token`'s
   *  grows, and only by `entryLinkBudget`. The window is always the kind's. */
  limit: number = RATE_LIMITS[kind].limit,
): RateLimitDecision {
  const policy = RATE_LIMITS[kind];
  if (attempts <= limit) return ALLOWED;
  const { endsAt } = windowFor(policy, now);
  // At least a second, so the message never reads "try again in 0 seconds".
  const retryAfterSeconds = Math.max(1, Math.ceil((endsAt - now) / 1000));
  return { allowed: false, retryAfterSeconds, message: throttleMessage(kind, retryAfterSeconds) };
}

/**
 * What to do when the counter store itself cannot be reached.
 *
 * Refuse. An endpoint whose only protection is a limit that just failed is an
 * endpoint with no protection, and the alternative — waving attempts through
 * whenever the database hiccups — is a hole an attacker can cause on purpose.
 *
 * This costs nothing in availability: all three callers query the same
 * database on their very next line, so a store that cannot be reached is a
 * request that was going to fail anyway. What it must not do is fail silently,
 * hence a real message and a short, honest retry time rather than a generic
 * error.
 */
export function unavailableDecision(): RateLimitDecision {
  return {
    allowed: false,
    retryAfterSeconds: 30,
    message: "We couldn't check that just now. Wait 30 seconds and try again.",
    unavailable: true,
  };
}

/**
 * What to do when the caller cannot say WHO the attempt is from.
 *
 * Refuse, and never count it. An empty identifier is not a person: hashing one
 * produces a single fixed key, so every caller that arrives without an identity
 * shares one budget with every other — across accounts, across clubs, across
 * tournaments. That is the opposite of a per-person limit, and it fails in the
 * least visible direction, as a lockout with no cause the affected person can
 * see or clear.
 *
 * It happened. `session.accountId` is empty for anyone holding organizer rights
 * through OrganizationMember rather than an Account row, and four AI-spend call
 * sites keyed on it, so all of those admins everywhere shared forty readings an
 * hour. Refusing here is what makes the next version of that mistake a visible
 * failure on the first call rather than an intermittent one on somebody else's.
 *
 * Retry time is zero because waiting is not the remedy — nothing is counting.
 */
export function unidentifiedDecision(): RateLimitDecision {
  return {
    allowed: false,
    retryAfterSeconds: 0,
    message: "We couldn't tell who that request was from. Sign out, sign back in and try again.",
  };
}

/**
 * "5 minutes", "30 seconds" — the bit of the message a person acts on.
 *
 * Rounds up, always. Telling somebody to wait 4 minutes when the window has
 * 4 minutes 50 seconds left earns a second refusal and a worse impression than
 * the honest number would have.
 */
export function retryAfterText(seconds: number): string {
  if (seconds < 60) return `${seconds} second${seconds === 1 ? "" : "s"}`;
  const mins = Math.ceil(seconds / 60);
  if (mins < 120) return `${mins} minute${mins === 1 ? "" : "s"}`;
  const hours = Math.ceil(mins / 60);
  return `${hours} hour${hours === 1 ? "" : "s"}`;
}

/**
 * The refusal, in words.
 *
 * Two rules hold for every one of these. It says how long to wait, because a
 * lockout with no end time is indistinguishable from the app being broken and
 * the person on the first tee has no way to tell which it is. And it says
 * nothing about whether the account or the code exists — the limit is applied
 * before anything is looked up and the wording is identical either way, so
 * running into it teaches an attacker only that they have been counting.
 */
export function throttleMessage(kind: RateLimitKind, retryAfterSeconds: number): string {
  const wait = retryAfterText(retryAfterSeconds);
  switch (kind) {
    case "signin-client":
      return `Too many failed sign-ins from this connection. Try again in ${wait}.`;
    case "signin":
      return `Too many sign-in attempts. Try again in ${wait}.`;
    case "claim-password":
      return `Too many attempts. Try again in ${wait}.`;
    case "password-reset":
      return `Too many reset requests. Try again in ${wait}.`;
    case "entry-code-send":
      return `We've sent several codes to that address. Try again in ${wait}.`;
    case "code-send-client":
      return `We've sent several codes from this connection. Try again in ${wait}.`;
    case "email-code-send":
      return EMAIL_CODE_WORDS.tooManySends(wait);
    // ONE sentence for every limit in the guest branch (C1.10): it reveals nothing and ends in a way on.
    case "guest-entry-device":
    case "guest-entry-cookieless":
    case "guest-mint-alarm":
    case "guest-mint-slow":
      return GUEST_WORDS.limit;
    case "link-slips":
      return `You have printed slips several times this hour. Wait ${wait}, or show one guest's link from their row on Entries.`;
    // ONE sentence for every code budget, round code or player link, whichever box (one code box,
    // 2026-11-17): running into a limit must not say which kind of code was being tried.
    case "round-code":
    case "round-code-client":
    case "player-link-client":
    case "player-link-alarm":
    case "player-link-slow":
    case "eight-char-alarm":
    case "eight-char-slow":
      return CODE_WORDS.tooMany(wait);
    case "discount-check":
      return `Too many discount code attempts. Wait ${wait}, and check the code against the email it came in.`;
    // Its own sentence (2026-10-03). It fell through to the card-photo message,
    // so somebody entering a tournament through a busy public link was told
    // "Too many card readings just now … type the scores in".
    case "register-token":
      return `This entry form is very busy just now. Wait ${wait} and try again.`;
    case "card-photo":
      return "Too many card readings just now. Wait a few minutes, or type the scores in.";
    case "course-search":
    case "course-search-staff":
      return `Too many course searches just now. Wait ${wait}, or pick from your own courses.`;
    case "register-email":
      return `Too many registration attempts. Wait ${wait} and try again.`;
    case "join-request":
      return `Too many requests to join. Wait ${wait} and try again.`;
    case "ai-check":
      return `One AI check a minute. Try again in ${wait}.`;
    case "guest-post":
      return `Too many messages just now. Wait ${wait} and try again.`;
    case "announcement-post":
      return `You have posted several announcements this hour. Wait ${wait} before posting another.`;
    case "push-device":
      return `Too many alert changes just now. Wait ${wait} and try again.`;
    case "interest":
      return `We already have your note — thank you. To add anything, wait ${wait} or write to inquiries@tourneyhq.club.`;
  }
}

/**
 * WHAT `register-email` COUNTS: one person's attempts at ONE tournament.
 *
 * The cap is there for a double-tap, a typo-and-retry, or somebody poking at
 * one form — all of them about a single tournament. Counting every tournament
 * together refused a member entering a published season in one sitting. The
 * link itself keeps its own budget (`register-token`), so a script working one
 * address across many links still meets a cap on every one of them.
 *
 * `tournament` is whatever names it at the call site: the event id, or the
 * public link's token.
 */
export function entryLimitKey(email: string, tournament: string): string {
  return `${email.trim().toLowerCase()}|${tournament}`;
}

/**
 * The biggest field one day of golf holds: a shotgun with two fourballs on
 * each of eighteen holes (18 × 2 × 4). An open field — no number of its own and
 * no plan cap over it — is budgeted as if it held this, so it is never infinite.
 */
export const LARGEST_DAY_FIELD = 144;

/** A waiting list half as long as the field: past that, a reserve rarely gets a place. */
const WAITING_SHARE = 0.5;

/** Twice what the field and its list take, because a refused form (a mistyped
 *  handicap, a double tap, a retry) spends a slot on the link just as an entry does. */
const RETRY_FACTOR = 2;

/**
 * What the link leads to, as far as its budget cares. `live` is a real token on
 * a tournament taking entries; anything else — an unknown token, entries off —
 * is the floor, so a link that is not open earns nothing a bogus one does not.
 */
export type EntryLink =
  | { live: false }
  /** `fieldLimit`: what every door counts against (`fieldLimitFor`); 0 is open. */
  | { live: true; fieldLimit: number };

/**
 * HOW MANY SIGN-UPS ONE ENTRY LINK MAY TAKE IN ONE `register-token` WINDOW.
 * The one answer (docs/one-rule-one-place.md); the window and the words stay
 * the kind's.
 *
 * Twice (the field, plus a waiting list half its size), never below the floor
 * of sixty. So a 64-player field takes 2 × (64 + 32) = 192 in fifteen minutes:
 * a whole field entering at the minute entries open, eight more on the list, and
 * their typos, without anybody being told the form is busy while places remain.
 * A script hammering one link still meets a finite number, and one person
 * submitting over and over meets `register-email` long before.
 */
export function entryLinkBudget(link: EntryLink): number {
  const floor = RATE_LIMITS["register-token"].limit;
  if (!link.live) return floor;
  const places = Number.isFinite(link.fieldLimit) && link.fieldLimit > 0 ? link.fieldLimit : LARGEST_DAY_FIELD;
  const entrants = Math.ceil(places * (1 + WAITING_SHARE));
  return Math.max(floor, RETRY_FACTOR * entrants);
}

/**
 * The client address out of a request's headers, or null when there is none.
 *
 * On Vercel `x-vercel-forwarded-for` is set by the platform and cannot be
 * written by the caller; `x-forwarded-for` is the fallback (first entry), then
 * `x-real-ip`. Off Vercel the first two can be forged, which is why this is only
 * ever the key of a SECOND limit. Null when none can be read: a caller decides
 * what that means (the code door counts it in ONE shared bucket, `NO_ADDRESS`
 * in `services/code-door.ts`, for either shape of code).
 */
export function clientAddressFrom(get: (name: string) => string | null | undefined): string | null {
  for (const name of ["x-vercel-forwarded-for", "x-forwarded-for", "x-real-ip"]) {
    const first = (get(name) ?? "").split(",")[0].trim();
    if (first) return networkOf(first);
  }
  return null;
}

/**
 * The unit a client is counted as: an IPv4 address whole, an IPv6 address as its
 * /64 (one household or one phone is handed a whole /64, so the full address is
 * a key an enumerator rotates at will). IPv4-mapped IPv6 counts as the IPv4.
 */
export function networkOf(address: string): string {
  const a = address.toLowerCase();
  const mapped = a.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return mapped[1];
  if (!a.includes(":")) return a;
  const [head, tail] = a.split("::");
  const front = head ? head.split(":") : [];
  const back = tail === undefined ? [] : tail ? tail.split(":") : [];
  const groups = tail === undefined ? front : [...front, ...Array(Math.max(0, 8 - front.length - back.length)).fill("0"), ...back];
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}
