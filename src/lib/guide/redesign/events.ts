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
          text: "**Starting an event** shows one card of four lines, each already answered and each saying where its answer came from: **What**, **When**, **Where** and **Tees**. **What** is one round of stroke play, the standard one-day event. **When** is the next Saturday, with the day entries close. **Where** is the club's home course, or **Decide later** when the club has none yet. **Tees** are the set your club plays that course from, as kept on Courses. Nothing is typed unless you want a change, and players see nothing until you publish.",
        },
        { kind: "where", text: "The first screen after sign-up, or Events → Start an event" },
        {
          kind: "steps",
          items: [
            "Read the four lines. Press **Change** on one to open that line only; **Save** puts the new answer in and **Cancel** puts the old one back. **Use the standard** takes a changed line back to the app's own answer.",
            "Press **Change** on **What** to choose one round, more than one round, a knockout or a league, and to change the name. Press **Change** on **When** to move the first day; tick **More than one day** if it runs over a weekend, and say how many.",
            "Read **Tees**. When your club has never said which tees it plays, the line asks, lit, with **Decide later** last. Choose a set, and tick **Use these for every event** if you want to say it once for this course. A course with no tees you can choose from says **Not chosen yet** and links to Courses.",
            "Press [[Create tournament]]. The button says what it makes, in your country's word for the kind. You land on Entries, where you open entries.",
          ],
        },
        {
          kind: "p",
          text: "**Change** on **Where** offers the other answers: **Two or more courses** (you then tick which of the club's courses; at least two), **The players arrange their own** (no course is set, and each player or group chooses theirs), and **Decide later** (no course yet; the event reads **Required before publishing** until one is added). Each is kept as you chose it, and Event shows it after a reload.",
        },
        {
          kind: "p",
          text: "**Tees** are your standard for that course, as kept on Courses, or the only men's or open tees on its card; the women's tees on the card are said beside them and never chosen for the men. Pressing Create with the tees still a question makes nothing and says **Choose the tees, or Decide later.** The event keeps its own copy, so changing the standard later changes no event. **Entries close** the day before the first day, or on the day itself once that has passed, counted in your club's own time; entries still open only when you open them. The club's name is asked on every door where it is still owed, and left out where the club already has one. Who keeps the card and who sees the leaderboard are set later, on Event details.",
        },
        {
          kind: "p",
          text: "To start from an earlier tournament, press **Copy** on its row on Events (shown for a tournament you organize). Give the copy a name and its first day (and last day if it runs more than one day), then press [[Create the copy]]. The entry window and rounds move with the new day, the field, scores and results are not copied, and you land on the dashboard. A name already in use is refused above the button, in words, and nothing is made.",
        },
        {
          kind: "p",
          text: "A club that has no course yet is not stopped: the course is added on Event, and it reads **Required before publishing** until it is. If the club's name is already taken by another, the screen asks whether you meant that one, and lets you ask to be added or carry on with a separate one. A refusal, such as a day that has already passed, is said above the button. A club whose plan runs one event at a time sees, instead of the card, **One event at a time**: the event that is running, what is not counted against the limit, where the plans are, and one button that opens the running event.",
        },
      ],
    },
  ],
};
