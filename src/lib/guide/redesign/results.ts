import type { GuideVariant } from "./index";

/**
 * THE GUIDE AS IT WILL BE, FOR RESULTS (R12): shown only while the screen is (`REDESIGN_GUIDE`, `screen: "results"`). It ADDS a
 * section (`replaces: []`): the lines it supersedes sit in "Finish and export", which holds much else, and at R16 they are folded
 * into one. The one verb is the machine's own label, **Make results final** (the UX Writer, 23 Nov), the same words as the
 * Home's button, so the guide says what both screens say.
 */
export const RESULTS_GUIDE: GuideVariant = {
  screen: "results",
  replaces: [],
  // The room's hint and the section its "How this works" link opens (UX-2); the words live here, never in a page.
  hint: "When play is over, make the results final and open the report.",
  sectionId: "makefinal",
  sections: [
    {
      id: "makefinal",
      part: "Part 10",
      title: "Making the results final",
      blocks: [
        { kind: "where", text: "Afterwards → Results" },
        {
          kind: "p",
          text: "The last act of a tournament has one name everywhere: **Make results final**. It completes the tournament: the boards read Final, the final report and the money are then final, and what you offered (the prize list, pots, side games and their stakes) can no longer change; who won, who has paid and settling up are still recorded. It is the same press as Home's, and it asks first about a round nobody played or a round robin or league match not finished. Results shows it once play is over, to the Organizer.",
        },
        {
          kind: "steps",
          items: [
            "Finish play: close each round on Score entry, or decide the final of a knockout, or the last match. When play is over Results says what ended it (for example **Every round closed**), and the button at its foot reads **Go to Home to make results final**.",
            "Press it, then [[Make results final]] on Home, which asks and confirms.",
            "Were two players level for first? The box says who leads on countback. If they played off, press [[Settled by a play-off?]], choose who won and press [[Save]]; then make the results final.",
            "To correct a card afterwards, press **Reopen to correct a card** on Results, correct the card, close the round again and make the results final again.",
          ],
        },
        {
          kind: "p",
          text: "**From the top, Results shows** where the results stand, the report on one page, the round you are reading and its figures. Then comes the sheet that prints, with [[Print]] under it, and the files to export, one line each. **Who turned out** and **Recent changes** open when you press them. The button at the foot is the event’s next job, the same one as on Home.",
        },
        {
          kind: "p",
          text: "Until play is over Results says when the press will be offered, and a refusal is said where it is, with the reason. The reports, exports and the final report are unchanged: **Open the final report** and **The results so far** open the same report, and **Change** under the report's settings still chooses who sees it and who sees the amounts.",
        },
      ],
    },
  ],
};
