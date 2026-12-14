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
          text: "**Starting an event** asks three questions, each already answered. **What are you running?** offers the kinds in your country's golf words. **When is it?** has the first day (the next Saturday is chosen for you) and, if it is played over more than one day, how many. **Where is it played?** is the course, already chosen: the club's home course, or **Default · to be confirmed** when the club has none yet.",
        },
        { kind: "where", text: "The first screen after sign-up, or Events → Start an event" },
        {
          kind: "steps",
          items: [
            "Press the kind of event. The name is filled in for you; change it if you like.",
            "Check the first day. Tick **More than one day** if it runs over a weekend, and say how many.",
            "Read **Set for you**. It lists what the draft will hold: the rounds and their days, the course and its tees, the day entries close, and that nothing is published and nobody is invited.",
            "Press [[Create tournament]]. The button says what it makes, in your country's word for the kind. You land on Entries, where you open entries.",
          ],
        },
        {
          kind: "p",
          text: "**More** beside the course opens the other answers to **Where is it played?**: **Two or more courses** (you then tick which of the club's courses; at least two), **The players arrange their own** (no course is set, and each player or group chooses theirs), and **Decide later** (no course yet; the event reads **Required before publishing** until one is added). Each is kept as you chose it, and Event shows it after a reload.",
        },
        {
          kind: "p",
          text: "**Set for you** also says **Who keeps the card**, the way a new round will be scored, and **Who sees the leaderboard**; you change them later, not here. **Tees** are your standard for that course, as kept on Courses, or the only men's or open tees on its card; where there are more to choose from it says they are not chosen yet. The event keeps its own copy, so changing the standard later changes no event. **Entries close** the day before the first day, or on the day itself once that has passed, counted in your club's own time; entries still open only when you open them. The club's name is asked on every door where it is still owed, and left out where the club already has one.",
        },
        {
          kind: "p",
          text: "To start from an earlier tournament, press **Copy** on its row on Events (shown for a tournament you organize). Give the copy a name and its first day (and last day if it runs more than one day), then press [[Create the copy]]. The entry window and rounds move with the new day, the field, scores and results are not copied, and you land on the dashboard. A name already in use is refused under the button, in words, and nothing is made.",
        },
        {
          kind: "p",
          text: "A club that has no course yet is not stopped: the course is added on Event, and it reads **Required before publishing** until it is. If the club's name is already taken by another, the screen asks whether you meant that one, and lets you ask to be added or carry on with a separate one. A refusal, such as a day that has already passed, is said under the button.",
        },
      ],
    },
  ],
};
