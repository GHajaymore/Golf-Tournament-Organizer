/**
 * WHAT A PAGE'S PRESSES ARE TOLD OF ONE ANSWER (`answered`, `domain/page-presses.ts`), for the rows that keep a page of their own. A refusal says as
 * well whether the club still holds, hole by hole, what that save had read (27 Dec 2026). Handed over by name, so it fits before that is asked too.
 */
export const answeredAs = (taken: boolean, writeNo: number | undefined, disputed?: readonly number[], readStill: (hole: number) => boolean = () => true) =>
  taken ? { taken: true as const, writeNo } : { taken: false as const, writeNo, ...(disputed ? { disputed } : {}), readStill };
