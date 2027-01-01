import type { GuideVariant } from "./index";

/**
 * THE GUIDE'S WORDS FOR THE PLAYERS ROOM (R6), drawn only while the screen is shown.
 *
 * Players is Entries, Flights, Teams and Cup teams as four tabs. It replaces nothing: today's guide names the
 * four screens one by one and stays true until the screen goes on; a person looking at the tabs reads this beside it.
 */
export const PLAYERS_GUIDE: GuideVariant = {
  screen: "players",
  replaces: [],
  // The room's hint and the section its "How this works" link opens (UX-2); the words live here, never in a page.
  hint: "Add the players, approve entries, then sort them into flights and teams.",
  sectionId: "playersroom",
  sections: [
    {
      id: "playersroom",
      part: "Players",
      title: "Players: who plays, and in what groups",
      blocks: [
        {
          kind: "p",
          text: "**Players** keeps who is in the tournament and how they are divided, in four tabs along the top: **Entries**, **Flights**, **Teams** and **Cup teams**. Teams is listed only where a round is played in a team format, and Cup teams only where the tournament has a cup.",
        },
        { kind: "where", text: "Players → Entries, Flights, Teams, Cup teams" },
        {
          kind: "steps",
          items: [
            "On [[Entries]], add a player, approve an entry or move somebody off the waiting list. The whole club roster goes in with one press there too. How players get in (how they sign in, and the weekly sign-up) is kept on the same tab, and no longer on Event.",
            "On [[Flights]], divide the field into flights and name them, and move a player from one flight to another. **How flights are made** is one line: press **Change** to choose the rule and the size, and the button at the foot makes the flights. Each flight of a draw made by hand has its own **Change**, for its name and for moving its players; a player you move keeps their line until you press **Done**. **Confirm flights** is the button at the foot, and is taken once every flight is shut with **Done**. A late entrant in no flight is put in one beside their name on Entries (in a cup, on Cup teams).",
            "On [[Teams]], name each side and say who is on it, round by round. In an interclub league the clubs' pairs for the week are nominated here; the week's four-balls are drawn on Tee times & draw.",
            "On [[Cup teams]], make the cup's two teams and put each player on one. The cup's scoreboard and lineups stay on the cup's own screens.",
          ],
        },
        {
          kind: "p",
          text: "**Entries** is one list. Press a figure over it, **Confirmed**, **Waitlist**, **Pending approval** or **No handicap**, to see only those players, and press it again for everybody. The one filled button at the foot is the next thing to do.",
        },
        {
          kind: "steps",
          items: [
            "Press **Change** beside a name for everything about that player: handicap, email, tees, flight, a guest's player link, and taking them out. **Save player** at the foot saves it.",
            "Press **Add players** for the three ways in: **Club members**, **Somebody new** or **From a file**.",
            "Press **Remove several** under the list, tick the names, and press the button at the foot. It says who moves in from the waiting list before anybody goes. It is there until the tournament is published.",
          ],
        },
        {
          kind: "p",
          text: "Each tab can be shut by itself. Once the tournament has begun, the tab says why at the top, once, and shows the correction button where one is allowed. A refusal is said beside the button you pressed.",
        },
      ],
    },
  ],
};
