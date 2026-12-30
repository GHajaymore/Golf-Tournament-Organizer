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
          text: "Closing a round and its scoring window are on Score entry now, under the round you are scoring, and no longer on Rounds & formats. Wherever the guide says to close a round on Rounds & formats, read Score entry. The **Close Round n** button on What's next, the one on Home's status card, and Home's **Every card is in** card (which no longer closes the round in place) open Score entry at that round. Every round has it, a side's round and a cup session as much as a medal. On a phone the section is one line (**Close Round 2 · 3 cards to come**); it is open, and marked **Needs you**, while a card is still to come.",
        },
        { kind: "h", text: "Cards still to come" },
        {
          kind: "p",
          text: "For a stroke or Stableford round the section lists every player the round is still owed a card from: in the round's field (after a cut, the players it left in), not marked out for the week, and with no hole on any card. Each name says **No card returned: Round 2**, which is what closing the round will record, and has one other answer, **Withdrew**.",
        },
        {
          kind: "steps",
          items: [
            "Leave the name as it is to close with **No card returned**. On a stroke board the player is then shown without a place, under the field, and the board says why: no card was returned for the round, and the committee has closed it (Rule 3.3b). A points board keeps the player and counts the points the missed round was worth.",
            "Press **Withdrew** beside a name, then confirm, for somebody who has left or will not play again (somebody away only this week is marked out for the week on Players, and is not listed here). It is the withdrawal Players already has: the player is out of the rest of the event as well, and is listed **WD** over the cards they returned, or **DNS** if they never began. **Put back** on Players undoes it.",
          ],
        },
        { kind: "h", text: "Is this round over?" },
        {
          kind: "p",
          text: "Tick **This round is finished** to tell the board the round is over; the ⓘ beside it says what that does. If a card is not yet approved (or signed, where players sign), it asks first and names whose: **Close anyway** or **Keep it open**. In stroke play it also names a card with a hole with no score, approved or not: once the round is closed, that player has no place in it. If nobody has played a hole in the round yet, it asks first as well (“Nobody has played a hole in Round 2 yet. Close it anyway?”): on a stroke board closing takes every player's place away, so if play was rained off, press **Keep it open** and change the round's day under **Played on** on Rounds & formats. A match conceded before play counts as a result and is not asked. A disputed card stops the close until you settle it. Untick it to take a late card; nothing is lost either way. A cup's session of singles or a knockout has no tick while it is open. Once **Make results final** has closed it the tick is there to open it with, after you reopen the tournament: players can then enter scores again, until **Make results final** closes it. With two rounds on one day, Home, Score entry and the board open on the first, and move to the second when every card is in, when you tick this, or when more than half the field has started the second round, so a player who never turned up holds nobody. Score entry stays on the round you opened, so a pile of the first round's cards keeps going on the first round; open it again from the menu for the round being played. A late card for the first round can still be entered: choose that round here. A knockout, or a round scored by hand, has no cards to count, so with one of those second, tick this to move on. Each player's phone follows that player's own card, match or tee time, and the other round is one press away on My card.",
        },
        { kind: "h", text: "After the tournament is completed" },
        {
          kind: "p",
          text: "Once the tournament is completed its result is final (Rule 20.2e), so Score entry is read-only: **Import scores** and **Clear scores** are gone, every card can be looked at but not typed over, the hole boxes and **Save scorecard** are shut, and **This round is finished** cannot be unticked. The screen says why in one line. To correct a card, **Reopen** the tournament on Home, make the correction, and complete it again. A card refused on the server in the same words is put back to what was stored.",
        },
        {
          kind: "p",
          text: "The same holds for everything that changes a result, not only a stroke. On a completed tournament a knockout's winner or margin cannot be changed or taken back (tapping the champion again does nothing), a reported tie result cannot be approved or turned down, a match or card cannot be disputed, confirmed, approved or reopened, a round's handicap figure cannot be changed, and a player cannot be disqualified or reinstated. Each press says so, in those words, where you pressed it. **Reopen** the tournament on Home, make the change (a disqualification goes on the record as it does at any time), and complete it again. Paying prizes and settling up is still open after the close.",
        },
        { kind: "h", text: "A round of matches" },
        {
          kind: "p",
          text: "A round played as matches (a cup's four-balls, tapped or on cards) counts matches, not cards or places. The section's line reads **1 of 2 matches finished**, then **All 2 matches finished**, then **Round 2 is closed**, and a match is finished when it is decided on the holes or conceded. The line beside the tick says **Tell the board this round's matches are over**, and the ⓘ adds that a match that isn't finished keeps the holes it has and the committee decides it, so leave the tick alone while matches are still on the course. Every round robin has the tick, Match Play and Nassau too, and asks first when a match in it is not finished. Where that match holds the league on the round, or every match is over and the next round's day is still to come, the sentence over the tick says what opens the next one. A four-ball medal (a Stroke Play Round) keeps the card words.",
        },
        { kind: "h", text: "Scoring window" },
        {
          kind: "p",
          text: "**Follow the date**, **Close Round n now** or **Keep it open**: the window follows the round's play-by date, in the club's own day, unless you say otherwise. It is the club's day that counts, not the day on the phone you are holding.",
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
