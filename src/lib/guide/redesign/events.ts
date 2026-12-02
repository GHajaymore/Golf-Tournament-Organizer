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
        { kind: "where", text: "The first screen after sign-up, or Tournaments → Start an event" },
        {
          kind: "steps",
          items: [
            "Press the kind of event. The name is filled in for you; change it if you like.",
            "Check the first day. Tick **More than one day** if it runs over a weekend, and say how many.",
            "Read **Set for you**. It lists what the draft will hold: the rounds and their days, the course, and that nothing is published and nobody is invited.",
            "Press [[Create tournament]]. The button says what it makes, in your country's word for the kind. You land on Entries, where you open entries.",
          ],
        },
        {
          kind: "p",
          text: "A club that has no course yet is not stopped: the course is added on Event, and it reads **Required before launch** until it is. If the club's name is already taken by another, the screen asks whether you meant that one, and lets you ask to be added or carry on with a separate one. A refusal, such as a day that has already passed, is said under the button.",
        },
      ],
    },
  ],
};
