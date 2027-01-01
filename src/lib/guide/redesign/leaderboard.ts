import type { GuideVariant } from "./index";

/**
 * THE GUIDE'S WORDS FOR THE LEADERBOARD AS THE PLACE TO READ EVERY BOARD (R11), drawn only while the screen is shown.
 *
 * It replaces nothing: today's guide stays true until the screens go on, because the bracket, the team cup and the week are
 * still their own screens until then. This says where each is read once the board holds them as views.
 */
export const LEADERBOARD_GUIDE: GuideVariant = {
  screen: "leaderboard",
  replaces: [],
  sections: [
    {
      id: "leaderboardviews",
      part: "Part 8",
      title: "The leaderboard and its views",
      blocks: [
        { kind: "where", text: "This event → Leaderboard" },
        {
          kind: "p",
          text: "**One place to read who is winning.** The leaderboard opens on the board that fits the event: the table for a medal or a stableford, the draw for a knockout that starts with the bracket, the score for a team cup. When the event has a second board, a row of tabs sits above it.",
        },
        {
          kind: "steps",
          items: [
            "A knockout that follows a qualifying round has **Board** and **Bracket**. **Bracket** shows who plays whom and who has gone through, for everyone to read. Nothing is entered on it.",
            "A league has **Board** and **This week**: one night's results, the standings and the pot, with the week picker to move between nights.",
            "A team cup's board is the cup itself, so it has no tab of its own. Its report link, and the **Print…** link for staff, are under the score.",
            "To enter a knockout result, use **Record a result** above the bracket. It opens Score entry on the knockout round, where you press who won; the bracket here then shows the winner in the next round.",
          ],
        },
        {
          kind: "p",
          text: "**On a phone the table fits the screen.** The flight and the holes played stand under each name; a wider screen gives them columns. A player who goes through to the next stage is marked **Advancing**. The button at the foot is the event’s next job, for the organizer and helpers only.",
        },
        {
          kind: "p",
          text: "Only an event with a second board shows tabs, and a tab never appears for a board the event does not have. On a blind event players see no leaderboard and no views until you publish.",
        },
      ],
    },
  ],
};
