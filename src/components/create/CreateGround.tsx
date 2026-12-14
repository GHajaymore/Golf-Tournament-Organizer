import type { CSSProperties, ReactNode } from "react";
import { cardCss, themeCss, DEFAULT_CLUB_THEME, type ClubTheme } from "@/lib/themes";

/**
 * THE CARD'S COLOURS FOR A DOOR OUTSIDE THE CONSOLE (RD-06). `/choose` and `/new` are not under the console's frame, which is
 * what sends the card's roles (`cardCss`, scoped to `#club-theme [data-look="card"]`), so a room drawn there would have a band,
 * a link and a button with no colour. This wraps what is drawn there in the same roles: the club's own theme on `/new`, whose whole
 * screen it wraps, and the app's default on `/choose`, where the person may run several clubs or none. `themeCss` is still the one
 * writer of the sheet, so nothing a club typed reaches it. Inside the console (`/tournaments`) the club's own theme is already there
 * and this is not used.
 *
 * Neither door has a tab bar, so the dock stands on the window's foot: `--r-tabs` (`room.css`).
 */
export function CreateGround({ theme = DEFAULT_CLUB_THEME, children }: { theme?: ClubTheme; children: ReactNode }) {
  const css = themeCss(theme, "#create-ground") + cardCss(theme, '#create-ground [data-look="card"]');
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: css }} />
      <div id="create-ground" data-appearance={theme.appearance} style={{ minWidth: 0, "--r-tabs": "0px" } as CSSProperties}>
        {children}
      </div>
    </>
  );
}
