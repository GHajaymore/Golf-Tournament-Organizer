/**
 * CLEAR SCORES AS A PAGE OPENED JUST NOW SENDS IT (19 Dec 2026): the press names every score its page showed, so a test that is not
 * about that rule clears through here, over the marks as they stand when it presses. The rule itself:
 * `a-clear-of-scores-names-what-it-showed.audit.test.ts`.
 *
 * Nothing is imported until it is called, so the calling file's stand-ins (who is signed in) are the ones it meets.
 */

/** The marks of every round, as a page opened now is handed them: over the matches it draws, here the ones stored now. */
export async function shownNow(eventId: string): Promise<Record<string, readonly string[]>> {
  const { prisma } = await import("@/lib/db");
  const { scoresShownByRound } = await import("@/lib/services/scores-shown");
  const rounds = await prisma.stage.findMany({ where: { eventId }, select: { id: true } });
  return scoresShownByRound(eventId, { rounds: rounds.map((s) => s.id), matches: await prisma.match.findMany({ where: { eventId } }) });
}

export async function clearAsShown(stageId: string, playerIds: string[] = []) {
  const { prisma } = await import("@/lib/db");
  const { clearRoundScores } = await import("@/app/actions/tournament");
  const round = await prisma.stage.findUnique({ where: { id: stageId }, select: { eventId: true } });
  const shown = round ? await shownNow(round.eventId) : {};
  return clearRoundScores(stageId, playerIds, shown[stageId] ?? []);
}
