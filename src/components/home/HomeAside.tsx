import type { ReactNode } from "react";

/** The aside's own words (the Home design of 27 Dec 2026, section 4). The club's list keeps the title it draws itself. */
export const HOME_ASIDE_WORDS = {
  /** Over the share card, whose own words follow. */
  share: "Share with players",
  /** The club's OTHER events. On Home "What's next" now names the job, so the list of the others takes a plain name. */
  others: "Your other events",
} as const;

/**
 * HOME'S ASIDE (K7 piece H6, block H): Share with players, Your other events, Setting up your club: the quiet rest, after the card.
 *
 * IT DRAWS NO CARD OF ITS OWN AND DECIDES NOTHING. The three parts are today's (`ShareCard`, `WhatsNext`, `OrgSetupChecklist`),
 * made by the page with the facts it already reads and handed in; a part the page has nothing for is null and takes no room.
 * With no part at all the aside is not drawn, so the card is never beside an empty column.
 *
 * WHERE IT IS, BY THE ROOM'S WIDTH AND NEVER THE DEVICE (`home-sheet.ts`): under the card, and beside it once Home's own room
 * is 960 wide (248, then 320 from 1140). The list of other events is a folded row on a phone, opened by a press, and stands
 * open once the room is 600 wide. The share card folds itself on a phone already, so it is not folded twice.
 *
 * A server component with no script and no sheet: `HomeCard` sends Home's rules, and only when the card is drawn.
 */
export function HomeAside({ share = null, others = null, club = null }: { share?: ReactNode; others?: ReactNode; club?: ReactNode }) {
  if (!share && !others && !club) return null;
  return (
    <aside className="h-aside" data-home-aside="" aria-label="More for this event and your club">
      {share && (
        <section className="h-part" data-home-part="share" aria-labelledby="home-aside-share">
          <h2 className="h-part-name" id="home-aside-share">
            {HOME_ASIDE_WORDS.share}
          </h2>
          {share}
        </section>
      )}
      {others && (
        <details className="h-part h-fold" data-home-part="others">
          <summary className="h-part-name">{HOME_ASIDE_WORDS.others}</summary>
          {others}
        </details>
      )}
      {club && (
        <div className="h-part" data-home-part="club">
          {club}
        </div>
      )}
    </aside>
  );
}
