import { isGuest } from "./entry-standing";

/**
 * Who can read which conversation.
 *
 * This is the security core of messaging, kept pure so it can be tested
 * without a database and reasoned about without reading a query.
 *
 * The shape matters more than any individual rule. Every other id-taking
 * action in this app has the same weakness: the caller hands over a row id and
 * something has to prove they own it (see audit-idor.test.ts, and the four
 * findings that got through anyway). Messaging never asks that question.
 * Instead `visibleScopes` derives, from the tournament's own structure, the
 * complete set of conversations a person may see — and every read is filtered
 * to that set. A thread id off the wire is not a permission check that can be
 * forgotten; it is a value that either appears in a derived list or does not.
 *
 * The second reason to derive rather than store: membership changes. A player
 * moves flight, a tee sheet is republished, a side is redrawn. A stored
 * recipient list goes stale exactly the way a published tee sheet does (D12 of
 * the 2026-08-12 audit) and would keep showing a conversation to somebody who
 * has left it. Derived membership cannot drift, because there is nothing to
 * drift from.
 */

/** Scope kinds, widest to narrowest. */
export type ScopeKind =
  /** Everyone on the club roster, across tournaments. */
  | "club"
  /** Everyone in one tournament — the field and the people running it. */
  | "event"
  /**
   * The field only.
   *
   * Distinct from `event` because "everyone in this tournament" includes the
   * committee, and an organizer telling the players something does not always
   * want it landing with their assistants as an announcement too. The audience
   * is who is entered; staff still see the thread, because they run it and
   * have to be able to read what was sent.
   */
  | "players"
  /** Organizers and assistants of one tournament. Never visible to players. */
  | "staff"
  /** One flight. */
  | "flight"
  /** Everyone playing one round. */
  | "round"
  /** One side in a team format. */
  | "team"
  /** One tee-sheet group — the four people walking together. */
  | "foursome"
  /** The two sides of one match. */
  | "match"
  /** An explicit conversation between named people. */
  | "direct"
  /**
   * One player and the people running the event: "Message the organizer"
   * (J39/J40 PR 2, design §4.1), `desk:<playerId>`. Derived, never stored: the
   * player reads their own, and every organizer and assistant of the event
   * reads each one, so it does not go stale when staff change, and no staff
   * identity (an email) is ever named to the player.
   */
  | "desk";

export const SCOPE_KINDS: ScopeKind[] = [
  "club",
  "event",
  "players",
  "staff",
  "flight",
  "round",
  "team",
  "foursome",
  "match",
  "direct",
  "desk",
];

/**
 * A scope as it is stored and compared: `kind:id`.
 *
 * One string rather than two columns because every read is `scopeKey IN
 * (derived list)`, and a single indexed column makes that the whole query.
 * Club, event and staff threads have no id of their own — the event or
 * organization the thread hangs off already says which one.
 */
export type ScopeKey = string;

export function scopeKey(kind: ScopeKind, id = ""): ScopeKey {
  return `${kind}:${id}`;
}

export function parseScopeKey(key: ScopeKey): { kind: ScopeKind; id: string } | null {
  const at = key.indexOf(":");
  if (at < 0) return null;
  const kind = key.slice(0, at) as ScopeKind;
  if (!SCOPE_KINDS.includes(kind)) return null;
  return { kind, id: key.slice(at + 1) };
}

/**
 * THE WHO-KEY (J39/J40 PR 2, design §0). Every person in messaging is named by
 * one string: an account's lower-cased email (exactly what the columns held
 * before), or `guest:<playerId>` for a guest's player link, who has no email.
 * No `@`, so it can never equal an address; no `|`, so a direct scope
 * (`directKeyFor`) stays parseable. Only ever made from the viewer or from an
 * entry (`whoKeysForEntry`), never taken from the wire.
 */
export const GUEST_KEY_PREFIX = "guest:";

export function guestWhoKey(playerId: string): string {
  return `${GUEST_KEY_PREFIX}${playerId}`;
}

