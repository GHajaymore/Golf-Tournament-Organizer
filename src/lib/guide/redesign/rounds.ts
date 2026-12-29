import { LAUNCH_WORDS } from "@/lib/domain/launch-words";
import type { GuideVariant } from "@/lib/guide/redesign";

/**
 * THE GUIDE'S WORDS FOR ROUNDS & FORMATS AS REDESIGNED (R4), drawn only while the screen is shown (`guideFor`). It takes the
 * place of today's "Rounds and formats" section; everybody else reads today's guide, unchanged.
 */
export const ROUNDS_GUIDE: GuideVariant = {
  screen: "rounds",
  replaces: ["rounds"],
  // The room's hint and the section its "How this works" link opens (UX-2); the words live here, never in a page.
  hint: "Say what each round is: its day, its format and how many holes.",
  sectionId: "rounds",
  sections: [
    {
      id: "rounds",
      part: "Part 3",
      title: "Rounds and formats",
      blocks: [
        { kind: "where", text: "Set up → Rounds & formats" },
        { kind: "p", text: "Each round is one column with the same rows in the same order: **Day**, **Course** (only when the event has more than one course, or the round is nine holes, where the tee is chosen), **Format**, **Holes** and **Handicap**. A round that is still being set up shows how many of its settings are in place (“2 of 3 set”); a round that has begun shows its state instead." },
        { kind: "p", text: `A round that needs a course and has none takes no scores: Score entry says so and leads here. On a published event Home says it before the day too. If a round was scored before anybody chose its course, its handicap strokes may be wrong, and a card above the rounds says so: pick the course with its tees, press **See what changes**, read whose strokes and which match results change, and which tees today's flights give where a flight decides them, then press **Yes, use** that course, or **Not now** to leave everything as it was. The scores entered stay as they are. To change the course later you would have to clear the round's scores. A round with no course cannot be given tees, so its players would play off the Handicap Index as it is. Where that is so, **${LAUNCH_WORDS.act}** waits until you choose the round's course under **Course**. A round added once the tournament is published is added whatever its course. Where that course's card cannot score it, the screen says so as the round is added, and **Rounds & formats** goes on saying it until the card is there or the round is given another course.` },
        { kind: "p", text: "A course whose card nobody has checked is said on this screen, with the way to check it. It stops nothing: check the pars and the stroke index against the card in the clubhouse before anybody plays." },
        { kind: "p", text: "**Close Round 1**, wherever you press it, opens the line that closes that round, on that round, even when a later one is already being played. An assistant reads the event's next job here too; where the job is on a screen only the organizer opens, there is no button for it." },
        { kind: "h", text: "The event's scoring, once" },
        { kind: "p", text: "The **Scoring** card above the rounds says whether players may enter their own scores and who keeps the card in each round. The answer to **Can players enter scores?** is the event's: when players may not, the committee keeps every card, whatever a round says. **Change** beside **Can players enter scores?** opens Players & scoring on Event. **Change** beside **Who keeps the card** sets the event's answer (one scorer per group, each player their own, or the organizer from paper cards): every round that still follows the event and has no scores moves with it, and every round you add after that starts with it. A round that keeps the card differently reads **This round only** under the answer. A round that has scores, or where players have already entered their own, stays as it was, and the card says which and why." },
        { kind: "h", text: "A team cup's settings" },
        { kind: "p", text: "In a team cup the **Points to win** and who **holds the cup** on a tie are set here, in the card above the rounds, because they decide how the rounds are scored. Press **Save** to keep them. The lineups, the teams and the captains are still on the Team cup screen." },
        { kind: "tip", text: "Where a short explanation sits behind the ⓘ beside a setting (what a cut ranks on, how a match is decided when it finishes all square, who plays a single match), tap the ⓘ to read it." },
        { kind: "h", text: "Add a round" },
        {
          kind: "steps",
          items: [
            "Open [[Add a round]] and pick what the field plays, or a structure: a single match or a bracket.",
            "Choose how many, the format and the holes, and the first day if you know it. A round added with no day takes the day the event proposes for its place in the order: the event's first day for the first round, then a round a day, and the last day once the days run out (a league, a week apart). Change it on the round if it is not the right one.",
            "Press **Add**. The round arrives as a column below; every setting on it can be changed.",
          ],
        },
        { kind: "h", text: "Day, format, holes and handicap" },
        { kind: "p", text: "A round's day is proposed from the event's first day, one round a day, and marked **Default** until you pick another; **Use the default** puts it back. Handicap says gross, net or both, and shows the allowance with where it comes from: **the Rules' recommendation**, **the Rules**, or **usual** where it is a club custom the Rules do not state." },
        { kind: "p", text: "Where rounds have no day yet, the **Days** line says how many and gives them all one at once: the first day and how often. A round that has a day keeps it. The answer is said once, over the rounds." },
        { kind: "h", text: "Between rounds" },
        { kind: "p", text: "A cut, a carry-forward or a qualification belongs to the gap, so it is drawn once under the round it follows, with one line saying what flows into the next round (**Into Round 2: top 8 and ties**). The line for a cut also says how many of those entered that is (**4 of the 8 entered**)." },
        { kind: "h", text: "More" },
        { kind: "p", text: "**More** on each round holds the rest: the allowance and team shares, how scores are recorded, who keeps the card in this round, how players keep their matches, ties and points, the play-by date and the weekly sign-up." },
        { kind: "h", text: "When a round is locked" },
        { kind: "p", text: "A round that has scores shows its settings as text with one line saying what cannot change and the way out. Its length is one of them: at another length its cards would mean something else, so clear its scores on Score entry first; the line has the link. Once the event is live the card says so once, under its title: **Locked because the tournament is live.** A completed event shows every round as text under one banner and draws no control. The banner says why and what to do, once, at the top." },
        { kind: "tip", text: "The draw, a round's handicaps and closing a round stay on this screen until Tee times & draw and Score entry are switched on, and then move there with a link where they were. A draw moves only for a round that Tee times & draw builds; a match round's next draw and a knockout's third place stay here." },
      ],
    },
  ],
};
