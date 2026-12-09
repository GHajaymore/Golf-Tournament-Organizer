"use client";

import { ErrorScreen } from "@/app/error";

/**
 * A SCREEN OF THE CONSOLE THAT FAILS, drawn INSIDE the console's layout, so it stands on the club's ground
 * (`#club-theme`) and not the default one. It reads nothing: the layout's wrapper already carries the tokens.
 * A failure of the layout itself is not caught here (a boundary does not catch its own layout); the root
 * `app/error.tsx` takes it and shows the default ground. See the note on `ErrorScreen`.
 */
export default function ConsoleError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorScreen error={error} reset={reset} inside />;
}
