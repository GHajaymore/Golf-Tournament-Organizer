import type { GuideVariant } from "./index";

/**
 * THE GUIDE'S WORDS FOR HOME AS REDESIGNED (R10a), drawn only while the screen is shown (`guideFor`).
 *
 * It replaces nothing: today's guide stays true until the screen goes on. A person looking at the new Home reads this beside
 * it. It covers the Share card: what each choice of who sees the board means, and what a round code opens.
 *
 * WRITTEN, NOT YET REGISTERED. `guide-redesign.test.ts` (held by #1275 and #1280) still asserts that `home` has no variant,
 * so registering this one now would turn that line red. R10a's last commit, after both merge, sets `HOME_GUIDE` to this and
 * changes that assertion. Until then `HOME_GUIDE` is null and the guide is exactly today's.
 */
export const HOME_GUIDE_WRITTEN: GuideVariant = {
  screen: "home",
  replaces: [],
  sections: [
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

/** Null until R10a's last commit registers `HOME_GUIDE_WRITTEN` (see above). The registry reads this name. */
export const HOME_GUIDE: GuideVariant | null = null;
