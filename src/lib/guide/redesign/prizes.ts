import type { GuideVariant } from "./index";

/**
 * THE GUIDE'S WORDS FOR PRIZES & SIDE GAMES, THE OFFER HALF (R8a), drawn only while the screen is shown.
 *
 * It replaces nothing: today's guide (Part 5 money setup, Part 8 prizes) stays true until the screens go on. Winners and
 * who has paid are settled on Winners & money (R8b), so this says what is OFFERED and says where the rest still is.
 */
export const PRIZES_GUIDE: GuideVariant = {
  screen: "prizes",
  replaces: [],
  // The room's hint and the section its "How this works" link opens (UX-2); the words live here, never in a page.
  hint: "Choose the prizes and side games on offer, before play starts.",
  sectionId: "prizesoffer",
  sections: [
    {
      id: "prizesoffer",
      part: "Part 5",
      title: "Prizes & side games",
      blocks: [
        { kind: "where", text: "This event → Prizes & side games" },
        {
          kind: "p",
          text: "**TourneyHQ works out and records who is owed what. It does not pay anyone.** This screen is what is OFFERED, before play: how money is handled, the prize list, and the pots and contests the whole field can join. The side games of one group are kept apart, on the groups' own screen.",
        },
        {
          kind: "steps",
          items: [
            "**How money works here** comes first. Answer it once (follow the club, **Costs handled outside the app**, **Tournament kitty** or **Split shared costs**) and it is one line, such as **Money: Tournament kitty**. Press the line to change it. A change keeps your prize list and side games.",
            "Press [[Add a prize]]. Press a ready list, such as [[Top 3 overall]], and type the amounts in the list; or type a category and an amount of your own and press [[Add the prize]] at the foot. Over the list the screen says how many prizes there are and what they add up to.",
            "An amount is saved when you leave its box. A prize that could not be saved says **Not saved**, keeps what you typed, and the foot of the screen says why. A prize you remove keeps its place and says **Removed** until you open the screen again.",
            "**One prize per player** is the tick over the list: a player who wins one placing prize is set aside for the next. While it is on, each prize has a **Counts** tick of its own.",
            "Under the prizes are the side games of one round; with more than one round, pick it there. Each skins pot is one line, such as **Skins, net, All 18**, with its buy-in and how many are in, and **Side games** is one line that says how many are on. Press a line to open it. One that somebody asked to join is open already, and says how many asked. Set the buy-in and press [[Save]] to start a skins pot; **Add a game** offers a birdie pot, low gross or net, closest to the pin and the rest. A contest can name its sponsor, shown on the board with a thank-you. A round with one ball or one card for the side can hold no pot, and the screen says why instead of offering one.",
            "Players who asked to join a pot or a contest stand last on its card. Press [[Tick in]] beside a name and it reads **is in** where it stands. Somebody taken out again reads **is out**: put them back under **In the pot** on the same card.",
          ],
        },
        {
          kind: "p",
          text: "Once the tournament is completed what you offered is shut (the prize list, a pot or contest's definition and stake, how money is handled) and [[Reopen tournament]] is the way out: the amounts are then read, not typed. Winners, who has paid in, the kitty and settling up are never locked: they are recorded after the result is final, on Winners & money once it is shown (and lower on this screen until then). A pot's and a contest's own card keeps who is in it and who has paid.",
        },
      ],
    },
  ],
};
