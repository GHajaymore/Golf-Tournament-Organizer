import type { GuideVariant } from "./index";

/**
 * THE GUIDE'S WORDS FOR EVENT DETAILS AS REDESIGNED (RD-07), drawn only while the screen is shown (`guideFor`).
 *
 * It replaces nothing: today's guide describes Event details and stays true until the screen goes on. A person
 * looking at the new screen reads this beside it.
 */
export const EVENT_GUIDE: GuideVariant = {
  screen: "event",
  replaces: [],
  sections: [
    {
      id: "eventscreen",
      part: "Set up",
      title: "Event details: four lines, and the rest under Customize",
      blocks: [
        { kind: "where", text: "Set up → Event details" },
        {
          kind: "p",
          text: "Event details is one card of four lines: **Name**, **Date**, **Course** and **Tees**. Each says its answer and where it came from, and each has one **Change**. A standard event is answered already, so there is nothing to fill in: read the four lines, and go on. The button at the foot says what comes next.",
        },
        {
          kind: "steps",
          items: [
            "Press **Change** on a line to open that line only. Its **Save** (**Save name**, **Save date**, **Save course**, **Save tees**) keeps that line and nothing else; **Cancel** puts the old answer back. A line you have changed and not saved stays open until you press one of them. While a Save is on its way its boxes are shut for a moment. If a Save is refused, your answer stays in its box to be put right, and everything you did not change shows what the club holds now.",
            "**Date** is the first day, and the last one where the event has more than one. The line says when entries close, which is set on Entries and does not move with the day.",
            "**Course** is found by typing a few letters of its name. One that is not found can be entered by name.",
            "**Tees** says who plays what, such as White for men and Red for women. The women's set comes from the course card and is never asked. When you choose another set than your standard for that course, say whether it is **Just this event** or **Make this our standard for this course**.",
          ],
        },
        {
          kind: "p",
          text: "When nobody has chosen the tees, the **Tees** line is lit and open when you arrive, with nothing chosen for you. You cannot publish while a round scored off a handicap has tees to choose from and nobody has chosen: handicaps are worked from the tees played. The message that stops you from publishing has a link that opens this line. A course with one set to choose needs no answer. A course with no tees says so on the line, with a link to add them.",
        },
        { kind: "h", text: "Customize this event" },
        {
          kind: "p",
          text: "Everything else is under one closed line, **Customize this event**, which says how many of its answers you have changed from the standard. It holds the **Kind** (the word players see; it changes nothing about how the golf is scored), **Days** (one or more, and whether the dates are tentative), **Courses**, **Other tees** (who may play a set of their own), the overall **Result** once there is a round, **Scores** (who enters them, when, and who signs a result off), **Leaderboard** (who can see it) and **Money** (how dates and amounts are written). An answer you changed has **Use the standard** beside it, which puts it back at once.",
        },
        {
          kind: "p",
          text: "Under **Courses**, choose **Two or more courses** and tick the others, or **The players arrange their own** when each pairing chooses its venue. Each round is played on one course, chosen on Rounds & formats, and its tees there too when the event's own are at another course. Where one of your courses has no tees, its rounds use the Handicap Index as it is, and each other round takes the tees of its own course: **Tees** reads **Each round's own**, and a set chosen there goes on the rounds played at its course. A course something has been played on stays on the event: its scores are worked out from that card, so taking it off is refused and the message says what to change first. One round split across two courses on the same day, such as a shotgun on both, is not something the app does yet.",
        },
        { kind: "h", text: "After you publish" },
        {
          kind: "p",
          text: "Once the event is published, the name, the course, the kind and the overall result read **Fixed**, with the reason once under the lines and a **Make a committee correction** that opens them for a recorded change. The date still changes, and players' schedules follow it. A round that has started keeps its tees. If a line becomes fixed while you have it open, because somebody else published or a first score came in, the line closes, says so, and says that your change was not saved.",
        },
        {
          kind: "p",
          text: "Once the results are final, the name, the course and the tees stay as they were then, and the line under them says so, with the way to reopen the event. The date can still be put right.",
        },
        {
          kind: "tip",
          text: "When entries open and close, how many places there are, and whether you approve each one are on Entries, not here. The last line of the screen has the link.",
        },
      ],
    },
  ],
};