export function isGuestKey(key: string): boolean {
  return typeof key === "string" && key.startsWith(GUEST_KEY_PREFIX);
}

/** The entry a guest key names, or null. */
export function playerOfGuestKey(key: string): string | null {
  return isGuestKey(key) ? key.slice(GUEST_KEY_PREFIX.length) || null : null;
}

/**
 * THE KEYS THAT REACH ONE ENTRY: the one answer notices, direct threads, the
 * picker and the notices-off count all ask. Its email if it has one; its guest
 * key if it is a guest (a guest entry an organizer gave an email is reached at
 * both); nothing for a member with no email (D12: no account and no link; they
 * score from the cart QR).
 */
export function whoKeysForEntry(entry: { id: string; email?: string | null; standing?: string | null }): string[] {
  const keys: string[] = [];
  const email = (entry.email ?? "").trim().toLowerCase();
  // Never a guest key spelled as an email (the #1133 security review F-5): the
  // email writes refuse one today, and this keeps one club's entry from ever
  // routing to another club's guest if a write is added that does not.
  if (email && !isGuestKey(email)) keys.push(email);
  if (isGuest(entry)) keys.push(guestWhoKey(entry.id));
  return keys;
}

/**
 * THE KEY A BROWSER IS GIVEN FOR A CONVERSATION (2026-10-11).
 *
 * A direct conversation is stored under `direct:<its participants' email
 * addresses>` — that is what lets both people arrive at the same row. Handed
 * to the browser as it stood, it handed each person the other's address, and
 * since anybody may start a conversation with anybody in the field, it handed
 * any player every entrant's address, one conversation at a time.
 *
 * So what leaves the server for a direct conversation is the conversation:
 * `direct:~<thread id>`. Every other kind of key is already an id of a flight,
 * a round or a match and goes out as it is. The tilde cannot begin an email
 * address in a stored key, so the two never collide.
 */
const BY_THREAD = "~";

export function outwardScopeKey(stored: ScopeKey, threadId: string): ScopeKey {
  return parseScopeKey(stored)?.kind === "direct" ? scopeKey("direct", `${BY_THREAD}${threadId}`) : stored;
}

/** The thread a browser-held direct key names, or null when the key is not one of those. */
export function threadInOutwardKey(key: ScopeKey): string | null {
  const parsed = parseScopeKey(key);
  if (parsed?.kind !== "direct" || !parsed.id.startsWith(BY_THREAD)) return null;
  return parsed.id.slice(BY_THREAD.length) || null;
}

/**
 * Everything the tournament knows about where one person sits in it.
 *
 * Assembled by the service layer from rows it has already scoped. Nothing here
 * comes from the caller — that is the point.
 */
