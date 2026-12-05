/**
 * THIS BROWSER'S PUSH, ASKED IN ONE PLACE, NEVER WAITED ON FOREVER (2026-11-14).
 *
 * Browser-only. Every question the app puts to `navigator.serviceWorker` or a
 * registration's `pushManager` goes through this file
 * (`push-is-asked-in-one-place.test.ts` refuses a second copy).
 *
 * Why (round G636-1, Safari): `/choose` asked `pushManager.getSubscription()`
 * in a browser with no `PushManager`, and in WebKit that call never settled.
 * The page hung, and the Sign out press behind it never landed. Sign out on
 * the console, the tab bar and the player screens awaits the same question, so
 * on an iPhone in Safari signing out could hang. Two rules close it:
 *
 * - no question is asked of a browser that cannot push (`pushSupported`);
 * - every wait has a limit (`withinLimit`, `PUSH_WAIT_MS`), after which the
 *   answer is "nothing here" and the caller goes on. A sign-out ALWAYS goes
 *   through; a failed or timed-out unsubscribe forgets nothing in the browser,
 *   and the server still forgets whatever endpoint it was given.
 */

/** How long a sign-out (or a screen) will wait on the browser's push machinery. */
export const PUSH_WAIT_MS = 1500;

/** A generous limit for turning alerts ON, which may wait on the push service over the network. */
export const PUSH_SUBSCRIBE_MS = 20_000;

/**
 * The work's answer, or `fallback` when it throws, rejects or has not settled
 * within `ms`. Never throws and never waits longer than `ms`.
 */
export function withinLimit<T>(work: () => Promise<T> | T, fallback: T, ms: number = PUSH_WAIT_MS): Promise<T> {
  return new Promise<T>((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      resolve(fallback);
    }, ms);
    const finish = (value: T) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(value);
    };
    try {
      Promise.resolve(work()).then(finish, () => finish(fallback));
    } catch {
      finish(fallback);
    }
  });
}

/** Can this browser hold a push subscription at all? An iPhone in Safari (not from the Home Screen) cannot. */
export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof navigator !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window
  );
}

/** This page's service-worker registration, or null (none, unsupported, or no answer in time). */
export async function pushRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!pushSupported()) return null;
  return (await withinLimit(() => navigator.serviceWorker.getRegistration(), undefined)) ?? null;
}

/** The registration's current subscription, or null (none, or no answer in time). */
export function subscriptionOf(reg: ServiceWorkerRegistration | null | undefined): Promise<PushSubscription | null> {
  if (!reg?.pushManager) return Promise.resolve(null);
  return withinLimit(() => reg.pushManager.getSubscription(), null);
}

/** This browser's push subscription, or null. */
export async function thisBrowsersSubscription(): Promise<PushSubscription | null> {
  return subscriptionOf(await pushRegistration());
}

/** Let go of a subscription in the browser; false when it failed or did not answer in time. */
export function unsubscribeWithinLimit(sub: PushSubscription): Promise<boolean> {
  return withinLimit(() => sub.unsubscribe(), false);
}

/** What Turn off says when the server could not be asked or gave no words of its own. */
export const TURN_OFF_FAILED = "Couldn't turn off alerts.";

/** How long Turn off waits on the server's answer before it asks once more, then goes on without it. */
export const FORGET_WAIT_MS = 6000;

/**
 * The server never answered (twice) but this phone let go: said after "Alerts are off on this phone."
 * True because the push service refuses a dropped subscription, so nothing reaches the phone, and the
 * sender deletes the row at its next notice.
 */
export const TURN_OFF_UNCONFIRMED =
  "We couldn't reach our server to confirm it. Nothing will reach this phone, and our list tidies itself at the next alert.";

/** The server never answered and the phone did not let go either: alerts may still arrive. */
export const TURN_OFF_NOT_REACHED =
  "We couldn't reach our server and this phone didn't let go, so alerts may still arrive. Press Turn off to try again.";

