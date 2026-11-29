import type { GuideVariant } from "./index";

/**
 * THE GUIDE'S WORDS FOR MESSAGES (R13), drawn only while the screen is shown.
 *
 * It replaces nothing: today's guide says where to post a notice (Announcements) and stays true until the screen
 * goes on at R16, when the variant becomes the guide. A person looking at the new screen reads this beside it.
 */
export const MESSAGES_GUIDE: GuideVariant = {
  screen: "messages",
  replaces: [],
  sections: [
    {
      id: "messagestabs",
      part: "Tell players",
      title: "Messages and announcements",
      blocks: [
        {
          kind: "p",
          text: "**Messages** has two tabs for the people who run the tournament. **Conversations** is where you write to the whole club, a flight, a round, a team, or one player, and read what comes back. **Announcements** is where you post a notice that waits on every player's Today screen. A player sees Conversations only.",
        },
        { kind: "where", text: "Messages → Announcements" },
        {
          kind: "steps",
          items: [
            "Press the **Announcements** tab.",
            "Type a Title, and a Message if it needs one. Tick **Pin to the top of players' Today screen** if nobody should miss it.",
            "Press [[Post]]. It is listed under the form at once. If the Title is empty, the screen says so beside [[Post]] and posts nothing.",
            "To pin or unpin a notice later, press the pin beside it. To take it down, press the delete button beside it and then [[Delete it]].",
          ],
        },
        {
          kind: "p",
          text: "A notice is shown on each player's Today screen when they open it, and it is not sent to their phones. To reach somebody now, write to them in **Conversations**. The old Announcements screen still opens, and tells you the notices are on this tab.",
        },
      ],
    },
  ],
};
