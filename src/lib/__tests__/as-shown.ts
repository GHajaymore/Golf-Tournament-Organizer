import type { SeenResult, ShownResult } from "@/lib/domain/match-started-from";

/**
 * WHAT A SCREEN OPENED NOW SHOWS OF A MATCH: the result its Confirm, Dispute or Approve sends with the press
 * (`match-started-from.ts`). A test that is about another rule asks it just before the press, as a screen just loaded would.
 */
export async function asShown(id: string): Promise<SeenResult> {
  // Asked for here, so a test that puts its own database under "@/lib/db" is read through that one.
  const { prisma } = await import("@/lib/db");
  const match = await prisma.match.findUnique({ where: { id }, select: { holes: true, forfeitedBy: true } });
  // A match that never existed was on no screen: nothing is shown, and what the press answers is the test's to say.
  if (!match) return { card: [], forfeitedBy: "" };
  return { card: JSON.parse(match.holes) as SeenResult["card"], forfeitedBy: match.forfeitedBy };
}

/** The same for a list of them, as "Approve 11 shown results" sends it. */
export async function asListed(...ids: string[]): Promise<ShownResult[]> {
  const listed: ShownResult[] = [];
  for (const id of ids) listed.push({ id, ...(await asShown(id)) });
  return listed;
}
