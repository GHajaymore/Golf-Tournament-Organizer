"use client";

import { ErrorScreen } from "@/app/error";

/**
 * A SCREEN OF THE PLAYER SIDE THAT FAILS, drawn INSIDE the player layout, so it stands on the club's ground
 * (`#player-theme`) and not the default one. It reads nothing: the layout's wrapper already carries the tokens.
 * A failure of the layout itself falls to the root `app/error.tsx` and the default ground.
 */
export default function PlayerError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorScreen error={error} reset={reset} inside />;
}
