import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "../db";

/**
 * ONE SAVE OF A CLUB'S MEMBERS LIST AT A TIME, ALL OF IT OR NONE (20 Dec 2026).
 *
 * Two presses of Import read the same list, both found nobody, and both added everybody. And a file saved line by line
 * left its first half in when a later line failed. So a whole file is one transaction, under a lock for the club: the
 * second press waits, then reads what the first one stored. Read the members INSIDE, on `tx`, or the wait is for nothing.
 * The lock goes with the transaction, as `withEventIntakeLock`'s does, and no other club waits on it.
 *
 * Sixty seconds is the longest save this app allows anywhere, the wait for the lock included; ten for a connection. A
 * press past either fails whole: nobody is in, and the same press again is safe.
 */
export async function withClubRosterLock<T>(organizationId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`members:${organizationId}`}))`;
      return fn(tx);
    },
    { maxWait: 10_000, timeout: 60_000 },
  );
}