export interface MembershipContext {
  /**
   * Who this is in messaging: an account's lower-cased email, or
   * `guest:<playerId>` for a guest's link (`guestWhoKey`). From the viewer,
   * never from an argument.
   */
  whoKey: string;
  /** A guest's player link: never the club's threads, never a direct-start door (D7). */
  guest: boolean;
  /** The organizer muted this guest in messages (S8): they may still write to the organizers. */
  muted: boolean;
  role: "admin" | "assistant" | "player";
  organizationId: string;
  eventId: string;
  /** This person's Player id in this event, if they are in the field: a CONFIRMED entry, by `myPlayerIds`. */
  playerId: string | null;
  /**
   * Their entry when they have withdrawn or been disqualified and have no other: they keep the organizer's notices to the
   * event, read only, and their own line to the organizer, and are in nothing a round, a flight or a side holds
   * (ruled 14 Dec). Never set beside `playerId`.
   */
  leftPlayerId?: string | null;
  /** Their entry while it waits (for approval, or on the waiting list) and they have no confirmed one: their own line to the organizer, nothing else. */
  waitingPlayerId?: string | null;
  /** Whether they are on the club roster at all. */
  onRoster: boolean;
  /**
   * What to call the outfit inside a sentence — "society", "outing".
   *
   * Carried on the context because the labels are composed in the SERVICE,
   * where the organization has already been read, rather than in the screen.
   * Optional and defaulting to the club wording at every reader, so nothing
   * that builds a context without it changes.
   *
   * Read by NOTHING that decides access. It is here because this is the
   * object the label-building functions already receive; a second parameter
   * threaded beside it would be one more thing to forget.
   */
  orgNoun?: string;
  groupIds: string[];
  /** Rounds they are actually in — not every round of the tournament. */
  stageIds: string[];
  teamIds: string[];
  matchIds: string[];
  /** Tee-sheet groups, keyed `${stageId}#${groupName}` — see teeGroupId. */
  foursomeIds: string[];
  /** Direct threads they are a named participant of. */
  directThreadIds: string[];
  /**
   * Every flight, round and team in THIS tournament — staff only, empty for a
   * player.
   *
   * Staff may broadcast to a flight, round or team they are not personally in;
   * that is what running a tournament is, and `BROADCASTABLE` in the service
   * has always allowed it. Their READ set was still built from their own
   * membership alone, so a non-playing organizer — the ordinary case — could
   * send to Flight A and then not see the thread they had just created. The
   * pane went blank, it was absent from their own list, `markRead` was a
   * silent no-op, and every player reply stayed outside their unread count
   * for the rest of the event.
   *
   * Carried on the context rather than special-cased in a query, so
   * `visibleScopes` remains the ONLY answer to "what may this person read" —
   * `canReadScope` is defined in terms of it precisely so the two cannot
   * drift, and a second rule in a `where` clause is how that guarantee is
   * lost.
   *
   * Deliberately NOT foursome, match or direct. Those are private
   * conversations rather than structures an organizer administers, and
   * `BROADCASTABLE` excludes them for the same reason. This widens reading to
   * exactly what was already writable, and nothing else.
   */
  staffScopes: {
    groupIds: string[];
    stageIds: string[];
    teamIds: string[];
    /** Every entry of this event, for the organizers' desk threads (`desk:<id>`). */
    playerIds: string[];
  };
}

/**
 * A tee-sheet group has no id of its own — it is a name inside a round's
 * stored sheet. Qualifying it with the round keeps "Group 3" of Saturday
 * distinct from "Group 3" of Sunday, which would otherwise be one conversation
 * shared by two different fours.
 */
export function teeGroupId(stageId: string, groupName: string): string {
  return `${stageId}#${groupName}`;
}

/** The entry whose line to the organizer is this person's: in the field, left it, or waiting. Null for somebody with no entry. */
export function deskOf(ctx: Pick<MembershipContext, "playerId" | "leftPlayerId" | "waitingPlayerId">): string | null {
  return ctx.playerId ?? ctx.leftPlayerId ?? ctx.waitingPlayerId ?? null;
}

/**
 * WHO A PERSON MAY START A CONVERSATION WITH, of these entries (Golf Product Lead, 1 Jan 2027). The ONE rule: the list
 * (`messageableField`) and the press (`openDirectThreadWithPlayers`) both ask it. The organizer and assistants: every
 * entry, whatever its state. A player with a confirmed entry: the confirmed entries. Anybody else: nobody. It is about
 * STARTING one: a conversation already begun is read and answered by those in it.
 */
export function mayWriteTo<T extends { status: string }>(writer: Pick<MembershipContext, "role" | "playerId">, entries: T[]): T[] {
  if (writer.role !== "player") return entries;
  return writer.playerId ? entries.filter((e) => e.status === "confirmed") : [];
}

/**
 * Every scope this person may READ, as scope keys.
 *
 * Deriving the allowed set — rather than checking an id they supplied — is
 * what makes this safe by construction. There is no path where forgetting a
 * check widens access, because access is only ever the return value of this
 * function.
 */
