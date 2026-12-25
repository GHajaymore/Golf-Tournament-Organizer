import { expect } from "@playwright/test";
import type { PrismaClient } from "@prisma/client";

/**
 * A CONCESSION RECORDED BETWEEN A TYPED RESULT'S READ OF THE MATCH AND ITS WRITE (24 Dec 2026), made to happen every time.
 *
 * The concession is written and not yet committed: the save reads the match as it was before it, then waits for the row the
 * concession holds. Once the save is waiting there the concession is committed, and the save's write is judged on the row as it
 * then is. Nothing is stubbed: it is two real presses, a moment apart. A save that never came to wait fails here, in words, so a
 * concession that landed before the save read the match (which is another case) cannot pass for this one.
 */
export async function concedesAsItIsSaved(prisma: PrismaClient, { matchId, by }: { matchId: string; by: string }, press: () => Promise<void>): Promise<void> {
  await prisma.$transaction(
    async (tx) => {
      await tx.match.update({ where: { id: matchId }, data: { forfeitedBy: by } });
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      await press();
      const waiting = async () => {
        const [{ n }] = await prisma.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE ${pid}::int = ANY(pg_blocking_pids(pid)) AND query ILIKE '%UPDATE%"Match"%SET%'`;
        return n;
      };
      await expect.poll(waiting, { timeout: 20_000, message: "STAGING: the result never came to be written while the concession was, so this did not run" }).toBeGreaterThan(0);
    },
    { maxWait: 10_000, timeout: 45_000 },
  );
}
