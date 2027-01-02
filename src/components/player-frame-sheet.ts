/**
 * THE PLAYER'S FRAME, ITS OWN SHEET (page 83, build A), sent by the player's layout in its own style text and only while the frame's
 * switch shows it (`playerFrameShown`): a `.css` file the layout imported would reach today's screens too. Every rule starts at
 * `#player-theme.pf`, the class the layout sets with the switch, and every colour is a token. No script: the tabs and the two
 * leaving presses are today's components, dressed from here, which is why a rule says `!important` where it stands over an inline
 * style, and why Sign out's word is written here (its button is an icon with a label today, and is not touched).
 *
 * THE MENU HANGS FROM THE BAR and lies over the page: opening the name moves nothing under it. It never runs under the tabs (its
 * height stops short of them, and it scrolls), so Sign out, the last thing in it, is always reached.
 *
 * OPEN, IT IS SHUT BY A TAP ANYWHERE. The name's own `::before` lies over the whole screen while the menu is open: under the menu,
 * and over everything else (the bar rises over the tabs and the suspended line for that). So the tap is the name's, which shuts the
 * menu, and nothing under it is pressed.
 *
 * `.pf-leave .btn` DRESSES ONLY THE LEAVING PRESSES. Sign out's question is drawn through a portal on the page's body, outside the
 * bar, so its two buttons are never reached from here. A guest's Forget, its Keep and the press that asks stand in the bar, and are meant.
 */
export const PLAYER_FRAME_CSS = `
#player-theme.pf .pf-bar { --pf-l: max(calc(12px + env(safe-area-inset-left, 0px)), calc(50% - 310px)); --pf-r: max(calc(12px + env(safe-area-inset-right, 0px)), calc(50% - 310px)); position: sticky; top: 0; z-index: 20; display: flex; align-items: center; gap: 8px; min-height: 56px; padding: env(safe-area-inset-top, 0px) var(--pf-r) 0 var(--pf-l); background: var(--color-bg); border-bottom: 1px solid var(--color-divider); }
#player-theme.pf .pf-mark { flex: none; display: flex; align-items: center; }
#player-theme.pf .pf-mark img { height: 32px; width: auto; max-width: 64px; object-fit: contain; }
#player-theme.pf .pf-mark:has(> a) > :not(a) { display: none; }
#player-theme.pf .pf-bar > nav { flex: 1; min-width: 0; }
#player-theme.pf .pf-bar summary { display: flex; align-items: center; gap: 6px; min-height: 56px; cursor: pointer; list-style: none; }
#player-theme.pf .pf-bar summary::-webkit-details-marker { display: none; }
#player-theme.pf .pf-bar summary > svg { flex: none; font-size: 18px; color: var(--color-accent-200); }
#player-theme.pf .pf-bar details[open] summary > svg { transform: rotate(180deg); }
#player-theme.pf .pf-name { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.2; }
#player-theme.pf .pf-name strong { font-size: 16px; font-weight: 700; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
#player-theme.pf .pf-name small { font-size: 13px; color: var(--color-text-muted); }
#player-theme.pf .pf-bar > a.btn { flex: none; min-width: 48px; min-height: 48px; padding: 0 !important; }
#player-theme.pf .pf-bar > a.btn > svg { font-size: 22px !important; }
#player-theme.pf .pf-bar > a.btn > span { top: 2px !important; right: 2px !important; }
#player-theme.pf .pf-menu { position: absolute; left: 0; right: 0; top: 100%; max-height: calc(100vh - 124px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px)); max-height: calc(100dvh - 124px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px)); overflow-y: auto; z-index: 2; display: flex; flex-direction: column; gap: 6px; padding: 8px var(--pf-r) 16px var(--pf-l); background: var(--color-surface); border-bottom: 1px solid var(--color-divider); }
#player-theme.pf .pf-bar:has(details[open]) { z-index: 40; }
#player-theme.pf .pf-bar details[open] > summary::before { content: ""; position: fixed; inset: 0; z-index: 1; }
#player-theme.pf .pf-menu > p { margin: 4px 0 0; font-size: 13px; font-weight: 700; color: var(--color-text-muted); }
#player-theme.pf .pf-menu > a.btn { min-height: 52px; justify-content: flex-start; }
#player-theme.pf .pf-leave { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 24px; }
#player-theme.pf .pf-leave .btn { min-height: 48px; padding: 0 14px !important; font-size: 14px !important; }
#player-theme.pf .pf-leave button[aria-label="Sign out"]::after { content: "Sign out"; }
#player-theme.pf nav[aria-label="Sections"] { padding-top: 0 !important; padding-bottom: env(safe-area-inset-bottom, 0px) !important; }
#player-theme.pf nav[aria-label="Sections"] a { min-height: 64px !important; gap: 4px !important; border-top: 3px solid transparent; }
#player-theme.pf nav[aria-label="Sections"] a[aria-current="page"] { border-top-color: var(--color-accent-200); }
#player-theme.pf nav[aria-label="Sections"] a > svg { font-size: 24px !important; }
#player-theme.pf .pf-held { position: sticky; bottom: calc(72px + env(safe-area-inset-bottom, 0px)); z-index: 25; margin-top: 14px; }
@media (orientation: landscape) and (max-height: 500px) {
  #player-theme.pf .pf-bar { position: relative; }
  #player-theme.pf nav[aria-label="Sections"] a { min-height: 48px !important; flex-direction: row !important; gap: 6px !important; }
  #player-theme.pf .pf-held { bottom: calc(56px + env(safe-area-inset-bottom, 0px)); }
}
`;
