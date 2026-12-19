/**
 * CLEAR SCORES AS A PAGE OPENED JUST NOW SENDS IT (19 Dec 2026): the press names every score its page showed, so a test that is not
 * about that rule clears through here, over the marks as they stand when it presses. The rule itself:
 * `a-clear-of-scores-names-what-it-showed.audit.test.ts`.
 *
 * Nothing is imported until it is called, so the calling file's stand-ins (who is signed in) are the ones it meets.
 */
export async function clearAsShown(stageId: string, playerIds: string[] = []) {
  const { prisma } = await import("@/lib/db");
  const { scoresShownByRound } = await import("@/lib/services/scores-shown");
  const { clearRoundScores } = await import("@/app/actions/tournament");
  const round = await prisma.stage.findUnique({ where: { id: stageId }, select: { eventId: true } });
  const shown = round ? await scoresShownByRound(round.eventId) : {};
  return clearRoundScores(stageId, playerIds, shown[stageId] ?? []);
}
