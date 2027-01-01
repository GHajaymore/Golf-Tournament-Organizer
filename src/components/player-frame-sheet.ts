/**
 * THE PLAYER'S FRAME, ITS OWN SHEET (page 83, build A), sent by the player's layout in its own style text and only while the frame's
 * switch shows it (`playerFrameShown`): a `.css` file the layout imported would reach today's screens too. Every rule starts at
 * `#player-theme.pf`, the class the layout sets with the switch, and every colour is a token. No script: the tabs and the two
 * leaving presses are today's components, dressed from here (which is why some rules must say `!important` over an inline style).
 */
export const PLAYER_FRAME_CSS = `
#player-theme.pf .pf-held { position: sticky; bottom: calc(72px + env(safe-area-inset-bottom, 0px)); z-index: 25; margin-top: 14px; }
`;