export function visibleScopes(ctx: MembershipContext): ScopeKey[] {
  const keys: ScopeKey[] = [];

  // Club-wide reaches people who are on the roster but not in this
  // tournament — which is most of a club most of the time, and the whole
  // reason a club-level conversation is different from an event-level one.
  //
  // NEVER A GUEST (J39/J40 PR 2): being in the field makes `onRoster` true,
  // and a guest's link is one event, not the club's chatter.
  if (!ctx.guest && (ctx.onRoster || ctx.role !== "player")) keys.push(scopeKey("club"));

  // Being in the field is what admits someone to the tournament's own
  // conversations. Staff are admitted because they run it.
  // Somebody who has left the field keeps the notices (a change of day, the prize-giving): `leftPlayerId`.
  const inEvent = ctx.playerId !== null || !!ctx.leftPlayerId || ctx.role !== "player";
  if (inEvent) keys.push(scopeKey("event"));

  // "Players only" is addressed to the field, but staff read it too — they
  // sent it, and an organizer who cannot see what went out to their own
  // players has a worse problem than a tidy audience list. The distinction
  // that matters is who RECEIVES it, which is what the SMS fan-out and the
  // label both use.
  if (inEvent) keys.push(scopeKey("players"));

  // The one scope a player may never read, however they got here. An
  // organizer previewing as a player must not see it either: preview exists to
  // show what a player sees, and a back-room conversation is the clearest case
  // of something they do not.
  if (ctx.role === "admin" || ctx.role === "assistant") keys.push(scopeKey("staff"));

  for (const id of ctx.groupIds) keys.push(scopeKey("flight", id));
  for (const id of ctx.stageIds) keys.push(scopeKey("round", id));
  for (const id of ctx.teamIds) keys.push(scopeKey("team", id));
  for (const id of ctx.foursomeIds) keys.push(scopeKey("foursome", id));
  for (const id of ctx.matchIds) keys.push(scopeKey("match", id));
  for (const id of ctx.directThreadIds) keys.push(scopeKey("direct", id));
  // Message the organizer: a player in the field reads their own desk.
  // So does one who has left it, or whose entry waits: the line they are told to ask on ("Ask the organizer if that is wrong").
  const desk = deskOf(ctx);
  if (desk) keys.push(scopeKey("desk", desk));

  /**
   * And, for staff, every flight, round and team they may broadcast to.
   *
   * Reading what you are allowed to write. An organizer who sends to Flight A
   * and cannot then see the thread has been told the send worked and given no
   * way to check — the same argument the "players only" comment above already
   * makes, applied to the scopes it did not cover.
   *
   * Last, so a playing organizer's own flight is already in the list; the
   * caller de-duplicates on the way out.
   */
  if (ctx.role === "admin" || ctx.role === "assistant") {
    for (const id of ctx.staffScopes.groupIds) keys.push(scopeKey("flight", id));
    for (const id of ctx.staffScopes.stageIds) keys.push(scopeKey("round", id));
    for (const id of ctx.staffScopes.teamIds) keys.push(scopeKey("team", id));
    // Every player's desk: whoever is on duty answers ("the organizer" is a role, not a person).
    for (const id of ctx.staffScopes.playerIds) keys.push(scopeKey("desk", id));
  }

  // Deduplicated because a playing organizer reaches their own flight by both
  // routes, and a duplicated key would inflate an `IN` list for no reason.
  return [...new Set(keys)];
}

/**
 * Whether a person may read one specific scope.
 *
 * Defined in terms of `visibleScopes` rather than beside it, so the two can
 * never disagree — a second implementation of the same rule is how these
 * things drift apart.
 */
export function canReadScope(ctx: MembershipContext, key: ScopeKey): boolean {
  return visibleScopes(ctx).includes(key);
}

/**
 * Whether a person may POST to a scope they can read.
 *
 * Reading and writing differ in exactly two places, both of them
 * announcements rather than conversations: club-wide and event-wide threads
 * are how an organizer reaches everybody, and a field of 120 people all able
 * to reply to all of them is not a feature, it is a broadcast storm. Every
 * narrower scope — your flight, your four, your match, your side — is a real
 * conversation and everybody in it may talk.
 */
