import type { GuideVariant } from "./index";

/**
 * THE GUIDE AS IT WILL BE, FOR SCORE ENTRY (R12): shown only while the screen is (`REDESIGN_GUIDE`, `screen: "scoreEntry"`). It ADDS
 * a section (`replaces: []`) as Tee times & draw does, because the lines it supersedes sit in "On the day" and "Finish and export",
 * which hold much else; at R16, when the screens go on, they are folded into one place. It says so itself, so the old lines are
 * never read as the truth while this screen is shown.
 */
export const SCORE_ENTRY_GUIDE: GuideVariant = {
  screen: "scoreEntry",
  replaces: [],
  // The room's hint and the section its "How this works" link opens (UX-2); the words live here, never in a page.
  hint: "Enter each group's scores, then close the round when every card is in.",
  sectionId: "scoreentry",
  sections: [
    {
      id: "scoreentry",
      part: "Part 7",
      title: "Closing a round, on Score entry",
      blocks: [
        { kind: "where", text: "On the day → Score entry → Close Round n" },
        {
          kind: "p",
          text: "A round is closed on Score entry, in the card **Check cards & close** under its scores, and its scoring window is set there too. Wherever the guide says to close a round on Rounds & formats, read Score entry. **Close Round n** on Home opens it. Every round has the card, a round played in sides and a cup session as much as a medal.",
        },
        { kind: "h", text: "The card you type on" },
        {
          kind: "p",
          text: "Score entry opens on one card, and its title is whose card it is: press the name to choose another player. Under the name stand the figures the round is won on, and at the foot the same name again, how many holes are in and **Save scorecard**. What is typed and not saved yet is said there. How to enter the scores, where the round was played and **Clear scores** are under **More for this round**.",
        },
        {
          kind: "p",
          text: "An approved card opens to be read. **Reopen this card** asks first, because prizes already given on it are taken back; **Keep** leaves it approved. A match has the same card with its two sides as the title, and saves each hole as you tap it.",
        },
        { kind: "h", text: "What the round still waits for" },
        {
          kind: "p",
          text: "The card says how many cards are back (**22 of 24 cards returned. 2 to come.**) and lists each one that is not: a disputed card first, then a player with no card, then a card not signed or approved yet. Press a line to open that card. A player marked out for the week, or left out by the cut, is not listed. A round played in sides has one line for each side.",
        },
        {
          kind: "steps",
          items: [
            "A player with **No card yet** opens in place: **Enter Robin Vale's card** (with that player's name), or **Withdrew**.",
            "Leave the line as it is to close without the card. On a stroke board the player is then shown without a place, under the field, and the board says why: no card was returned for the round, and the committee has closed it (Rule 3.3b). A points board keeps the player and counts the points the missed round was worth.",
            "Press **Withdrew**, then confirm, for somebody who has left or will not play again (somebody away only this week is taken off the week's list on Tee times & draw). It is the withdrawal Players already has: the player is out of the rest of the event as well, and is listed **WD** over the cards they returned, or **DNS** if they never began. **Put back** on Players undoes it.",
          ],
        },
        { kind: "h", text: "Closing it" },
        {
          kind: "p",
          text: "When every card is back the button reads **Close Round 2**. While some are still to come it reads **Close Round 2 without them**, and it asks first: it names who has no card and what that costs them, a card not yet approved (or signed, where players sign), and in stroke play a card with a hole with no score, for once the round is closed that player has no place in it. **Close Round 2 anyway** closes it; **Cancel** leaves it open. If a card came in while you were reading, it says so and asks again. A disputed card stops the close until you settle it, and the button opens that card. Closing tells the public board to read Final; **What closing does** on the card says the rest.",
        },
        {
          kind: "p",
          text: "If nobody has played a hole in the round yet, it asks first as well (“Nobody has played a hole in Round 2 yet. Close it anyway?”): on a stroke board closing takes every player's place away, so if play was rained off, press **Cancel** and change the round's day under **Played on** on Rounds & formats. A match conceded before play counts as a result and is not asked.",
        },
        {
          kind: "p",
          text: "**Reopen Round 2** on the same card takes a late card; nothing is lost either way. A cup's session of singles or a knockout is not closed here while it is open. Once **Make results final** has closed it you can reopen it, after you reopen the tournament: players can then enter scores again, until **Make results final** closes it.",
        },
        {
          kind: "p",
          text: "With two rounds on one day, Home, Score entry and the board open on the first, and move to the second when every card is in, when you close the first, or when more than half the field has started the second, so a player who never turned up holds nobody. Score entry stays on the round you opened, so a pile of the first round's cards keeps going on the first round; open it again from the menu for the round being played. A late card for the first round can still be entered: choose that round here. A knockout, or a round scored by hand, has no cards to count, so with one of those second, close the first to move on. Each player's phone follows that player's own card, match or tee time, and the other round is one press away on My card.",
        },
        { kind: "h", text: "After the tournament is completed" },
        {
          kind: "p",
          text: "Once the tournament is completed its result is final (Rule 20.2e), so Score entry is read-only: **Clear scores** is gone, every card can be looked at but not typed over, the hole boxes and **Save scorecard** are shut, and no round can be reopened. The screen says why in one line. To correct a card, **Reopen** the tournament on Home, make the correction, and complete it again. A card refused on the server in the same words is put back to what was stored.",
        },
        {
          kind: "p",
          text: "The same holds for everything that changes a result, not only a stroke. On a completed tournament a knockout's winner or margin cannot be changed or taken back (tapping the champion again does nothing), a reported tie result cannot be approved or turned down, a match or card cannot be disputed, confirmed, approved or reopened, a round's handicap figure cannot be changed, and a player cannot be disqualified or reinstated. Each press says so, in those words, where you pressed it. **Reopen** the tournament on Home, make the change (a disqualification goes on the record as it does at any time), and complete it again. Paying prizes and settling up is still open after the close.",
        },
        { kind: "h", text: "A round of matches" },
        {
          kind: "p",
          text: "A round played as matches (a cup's four-balls, tapped or on cards) counts matches, not cards or places, and the card is headed **Check matches & close**. It reads **1 of 2 matches finished**, then **All 2 matches finished**, then **Round 2 is closed**, and lists each match still out; press one to open it. A match is finished when it is decided on the holes or conceded. One that isn't finished keeps the holes it has and the committee decides it, so leave the round open while matches are still on the course. Every round robin can be closed, Match Play and Nassau too, and asks first when a match in it is not finished. Where that match holds the league on the round, or every match is over and the next round's day is still to come, the card says what opens the next one. A four-ball medal (a Stroke Play Round) keeps the card words.",
        },
        { kind: "h", text: "Scoring window" },
        {
          kind: "p",
          text: "The line **Scoring window** on the card says whether scores are still taken; press **Change** to choose **Follow the date**, **Close Round n now** or **Keep it open**. The window follows the round's play-by date, in the club's own day, unless you say otherwise. It is the club's day that counts, not the day on the phone you are holding.",
        },
        { kind: "h", text: "Where it was played" },
        {
          kind: "p",
          text: "**Played at** is asked here only for an event with no fixed course, where each pairing arranges its own venue and whoever enters the card names it. For a fixed course the venue is set once on Rounds & formats; the round's **Tees** stay here, and a round with no card yet is still told so.",
        },
        {
          kind: "tip",
          text: "Rounds & formats no longer draws **Is this round over?** or the scoring window while Score entry is shown; each is drawn in one place.",
        },
      ],
    },
  ],
};
