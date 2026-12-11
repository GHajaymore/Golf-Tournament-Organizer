import { matchGroupKey, type PlayGroup } from "@/lib/domain/play-groups";

/**
 * THE CODE PAGE COMES DOWN FIRST, AND NOBODY LOSES A CARD FOR IT (weight slice S5, 11 Dec 2026).
 *
 * `/play` brought down the score card, the group's card and the match keepers before its code box
 * would work, and on slow 3G that was most of the wait. The card's script is its own file now, so
 * the code page is live after the code page's script alone and the card's file follows it down.
 *
 * Splitting a screen from its script makes one new moment: the card opened, its file not yet here,
 * the signal gone. These three functions are what closes it:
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
export type PlayFile = "card" | "group" | "match";

/**
 * The files a tap will open. A group's key says what it is: a match, or a group off the tee sheet.
 * A bare name says nothing — a round robin lists names and opens a match, a medal lists names and
 * opens a card — so there the phone holds both before it claims.
 */
export function filesToOpen(group: Pick<PlayGroup, "key"> | null, keepsGroups: boolean): PlayFile[] {
  if (group?.key.startsWith(matchGroupKey(""))) return ["match"];
  const card: PlayFile[] = keepsGroups ? ["card", "group"] : ["card"];
  return group ? card : [...card, "match"];
}

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Whether every file is on the phone, each asked for up to three times. Never throws. */
export async function allIn(loads: ReadonlyArray<() => Promise<unknown>>, wait: (ms: number) => Promise<void> = pause): Promise<boolean> {
  const held = async (load: () => Promise<unknown>) => {
    for (let i = 0; i < 3; i++) {
      try {
        await load();
        return true;
      } catch {
        if (i < 2) await wait(400 * (i + 1));
      }
    }
    return false;
  };
  return (await Promise.all(loads.map(held))).every(Boolean);
}

/**
 * A file, asked for again until it comes: every second at first, never slower than every five. On
 * the server a failure is a broken build and is thrown, not waited on.
 */
export async function untilItComes<T>(
  load: () => Promise<T>,
  wait: (ms: number) => Promise<void> = pause,
  onServer = typeof window === "undefined",
): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await load();
    } catch (e) {
      if (onServer) throw e;
      await wait(Math.min(i * 1000, 5000));
    }
  }
}
