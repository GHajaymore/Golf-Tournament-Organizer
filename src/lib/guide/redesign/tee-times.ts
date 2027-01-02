import type { GuideVariant } from "./index";

/**
 * THE GUIDE AS IT WILL BE, FOR TEE TIMES & DRAW (R9a): shown only while the screen is (`REDESIGN_GUIDE`,
 * `screen: "teeTimes"`). It ADDS a section (`replaces: []`) rather than replacing Part 5, which also holds
 * Flights and Teams: at R16, when the screens go on, this takes the Tee times & draw and Print kit paragraphs of
 * "draw" into one place. Written for every round R9a, R9b and R9c build: the stroke and Stableford round, a match, a round robin of
 * flights, a league week, a sided round, a knockout (in flights or not) and a cup session.
 */
export const TEE_TIMES_GUIDE: GuideVariant = {
  screen: "teeTimes",
  replaces: [],
  // The room's hint (UX-2): it names neither publishing a sheet nor publishing the tournament.
  hint: "Pick a round, make its groups, then set the start and tee times.",
  sectionId: "teetimes",
  sections: [
  {
    id: "teetimes",
    part: "Part 5",
    title: "Tee times & draw",
    blocks: [
      { kind: "where", text: "This event → Tee times & draw" },
      {
        kind: "p",
        text: "One screen per round, for a medal, a Stableford, a match, a round robin, a league week, a team round, a knockout or a cup session. The round is picked at the top (each one carries its state: **Not drawn yet**, **No tee times**, **In play**, **Played**), and one line under it says what its sheet holds and whether players can see it. **The foot of the card** is where you save and publish: it holds the one press that is next. If the tournament's one button is this round's tee sheet, that section says **Needs you**.",
      },
      {
        kind: "steps",
        items: [
          "**Find a player**, at the top of the card: type two letters of a name and the answer drops under the box, at most three rows, such as **Ana Whitlow · Round 2 · Group 5 · 9:20 · Tee 1**. Press a row to open that round at that group. A player who is entered but on no published sheet is said so, with a link to the sheet to open; a player who withdrew or was disqualified, and a name nobody has, link to Entries. Staff see it; it reads the sheets already on the screen.",
          "**Who is in this round**: the week's list for a league (mark a player **Out** for the week and the groups are made without them), the cut when it is waiting on a tie, and **Handicaps for this round** (the figure each player plays off, changed here for one round).",
          "**The draw**: for a round of matches, first the matches themselves: [[Generate matches]] pairs a round robin of sides (a four-ball, say) against each other and asks before it replaces matches already drawn; a round robin after the first has **Draw Round 2's matches** here, from the results. In an interclub league week, **Draw this week** is here too: it pairs the pairs each club nominated (first pair against first pair) and asks before it replaces a week already drawn. Then pairing requests, **How players are drawn** (who plays together, the group size, the start and the first tee: one line that opens) and the groups. In a round played one by one you can also choose [[By hand]] there: [[Make empty groups]] sets out the groups with their times, then tick the players for a group and press the foot. Over a sheet that is already drawn it first says how many groups it empties and how many players wait for a group again, and [[Keep the sheet]] leaves the sheet as it is. Each press is saved, and players see nothing until you publish. In the foot of the card [[Save sheet]] keeps the draw without showing it, and **Publish Round 1's tee times** then [[Publish the tee sheet]] shows it to the players. Once it is saved, [[Change]] on a group moves its players, lets two players change places, moves the group, or replaces somebody; the foot then says how many changes are not saved and holds [[Save changes]]. Until the tournament is published you need neither for Round 1: the press that publishes it saves the draw on this screen first and sends every saved sheet. Taking a published sheet back ([[Unpublish]]) tells everybody on it once that a new time will follow, and is refused once a group has started (its tee time has come at the club, or a card is in) or the round has scores. If the round is not being played that day after all, set its **Played on** day on Rounds & formats to the later day it will be played; players are told it has moved. With no card in, the sheet can then be taken back. Clearing the day does not do this for Round 1, which then counts as played on the tournament's first day.",
          "**Tee times and start**: a late entry or a reserve is put in a group with room ([[Put in group]]); with every group full, **New group** starts one after the last, and nobody else's time moves. The screen says when the published sheet no longer matches the field. The start (one tee, split or shotgun), the first tee and the interval are set under **How players are drawn**.",
          "**On the day**: pins and pace of play for the round.",
          "**Paper**: one [[Print…]] door opens the Print kit with this round's scorecards, signs and starting sheet ticked, and says how many printed sheets are out of date.",
        ],
      },
      {
        kind: "tip",
        text: "On a phone only the section marked **Needs you** and the draw are open; every other section is one line with its state, such as **Paper: From the saved sheet**. Press the line to open it.",
      },
      {
        kind: "p",
        text: "A knockout's set-up is in **The draw** of the knockout's own round: the **flights** of a knockout in flights (divide the field, move a player, rename or reseed a flight), the **Play-off for third place** (switch it on, and make the match once the semi-finals are played) and the **Play-by dates** (one day for each round, the final last). A cup session's own round holds its **lineup**: pick a pair or a player from each team and press Add match, then announce the session. The Bracket keeps the draw itself and the results, and says where the rest went; the Team cup keeps the score, the teams and the outside points, and says where the lineups went. In an interclub league, **Draw this week** is in the week's draw section. Nominating the club pairs stays on Teams & pairs, under Players, and the draw section links there. Teams & pairs says where **Generate matches** and **Draw this week** went.",
      },
    ],
  },
  ],
};
