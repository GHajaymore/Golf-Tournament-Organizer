import type { GuideVariant } from "./index";

/**
 * THE GUIDE'S WORDS FOR CLUB SETTINGS' STAFF & ACCESS (R7), drawn only while the screen is shown.
 *
 * It replaces nothing: today's guide says where each helper is added (Staff & helpers) and stays true until the
 * screen goes on. A person looking at the new screen reads this beside it.
 */
export const CLUB_SETTINGS_GUIDE: GuideVariant = {
  screen: "clubSettings",
  replaces: [],
  sections: [
    {
      id: "clubsettingslines",
      part: "The club",
      title: "Club settings, line by line",
      blocks: [
        {
          kind: "p",
          text: "**Club settings** is seven lines: Name & branding, Colour, House defaults, Handicaps, Money, Plan, and Staff & access. Each says what is set now. Press a line to open it; a line marked **Needs you** is open already. Opening one line does not shut another, and each part keeps its own Save.",
        },
        { kind: "where", text: "Club → Club settings" },
      ],
    },
    {
      id: "clubaccess",
      part: "The club",
      title: "Staff & access",
      blocks: [
        {
          kind: "p",
          text: "**Staff & access** in Club settings holds two lists, and each is kept by a different person. **On this event** is the helpers of the tournament you have open: anybody its {organizer} adds here can open the console for it. **Club staff** is the club's own list: somebody on it is an {organizer} on every tournament the club runs.",
        },
        { kind: "where", text: "Club settings → Staff & access → On this event" },
        {
          kind: "steps",
          items: [
            "Open **On this event** and type the helper's name and email.",
            "Choose what they may do: Assistant opens the console, Player only plays.",
            "Press [[Add account]]. They are listed at once, and they sign in with that email.",
            "To change a helper's role, pick the new one and confirm. To end their access, press their Remove access and confirm.",
          ],
        },
        {
          kind: "p",
          text: "You can manage a tournament's helpers if you are its {organizer}, even if you are not on the club's own staff. Changing the club's staff, or any other club setting, needs a Commissioner or Admin of the club, and a list you may only read has its buttons greyed, and says why under the button. The only {organizer} of a tournament cannot be moved down or removed until somebody else is promoted, and the screen says that beside the button you pressed.",
        },
      ],
    },
  ],
};
