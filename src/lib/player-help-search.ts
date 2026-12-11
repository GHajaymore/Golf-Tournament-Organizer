import { searchHelp, type PlayerHelpTopic } from "./player-help";

/**
 * WHAT THE PLAYER'S HELP SEARCH ANSWERS (GPL slate item 5): the match itself is `searchHelp` in `player-help.ts`, over the
 * help's own words, with the player's other ways of saying a thing ("wrong score", "tee time", "offline"). This adds the part
 * the box needs and the list function does not: whether the player has asked yet, and whether nothing matched, so the screen
 * can say so and offer the full list instead of a blank. Best match first: a topic whose QUESTION holds every word leads.
 */
export interface HelpAnswer {
  /** Two letters or more have been typed. */
  asked: boolean;
  /** The topics that match, best first. Empty until asked. */
  hits: PlayerHelpTopic[];
  /** Asked, and nothing matched: say so and offer the whole list. */
  none: boolean;
}

export function answerHelp(topics: readonly PlayerHelpTopic[], query: string): HelpAnswer {
  const asked = query.trim().replace(/\s+/g, "").length >= 2;
  const hits = asked ? searchHelp(topics, query) : [];
  return { asked, hits, none: asked && hits.length === 0 };
}
