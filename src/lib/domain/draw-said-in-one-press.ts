import { DRAW_HAS_CHANGED, DRAW_MADE_WORDS, DRAW_NOT_CHECKED_WORDS, drawAskedWords } from "./bracket";

const LEVEL = drawAskedWords("level", [], []);

/** What the players have to be told: that the draw has changed, whichever way it is said, or that it is made. */
const isNews = (said: string) => said === DRAW_MADE_WORDS || said.startsWith(DRAW_HAS_CHANGED);

/**
 * SEVERAL CARDS SAVED IN ONE PRESS, EACH WITH SOMETHING ABOUT THE DRAW (Golf Product Lead, 24 Dec 2026): what is said after "Saved.", on
 * the stroke cards, the sides' cards and a match alike. At most two sentences: the news of the press, and then how the draw stands.
 *
 * Every card in a closed round asks the whole draw again, so the last one answered is how it stands, and nothing from the cards between
 * is said but the news: that the draw has changed, or is made. In more than one wording, the last: it is the draw as it is now.
 *
 * A draw made by a card of this press and taken away by a later one, which left two level, was never heard of. So a card that leaves two
 * level takes back whatever was said from the first "The draw is made." on; what was said before it stands, for the players hold that draw.
 *
 * `answers` is each card's `said`, in the order the club answered: the words; "" where the draw was asked and has none; undefined where
 * it was not asked, which is also a card refused or lost on the way. That one says nothing, so it takes nothing back.
 */
export function drawSaidInOnePress(answers: readonly (string | undefined)[]): string {
  let news = "";
  let stands = "";
  /** The draw was made by a card of this press, and the news as it was before the first that made it. */
  let made = false;
  let before = "";
  /** On the last answer that did check, two are level for the last place, so there is no draw. */
  let level = false;
  for (const said of answers) {
    if (said === undefined) continue;
    // No words: the draw stands, or they are level as they were. Either way it was checked.
    if (said === "") {
      stands = level ? LEVEL : "";
      continue;
    }
    stands = said;
    if (said === DRAW_NOT_CHECKED_WORDS) continue;
    level = said === LEVEL;
    if (isNews(said)) {
      if (said === DRAW_MADE_WORDS && !made) {
        made = true;
        before = news;
      }
      news = said;
    } else if (level && made) {
      // Made and taken away again before any player heard of it.
      news = before;
    }
  }
  return [news, isNews(stands) ? "" : stands].filter(Boolean).join(" ");
}
