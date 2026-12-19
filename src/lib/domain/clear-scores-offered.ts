/**
 * WHERE CLEAR SCORES IS OFFERED, the one answer (19 Dec 2026, review finding M2). Each screen asks it before drawing the button, and the
 * page asks it before marking a round's scores: asked twice in two ways, a knockout in pairs had the button and no marks, so every clear
 * of it was refused. A file of its own, so Score entry's first load does not take the panel's words with it (`clear-scores.ts`).
 *
 * A round played in sides (`needsTeams`) has its own screen, which draws every side's card and the button, whatever kind of round it is.
 * A knockout of players is drawn as its ties, and its results are cleared on the Bracket.
 */
export const offersClearScores = (round: { sides: boolean; knockout: boolean }): boolean => round.sides || !round.knockout;
