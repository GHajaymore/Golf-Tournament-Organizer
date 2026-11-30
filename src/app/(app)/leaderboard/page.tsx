import { screenMetadata } from "@/lib/screen-metadata";
import { requireState } from "@/lib/page-helpers";
import { defaultBoard } from "./default-board";

export const metadata = screenMetadata("/leaderboard");

/**
 * THE LEADERBOARD, as it has always been. The redesigned board and the boards beside it (the bracket, the cup, the week) are
 * `leaderboard/views/page.tsx`, which answers this address only for a request that asks for the building redesign (a rewrite in
 * `next.config.mjs`). THIS file imports none of that code, so the page a player opens on one bar of signal weighs what it weighed
 * before the redesign (`weight.spec.ts`), and `?view=` is not read here.
 */
export default async function LeaderboardPage({
  searchParams,
}: {
  searchParams: Promise<{ round?: string }>;
}) {
  const { session, state: loaded } = await requireState();
  return defaultBoard(session, loaded, await searchParams);
}
