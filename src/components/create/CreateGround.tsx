import type { ReactNode } from "react";
import { cardCss, themeCss, DEFAULT_CLUB_THEME } from "@/lib/themes";

/**
 * THE CARD'S COLOURS FOR A DOOR OUTSIDE THE CONSOLE (RD-06). `/choose` and `/new` are not under the console's frame, which is
 * what sends the card's roles (`cardCss`, scoped to `#club-theme [data-look="card"]`), so a room drawn there would have a band,
 * a link and a button with no colour. This wraps the one create in the same roles for the app's own default theme: nothing a club
 * typed reaches it, and `themeCss` is still the one writer of the sheet. Inside the console (`/tournaments`) the club's own theme
 * is already there and this is not used.
 */
export function CreateGround({ children }: { children: ReactNode }) {
  const css = themeCss(DEFAULT_CLUB_THEME, "#create-ground") + cardCss(DEFAULT_CLUB_THEME, '#create-ground [data-look="card"]');
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: css }} />
      <div id="create-ground" data-appearance={DEFAULT_CLUB_THEME.appearance} style={{ minWidth: 0 }}>
        {children}
      </div>
    </>
  );
}
