import { matchGroupKey, type PlayGroup } from "@/lib/domain/play-groups";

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

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Tries = { wait?: (ms: number) => Promise<void>; gone?: (e: unknown) => Promise<boolean> };

/** GONE, NOT LATE: the server answers and has no such file, because a deploy replaced it. Never true with no signal. */
export async function fileIsGone(e: unknown): Promise<boolean> {
  const file = (e as { request?: unknown } | null)?.request; // webpack's ChunkLoadError names the address it asked for
  if (typeof file !== "string" || !file) return false;
  try {
    return (await fetch(file, { method: "HEAD", cache: "no-store" })).status === 404;
  } catch {
    return false;
  }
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

/** A card is on the screen with its script running: the page is never reloaded under it. Set by the two steps. */
export const cardOpen = { now: false };

/** The page opened afresh, once a minute at most. False when it may not be (just done, or storage blocked). */
export function reopenOnce(): boolean {
  try {
    const at = Number(window.sessionStorage.getItem("thq-play-reopened") ?? 0);
    if (Date.now() - at < 60_000) return false;
    window.sessionStorage.setItem("thq-play-reopened", String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

/**
 * A file, asked for again until it comes: every second at first, never slower than every five. On
 * the server a failure is a broken build and is thrown, not waited on. A file that came and broke
 * is a fault, not a wait, and is thrown (the error screen and its report). A file a deploy took
 * (the server answers 404) opens the page again, once a minute at most, and never under a card.
 */
export async function untilItComes<T>(
  load: () => Promise<T>,
  {
    wait = pause,
    gone = fileIsGone,
    reopen = reopenOnce,
    onServer = typeof window === "undefined",
  }: Tries & { reopen?: () => boolean; onServer?: boolean } = {},
): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await load();
    } catch (e) {
      if (onServer || (e as { name?: string } | null)?.name !== "ChunkLoadError") throw e;
      if (i >= 3 && !cardOpen.now && (await gone(e))) {
        if (!reopen()) throw e;
        return new Promise<never>(() => {}); // the page is leaving
      }
      await wait(Math.min(i * 1000, 5000));
    }
  }
}
