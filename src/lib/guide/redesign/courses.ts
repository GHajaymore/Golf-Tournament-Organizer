import type { GuideVariant } from "./index";

/**
 * THE GUIDE'S WORDS FOR THE CLUB'S COURSES SCREEN (R2), drawn only while the screen is shown.
 *
 * It replaces nothing: today's guide says where the library is (Event details → Courses) and stays
 * true until the screen goes on. A person looking at the new screen reads this beside it.
 */
export const COURSES_GUIDE: GuideVariant = {
  screen: "courses",
  replaces: [],
  sections: [
    {
      id: "clubcourses",
      part: "The club's courses",
      title: "Courses",
      blocks: [
        {
          kind: "p",
          text: "**Courses** is the club's own list of the courses it plays, with each one's card and tees. A course is entered once here and every tournament of the club can be played on it. You do not need a tournament to keep it: a club that has not made its first tournament yet can add its courses first.",
        },
        { kind: "where", text: "Club → Courses" },
        {
          kind: "steps",
          items: [
            "Press [[Add a course]]. Type the course's name, then paste its card (par, stroke index and yards for each hole) or type each hole in: the look-up opens first, and [[Type it in]] under it opens the card's boxes. A card with a stroke index used twice is refused, and the screen says so over the button at the foot of the card.",
            "Press [[Add course]]. The course is listed with its par, and under it the one thing it still needs: **No card yet**, **No stroke index yet**, **No tees yet**, or **Unverified** until somebody has held the saved card beside the club's printed one. Press [[Change]] on a course's line to open it.",
            "Check the card against the printed one and press [[Verify card]]. Who checked it is kept and shown in its place. If somebody else changed the card while it was on your screen, it is shown again first, and your next press is for the card you now see. [[Edit the card]] opens the card's boxes, with [[Save course]] at the foot; [[Mark as unverified]] and [[Remove]] are at the bottom of the open course. Remove asks once more before a course goes, and that answer takes a press after a second. One thing is open at a time: while a course is being added, press [[Cancel]] before opening a course's line.",
            "Open the course's tees to add each set with its Course Rating and Slope, and press [[Save tees]]. The par is added up from the card. A rating far from it is questioned under the boxes: look at the scorecard, then correct it or press [[They're right, save]]. A handicap is worked out from the tees, so a course with none cannot give a net score.",
          ],
        },
        {
          kind: "p",
          text: "A hole with no par on the card scores no points, and on a round played off handicap a hole with no stroke index scores none either; the hole says why. Fill every hole's par and stroke index from the printed card.",
        },
        {
          kind: "p",
          text: "Under **Tees your events start from**, say once for each course which tees your men play from. Nothing is chosen for you. The women's line shows the women's tees your card already gives. If that set is later deleted or loses its rating, the line asks you again.",
        },
        {
          kind: "p",
          text: "Picking which course a tournament is played on is done on that tournament, not here. A club's Commissioner or Admin can change or remove a course; anybody else the screen is shown to reads it and is told so at the top.",
        },
        {
          kind: "p",
          text: "When another screen sends you here to put a card right, **Back to** at the top takes you to the screen you came from.",
        },
      ],
    },
  ],
};
