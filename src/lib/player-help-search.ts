import { searchGuide, type GuideEntry } from "./guide-search";
import { helpLineText, type PlayerHelpTopic } from "./player-help";

/**
 * SEARCH OVER THE PLAYER'S HELP (help audit fix 7, second half).
 *
 * `/me/help` is a list of questions and nobody on a first tee scrolls them all. This makes the page's own
 * text findable, with the ONE matcher the organizer's guide uses (`searchGuide`, guide-search.ts): no second
 * copy of the matching rule lives here, so a synonym added there is a synonym here. The index is built from
 * the topics in the CLUB'S words (`helpInClubWords`), so a British member types "organiser" and finds it.
 * It is plain functions over text already on the page: it runs on the phone, with no request per key.
 */

export interface HelpHit {
  /** The topic's id — the anchor on the page, and the key of its "Open" name. */
  id: string;
  question: string;
  /** The line that matched (the topic's first line when only the question did). */
  line: string;
  href: string;
}

/** One entry per line of every topic, under the topic's question as its heading. */
export function playerHelpIndex(topics: readonly PlayerHelpTopic[]): GuideEntry[] {
  return topics.flatMap((t) =>
    t.steps.map((line) => ({ anchor: t.id, section: "Help", heading: t.question, text: helpLineText(line) })),
  );
}

/** A hit is one answer: the question, the matching line, where it opens. */
export function searchPlayerHelp(topics: readonly PlayerHelpTopic[], query: string, limit = 6): HelpHit[] {
  const byId = new Map(topics.map((t) => [t.id, t]));
  const hits: HelpHit[] = [];
  for (const e of searchGuide(playerHelpIndex(topics), query, limit)) {
    const t = byId.get(e.anchor);
    if (t) hits.push({ id: t.id, question: t.question, line: e.text, href: t.href });
  }
  return hits;
}

/** What the live region says: the count, or the one sentence that teaches. */
export function helpSearchSaid(count: number, query: string): string {
  if (count === 0) {
    const shown = query.trim().slice(0, 24);
    return `Nothing matches \u201c${shown}\u201d. Try one word, such as \u201ccard\u201d.`;
  }
  return count === 1 ? "1 answer." : `${count} answers.`;
}
