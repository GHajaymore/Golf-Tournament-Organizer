import type { Prisma, PrismaClient } from "@prisma/client";

/**
 * A PRESS THAT REALLY WAITS FOR THE EVENT'S LOCK (20 Dec 2026), for the audit tests that ask whether a door asks its questions behind it.
 *
 * Another desk holds the event and has written, and has not finished. The press is made, is seen waiting behind it, and only then is the
 * other desk's write there for anybody to read. A question asked before the lock is answered from the rows as they were, so the press goes
 * through. Landing the write before the press opens its transaction proves nothing of that: there nobody ever waits.
 *
 * `change` writes on the holder's own connection, which is handed to it: one on another connection would wait for this one.
 * `waited` is whether the press was seen waiting, for the test to ask: false is the test's own fault, and no finding.
 * `looks` is how often it is looked for, 25 ms apart: a press in a browser takes longer to arrive than one made here.
 */
export async function pressedWhileHeld<T>(
  prisma: PrismaClient,
  eventId: string,
  change: (tx: Prisma.TransactionClient) => Promise<unknown>,
  press: () => Promise<T>,
  looks = 100,
): Promise<{ answer: T; waited: boolean }> {
  const holds = async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${eventId} FOR UPDATE`;
    await change(tx);
  };
  return pressedBehind(prisma, holds, press, looks);
}

/** The same behind a write that never asks for the event, as a hole saved on a match does not: `write` holds the rows it has written, and nothing else. */
export async function pressedBehind<T>(
  prisma: PrismaClient,
  write: (tx: Prisma.TransactionClient) => Promise<unknown>,
  press: () => Promise<T>,
  looks = 100,
): Promise<{ answer: T; waited: boolean }> {
  let pressed: Promise<T> | null = null;
  let waiting = 0;
  await prisma.$transaction(
    async (tx: Prisma.TransactionClient) => {
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      await write(tx);
      pressed = press();
      pressed.catch(() => {});
      // `pg_locks`, never `pg_stat_activity`: that is read once a transaction, so a connection opened since is not in it.
      for (let i = 0; i < looks && waiting === 0; i += 1) {
        await new Promise((done) => setTimeout(done, 25));
        [{ n: waiting }] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted AND ${pid}::int = ANY(pg_blocking_pids(pid))`;
      }
    },
    { maxWait: 5_000, timeout: 15_000 },
  );
  return { answer: await pressed!, waited: waiting > 0 };
}
