import type { GuideVariant } from "./index";
import { LAUNCH_WORDS } from "@/lib/domain/launch-words";

/**
 * THE GUIDE'S WORDS FOR HOME AS REDESIGNED (R10a), drawn only while the screen is shown (`guideFor`).
 *
 * It replaces nothing: today's guide stays true until the screen goes on. A person looking at the new Home reads this beside
 * it. It covers the Share card (what each choice of who sees the board means, and what a round code opens) and Publish to players in the
 * shell (R10b): where it is pressed from, and the three lists its dialog reads.
 */
export const HOME_GUIDE: GuideVariant = {
  screen: "home",
  replaces: [],
  sections: [
    {
      id: "hometrack",
      part: "Set up",
      title: "Home: the bar, the Now box and the steps",
      blocks: [
        { kind: "where", text: "Every screen → the bar at the top · Home → Now" },
        {
          kind: "p",
          text: `One bar says where the event is and what is next. On every screen but Home it is a single line: the event's phase (**Setting up**, **${LAUNCH_WORDS.phase}**, **Upcoming**, **Live**, **Between rounds**, **Play over**, **Results final**, **Complete**), what is next, and one link to the room where it is done. In the room where the job is done it shows no link at all. On Home it opens into the **Now** box (what is next, and its one button) over the steps, in three groups: **Set up**, **Play** and **Finish**. That is the phone; on a computer the column on the left says all of it, on every screen (**On a computer: the top bar and the rail**, below).`,
        },
        {
          kind: "p",
          text: "At the top of a tournament's own dashboard the heading names the event and where it is, for example **Spring Medal · Upcoming**, using the same phase words as the bar.",
        },
        {
          kind: "p",
          text: "The count says both figures: **Set up · 5 of 5 done · 2 optional** means five required steps, all done, and two optional ones you may skip. An optional step you have finished reads **Done · optional**, so the steps you must do add up to the count. Each step is said in words as well as by its shape: **Done**, **Now**, **To do**, **Optional**, **Not used** (an optional step that was skipped, or whose window has shut) and **Locked** (fixed because play has begun). A step that is Not used or Locked is not a link, because there is nothing to change there.",
        },
        {
          kind: "p",
          text: "**Upcoming** lasts until the day of the first round. Until then the event is never called Live and **Suspend play** is not offered; both appear on the day. **Live** lasts for the day of play, by your club's clock. The next day the event reads **Between rounds**, or **Play over** after the last round, and a round nobody closed asks for **Close Round 1** (the round's own name: **Close Week 1** in a league, **Close Session 1** in a team cup). Entering a score makes that day a day of play again.",
        },
      ],
    },
    {
      id: "homerail",
      part: "Set up",
      title: "On a computer: the top bar and the rail",
      blocks: [
        { kind: "where", text: "Every screen of an event → the bar across the top · the column on the left" },
        {
          kind: "p",
          text: "**The top bar** is your club: its name, **Events**, **Members**, **Courses**, **Seasons & honours** and the club's settings, then **Guide & rules**. [[More]] at the right end holds the rest: **Member history**, the rules reference, **Your account**, **Viewing as** and **Sign out**.",
        },
        {
          kind: "p",
          text: "**The rail** is the event. It opens with the event's name, where it is (for example **Setting up** or **Live**) and **Switch event**. The lit box under it is what is next, with its one link. On Home, and in a room that says what is next at its own foot, the box is left out so you are not told twice. It is left out on your club's own screens too, such as Events and Members: they are not about this event. While publishing is stopped the box does not offer it; Home says what is missing.",
        },
        {
          kind: "p",
          text: "Under that is every screen of the event in the order you work through it: **Set up**, **Play** and **Finish**, then **More for this event** (Messages, the print kit, your helpers). The same list is your progress. Each step has its mark and its word beside it: a tick for **Done**, a ring for **Now**, an empty box for **To do**, a dashed ring for **Optional**, a line through for **Not used** and a padlock for **Locked**, with the reason under it where there is one. A square is a step the event needs; a circle is one you may skip. Press any row to open it, a locked one too: you can read it, and it says why it is fixed.",
        },
        {
          kind: "p",
          text: "A season of more than six rounds shows the round you are at and the ones either side, with the others one press away. Notices about the event, such as play being suspended, are always in one place: at the top of the page, under the bar.",
        },
      ],
    },
    {
      id: "homelaunch",
      part: "Set up",
      title: "Home: publishing from any set-up screen",
      blocks: [
        { kind: "where", text: `Any set-up screen → ${LAUNCH_WORDS.act}` },
        {
          kind: "p",
          text: `While you are setting an event up, **${LAUNCH_WORDS.act}** is the one press at the end of the one-line bar above every screen, or in the lit box of the rail on a computer (on Home it is the button in the Now box), not only on Home, so you can press it the moment the last thing is right. Only the organizer is offered it. Pressing it does not move you: you stay on the screen you pressed it on, a line says what went out (for example **Published to players. Tee times are out for Round 1.**), and the bar then reads **Upcoming** until the day of the first round, and **Live** from then on.`,
        },
        {
          kind: "steps",
          items: [
            `Press [[${LAUNCH_WORDS.act}]]. If something stops it, the reason is said beside it, with a link to the screen that puts it right.`,
            "Read the three lists in the box that opens.",
            `Press [[${LAUNCH_WORDS.act}]] again to confirm, or **Cancel** to go back and change something first.`,
          ],
        },
        { kind: "h", text: "What the three lists say" },
        {
          kind: "p",
          text: "**What becomes fixed** names the parts of the event that lock the moment you publish (details, rounds, the field, flights, sides, cup teams). After that, an organizer changes one part at a time with a committee correction. A round's format, holes, allowance, tees and day stay open until it has scores.",
        },
        {
          kind: "p",
          text: "**What players see the moment you publish** says who can see the leaderboard (publishing does not change that; you set it under Share on Home), names the rounds whose tee times go out (every tee sheet you have saved is published by the same press, except one where a player has no group), and says who is sent what: each player on those sheets is sent their time, or no message goes out when no sheet is saved. On Tee times & draw, with Round 1's groups on the screen and not saved, the box says the draw on your screen is saved first. Where somebody has no group, or you have changed a later round's draft sheet, publishing does not save the changes on your screen, and the box says so: to keep them, press **Not yet** and save them first.",
        },
        {
          kind: "p",
          text: "**Not done yet, and not stopping you** lists what is still open: no flights, a player a saved tee sheet leaves with no time (by name), a round with no tee sheet, a round whose day has already passed, a player with no handicap index in a net round. Each line links to the screen where it is done, and none of them stops you publishing. The list is left out when nothing is open.",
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
            "Under **Who can see the leaderboard**, choose **Organizers only**, **Organizers and players** or **Anyone with the link**. On **Organizers only** no screen shows a player the standings; their own scores are still theirs.",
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
