/**
 * THE TWO GROUNDS, AND NOTHING ELSE: a leaf, no imports.
 *
 * `global-error.tsx` reads three colours from each, and it is in the scripts of EVERY page (Next sends it with the frame). While
 * these lived in `themes.ts` every phone downloaded the whole colour system for them: 13 KB, 5.2 KB compressed (measured in the
 * build of CI run 51731996152). `themes.ts` passes them on, so everybody else reads them from there as before.
 * `the-console-shell-stays-light.test.ts` keeps the error page on this file and this file a leaf.
 */
export interface Ground {
  key: "dark" | "light";
  bg: string;
  surface: string;
  text: string;
  /**
   * How much of `text` muted text is, as a percentage — `--color-text-muted`.
   *
   * Per ground since 2026-09-30. It was one 68% for both, which clears the
   * 4.5:1 floor everywhere and read GREY on paper: Ajay, looking at the light
   * captures on the landing — "if we are using lighter cream background why
   * are we using gray text vs using black or darker font color?" — chose
   * darker. Light is 80%: 8.33:1 on the page, 8.95 on a card, 7.24 on the
   * worst 16% accent tint across every preset. Dark is unchanged.
   */
  mutedWeight: number;
  /** Neutral ramp 100→900, in the order the tokens are numbered. */
  neutrals: string[];
  /** Error red and its tinted background, which also have to flip. */
  danger: string;
  dangerBg: string;
  /**
   * Caution amber — a thing worth reading before it becomes an error.
   *
   * Four components asked for `--color-warning` and nothing declared it, so a
   * photographed card that read rows for players not in the group, an expiring
   * round code and a stalled live refresh all announced themselves in ordinary
   * body text. Distinct from `danger`, which is the colour of something that
   * has already gone wrong.
   *
   * Measured rather than picked: 7.35:1 on the dark surface, which clears
   * `SUNLIGHT_RATIO`, and 6.28:1 on the light one.
   */
  warning: string;
  /**
   * Label colour for text sitting ON the accent — the filled primary button.
   *
   * Not derived from the page background. Mixing toward it looked principled
   * and measured 3.87:1 on a light ground, because the label ends up a pale
   * off-white on a mid-dark accent. These are the two values that actually
   * clear the bar against every hue the ramp can produce.
   */
  onAccent: string;
}

/**
 * The two grounds.
 *
 * Both keep the warm cast the brand is built on — the light one is a paper
 * off-white rather than a clinical #fff, and its cards sit *above* the page
 * rather than below it, which is the one relationship that inverts between the
 * two. Neutrals are the dark ramp read backwards, so a token used for a muted
 * label stays muted and one used for a background stays a background.
 */
export const DARK_GROUND: Ground = {
  key: "dark",
  bg: "#16181a",
  surface: "#21231f",
  text: "#e9e9ed",
  // 80 as well, not the 68 both grounds shared: on a dark CARD 68% was 6.81:1,
  // under SUNLIGHT_RATIO — and dark is what a phone outdoors resolves `auto`
  // to. 80% is 9.71 on the page and 8.83 on a card. Ajay, 2026-09-30: whatever
  // the ground, secondary text should read crisp and sharp, not merely pass.
  mutedWeight: 80,
  // Step 500 #9397ab → #aaaec2 on the same day: 5.48:1 on a card, now 7.20
  // (8.09 on the page). Still between 400 and 600, so the ramp stays ordered.
  neutrals: ["#f3f5fe", "#e4e7f5", "#cfd3e5", "#b2b6ca", "#aaaec2", "#75798c", "#595d6c", "#3f424d", "#292b31"],
  // Lifted 2026-09-30 to read crisp (7:1+ on page, card and its own tint):
  // #e0665a was 4.69 on a card, #e8a33c 5.4 on a tinted badge.
  danger: "#f19a91",
  dangerBg: "#2a1512",
  warning: "#f0b75e",
  // Near-black on a light accent: the dark ramp puts step 500 in the upper
  // lightness range, so dark text is what clears the bar there.
  onAccent: "#16181a",
};

export const LIGHT_GROUND: Ground = {
  key: "light",
  bg: "#f4f2ee",
  surface: "#fffefb",
  text: "#1a1c1e",
  mutedWeight: 80,
  // Darker through the middle than a straight reversal would give: neutral-500
  // carries muted labels and icons, and the dark ramp's mid greys are far too
  // pale to read on paper.
  //
  // Step 500 was #6b6f80, which measured 4.46:1 on this ground — under the bar
  // it is held to, and it carries the smallest text in the app (the 10px page
  // kicker). It is darkened just far enough to clear with margin. The floors in
  // `contrastFloors` never caught this because they govern the *solved* accent
  // steps; these neutrals are constants and were checked by eye. There is now a
  // test that measures them.
  //
  // And darkened again on 2026-09-30, to near-black: 400 #565a68 → #454954
  // (6.14 → 8.05:1) and 500 #666a7a → #4a4e5a (4.81 → 7.43:1), with Ajay's
  // "darker font" — see `mutedWeight`. Still between 300 and 600, so the ramp
  // stays monotonic.
  neutrals: ["#1f2126", "#2b2d33", "#3f424d", "#454954", "#4a4e5a", "#9297a8", "#b8bccd", "#d7dae7", "#eceef7"],
  // The dark theme's salmon red only manages about 3:1 on white, so light mode
  // takes a deeper one. Error text is the last thing that should be hard to
  // read.
  // Deepened 2026-09-30 (#b3261e was 5.85:1 on the page): 7.44 page, 8.24 card.
  danger: "#971f19",
  dangerBg: "#fdecea",
  // The dark ground's amber is a mid-tone and reads as a highlighter on paper;
  // the light ground takes a deep ochre, the same move `danger` makes above.
  // Deepened 2026-09-30 (#8a5300 was 5.66:1 on the page): 7.73 page, 8.57 card.
  warning: "#6d4200",
  // Pure white on a light-mode accent, which the ramp keeps dark enough to
  // carry it. An off-white mixed from the page background measured 3.87:1.
  onAccent: "#ffffff",
};
