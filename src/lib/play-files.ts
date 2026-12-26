import { matchGroupKey, type PlayGroup } from "@/lib/domain/play-groups";
import { fileIsGone, pause, type Tries } from "@/lib/until-it-comes";

export { cardOpen, fileIsGone, reopenOnce, untilItComes } from "@/lib/until-it-comes";

/**
 * THE CODE PAGE COMES DOWN FIRST, AND NOBODY LOSES A CARD FOR IT (weight slice S5, 11 Dec 2026).
 *
 * `/play` brought down the score card, the group's card and the match keepers before its code box
 * would work, and on slow 3G that was most of the wait. The card's script is its own file now, so
 * the code page is live after the code page's script alone and the card's file follows it down.
 *
 * Splitting a screen from its script makes one new moment: the card opened, its file not yet here,
 * the signal gone. These functions are what closes it:
 *
 *   - `filesToOpen` — which files the card about to open is made of, told from what the round
 *     listed;
 *   - `allIn` — asked BEFORE the name is claimed: the claim is not sent until every one of those
 *     files is on the phone. So a card that is on screen always has its whole script, as it always
 *     did, and a signal that dies sooner dies on the code page with nothing started;
 *   - `untilItComes` — the loader itself, for a card the server draws: a file that fails is asked
 *     for again until it comes, and what is on the screen stays there meanwhile. `React.lazy`
 *     remembers one failure for the life of the page and turns it into the error screen.
 */
export type PlayFile = "card" | "group" | "match" | "kept";

/**
 * The files a tap will open. A group's key says what it is: a match, or a group off the tee sheet.
 * A bare name says nothing — a round robin lists names and opens a match, a medal lists names and
 * opens a card — so there the phone holds both before it claims.
 *
 * And always "kept": every screen a claim opens draws what this phone kept that the club did not take
 * (`KeptCards`), so its file is waited for like the card's own.
 */
export function filesToOpen(group: Pick<PlayGroup, "key"> | null, keepsGroups: boolean): PlayFile[] {
  if (group?.key.startsWith(matchGroupKey(""))) return ["match", "kept"];
  const card: PlayFile[] = keepsGroups ? ["card", "group"] : ["card"];
  return group ? [...card, "kept"] : [...card, "match", "kept"];
}

/** Whether every file is on the phone, each asked for up to three times: "late" is no signal, "gone" an old page. Never throws. */
export async function allIn(
  loads: ReadonlyArray<() => Promise<unknown>>,
  { wait = pause, gone = fileIsGone }: Tries = {},
): Promise<"in" | "late" | "gone"> {
  const held = async (load: () => Promise<unknown>) => {
    let last: unknown;
    for (let i = 0; i < 3; i++) {
      try {
        await load();
        return "in" as const;
      } catch (e) {
        last = e;
        if (i < 2) await wait(400 * (i + 1));
      }
    }
    return (await gone(last)) ? ("gone" as const) : ("late" as const);
  };
  const all = await Promise.all(loads.map(held));
  return all.includes("gone") ? "gone" : all.includes("late") ? "late" : "in";
}
