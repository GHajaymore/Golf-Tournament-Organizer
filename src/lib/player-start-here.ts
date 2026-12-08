/**
 * THE PLAYER'S "START HERE" (help-audit fix 6).
 *
 * The only help for a player who has never used the app was a flat list of topics with the guest story
 * last. This is the first five minutes in six lines, and the topics gathered into four groups. It is DATA, so
 * `player-start-here.test.ts` can hold it to `player-help.ts`: every line links to a topic that exists, and
 * every topic sits in exactly one group. It never edits `player-help.ts`; the topic ids are read from there.
 *
 * Two routes, and each line says both: a guest with a player link or a round code (no account, no password),
 * and a signed-in member. Every fact below is one `player-help.ts` already states for that topic.
 * `{organizer}` is the club's own word, filled by `inClubWords`.
 */

export interface StartHereLine {
  id: string;
  /** The player's question. */
  question: string;
  /** What a signed-in member does. */
  member: string;
  /** What a guest with a player link or round code does. */
  guest: string;
  /** The `player-help.ts` topic id this line opens. */
  topic: string;
}

export const START_HERE_INTRO =
  "Got a player link or a round code from your {organizer}? You are a guest: no account, no password. Signed in? You are a member.";

export const START_HERE_LINES: readonly StartHereLine[] = [
  {
    id: "where",
    question: "Where is my tee time?",
    member: "Open Today. Your tee time and group are at the top.",
    guest: "Open your player link. It opens your tee time first.",
    topic: "tee-time",
  },
  {
    id: "score",
    question: "How do I enter my score?",
    member: "Open My card. Tap a hole, then your strokes.",
    guest: "Open your link and tap Open my card. Or scan your sign, or type the round code.",
    topic: "card",
  },
  {
    id: "signal",
    question: "What if there is no signal?",
    member: "Keep playing. Scores stay on your phone and send by themselves.",
    guest: "The same. A tick on a hole means the club has it.",
    topic: "sent",
  },
  {
    id: "wrong",
    question: "What if I typed a wrong score?",
    member: "Before you sign, tap the hole and fix it.",
    guest: "The same. Signed already? Ask your {organizer} to reopen it.",
    topic: "wrong",
  },
  {
    id: "board",
    question: "How do I see the board?",
    member: "Open Board. Your own line is always shown.",
    guest: "Your link opens the board too.",
    topic: "board",
  },
  {
    id: "ask",
    question: "Who do I ask?",
    member: "Tap the chat icon, then Message the {organizer}.",
    guest: "Your link opens messages too. No email needed.",
    topic: "messages",
  },
];

export interface HelpGroup {
  id: "before" | "course" | "after" | "account";
  title: string;
  /** Topic ids from `player-help.ts`, in the order shown. */
  topics: readonly string[];
}

/** Display grouping only: `player-help.ts` keeps its own order. */
export const HELP_GROUPS: readonly HelpGroup[] = [
  {
    id: "before",
    title: "Before play",
    topics: ["enter", "withdraw", "joined-late", "switch", "weeks", "tee-time", "tees", "rules", "knockout", "casual"],
  },
  {
    id: "course",
    title: "On the course",
    topics: ["card", "sent", "match", "who-keeps", "end-check", "suspended", "strokes", "working", "uncarded", "board"],
  },
  {
    id: "after",
    title: "After",
    topics: ["sign", "wrong", "money", "season"],
  },
  {
    id: "account",
    title: "Account",
    topics: ["player-link", "email-code", "messages", "other-devices"],
  },
];
