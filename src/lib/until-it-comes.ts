/**
 * THE LOADER OF A PART OF A SCREEN THAT IS A FILE OF ITS OWN, and nothing else: `play-files.ts` says which files a screen of the round
 * code is made of and when they are asked for. Apart from it so that My card, which asks for one part, does not bring the round code's
 * groups with it.
 */
export const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export type Tries = { wait?: (ms: number) => Promise<void>; gone?: (e: unknown) => Promise<boolean> };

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
