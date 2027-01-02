import type { GuideVariant } from "./index";

/**
 * THE GUIDE'S WORDS FOR MEMBERS WITH HISTORY (R7), drawn only while the screen is shown.
 *
 * It replaces nothing: today's guide says where the member list is, and the history has its own address until
 * the screen goes on. A person looking at the new screen reads this beside it.
 */
export const MEMBERS_GUIDE: GuideVariant = {
  screen: "members",
  replaces: [],
  sections: [
    {
      id: "clubmembers",
      part: "The club",
      title: "Members and their history",
      blocks: [
        {
          kind: "p",
          text: "**Members** is the club's list of the people it keeps, read by every tournament of the club. Press a member's name and their history opens under it: every tournament they entered, and the handicap each was played off, as it stood then and not as it is today.",
        },
        { kind: "where", text: "Club → Members → a member's name" },
        {
          kind: "steps",
          items: [
            "Press a member's name in the list. Their history opens under the name; press the name again to close it.",
            "Read their tournaments, dates, whether they played and the handicap each was played off.",
            "A member who has met others in a match also has a **Match record**: press an opponent's name to read their history in turn.",
          ],
        },
        {
          kind: "p",
          text: "The one filled button at the foot of the card is always the next thing: **Add member**, or **Save changes** while a member is open, or **Add 3 to Spring Medal** when three names are ticked and a tournament is open. Names you ticked stay ticked when a search hides them, and the foot says how many.",
        },
        {
          kind: "steps",
          items: [
            "Press the pencil beside a name to correct a member. The form opens under that name, and a change you have not saved keeps it open until you save it or press **Cancel**.",
            "Press the bin to remove a member. It asks first, because their handicap, numbers and notes go too. Somebody who has played, or is in a casual round, cannot be removed: set them inactive instead.",
          ],
        },
        {
          kind: "p",
          text: "Only the club's {organizers} and their assistants can open this screen; a player cannot. Casual rounds are not counted in a member's history, because they are not club competitions and do not build a handicap.",
        },
        {
          kind: "p",
          text: "A member's suggested club handicap leaves out any round played on a card missing a par or stroke index for one of its holes, and says how many rounds that was.",
        },
      ],
    },
  ],
};
