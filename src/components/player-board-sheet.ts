/**
 * THE PLAYER'S BOARD IN THE NEW FRAME, ITS OWN SHEET (page 88), sent by `/me/board` in its own style text and only while the frame's
 * switch shows it (`playerFrameShown`). Every rule starts at `#player-theme.pf .pb`: the class the layout sets with the switch, then
 * the class the page sets with it. Every colour is a token. The rows are today's markup, dressed from here, which is why a rule says
 * `!important` where it stands over an inline style.
 *
 * NOTHING MOVES UNDER A FINGER (section 6). What was said keeps a box 56 high, so a new line pushes no row down. My line keeps 64
 * whatever it says. The score never wraps and keeps its width, so at 320 it is the name that takes a second line.
 *
 * AN OPEN WORKING IS SHUT BY THE FIRST TAP OUTSIDE IT, AND THAT TAP PRESSES NOTHING. The figure's own `::before` lies over the page
 * while its working is open: under the working (20) and under the bar and the tabs, over every row. So the tap is the figure's, which
 * shuts it. The place keeps today's 44: a place that opens is 44 wide on a phone, and the names stay in one line down the board.
 */
export const PLAYER_BOARD_CSS = `
#player-theme.pf .pb .pb-band { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 60px; }
#player-theme.pf .pb .pb-band > div { min-width: 0; }
#player-theme.pf .pb .pb-band small { display: block; font-size: 14px; line-height: 1.3; color: var(--color-text-muted); overflow-wrap: anywhere; }
#player-theme.pf .pb .pb-band h1 { margin: 0; font-family: var(--font-heading); font-size: 24px; line-height: 1.2; }
#player-theme.pf .pb .pb-band > a { flex: none; display: inline-flex; align-items: center; justify-content: center; gap: 4px; min-width: 48px; min-height: 48px; font-size: 14px; font-weight: 600; color: var(--color-accent-200); }
#player-theme.pf .pb .pb-round { min-height: 48px; margin: 0 0 8px !important; }
#player-theme.pf .pb .pb-round > span { font-size: 14px !important; }
#player-theme.pf .pb .pb-round select { min-height: 48px; }
#player-theme.pf .pb .pb-said { margin: 0 0 12px; min-width: 0; border: 1px solid var(--color-divider); border-radius: 10px; background: color-mix(in srgb, var(--color-text) 4%, transparent); }
#player-theme.pf .pb .pb-said summary { display: flex; align-items: center; gap: 10px; height: 56px; box-sizing: border-box; padding: 0 14px; cursor: pointer; list-style: none; }
#player-theme.pf .pb .pb-said summary::-webkit-details-marker { display: none; }
#player-theme.pf .pb .pb-said summary > span { flex: 1; min-width: 0; font-size: 14px; line-height: 1.35; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
#player-theme.pf .pb .pb-said summary::after { content: ""; flex: none; width: 8px; height: 8px; margin: 0 4px; border-right: 2px solid var(--color-accent-200); border-bottom: 2px solid var(--color-accent-200); transform: rotate(45deg); }
#player-theme.pf .pb .pb-said details[open] summary::after { transform: rotate(225deg); }
#player-theme.pf .pb .pb-said ul { margin: 0; padding: 0 14px 12px; list-style: none; display: grid; gap: 8px; }
#player-theme.pf .pb .pb-said details > p { margin: 0; padding: 0 14px 8px; font-size: 14px; font-weight: 700; color: var(--color-text-muted); }
#player-theme.pf .pb .pb-said li span { font-size: 14px !important; }
#player-theme.pf .pb .pb-me { height: 64px; box-sizing: border-box; overflow: hidden; padding: 0 14px !important; }
#player-theme.pf .pb .pb-me > span { font-size: 14px !important; line-height: 1.2; }
#player-theme.pf .pb .pb-me > span:nth-child(2) { font-size: 17px !important; }
#player-theme.pf .pb .pb-me > span:last-child { flex: none; font-size: 26px !important; white-space: nowrap; }
#player-theme.pf .pb li[data-flip-key] > div:first-child { min-height: 60px; box-sizing: border-box; padding-top: 6px !important; padding-bottom: 6px !important; }
#player-theme.pf .pb li[data-flip-key] > div.pb-lead { min-height: 68px; }
#player-theme.pf .pb li[data-flip-key] > div:first-child > span:first-child { flex: none; font-size: 16px !important; }
#player-theme.pf .pb li[data-flip-key] > div:first-child > span:nth-child(2) > span:first-child { font-size: 16px !important; }
#player-theme.pf .pb li[data-flip-key] > div:first-child > span:nth-child(2) > span + span { font-size: 14px !important; }
#player-theme.pf .pb li[data-flip-key] > div:first-child > span:last-child { flex: none; font-size: 26px !important; white-space: nowrap; }
#player-theme.pf .pb li[data-flip-key] > p { font-size: 14px !important; }
#player-theme.pf .pb [role="separator"] > span { font-size: 14px !important; }
#player-theme.pf .pb details.why[open] > summary::before { content: ""; position: fixed; inset: 0; z-index: 19; }
#player-theme.pf .pb .why-says > strong { display: block; overflow-wrap: anywhere; }
#player-theme.pf .pb .pb-sheet { margin: 14px 0 0 !important; }
#player-theme.pf .pb .pb-sheet a { min-height: 48px !important; font-size: 14px; }
`;
