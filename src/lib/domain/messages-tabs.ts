import { canAccessScreen, type Role } from "../roles";

/**
 * MESSAGES' TABS (R13), in a module with NO "use client" and nothing impure: the page asks it, and the tests do.
 *
 * Messages is Conversations for everybody, and Announcements for the people who may post one. WHO may is not
 * written here a second time: it is the rule `requireScreen("announcements")` applies to the old screen today
 * (`canAccessScreen(role, "announcements")`), so the two cannot drift. The role asked is the one the person is
 * VIEWING as (`viewRole`), so an organizer previewing as a player gets no tab, exactly as `/announcements`
 * refuses them today. (The page keeps its own `session.role` for the staff conversation: that is a different
 * question, and is not asked here.)
 */
export type MessageTabKey = "conversations" | "announcements";

export interface MessageTab {
  key: MessageTabKey;
  label: string;
  /** The tab's own query (`tab=announcements`), or "" for the default tab. */
  query: string;
}

const CONVERSATIONS: MessageTab = { key: "conversations", label: "Conversations", query: "" };
const ANNOUNCEMENTS: MessageTab = { key: "announcements", label: "Announcements", query: "tab=announcements" };

/** The tabs this person is shown: Conversations always, Announcements only where they may post a notice. */
export function messageTabsFor(viewRole: Role): MessageTab[] {
  return canAccessScreen(viewRole, "announcements") ? [CONVERSATIONS, ANNOUNCEMENTS] : [CONVERSATIONS];
}

/** The tab a request asks for (`?tab=`), as far as this person may have it: anything else is Conversations. */
export function messageTabAsked(viewRole: Role, asked: string | undefined): MessageTabKey {
  return asked === "announcements" && messageTabsFor(viewRole).some((t) => t.key === "announcements") ? "announcements" : "conversations";
}

/** The tab's address, before the preview's own query is kept on it. */
export function messageTabPath(tab: MessageTab): string {
  return tab.query === "" ? "/messages" : `/messages?${tab.query}`;
}

/**
 * WHERE THE NOTICES ARE DRAWN: on Messages' tab while Messages is shown, on the old screen otherwise. The argument is
 * REQUIRED, so a caller cannot forget to ask the one boolean the old screen obeys (23 Nov §2).
 */
export function announcementsPlace(messagesShown: boolean): "messages" | "announcements" {
  return messagesShown ? "messages" : "announcements";
}

/**
 * THE STAFF NOTE UNDER "Messages": who the organizer may reach. A team is named ONLY for a cup, because only a cup has
 * teams to send to (the composer's "team" audience). Whether the event is a cup is `navFlagsOf(...).hasCup`, the one
 * shape test; the caller passes its answer, REQUIRED, so a screen cannot forget to ask.
 */
export function staffReachNote(orgNoun: string | null | undefined, hasCup: boolean): string {
  const club = orgNoun ?? "club";
  return hasCup
    ? `Reach the whole ${club}, one flight, one round, one team, or one player.`
    : `Reach the whole ${club}, one flight, one round, or one player.`;
}
