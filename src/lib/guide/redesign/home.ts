import type { GuideVariant } from "./index";

/**
 * THE GUIDE'S WORDS FOR HOME AS REDESIGNED (R10a), drawn only while the screen is shown (`guideFor`).
 *
 * It replaces nothing: today's guide stays true until the screen goes on. A person looking at the new Home reads this beside
 * it. It covers the Share card (what each choice of who sees the board means, and what a round code opens) and Launch in the
 * shell (R10b): where it is pressed from, and the three lists its dialog reads.
 */
export const HOME_GUIDE: GuideVariant = {
  screen: "home",
  replaces: [],
  sections: [
    {
      id: "homelaunch",
      part: "Set up",
      title: "Home: launching from any set-up screen",
      blocks: [
        { kind: "where", text: "Any set-up screen → Launch tournament" },
        {
          kind: "p",
          text: "While you are setting an event up, **Launch tournament** sits under the steps on every set-up screen, not only on Home, so you can press it the moment the last thing is right. Only the organizer is offered it. Pressing it does not move you: you stay on the screen you pressed it on, and the steps then read **Live**.",
        },
        {
          kind: "steps",
          items: [
            "Press [[Launch tournament]]. If something stops it, the reason is said under the button, with a link to the screen that puts it right.",
            "Read the three lists in the box that opens.",
            "Press [[Launch tournament]] again to confirm, or **Cancel** to go back and change something first.",
          ],
        },
        { kind: "h", text: "What the three lists say" },
        {
          kind: "p",
          text: "**What becomes fixed** names the parts of the event that lock the moment you launch (details, rounds, the field, flights, sides, cup teams). After that, an organizer changes one part at a time with a committee correction. A round's format, holes, allowance, tees and day stay open until it has scores.",
        },
        {
          kind: "p",
          text: "**What players see the moment you launch** says who can see the leaderboard (launching does not change that; you set it under Share on Home), says whether tee times are published yet (players see their times only once a tee sheet is published), and says that no message goes out.",
        },
        {
          kind: "p",
          text: "**Not done yet, and not stopping you** lists what is still open: no flights, a round with no tee sheet or one saved but not published, a round whose day has already passed, a player with no handicap index in a net round. Each line links to the screen where it is done, and none of them stops you launching. The list is left out when nothing is open.",
        },
      ],
    },
    {
      id: "homeshare",
      part: "Run the day",
      title: "Home: sharing the results",
      blocks: [
        { kind: "where", text: "Home → Share" },
        {
          kind: "p",
          text: "Home is where you see what is waiting on you and press the one button. **Share** sits under it and holds three things: **who can see the leaderboard**, the **links** to the board, and one **Round Code** for each round. On a phone it is a folded line; tap it to open.",
        },
        {
          kind: "steps",
          items: [
            "Under **Who can see the leaderboard**, choose **Organizers only**, **Organizers and players** or **Anyone with the link**.",
            "Press [[Save who can see the leaderboard]]. A refusal is said beside the button, and the screen keeps your choice.",
            "With **Anyone with the link**, the board link and the clubhouse link appear. **Copy** one and send it to families, or open the clubhouse link on the screen in the clubhouse.",
            "Where players sign in with a code, each round has its own under **Round Codes**. **Copy** it, **Share** it as a message, or print the signs.",
          ],
        },
        { kind: "h", text: "What each choice means" },
        {
          kind: "p",
          text: "**Organizers only** keeps the board blind: players cannot see standings until you change this. **Organizers and players** shows live standings to anyone signed in; nothing is public. **Anyone with the link** gives a read-only board that opens with no sign-in and shows player names and scores.",
        },
        { kind: "h", text: "What a round code opens" },
        {
          kind: "p",
          text: "A round code lets whoever holds it open that one round's scoring: they type it at **/play**, or scan the round's sign, and tap their group. Anyone with the code can report a score for that round, so send it to the players or their group chat and do not post it publicly.",
        },
        {
          kind: "p",
          text: "**Reissue** gives the round a new code. You are asked first: players holding the old code are refused from then on, and its printed signs stop working. Somebody already scoring keeps the card they are on.",
        },
        {
          kind: "tip",
          text: "Only the organizer can change who sees the board or reissue a code. An assistant sees the card and can copy the links and codes.",
        },
      ],
    },
  ],
};
