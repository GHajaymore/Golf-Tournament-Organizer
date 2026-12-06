/**
 * THE "POWERED BY TOURNEYHQ" CODE (Ajay, 2026-12-06: "go with what team decide").
 *
 * A real, scannable QR beside TourneyHQ's name wherever the name stands as attribution. It points at
 * TourneyHQ's own home page and at nothing else: the only datum in the address is WHICH SURFACE it was
 * scanned from, so TourneyHQ can learn which placement earns a visit and nobody can learn who scanned.
 *
 * NEVER a club, an event, a player or a token in this address. A code is printed, photographed and
 * posted, and a public repository and a public sign must not carry a name or a key.
 * `tourneyhq-code.test.ts` refuses any other query key.
 *
 * The address is `?qr=<tag>`, not `?from=qr-<tag>`: measured, the longer one pushes the printed card's
 * code to version 5, at 0.333 mm a module, under the 0.36 mm a phone needs on paper.
 */

/**
 * TourneyHQ's home page: fixed, and NOT `siteOrigin()`. A code printed from a preview must not point at a
 * preview that disappears, and a longer origin would grow the code.
 */
export const TOURNEYHQ_HOME = "https://tourneyhq.club";

/**
 * Where a code is drawn: the header button's sheet, the printed card's foot, a share card. Five letters
 * or fewer. The board's foot, the TV and the email add theirs later, each with its own size test.
 */
export const CODE_SURFACES = ["top", "card", "share"] as const;
export type CodeSurface = (typeof CODE_SURFACES)[number];

/** The one query key. */
export const CODE_QUERY_KEY = "qr";

export function tourneyhqCodeUrl(surface: CodeSurface): string {
  // A surface from outside the list (a cast, a stale caller) must not become free text in a printed address.
  if (!CODE_SURFACES.includes(surface)) throw new Error(`Not a code surface: ${String(surface)}`);
  return `${TOURNEYHQ_HOME}/?${CODE_QUERY_KEY}=${surface}`;
}