const NO_ANSWER = Symbol("no answer");

/** Where Turn off asks the server (`src/app/api/push/turn-off/route.ts`). */
export const TURN_OFF_ROUTE = "/api/push/turn-off";

/** The server's answer to a Turn off, or what is said when it gave none of its own. */
export type TurnOffAnswer = { ok: boolean; error?: string };

/** The keys of the subscription a Turn off is pressed on, as the browser holds them. */
export type HeldKeys = { p256dh: string; auth: string };

/**
 * The subscription's own keys, or undefined when the browser gives none. Read once at the press: they
 * name THIS subscription, so a late ask cannot take the row of a Turn on pressed after it (whose
 * subscription has keys of its own). No clock is involved, so a phone's wrong time changes nothing.
 */
export function keysHeldBy(sub: PushSubscription): HeldKeys | undefined {
  try {
    const keys = typeof sub.toJSON === "function" ? sub.toJSON().keys : undefined;
    const p256dh = keys?.p256dh;
    const auth = keys?.auth;
    return typeof p256dh === "string" && p256dh && typeof auth === "string" && auth ? { p256dh, auth } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * ASK THE SERVER TO FORGET THIS ENDPOINT, IN A WAY THE BROWSER CAN CANCEL (B47 part 4).
 *
 * A plain `fetch` to the Turn off route, never the server action: React runs a
 * client's server actions one at a time and cannot cancel one, so after a
 * silent first ask the retry queued behind it and never left the browser
 * (CI run 47500643893), and every later action on the page would have waited
 * too. Aborting `signal` drops this request and frees nothing else to wait.
 * Rejects when the network fails or the ask is cancelled; an answer that is not
 * the route's own (a gateway's page, a redirect) is `TURN_OFF_FAILED`.
 */
export async function forgetThroughRoute(endpoint: string, signal: AbortSignal, keys?: HeldKeys): Promise<TurnOffAnswer> {
  const res = await fetch(TURN_OFF_ROUTE, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ endpoint, keys }),
    credentials: "same-origin",
    cache: "no-store",
    signal,
  });
  const body: unknown = await res.json().catch(() => null);
  const said = body && typeof body === "object" ? (body as { ok?: unknown; error?: unknown }) : null;
  if (!said || typeof said.ok !== "boolean") return { ok: false, error: TURN_OFF_FAILED };
  return { ok: said.ok, error: typeof said.error === "string" ? said.error : undefined };
}

/**
 * TURN OFF STOPS THIS PHONE EVEN WHEN THE SERVER SAYS NO (B58 R-3, the #1157
 * security review).
 *
 * The server is asked to forget the caller's own row for this endpoint
 * (`forgetThroughRoute`, which the route hands to `removePushSubscription`,
 * the one rule), and then the browser lets go of its subscription
 * WHATEVER the server answered. It used to return on a refusal (the alert
 * budget spent, perhaps by somebody else holding the same forwarded link, or
 * the limiter's database down) and leave the phone getting alerts for up to a
 * quarter-hour. Once the browser has let go the push service answers 410 for
 * the endpoint, and the sender deletes the row at the next notice.
 *
 *   stopped  this viewer's alerts no longer reach this phone: the server forgot
 *            the row, or the browser let go (the switch then reads "off")
 *   error    the server's refusal, to be shown after; "" when it agreed
 *
 * A server that does not ANSWER (B47 part 4) is the same, with one retry: the
 * forget is "delete my row for this endpoint", so asking twice is safe. Each
 * ask waits `waitMs` and a silent one is CANCELLED (its signal aborted) before
 * the next is sent, so the retry never waits behind it; still silent, the
 * browser lets go and the words say the server was not reached
 * (`TURN_OFF_UNCONFIRMED`), or, when the browser did not let go either, that
 * alerts may still arrive (`TURN_OFF_NOT_REACHED`).
 *
 * Never throws and never waits on the browser longer than `PUSH_WAIT_MS`.
 */
