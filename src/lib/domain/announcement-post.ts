/**
 * When an announcement can be posted, and what to say when it cannot.
 *
 * `addAnnouncement` refuses an untitled post on its second line and returns
 * without a word. That is the right place for the RULE — a `"use server"`
 * export is a public endpoint and cannot trust a caller — but it left the
 * screen with a Post button that is enabled, clickable, and does nothing at
 * all: no message, no focus, not one character of the page changes. An
 * organizer who typed their notice into the field labelled "Message" and
 * pressed Post was simply ignored.
 *
 * So the rule is stated once, here, and both sides read it: the composer to
 * say why it will not send, and a test to pin what it says.
 *
 * Pure and separate from the component because the interesting case — a body
 * typed with no title — is a state the screen only reaches after two edits,
 * and the demo event has no announcements at all, so nothing that renders the
 * page can reach it either.
 */

/**
 * Why this post cannot go out, or null when it can.
 *
 * TWO REFUSALS, NOT ONE. An empty composer needs a nudge; a composer with a
 * message and no title needs an EXPLANATION, because that organizer has not
 * forgotten anything — they reasonably think the message is the message. The
 * answer is that the title is the part players actually see on the dashboard,
 * so saying that is the whole fix.
 */
export function postRefusal(title: string, body: string): string | null {
  return postRefusalFor(title, body)?.error ?? null;
}

/** The composer's two boxes: a refusal names the one it is about (B155), as `checkInterest` does for its form. */
export type AnnouncementField = "title" | "body";

/** A refusal in words and the field it is about. */
export type FieldRefusal = { error: string; field: AnnouncementField };

/** `postRefusal`, with the box it is about named: the title's words sit under the title, the message's under the message. */
export function postRefusalFor(title: string, body: string): FieldRefusal | null {
  if (title.trim()) return lengthRefusal(title, body);
  if (body.trim()) {
    return { error: "Give this a title. It is the line players see on their Today screen.", field: "title" };
  }
  return { error: "Add a title before posting.", field: "title" };
}

/**
 * Editing a box clears that box's refusal only: another box's stays until it is acted on. A refusal with no field is
 * about the notice as a whole and is drawn under the title, so editing the title clears it.
 */
export function refusalAfterEdit<T extends { error: string; field?: string }>(refusal: T | null, edited: AnnouncementField): T | null {
  return refusal && (refusal.field ?? "title") === edited ? null : refusal;
}

/** Whether the composer holds a postable announcement. */
export function canPost(title: string, body: string): boolean {
  return postRefusal(title, body) === null;
}

/**
 * THE BOUNDARY (B153). `addAnnouncement` is a `"use server"` export, so a public endpoint whose TypeScript types are
 * erased: what arrives is whatever the caller sent, and until now a title or message of any length, or no string at
 * all, went straight into a row every player's Today then draws.
 *
 * WHY THESE NUMBERS. The title is the ONE line players see on Today (`AnnouncementCard`), and the notices that matter
 * ("Frost delay — first tee moved to 9:30") run to about 40 characters, so 120 is three times that and still a line
 * and a half on a phone. The message opens under it and is the place for a schedule or directions: 2,000 characters
 * is roughly a printed page, far past any notice and far below a row that bloats the page. The message stays
 * OPTIONAL, as the screen says: a title alone is a whole notice.
 */
export const ANNOUNCEMENT_TITLE_MAX = 120;
export const ANNOUNCEMENT_BODY_MAX = 2000;

const NOT_UNDERSTOOD = "That request was not understood. Reload the page and try again.";

function lengthRefusal(title: string, body: string): FieldRefusal | null {
  const t = title.trim().length;
  if (t > ANNOUNCEMENT_TITLE_MAX) {
    return { error: `The title is at most ${ANNOUNCEMENT_TITLE_MAX} characters; this one is ${t}. Move the detail into the message.`, field: "title" };
  }
  const b = body.trim().length;
  if (b > ANNOUNCEMENT_BODY_MAX) {
    return { error: `The message is at most ${ANNOUNCEMENT_BODY_MAX} characters; this one is ${b}. Shorten it, or post it as two notices.`, field: "body" };
  }
  return null;
}

export type CleanAnnouncement =
  | { ok: true; value: { title: string; body: string; pinned: boolean } }
  | { ok: false; error: string; field?: AnnouncementField };

/** A post as it arrives from a browser: strings and a boolean, or a refusal in words. Never throws. */
export function cleanAnnouncement(title: unknown, body: unknown, pinned: unknown): CleanAnnouncement {
  if (typeof title !== "string" || typeof body !== "string" || (pinned !== undefined && typeof pinned !== "boolean")) {
    return { ok: false, error: NOT_UNDERSTOOD };
  }
  const why = postRefusalFor(title, body);
  if (why) return { ok: false, ...why };
  return { ok: true, value: { title: title.trim(), body: body.trim(), pinned: pinned === true } };
}

/** An announcement's id and, for a pin, its flag: the shapes `toggleAnnouncementPin` and `removeAnnouncement` accept. */
export function cleanAnnouncementId(id: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof id !== "string" || id.trim() === "" || id.length > 64) return { ok: false, error: NOT_UNDERSTOOD };
  return { ok: true, value: id };
}

export function cleanPinFlag(pinned: unknown): { ok: true; value: boolean } | { ok: false; error: string } {
  return typeof pinned === "boolean" ? { ok: true, value: pinned } : { ok: false, error: NOT_UNDERSTOOD };
}
