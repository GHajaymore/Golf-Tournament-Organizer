import type { GuideVariant } from "./index";

/**
 * THE GUIDE'S WORDS FOR STARTING AN EVENT (R5), drawn only while the screen is shown.
 *
 * It replaces nothing: today's guide says how to create a tournament with a name, a starting point and a shape, and stays
 * true until the screen goes on at R16. A person looking at the new Create reads this beside it.
 */
export const EVENTS_GUIDE: GuideVariant = {
  screen: "events",
  replaces: [],
  sections: [
    {
      id: "startevent",
      part: "Start an event",
      title: "Start an event",
      blocks: [
        {
          kind: "p",
          text: "**Starting an event** shows one card of four lines, each already answered and each saying where its answer came from: **What**, **When**, **Where** and **Tees**. **What** is one round of stroke play, the standard one-day event, and says how it is played and scored before you press: **Stroke play, 18 holes**, **Net**. **When** is the next Saturday, with the day entries close; any other day says which day of the week it is. **Where** is the club's home course, or **Decide later** when the club has none yet. **Tees** say who plays what, such as White for men and Red for women, from the set your club plays that course from, as kept on Courses. The event's name is the title of the card, in a box that is always open: type over it, and the Create button takes what the box holds. Nothing is typed unless you want a change, and players see nothing until you publish.",
        },
        { kind: "where", text: "The first screen after sign-up, or Events → Start an event" },
        { kind: "p", text: "That first screen lists **Your events**, with how many: press a row to open that event, and its right side says your role there. With no event yet, the card stands open in the list's place. Once you have one, **New event** opens the card under itself. **Setting up your club** (it uses your own word: league, society) says how many steps are done and opens the list of them. **Events you play in** leads to the player's side, and the arrow at the top right holds **Your account** and **Sign out**." },
        {
          kind: "p",
          text: "**Home** has it too. With nothing on at the club, the whole card is on Home, under What's next, and [[Create tournament]] is right there. While a tournament is on, [[Create tournament]] on Home is a link to Events.",
        },
        {
          kind: "steps",
          items: [
            "Read the four lines. Press **Change** on one to open that line only; its **Save** (**Save choice**, **Save date**, **Save course**, **Save tees**) puts the new answer in and **Cancel** puts the old one back. The event is made only by the Create button. **Use the standard** takes a changed line back to the standard it names.",
            "Press **Change** on **What** to choose one round, more than one round, a knockout or a league. To name the event, type over the name in the title. Press **Change** on **When** to move the first day; tick **More than one day** if it runs over a weekend, and say how many.",
            "Read **Tees**. When your club has never said which tees it plays, the line asks, lit, with **Decide later** last. Choose a set, and tick **Use these for every new event** if you want to say it once for this course. A course with no tees you can choose from says **Not chosen yet** and links to Courses, and so does the line when the club has no course yet.",
            "Press [[Create tournament]]. The button says what it makes, in your country's word for the kind. You land on Entries, where you open entries.",
          ],
        },
        {
          kind: "p",
          text: "Under the four lines are two more ways on. **Start from a template** opens the list of ready-made events: a team cup, four-ball, foursomes, a scramble, skins and the rest, and **Set it up yourself**, which has no rounds. Choose one and it takes the place of **What**, with a line saying what it sets up; the day, the course and the tees stay as the card says them, and the name follows until you give one of your own. A team cup runs over two days, four-balls on the first, unless **Change** on **When** says another number; its two teams are named on Team cup. Saving another answer on **What**, or **Use the standard**, puts the template away. **Start a casual round** leaves this screen for a round between friends, which is no event of the club's.",
        },
        {
          kind: "p",
          text: "**Change** on **Where** offers the other answers: **Two or more courses** (you then tick which of the club's courses; at least two), **The players arrange their own** (no course is set, and each player or group chooses theirs), and **Decide later** (no course yet; the event reads **Required before publishing** until one is added). Each is kept as you chose it, and Event shows it after a reload. To play one other course of your club, choose **Decide later** here and pick the course on Event details.",
        },
        {
          kind: "p",
          text: "**Tees** are your standard for that course, as kept on Courses, or the only men's or open tees on its card; the women's tees on the card are said beside them and never chosen for the men. Pressing Create with the tees still a question makes nothing and says **Choose the tees, or Decide later.** A set that has since been taken off the course, or lost its rating, is refused on the Tees line, and everything else you chose is kept. The event keeps its own copy, so changing the standard later changes no event. **Entries close** the day before the first day, or on the day itself once that has passed, counted in your club's own time; entries still open only when you open them. The club's name is asked on every door where it is still owed, and left out where the club already has one. Who keeps the card and who sees the leaderboard are set later, on Event details.",
        },
        {
          kind: "p",
          text: "To start from an earlier tournament, press **Copy** on its row on Events (shown for a tournament you organize). Give the copy a name and its first day (and last day if it runs more than one day), then press [[Create the copy]]. The box says what it takes: the settings, rounds, courses and side games, never the players, scores, money or access codes. The entry window and rounds move with the new day, and you land on the dashboard. A name already in use is refused above the button, in words, and nothing is made.",
        },
        {
          kind: "p",
          text: "A club that has no course yet is not stopped: the course is added on Event, and it reads **Required before publishing** until it is. If the club's name is already taken by another, the screen asks whether you meant that one, and lets you ask to be added or carry on with a separate one. A refusal, such as a day that has already passed, is said above the button. A club whose plan runs one event at a time, with one running, sees, instead of the card, **One event at a time**: the event that is running, where the plans are, and one button, **Go to** that event. On the Par plan it offers no knockout or league in its place: every tournament's rounds fall within 7 days, and one nobody completes is removed 14 days after its first round. A league of more weeks than that is refused on **When**, where its weeks are chosen, with **See plans** under the words: a season needs a paid plan.",
        },
      ],
    },
  ],
};