export async function turnOffThisBrowser(
  sub: PushSubscription,
  forget: (endpoint: string, signal: AbortSignal, keys?: HeldKeys) => Promise<TurnOffAnswer> = forgetThroughRoute,
  waitMs: number = FORGET_WAIT_MS,
): Promise<{ stopped: boolean; error: string }> {
  // The keys of the subscription pressed on, sent with both asks: a cancelled first ask that lands late
  // then deletes only this subscription's row, never one filed by a Turn on pressed in between.
  const held = keysHeldBy(sub);
  let res: TurnOffAnswer | typeof NO_ANSWER = NO_ANSWER;
  for (let tries = 0; tries < 2 && res === NO_ANSWER; tries += 1) {
    const cancel = new AbortController();
    // A press that throws is an ANSWER (an error); only silence is retried.
    const ask = async (): Promise<TurnOffAnswer> => {
      try {
        return await forget(sub.endpoint, cancel.signal, held);
      } catch {
        return { ok: false, error: TURN_OFF_FAILED };
      }
    };
    res = await withinLimit<TurnOffAnswer | typeof NO_ANSWER>(ask, NO_ANSWER, waitMs);
    // Silence: drop the ask, so nothing (the retry, the next press) waits behind it.
    if (res === NO_ANSWER) cancel.abort();
  }
  const answer: TurnOffAnswer | null = res === NO_ANSWER ? null : res;
  const letGo = await unsubscribeWithinLimit(sub);
  if (!answer) return { stopped: letGo, error: letGo ? TURN_OFF_UNCONFIRMED : TURN_OFF_NOT_REACHED };
  return { stopped: answer.ok || letGo, error: answer.ok ? "" : answer.error || TURN_OFF_FAILED };
}

/**
 * Subscribe this browser with the app's key (the Turn on alerts button). Throws
 * when the service worker or the push service does not answer, so the button
 * says it could not, rather than spinning for ever.
 */
export async function subscribeThisBrowser(applicationServerKey: BufferSource): Promise<PushSubscription> {
  if (!pushSupported()) throw new Error("Couldn't turn on alerts.");
  const reg = await withinLimit<ServiceWorkerRegistration | null>(() => navigator.serviceWorker.ready, null);
  if (!reg?.pushManager) throw new Error("Couldn't turn on alerts.");
  let failure: unknown = null;
  const sub = await withinLimit<PushSubscription | null>(
    () =>
      reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey }).catch((e: unknown) => {
        failure = e;
        return null;
      }),
    null,
    PUSH_SUBSCRIBE_MS,
  );
  if (!sub) throw failure instanceof Error ? failure : new Error("Couldn't turn on alerts.");
  return sub;
}

/**
 * THIS BROWSER'S ALERTS, LET GO ON SIGN-OUT (safety sweep G-4).
 *
 * Returns this device's push endpoint, for `signOutAction` to forget the
 * signing-out person's row for it, and unsubscribes the browser so the next
 * person to hold the phone starts with alerts off rather than with somebody
 * else's. Never throws and never waits longer than the limits above: a
 * sign-out must always go through, and "" simply forgets nothing.
 */
export async function releaseThisDevicesPush(): Promise<string> {
  try {
    const sub = await thisBrowsersSubscription();
    if (!sub) return "";
    const endpoint = sub.endpoint;
    await unsubscribeWithinLimit(sub);
    return endpoint;
  } catch {
    return "";
  }
}

/**
 * The endpoint alone, without letting go — for a plain sign-out form's hidden
 * field, filled once the page's script has run (`PushEndpointField`).
 */
export async function thisDevicesPushEndpoint(): Promise<string> {
  try {
    return (await thisBrowsersSubscription())?.endpoint ?? "";
  } catch {
    return "";
  }
}
