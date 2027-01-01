import type { GuideVariant } from "./index";
import { LAUNCH_WORDS } from "@/lib/domain/launch-words";

/**
 * THE SET-UP GUIDE, STOP BY STOP: one short paragraph for each stop of the track's Set up group, in the order the track
 * shows them, KEYED BY `STOP_ORDER`'s keys (`src/lib/domain/event-next.ts`) so the guide and the track cannot drift.
 *
 * This file imports only `LAUNCH_WORDS` at run time (the guide ledger reads these files with their imports stubbed), so the keys are
 * written here and `guide-setup-by-stop.test.ts` holds them to `STOP_ORDER`: every key has exactly one paragraph, none is
 * extra, and they sit in the track's order. This is the medal and knockout order (a cup and a league swap Flights for Cup
 * or Teams & pairs and have no draw stop; the track says so on the screen).
 *
 * Words are the ones on main today: each stop is named as the track names it (`screenName`), and the press at the end is
 * **Publish to players**, the button's words, and the track's last stop reads the same (`LAUNCH_WORDS.act`).
 * It replaces nothing; it is drawn beside Home, where the track is drawn.
 */
export const SETUP_STOP_PARAGRAPHS = {
  details:
    "**Event details.** Four lines: the name, the date, the course and the tees, each with its own **Change**, and everything else under **Customize this event**. Do it first: Rounds & formats and Entries both ask the course and the dates. What publishing still waits for is lit, and open when you arrive.",
  rounds:
    "**Rounds & formats.** One row for each round to be played: its format, its day, its holes, its allowance and its tees. A knockout, a league and a team cup each add their own question here. Every round needs a day before players can see when they play.",
  entries:
    "**Entries.** Who is playing. Add players yourself or publish the sign-up link, set when entries open and close and whether you approve each one. This stop reads **To do** while entries are open and **Done** once they close; the draw below it waits for that, because the draw is made from the closed field.",
  flights:
    "**Flights.** Bands across the field, by handicap, so that each band has its own winner. Optional for a medal (the track draws it as **Optional**, and it is not counted), required for a flighted knockout, whose flights are its brackets. Put every player in one.",
  prizes:
    "**Prizes & side games**. The entry fee, the prize table, the side games and who handles the money. Optional: leave it empty for an event with no money. TourneyHQ works the amounts out and keeps the record; it never moves money, and what can still change is not shown as final while play is on.",
  draw:
    "**Tee times & draw** (**Bracket** for a knockout). Make the draw and save the tee times for the first round, once entries have closed. The stop reads **Not used** if you publish the tournament without tee times on purpose; you can publish the tee sheet later, before the first tee.",
  publish:
    `**${LAUNCH_WORDS.act}**, the button on Home and in the bar above every set-up screen. It is the last stop and waits for all the others. Pressing it opens a box that says what becomes fixed, what players see the moment you publish (the tee times of every sheet you have saved go out with it, except one where a player has no group) and what is not done yet but not stopping you; confirm, and the event reads **Upcoming** until the day of the first round, then **Live**.`,
} as const;

export type SetupStopKey = keyof typeof SETUP_STOP_PARAGRAPHS;

export const SETUP_BY_STOP_GUIDE: GuideVariant = {
  screen: "home",
  replaces: [],
  sections: [
    {
      id: "setupbystop",
      part: "Set up",
      title: "Setting up an event, stop by stop",
      blocks: [
        { kind: "where", text: "Home → the steps under Set up" },
        {
          kind: "p",
          text: "The steps under **Set up** on Home are the order to work in. Each one is a screen; the one marked **Now** is what to do next, and the count says how many required steps are **Done**. Here is each one, in the order the track shows them.",
        },
        ...(Object.values(SETUP_STOP_PARAGRAPHS) as string[]).map((text) => ({ kind: "p" as const, text })),
      ],
    },
  ],
};