export function canPostToScope(ctx: MembershipContext, key: ScopeKey): boolean {
  if (!canReadScope(ctx, key)) return false;
  const parsed = parseScopeKey(key);
  if (!parsed) return false;
  // A guest the organizer muted (S8) may still write to the organizers, and nowhere else.
  if (ctx.muted && parsed.kind !== "desk") return false;
  // The three broadcast scopes. A field of 120 all able to reply to a club
  // announcement is a broadcast storm, not a conversation — and "players only"
  // is an announcement to the field for the same reason event-wide is.
  if (parsed.kind === "club" || parsed.kind === "event" || parsed.kind === "players") {
    return ctx.role === "admin" || ctx.role === "assistant";
  }
  return true;
}

/** The words a muted guest is given where they cannot post (S8). */
export const MUTED_WORDS = "Your organizer has turned off your posts here. You can still message the organizer.";

/** In place of the box on the event's threads, for somebody who has withdrawn or been disqualified (ruled 14 Dec). */
export const LEFT_THE_FIELD_WORDS =
  "You're not playing in this event now, so you can read this but not post. Ask the organizer if that is wrong.";

/** Said to a player with no confirmed entry where they would pick one; the organizer is named only where they have that line. */
export const WRITE_ONCE_CONFIRMED_WORDS = "You can write to other players once your entry is confirmed.";
export const ORGANIZER_NOW_WORDS = "You can message the organizer now.";

/** Why `mayWriteTo` gives this person nobody, in words; "" for staff and for a player in the field. */
export function cannotWriteWords(ctx: Pick<MembershipContext, "role" | "playerId" | "leftPlayerId" | "waitingPlayerId">): string {
  if (ctx.role !== "player" || ctx.playerId) return "";
  if (ctx.waitingPlayerId) return `${WRITE_ONCE_CONFIRMED_WORDS} ${ORGANIZER_NOW_WORDS}`;
  return ctx.leftPlayerId ? LEFT_THE_FIELD_WORDS : WRITE_ONCE_CONFIRMED_WORDS;
}

/**
 * WHY THIS PERSON CANNOT POST HERE: they have left the field (`LEFT_THE_FIELD_WORDS`, on the event's own threads), or IT IS
 * THE ORGANIZER'S MUTE (S8, "said, not only refused"): `MUTED_WORDS` for a muted guest in a conversation they can
 * read that is not their own desk; "" otherwise. The one answer the send's
 * refusal, a thread's reply box and the compose card all say, so a muted guest
 * is never told "announcements only" in a conversation they could post in yesterday.
 */
export function mutedWordsFor(ctx: MembershipContext, key: ScopeKey): string {
  if (!canReadScope(ctx, key)) return "";
  const parsed = parseScopeKey(key);
  if (ctx.leftPlayerId && ctx.role === "player" && (parsed?.kind === "event" || parsed?.kind === "players")) return LEFT_THE_FIELD_WORDS;
  if (!ctx.muted) return "";
  return parsed && parsed.kind !== "desk" ? MUTED_WORDS : "";
}

/**
 * Whether a person may START a thread in a scope.
 *
 * Same rule as posting. Kept as its own name because the two are asked in
 * different places and reading `canPostToScope` at a "new conversation" button
 * would invite someone to "fix" one without the other.
 */
export function canStartThreadIn(ctx: MembershipContext, key: ScopeKey): boolean {
  return canPostToScope(ctx, key);
}

/**
 * Human label for a scope kind, for headers and pickers.
 *
 * The club entry is the CLUB-worded default, and `scopeLabel` is what every
 * screen should read — see there. Kept as a map because nine of the ten do
 * not name the outfit at all.
 */
export const SCOPE_LABEL: Record<ScopeKind, string> = {
  club: "Everyone at the club",
  event: "Everyone in this tournament",
  players: "Players only",
  staff: "Organizers only",
  flight: "Your flight",
  round: "Everyone in this round",
  team: "Your team",
  foursome: "Your group",
  match: "Your match",
  direct: "Direct message",
  desk: "The organizers",
};

/**
 * The same label, calling the outfit by its own name.
 *
 * Exactly one scope names it — the roster that outlives any one tournament —
 * and "Everyone at the club" is wrong for the society and the charity day
 * reading the identical screen. `noun` rather than `label`, because
 * "Everyone at the Society or league" is not English; see `org-profile.ts`.
 *
 * Defaults to the club wording, so a caller that has not been taught reads
 * exactly what `SCOPE_LABEL` gave it before this existed.
 */
export function scopeLabel(kind: ScopeKind, orgNoun = "club"): string {
  return kind === "club" ? `Everyone at the ${orgNoun}` : SCOPE_LABEL[kind];
}

/**
 * Ordering for a thread list: most recently active first, but anything the
 * reader has not seen floats above what they have.
 *
 * Unread-first because the list is read on a phone between shots, where the
 * useful question is "is there anything I need to know", not "what is newest".
 */
export interface ThreadSummary {
  id: string;
  scopeKey: ScopeKey;
  title: string;
  lastMessageAt: number;
  unread: number;
}

export function sortThreads(threads: ThreadSummary[]): ThreadSummary[] {
  return [...threads].sort((a, b) => {
    const unreadA = a.unread > 0 ? 1 : 0;
    const unreadB = b.unread > 0 ? 1 : 0;
    if (unreadA !== unreadB) return unreadB - unreadA;
    if (b.lastMessageAt !== a.lastMessageAt) return b.lastMessageAt - a.lastMessageAt;
    // A stable last resort, so two threads saved in the same millisecond do
    // not swap places between renders.
    return a.id.localeCompare(b.id);
  });
}

/** Longest message we will store. Long enough for a real note, short enough
 *  that a paste accident is not a database problem. */
export const MAX_MESSAGE_LENGTH = 4000;
export const MAX_TITLE_LENGTH = 120;

export interface CleanMessage {
  ok: boolean;
  text: string;
  error?: string;
}

/**
 * Validate and normalise a message body.
 *
 * Whitespace-only is rejected rather than stored: an empty bubble in a thread
 * is noise everybody else has to scroll past, and it is what a stray Enter
 * produces.
 */
export function cleanMessageBody(raw: string): CleanMessage {
  // Normalise line endings first so the length check counts what a person
  // typed rather than how their browser encoded it.
  const text = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!text) return { ok: false, text: "", error: "Type a message first." };
  if (text.length > MAX_MESSAGE_LENGTH) {
    return { ok: false, text: "", error: `Keep it under ${MAX_MESSAGE_LENGTH} characters.` };
  }
  return { ok: true, text };
}

/**
 * Count of messages this reader has not seen.
 *
 * A watermark rather than a per-message read row: one row per person per
 * thread instead of one per person per message, and the answer to "what is
 * new" is a timestamp comparison. Their own messages never count as unread —
 * posting is seeing.
 */
export function unreadCount(
  messages: { createdAt: number; authorKey: string }[],
  readerKey: string,
  lastReadAt: number | null,
): number {
  const me = readerKey.trim().toLowerCase();
  return messages.filter(
    (m) => m.authorKey.trim().toLowerCase() !== me && m.createdAt > (lastReadAt ?? 0),
  ).length;
}

/**
 * The scope key for a direct conversation between a set of people.
 *
 * Sorted and joined so that the same people always produce the same key
 * whoever opens it first — otherwise "Rita messages Sam" and "Sam messages
 * Rita" become two threads that each show half the conversation.
 */
export function directKeyFor(whoKeys: string[]): string {
  // Who-keys: emails and `guest:<playerId>` alike (a cuid is already lower-case).
  const unique = [...new Set(whoKeys.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  return unique.sort().join("|");
}
