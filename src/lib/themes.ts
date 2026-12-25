/**
 * Club accent colours.
 *
 * Presets rather than a colour picker, and that is the whole design decision.
 * A free hex field asks a golf secretary to solve contrast: they pick the pale
 * yellow from the club crest, and the accent text vanishes against the card it
 * sits on. Every preset here is generated on the same lightness curve as the
 * original orange and checked against the app's dark surfaces by test, so
 * whichever a club picks, the app stays readable.
 *
 * Only the primary accent changes. The fairway green stays: it is the colour
 * of the game rather than of any one club, and it carries meanings — advancing
 * rows, positive deltas — that shouldn't shift underneath a rebrand.
 */

/** Lightness stops, matched to the original orange ramp so every preset has
 *  the same weight at the same step. */
// Declared before contrastRatio is used by lightnessFor; hoisted function
// declarations below make the ordering safe.
const LIGHTNESS = [0.96, 0.89, 0.8, 0.68, 0.565, 0.48, 0.38, 0.26, 0.14];
const LIGHTNESS_LIGHT = [0.08, 0.16, 0.24, 0.33, 0.45, 0.6, 0.74, 0.87, 0.95];
const MIN_RAMP_GAP = 0.035;
const STEPS = [100, 200, 300, 400, 500, 600, 700, 800, 900];

export interface ThemePreset {
  key: string;
  name: string;
  /** Where the name comes from, so the list reads like golf and not like CSS. */
  blurb: string;
  hue: number;
  saturation: number;
  /**
   * Hand-tuned shades that bypass the generated ramp on the dark ground.
   *
   * Only the fairway green has these, and only because it is a fixed brand
   * colour that predates the ramp rather than a preset chosen from it. Running
   * it through the shared curve moved it from a deep forest green to a bright
   * mint — the curve puts step 500 at lightness 0.565 and the original sits at
   * 0.37 — which changed the colour of every advancing row in the app for
   * clubs that had chosen nothing.
   *
   * Dark ground only: these values are tuned for a dark page, and light mode
   * still generates, because a reversed hand-tuned ramp is not a light ramp.
   */
  fixedDarkScale?: Record<number, string>;
}

/**
 * ONE COLOUR A CLUB SUPPLIES (S0c, 8 Dec 2026). A preset or a typed hex both resolve to this, and a
 * `ThemePreset` already is one structurally, so no preset changes.
 */
export interface ClubColour {
  hue: number;
  saturation: number;
  /**
   * The colour exactly as typed, when the plan honours it (Albatross, after launch). Read ONLY for the
   * identity surface, the card's band; the ramps are built from hue and saturation as always.
   * Always a normalised `#rrggbb` (see `paletteOf`), so it is safe to write into a stylesheet.
   */
  exact?: string;
  /** Fairway's hand-tuned dark ramp. Honoured on the "stored" bar only: the sunlight bar solves every ramp. */
  fixedDarkScale?: Record<number, string>;
}

/**
 * Which contrast rules a palette is drawn under.
 *
 *  - "stored": today's floors (`contrastFloors`), every club today. Draws exactly what it always drew.
 *  - "sunlight": the outdoor bar (`outdoorBar`) is ENFORCED on every step a player reads, against the
 *    page, the card and the raised card: the shade is moved, never the hue. Albatross's palette, after
 *    launch (Ajay, 8 Dec: "Sunlight contrast is enforced before save by adjusting the shade").
 */
export type ContrastBar = "stored" | "sunlight";

/**
 * A club's palette: the three inputs of Ajay's 8 Dec ruling (a main colour, an accent, a light or dark
 * ground) plus the rules it is drawn under. Naming, once: the palette's MAIN is today's `accent*`
 * columns and `--color-accent*` tokens; the palette's ACCENT is today's `secondary*` columns and
 * `--color-accent-2*` tokens. Token names do not change.
 *
 * What a colour MEANS (under par, Live, Final, Saved, money owed to you, error, warning) is NOT in
 * here and cannot be: `semanticVars(ground)` takes no palette.
 */
export interface ClubPalette {
  main: ClubColour;
  /** Absent = TourneyHQ's default second colour. */
  accent?: ClubColour;
  ground: Appearance;
  bar: ContrastBar;
}

export const THEME_PRESETS: ThemePreset[] = [
  // Hue 182, between Ivy and Links. Aged bronze: the green a trophy goes when
  // nobody polishes it. Comfortably past MIN_HUE_SEPARATION from Fairway (31),
  // so a club can run it as the accent and keep green for meaning — which is
  // exactly why it is now the default.
  //
  // FIRST because it is the default, which is the rule this list follows: a
  // default a club has to scroll to find is a default in name only. It took
  // this slot from Sunset when the default moved.
  { key: "verdigris", name: "Verdigris", blurb: "Oxidised bronze — what a trophy does when nobody polishes it.", hue: 182, saturation: 0.68 },
  { key: "sunset", name: "Sunset", blurb: "Warm orange, and the original.", hue: 27, saturation: 0.88 },
  { key: "claret", name: "Claret", blurb: "Deep red, after the jug.", hue: 352, saturation: 0.62 },
  { key: "links", name: "Links", blurb: "Cool coastal blue.", hue: 205, saturation: 0.7 },
  { key: "chakra", name: "Chakra", blurb: "Deep navy, after the wheel at the heart of India's flag.", hue: 228, saturation: 0.62 },
  { key: "heather", name: "Heather", blurb: "Purple, like the rough at Gleneagles.", hue: 280, saturation: 0.45 },
  { key: "bunker", name: "Bunker", blurb: "Soft sand gold.", hue: 42, saturation: 0.72 },
  // THE GREENS SIT ON THE LEAF SIDE OF THE WHEEL (Ajay, 2026-10-10).
  //
  // TourneyHQ's green is the India-flag green, #138808 — hue 115. Ivy was 158,
  // Signal 137 and Fairway 151: the deep, blue-leaning greens, which beside
  // white read as a different flag altogether, and he does not want that look
  // anywhere in the product. So every green here now sits between Optic (78)
  // and 125, and `greens-are-leaf-greens.test.ts` sweeps the whole source for
  // a colour in the band this left. The KEYS are what a club's row stores and
  // none has changed, so a club that chose Ivy still has Ivy — a shade warmer.
  //
  // Hue 110: 14 from Signal, which the picker needs to tell them apart, and 5
  // from the flag's own green.
  { key: "ivy", name: "Ivy", blurb: "Clubhouse green — the deep leaf green of a well-kept course.", hue: 110, saturation: 0.62 },
  // Two borrowed from outside golf, because a club's identity often is.
  //
  // Signal is the bright playing green the newer golf apps use — vivid rather
  // than natural, and it reads at arm's length in sun, which is the whole
  // argument for it. It is deliberately a long way from Fairway and Ivy: those
  // are the colour of grass, this is the colour of a number lighting up.
  // Hue 124 since 2026-10-10 (it was 137): as far round as a green goes here,
  // and still 46 from Optic, so Floodlit's two colours read as two.
  { key: "signal", name: "Signal", blurb: "Bright playing green — a score lighting up, not a fairway.", hue: 124, saturation: 0.9 },
  // Violet is the developer-tool palette on a near-black page. No golf club
  // has ever been this colour, which is exactly why a society or a corporate
  // outing might pick it.
  { key: "violet", name: "Violet", blurb: "Cool violet on near-black — a day out, not a members' medal.", hue: 249, saturation: 0.88 },

  // ── Three bold ones, placed by where the wheel was actually empty ────────
  //
  // The eight above cluster: two greens 21 apart, two warm golds 15 apart, and
  // then a 95-degree hole with nothing in it at all. A club whose crest is
  // teal or magenta had to pick the nearest wrong thing, and a club that
  // wanted LOUD had only Signal.
  //
  // Each of these sits at the midpoint of a real gap rather than beside a
  // colour we already had — measured, not eyeballed. They are saturated on
  // purpose: the muted end of the wheel is well covered and none of it shouts.
  //
  // Hue 78, in the 95-degree hole between Bunker and Signal. Not a fairway
  // and not a sand — the yellow-green of an optic ball, which is the one
  // colour in golf chosen specifically to be impossible to lose.
  { key: "optic", name: "Optic", blurb: "The yellow-green of an optic ball — bred to be impossible to lose.", hue: 78, saturation: 0.92 },
  // Hue 316, in the 72-degree hole between Heather and Claret. The one week a
  // year a golf course is unapologetically pink.
  { key: "azalea", name: "Azalea", blurb: "Hot pink — the week the azaleas are out.", hue: 316, saturation: 0.88 },
];

/**
 * The fairway green, as a preset rather than a constant.
 *
 * It carries meaning the primary accent doesn't — advancing rows, positive
 * deltas, a match won — so it defaults to the colour of the game and most
 * clubs should leave it alone. But a club whose identity is *two* colours has
 * nowhere else to put the second one, and forcing green next to, say, a navy
 * and gold crest looks like a bug rather than a choice.
 */
export const FAIRWAY: ThemePreset = {
  key: "fairway",
  name: "Fairway",
  blurb: "The colour of the game — the default, and the safe answer.",
  // The India-flag green's hue since 2026-10-10. It was 151.
  hue: 115,
  saturation: 0.55,
  // A hand-tuned ramp, so a club that never touches this keeps a deep green
  // rather than the bright one the shared curve would generate. These are the
  // shades the app always drew, each turned to hue 115 at its own lightness —
  // which also lifts step 500 from 3.91:1 to 4.54:1 on the dark ground.
  fixedDarkScale: {
    100: "#e6f8e4",
    200: "#bfeebb",
    300: "#8dde85",
    400: "#56c74c",
    500: "#35932c",
    600: "#287821",
    700: "#1e5a19",
    800: "#143d10",
    900: "#0b2409",
  },
};

export const SECONDARY_PRESETS: ThemePreset[] = [FAIRWAY, ...THEME_PRESETS];

/**
 * Every palette, offered for either role.
 *
 * Fairway used to be a second colour only, so a club whose identity *is*
 * green could pick it as their supporting colour and not their main one —
 * which is the wrong way round for most golf clubs. Both lists are the same
 * list now; which one leads is the club's decision, not ours.
 */
export const ACCENT_PRESETS: ThemePreset[] = [
  ...THEME_PRESETS,
  /**
   * Fairway as the MAIN colour: the same green, on a generated ramp.
   *
   * Its hand-tuned dark shades exist so the SECOND colour never moved under a
   * club that had chosen nothing, and they sit at 3.9:1 on the dark ground —
   * fine for a ring round a birdie, not for the filled button, the links and
   * the selected tab a main colour paints. Leading, it is solved to the same
   * floors as every other main colour.
   */
  { key: FAIRWAY.key, name: FAIRWAY.name, blurb: FAIRWAY.blurb, hue: FAIRWAY.hue, saturation: FAIRWAY.saturation },
];

/**
 * THE DEFAULT PAIR IS THE ONLY ONE THAT PASSES ITS OWN OUTDOOR BAR.
 *
 * This app sets `SUNLIGHT_RATIO` at 7:1 and warns a club whose colours fall
 * under it, on the grounds that a score is read on a phone at arm's length in
 * direct sun. It then shipped a default that failed: `sunlightVerdict` on the
 * old pair — Sunset accent, Fairway secondary — returned `ok: false`, with the
 * accent at 6.97:1 and the secondary at 3.91:1.
 *
 * It was not close to an edge case either. Asked about every preset in the
 * list, the grader returned `ok: false` for ALL of them, because the Fairway
 * secondary is common to each and 3.91 fails on its own. So every club in the
 * product was being told, correctly, that its colours were dim in sunlight,
 * and the set of pairings that would have satisfied the warning was empty.
 *
 * Verdigris (10.09) with Optic (13.80) clears it on both, 104 degrees apart,
 * and both were already in the list — this is a change of DEFAULT, not new
 * colour. Every preset stays selectable and every club that has chosen one
 * keeps it; `themeForEvent` only falls back here when a club has stored no
 * key at all.
 *
 * WHY NOT A GREEN ACCENT, which reads more like golf: `--color-accent-2` is
 * the semantic colour, not decoration. It rings a birdie and an eagle on the
 * hole-by-hole card, marks the live dot, colours money owed TO you, and marks
 * a confirmed flight. Making the brand green and the secondary amber would
 * ring birdies in a caution colour. Cyan is chosen precisely because it is far
 * from the green that already means "good", so the two never compete.
 *
 * Sunset remains one click away in the picker for any club that wants it.
 */
export const DEFAULT_THEME = "verdigris";

/**
 * The default SECONDARY, declared here beside the accent rather than only
 * inside `DEFAULT_CLUB_THEME` further down.
 *
 * `secondaryFor` needs it, and `DEFAULT_CLUB_THEME` is declared after that
 * function — reaching forward for it is a use-before-define that lint refuses,
 * and hoisting the whole object up here would drag `DEFAULT_APPEARANCE` with
 * it. One named constant, read by both, keeps a single source without moving
 * anything else.
 */
export const DEFAULT_SECONDARY = "optic";

/**
 * A main colour a club may store: every one the picker offers.
 *
 * It read `THEME_PRESETS`, which is every main colour EXCEPT Fairway — and the
 * picker has offered Fairway as a main colour, and the "Parkland" scheme that
 * leads with it, since 2026-08-09 (`ACCENT_PRESETS`). So for two months a club
 * that clicked either was told "Unknown theme." by the save, and a row holding
 * it would have been drawn in the default teal by `themeFor`. Found 2026-10-10
 * by a capture script's control: six schemes photographed, five colours drawn.
 * Both readers now ask the list the picker draws from.
 */
export function isThemeKey(v: string): boolean {
  return ACCENT_PRESETS.some((t) => t.key === v);
}

/**
 * Falls back to THE DEFAULT, not to whatever happens to be first in the list.
 *
 * These were the same preset until the default moved, and the difference was
 * invisible for exactly that reason. With them apart, `?? THEME_PRESETS[0]`
 * means an unknown or missing key renders one colour while `DEFAULT_THEME`
 * says another — so a club whose stored key was retired would silently get a
 * different theme from a club with no key at all.
 */
export function themeFor(key: string | null | undefined): ThemePreset {
  return (
    ACCENT_PRESETS.find((t) => t.key === key) ??
    THEME_PRESETS.find((t) => t.key === DEFAULT_THEME) ??
    THEME_PRESETS[0]
  );
}

/** HSL to #rrggbb. Kept here rather than pulled in, so the palette has no
 *  dependency that could change its output between versions. */
export function hslToHex(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = ((h % 360) + 360) % 360 / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hp < 1) [r, g, b] = [c, x, 0];
  else if (hp < 2) [r, g, b] = [x, c, 0];
  else if (hp < 3) [r, g, b] = [0, c, x];
  else if (hp < 4) [r, g, b] = [0, x, c];
  else if (hp < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = l - c / 2;
  const to = (v: number) =>
    Math.round(Math.min(255, Math.max(0, (v + m) * 255)))
      .toString(16)
      .padStart(2, "0");
  return `#${to(r)}${to(g)}${to(b)}`;
}

/* ── Ground: the surfaces a club's colour has to survive on ──────────────── */

/**
 * Light or dark. Everything in the interface is drawn from tokens, so this is
 * a token swap rather than a second stylesheet — no component knows which one
 * it's rendering on.
 *
 * `auto` follows the device. It exists mostly for the course: a phone set to
 * follow daylight will already be in light mode by the time it's carried onto
 * the first tee, which is where the contrast is hardest to win.
 */
export type Appearance = "dark" | "light" | "auto";

export const APPEARANCES: Array<{ key: Appearance; name: string; blurb: string }> = [
  { key: "dark", name: "Dark", blurb: "Clubhouse at dusk. Easy on the eyes indoors and at night." },
  { key: "light", name: "Light", blurb: "Paper white. Much easier to read outdoors in bright sun." },
  { key: "auto", name: "Follow the device", blurb: "Dark indoors, light in daylight — whatever the phone is set to." },
];

export function isAppearance(v: string): v is Appearance {
  return v === "dark" || v === "light" || v === "auto";
}

export const DEFAULT_APPEARANCE: Appearance = "dark";

/**
 * The appearance a NEW club is created with — the schema's column default.
 *
 * Not the same thing as `DEFAULT_APPEARANCE` above, which is the fallback for
 * a value nobody can read and for pages with no club at all. The picker's
 * "Back to default" used that one, and so put a club on Dark when no new club
 * starts there: a new club follows the device. Pinned to `schema.prisma` in
 * `themes.test.ts`, so the two cannot drift.
 */
export const NEW_CLUB_APPEARANCE: Appearance = "auto";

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

export function groundFor(appearance: "dark" | "light"): Ground {
  return appearance === "light" ? LIGHT_GROUND : DARK_GROUND;
}

/**
 * Minimum contrast each step has to clear, and against what.
 *
 * Only the shades used as foreground carry a requirement. On a dark ground
 * those are the light end of the ramp; on a light ground they're the dark end.
 * The ramp reverses between the two (see `rampFor`), so the same step numbers
 * carry the same *role* either way and this table doesn't move.
 */
function contrastFloors(ground: Ground, bar: ContrastBar): Record<number, { ratio: number; against: string[] }> {
  if (bar === "sunlight") {
    // The outdoor bar, read from the ONE function the warning reads, so the warning's bar and the
    // enforcer's bar cannot drift. Each step is judged against every surface a club's text sits on:
    // the page, the card, and the raised card (`--color-surface-2`, the hardest on dark). Step 400
    // keeps its stricter indoor floor where that is higher, so 400 and 500 stay two colours.
    const bar7 = outdoorBar(ground);
    const against = [ground.bg, ground.surface, surfaceTwo(ground)];
    return {
      300: { ratio: bar7, against },
      400: { ratio: Math.max(5.5, bar7), against },
      500: { ratio: bar7, against },
    };
  }
  return {
    300: { ratio: 4.5, against: [ground.surface] }, // text, on the card surface
    // 400 is the accent *text* token and 500 the accent *UI* token, so 400
    // carries the stricter bar. That is also what keeps them apart: held to
    // the same floor, both get solved to exactly it and land on the same
    // colour — which happened to bunker and every hue near 35°, making the
    // 400/500 hover states invisible.
    400: { ratio: 5.5, against: [ground.bg] },
    // 500 was held to 3:1 as a "buttons and borders" colour. It isn't one:
    // .btn-primary and .btn-ghost both render label text in it at normal size,
    // so it is read as text and owes the text ratio.
    500: { ratio: 4.5, against: [ground.bg] },
  };
}

/** `a` mixed `pct`% into `b`, channel by channel in sRGB, as `color-mix(in srgb, a pct%, b)` paints it. */
function mixHex(a: string, pct: number, b: string): string {
  const ch = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  const out = [0, 1, 2].map((i) => Math.round(ch(a, i) * (pct / 100) + ch(b, i) * (1 - pct / 100)));
  return `#${out.map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

/** The raised card, `--color-surface-2`, as a hex (the stylesheet writes it as a mix, below). */
function surfaceTwo(ground: Ground): string {
  return mixHex(ground.text, 6, ground.surface);
}

/**
 * The lightness curve for a ground.
 *
 * Reversed for light mode, and that reversal is the whole trick. In this
 * interface the low steps are foreground and the high steps are background —
 * `--color-accent-300` is text, `--color-accent-900` is a tint behind a card.
 * On a dark ground foreground means light; on a light ground it means dark. So
 * reading the same curve backwards keeps every token's meaning intact and
 * leaves every component untouched.
 */
function rampFor(ground: Ground): number[] {
  return ground.key === "light" ? LIGHTNESS_LIGHT : LIGHTNESS;
}

/**
 * Not simply the dark curve reversed.
 *
 * A straight reversal put the foreground steps at 0.38–0.565, which on paper
 * clears 4.5:1 only after the solver drags every one of them down to exactly
 * the floor — so every club colour came out at an identical weight and the
 * ramp did no work at all. This curve runs darker through the foreground so
 * the designed spacing survives and the solver is the exception rather than
 * the rule.
 */

/**
 * The lightness a hue needs to clear its contrast floor.
 *
 * A fixed lightness ramp does *not* guarantee contrast, which is the thing a
 * hue sweep found and intuition missed: blue contributes only 7% of perceived
 * luminance, so pure blue at the orange's lightness lands at 2.3:1 — nowhere
 * near the 3:1 a button needs. Raising lightness globally doesn't fix it
 * either; it washes out every other hue to rescue one band.
 *
 * So lightness is solved per hue instead, and only ever upward: hues that
 * already clear the floor keep the designed ramp exactly, and the blues get
 * lifted until they're legible. Consistency yields to readability precisely
 * where the two disagree.
 */
function lightnessFor(
  hue: number,
  saturation: number,
  step: number,
  base: number,
  ground: Ground,
  bar: ContrastBar,
): number {
  const floor = contrastFloors(ground, bar)[step];
  if (!floor) return base;
  // Which way is "more contrast" depends on the ground: away from a dark page
  // means lighter, away from a light one means darker. Searching the wrong way
  // would drive the colour *into* the background it has to stand out from.
  const away = ground.key === "light" ? "darker" : "lighter";
  // Against several surfaces, the one that needs the furthest move decides: contrast only grows
  // in the direction searched, so the furthest answer clears every surface the nearer ones do.
  const each = floor.against.map((against) => solveLightness(hue, saturation, base, against, floor.ratio, away));
  return away === "lighter" ? Math.max(...each) : Math.min(...each);
}

/**
 * The same solve, for a palette that is not a 100–900 ramp.
 *
 * `lightnessFor` reads its floor out of `contrastFloors`, a table about accent
 * STEPS, so nothing outside the step ramp could ever reach the search. The
 * marketing page is exactly that case: its own hues, its own token names, and
 * the same need to have a lightness proved against a background rather than
 * picked by eye. `landing-palette.ts` drives this directly.
 *
 * Returns `base` untouched when it already clears, so a designed weight only
 * moves when it has to. When even the extreme cannot reach `ratio` it returns
 * that extreme, which is the best the hue allows rather than a throw — the
 * same behaviour the ramp has always had, and the caller's own test is what
 * says whether the result is good enough.
 */
export function solveLightness(
  hue: number,
  saturation: number,
  base: number,
  against: string,
  ratio: number,
  away: "lighter" | "darker",
): number {
  if (contrastRatio(hslToHex(hue, saturation, base), against) >= ratio) return base;
  let stay = base;
  let go = away === "darker" ? 0 : 1;
  // Binary search. 24 iterations resolves far finer than 8-bit colour.
  for (let i = 0; i < 24; i += 1) {
    const mid = (stay + go) / 2;
    if (contrastRatio(hslToHex(hue, saturation, mid), against) >= ratio) go = mid;
    else stay = mid;
  }
  return go;
}

/**
 * Ramps already solved, per ground. The console layout asks for a club's theme AND its card on every request, and both
 * read the same ramps: solving one is a search of up to 24 steps per floor, and the answer is fixed by the colour, the
 * ground and the bar. Bounded, because a typed colour is free text; keyed by the ground OBJECT, so a test's own ground
 * never reads the app's.
 */
const RAMPS_KEPT = 256;
const rampsKept = new WeakMap<Ground, Map<string, Record<number, string>>>();

/**
 * The full 100–900 ramp for a preset, keyed by step. A copy each time: the kept ramp is never handed out.
 *
 * Defaults to the dark ground and the stored bar so every existing caller keeps its behaviour.
 * On the "sunlight" bar a hand-tuned ramp is not honoured: the bar is enforced, so it is solved.
 */
export function themeScale(
  preset: ClubColour | ThemePreset,
  ground: Ground = DARK_GROUND,
  bar: ContrastBar = "stored",
): Record<number, string> {
  if (bar === "stored" && ground.key === "dark" && preset.fixedDarkScale) return { ...preset.fixedDarkScale };
  let kept = rampsKept.get(ground);
  if (!kept) rampsKept.set(ground, (kept = new Map()));
  const key = `${preset.hue}|${preset.saturation}|${bar}`;
  let solved = kept.get(key);
  if (!solved) {
    if (kept.size >= RAMPS_KEPT) kept.clear();
    kept.set(key, (solved = solveScale(preset, ground, bar)));
  }
  return { ...solved };
}

function solveScale(preset: ClubColour | ThemePreset, ground: Ground, bar: ContrastBar): Record<number, string> {
  const ramp = rampFor(ground);
  const solved = STEPS.map((step, i) =>
    lightnessFor(preset.hue, preset.saturation, step, ramp[i], ground, bar),
  );

  // Solving each step against its own floor can reorder the ramp: 400 carries
  // a stricter bar than 500, and on a yellow it gets dragged past 300. A ramp
  // that doubles back makes hover states look like glitches, so ordering is
  // restored here rather than hoped for.
  //
  // The repair only ever moves a step *away* from the background — lighter on
  // a dark ground, darker on a light one — which is the direction that adds
  // contrast. So no step can be pushed below the floor it was just solved to.
  // Walking from the background end toward the foreground end means each fix
  // propagates instead of fighting the next one.
  const away = ground.key === "light" ? -1 : 1;
  for (let i = solved.length - 2; i >= 0; i -= 1) {
    const wanted = solved[i + 1] + away * MIN_RAMP_GAP;
    solved[i] = away > 0 ? Math.max(solved[i], wanted) : Math.min(solved[i], wanted);
  }

  const out: Record<number, string> = {};
  STEPS.forEach((step, i) => {
    out[step] = hslToHex(preset.hue, preset.saturation, clamp01(solved[i]));
  });
  return out;
}

/** Smallest lightness difference that still reads as two colours. */

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

/*
 * `themeVars(key)`, `resolvedThemeVars(key, hex)` and `sunlightCheckFor(key, hex)` were deleted in S0c
 * (8 Dec 2026): one-colour, no-ground twins of `themeVarsFor` / `sunlightCheck` with no caller outside
 * their own tests. Their cells now ask `themeVarsFor` and `sunlightCheck(resolveTheme(...))`.
 */

/* ── Contrast, so the presets can be proven rather than eyeballed ────────── */

export function relativeLuminance(hex: string): number {
  const v = hex.replace("#", "");
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const r = channel(parseInt(v.slice(0, 2), 16));
  const g = channel(parseInt(v.slice(2, 4), 16));
  const b = channel(parseInt(v.slice(4, 6), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** The app's dark page background, which accent text has to survive. */
export const APP_BG = "#16181a";
/** Card surfaces sit slightly lighter than the page. */
export const APP_SURFACE = "#1d2022";

/* ── A club's own colour ─────────────────────────────────────────────────── */

/** #rgb or #rrggbb to HSL. Null for anything that isn't a colour. */
export function hexToHsl(hex: string): { h: number; s: number; l: number } | null {
  const raw = hex.trim().replace(/^#/, "");
  const full =
    raw.length === 3 ? raw.split("").map((c) => c + c).join("") : raw.length === 6 ? raw : null;
  if (!full || !/^[0-9a-fA-F]{6}$/.test(full)) return null;

  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === r) h = 60 * (((g - b) / d) % 6);
  else if (max === g) h = 60 * ((b - r) / d + 2);
  else h = 60 * ((r - g) / d + 4);
  return { h: ((h % 360) + 360) % 360, s: Math.min(1, s), l };
}

/**
 * A club's own colour, rebuilt as a usable ramp.
 *
 * Takes the hue and saturation the club chose and discards the lightness,
 * replacing it with the same curve every preset uses. That is what makes an
 * open colour field safe: contrast is driven almost entirely by lightness, so
 * fixing the ramp keeps every shade legible whatever hue arrives. A club that
 * enters its pale crest yellow gets that yellow's hue at a workable weight,
 * rather than accent text that vanishes into the card behind it.
 *
 * Saturation is floored so a near-grey brand colour still reads as an accent
 * rather than disappearing into the interface chrome.
 */
export function customPreset(hex: string): ThemePreset | null {
  const hsl = hexToHsl(hex);
  if (!hsl) return null;
  return {
    key: "custom",
    name: "Custom",
    blurb: "Your club's own colour.",
    hue: hsl.h,
    saturation: Math.max(0.25, Math.min(0.95, hsl.s)),
  };
}

/** Resolve a stored theme, honouring a club's custom colour when set. */
export function resolveTheme(themeKey: string | null | undefined, customHex: string): ThemePreset {
  if (themeKey === "custom") {
    const p = customPreset(customHex);
    if (p) return p;
  }
  return themeFor(themeKey);
}

/* ── The second colour ───────────────────────────────────────────────────── */

/*
 * `FAIRWAY`, `SECONDARY_PRESETS` and `ACCENT_PRESETS` are declared at the top
 * of this file, beside `THEME_PRESETS`: `isThemeKey` and `themeFor` read the
 * list of colours that can lead, and lint refuses a use before its definition.
 */

/**
 * How far apart two hues must sit to read as two colours rather than one
 * slightly-off colour. Below this a leaderboard's accent and its "advancing"
 * marker start to look like a rendering fault.
 */
export const MIN_HUE_SEPARATION = 24;

export interface ThemePair {
  key: string;
  name: string;
  blurb: string;
  accentKey: string;
  secondaryKey: string;
}

/**
 * Ready-made two-colour schemes.
 *
 * Picking two colours that work together is a design job, and an organizer
 * opening the club settings on a Tuesday evening did not sign up for one.
 * These are pairs that are known to hold apart — every one is checked against
 * MIN_HUE_SEPARATION by a test, so a combination that clashes cannot ship.
 *
 * They are a starting point, never a restriction: the individual pickers stay,
 * and a club with its own crest colours can still set both by hand, including
 * a custom hex.
 */
export const THEME_PAIRS: ThemePair[] = [
  /* ── Sun-ready: the ones that hold up on a phone outdoors ───────────────
   *
   * Measured 2026-09-21, and the measurement is the reason this group exists.
   * On the DARK ground — which is what `auto` resolves to, and `auto` is the
   * default — only 30 of the 144 accent/secondary combinations clear
   * SUNLIGHT_RATIO, and they come from just six colours: Verdigris, Bunker,
   * Ivy, Signal, Optic and Fairway. Every blue, red, purple and pink is dim
   * out there. On the LIGHT ground all 144 clear it.
   *
   * Before this group, ALL SIX of the curated pairs failed on dark. So the one
   * feature aimed at an organizer who did not want to do design work was
   * recommending six schemes that are hard to read on the course, with nothing
   * on the cards saying so — the app's own default, Verdigris + Optic, was not
   * even offered as a pair. That is what Ajay asked about: "warn organizer if
   * they select any theme and it is not recommended for the mobile to use it
   * in the sun while playing golf."
   *
   * These are not a restriction and the rest of the list is not deprecated: a
   * club on Light mode can take any pair below and be perfectly legible. What
   * changed is that the picker now says which is which, per card, before the
   * click rather than after it.
   */
  {
    key: "tournament",
    name: "Tournament",
    blurb: "The app's own colours — built to be read in full sun.",
    accentKey: "verdigris",
    secondaryKey: "optic",
  },
  {
    key: "woodland",
    name: "Woodland",
    blurb: "Deep clubhouse green over sand.",
    accentKey: "ivy",
    secondaryKey: "bunker",
  },
  {
    key: "floodlit",
    name: "Floodlit",
    blurb: "Playing green and optic yellow. Loud, and legible at arm's length.",
    accentKey: "signal",
    secondaryKey: "optic",
  },
  {
    key: "desert",
    name: "Desert",
    blurb: "Sand gold over oxidised bronze.",
    accentKey: "bunker",
    secondaryKey: "verdigris",
  },
  {
    key: "openweek",
    name: "Open Week",
    blurb: "Optic yellow on clubhouse green — impossible to miss.",
    accentKey: "optic",
    secondaryKey: "ivy",
  },

  /* ── The traditional schemes ────────────────────────────────────────────
   *
   * Every one of these is a genuine club look and none is going anywhere. All
   * of them are dim on the dark ground and all of them are fine on the light
   * one, which the card now says.
   */
  {
    key: "classic",
    name: "Classic",
    blurb: "Warm orange on clubhouse green. The app's original.",
    accentKey: "sunset",
    secondaryKey: "fairway",
  },
  {
    key: "championship",
    name: "Championship",
    blurb: "Claret and gold, after the jug.",
    accentKey: "claret",
    secondaryKey: "bunker",
  },
  {
    key: "coastal",
    name: "Coastal",
    blurb: "Links blue with sand.",
    accentKey: "links",
    secondaryKey: "bunker",
  },
  {
    key: "parkland",
    name: "Parkland",
    blurb: "Deep green led, warmed with orange.",
    accentKey: "fairway",
    secondaryKey: "sunset",
  },
  {
    key: "heathland",
    name: "Heathland",
    blurb: "Heather purple over ivy.",
    accentKey: "heather",
    secondaryKey: "ivy",
  },
  {
    key: "morning",
    name: "Morning",
    blurb: "Sand gold against coastal blue.",
    accentKey: "bunker",
    secondaryKey: "links",
  },
  {
    key: "tiranga",
    name: "Tiranga",
    blurb: "Navy and India green; the saffron is TourneyHQ's own flag.",
    accentKey: "chakra",
    secondaryKey: "fairway",
  },

  /* ── Bold ────────────────────────────────────────────────────────────────
   *
   * For a society day, a corporate outing or a club that simply does not want
   * to look like a club. Both are dim on the dark ground — saturated colour at
   * the far end of the wheel is exactly what sunlight takes apart — and both
   * are fine on Light, which is the remedy the picker offers.
   */
  {
    key: "azalea-week",
    name: "Azalea Week",
    blurb: "Hot pink and sand, for the one week a course is unapologetically pink.",
    accentKey: "azalea",
    secondaryKey: "bunker",
  },
  {
    key: "midnight",
    name: "Midnight",
    blurb: "Cool violet with a green that lights up. Nothing like a members' medal.",
    accentKey: "violet",
    secondaryKey: "signal",
  },
];

/** The pair a club's current two colours match, or null if they've gone their own way. */
export function pairFor(accentKey: string, secondaryKey: string): ThemePair | null {
  return (
    THEME_PAIRS.find((p) => p.accentKey === accentKey && p.secondaryKey === secondaryKey) ?? null
  );
}

/**
 * Falls back to the DEFAULT secondary, for the same reason `themeFor` does.
 * It returned FAIRWAY unconditionally, which was the default until it stopped
 * being one — leaving an unknown key rendering the 3.91:1 green the default
 * moved away from.
 */
export function secondaryFor(key: string | null | undefined): ThemePreset {
  return (
    SECONDARY_PRESETS.find((t) => t.key === key) ??
    SECONDARY_PRESETS.find((t) => t.key === DEFAULT_SECONDARY) ??
    FAIRWAY
  );
}

export function resolveSecondary(key: string | null | undefined, hex: string): ThemePreset {
  if (key === "custom") {
    const p = customPreset(hex);
    if (p) return p;
  }
  return secondaryFor(key);
}

/* ── A club's whole theme ────────────────────────────────────────────────── */

/**
 * Everything an organization can set about how the app looks.
 *
 * Stored as five short strings rather than a blob so each one can be validated
 * on its own and a bad value for one can't take the rest of the theme down.
 */
export interface ClubTheme {
  accentKey: string;
  accentHex: string;
  secondaryKey: string;
  secondaryHex: string;
  appearance: Appearance;
}

/**
 * The secondary moves with the accent, and it is the half that was failing.
 *
 * FAIRWAY sits at 3.91:1 on the dark ground — under the 7:1 this app asks of
 * itself, and common to every preset, which is why no pairing in the product
 * passed. `--color-accent-2` is not decoration: it rings birdies and eagles,
 * marks the live dot and colours money owed to you, so it is exactly the token
 * that has to survive being read outdoors.
 *
 * Optic keeps that meaning green-adjacent while clearing the bar at 13.80.
 * FAIRWAY stays exported and stays in `SECONDARY_PRESETS`, so any club can
 * pick it back.
 */
export const DEFAULT_CLUB_THEME: ClubTheme = {
  accentKey: DEFAULT_THEME,
  accentHex: "",
  secondaryKey: DEFAULT_SECONDARY,
  secondaryHex: "",
  appearance: DEFAULT_APPEARANCE,
};

/** Every custom property a theme sets, for one ground. */
export function themeVarsFor(theme: ClubTheme, ground: Ground): Record<string, string> {
  return clubVars(paletteOf(theme, "stored"), ground);
}

/** The same token set, from two presets directly — the picker's preview and the styleguide's route. */
export function varsForPresets(accentPreset: ThemePreset, secondaryPreset: ThemePreset, ground: Ground): Record<string, string> {
  return clubVars({ main: accentPreset, accent: secondaryPreset, ground: ground.key, bar: "stored" }, ground);
}

/* ── The palette: one input, one derivation (S0c, 8 Dec 2026) ─────────────── */

/**
 * Contrast that holds up outdoors.
 *
 * WCAG's 4.5:1 is an indoor number — it assumes an office, not a phone held at
 * arm's length in direct sun with the screen half mirror. Sunlight raises the
 * effective black level enormously, which compresses every ratio: a colour
 * that clears 4.5:1 on a desk can be genuinely unreadable on the 14th tee.
 *
 * 7:1 is WCAG's own enhanced threshold and the closest published bar to the
 * conditions this app is actually used in, so it's what the outdoor check
 * asks for. Below it the app still works; it just warns, because a club that
 * picks its colours indoors deserves to know how they'll behave outdoors.
 */
export const SUNLIGHT_RATIO = 7;

/** The least contrast a card's lit cell and band ring may have against the card (a non-text edge). */
export const CARD_EDGE_RATIO = 1.5;

/** `#rgb` or `#rrggbb`, normalised to lower-case `#rrggbb`; null for anything else. */
function normalHex(raw: string): string | null {
  const v = raw.trim().replace(/^#/, "").toLowerCase();
  const full = v.length === 3 ? v.split("").map((c) => c + c).join("") : v;
  return /^[0-9a-f]{6}$/.test(full) ? `#${full}` : null;
}

/**
 * A stored theme as a palette. `bar` is REQUIRED so no caller can forget which rules apply.
 *
 * On the "sunlight" bar a typed main colour keeps its exact shade for the band (`exact`); on "stored"
 * it does not, so every club today draws what it always drew.
 */
export function paletteOf(theme: ClubTheme, bar: ContrastBar): ClubPalette {
  const main: ClubColour = { ...resolveTheme(theme.accentKey, theme.accentHex) };
  if (bar === "sunlight" && theme.accentKey === "custom") {
    const exact = normalHex(theme.accentHex);
    if (exact && hexToHsl(exact)) main.exact = exact;
  }
  return {
    main,
    accent: resolveSecondary(theme.secondaryKey, theme.secondaryHex),
    ground: theme.appearance,
    bar,
  };
}

/** One shade the enforcer moved: what the club sees as "before and after" on the palette screen. */
export interface ShadeAdjustment {
  /** "main 300", "accent 500", "band". */
  role: string;
  ground: "dark" | "light";
  /** The shade as supplied (the band) or as designed on the stored bar (a ramp step). */
  from: string;
  /** The shade that is drawn. */
  to: string;
  ratioBefore: number;
  ratioAfter: number;
  /** The surface (or, for the band, the words) the ratio is measured against. */
  against: string;
}

/** Meaning depends on the ground and nothing else, so each ground's is worked out once. */
const meaningKept = new WeakMap<Ground, Readonly<Record<string, string>>>();

/**
 * WHAT A COLOUR MEANS, built from the ground ALONE (UI/UX Lead's table, 8 Dec 2026; Ajay's ruling:
 * "Score, error, warning and Live/Final colours are fixed on every club").
 *
 * The signature takes no palette, so no club input can reach a value here; the only input is the
 * club's light-or-dark choice, which is allowed to vary. Three hues mean something and ink is the
 * fourth voice: green = good, now, under par (Fairway's step 300 on that ground, `#8dde85` dark,
 * `#215f1c` light, for words and marks alike); red = wrong; amber = check this; ink = settled, or
 * over par. No meaning rests on colour alone: every use carries a shape and a word as well.
 *
 * The lit Now cell counts as meaning: Fairway's light step 700, `#9ee198`, on both grounds (K8,
 * named here: the UI/UX picture's own cell), words `#0b2009`. `--color-ring` is the under-par green.
 * `meaning-is-not-a-club-colour.test.ts` holds every name in `SEMANTIC_TOKENS` to this function.
 */
export function semanticVars(ground: Ground): Readonly<Record<string, string>> {
  const known = meaningKept.get(ground);
  if (known) return known;
  const good = themeScale(FAIRWAY, ground)[300];
  const { hi, onHi } = litCell();
  const meaning = Object.freeze({
    "--color-good": good,
    "--color-good-mark": good,
    "--color-good-bg": `color-mix(in srgb, ${good} 12%, ${ground.surface})`,
    "--color-score-under": good,
    "--color-score-over": ground.text,
    "--color-live": good,
    "--color-final": ground.text,
    "--color-saved": good,
    "--color-money-in": good,
    "--color-danger": ground.danger,
    "--color-danger-bg": ground.dangerBg,
    "--color-warning": ground.warning,
    "--color-ring": good,
    "--color-hi": hi,
    "--color-on-hi": onHi,
  });
  meaningKept.set(ground, meaning);
  return meaning;
}

/** Every token that carries meaning, in the order `semanticVars` writes them (a literal: module order; held equal by test). */
export const SEMANTIC_TOKENS: readonly string[] = [
  "--color-good",
  "--color-good-mark",
  "--color-good-bg",
  "--color-score-under",
  "--color-score-over",
  "--color-live",
  "--color-final",
  "--color-saved",
  "--color-money-in",
  "--color-danger",
  "--color-danger-bg",
  "--color-warning",
  "--color-ring",
  "--color-hi",
  "--color-on-hi",
];

/**
 * The semantic tokens production's stylesheet already carries, at their unchanged values. Every other
 * name in `SEMANTIC_TOKENS` is drawn only under the card's scope (`the-card-look-is-scoped`).
 */
export const SEMANTIC_TOKENS_IN_THEME_CSS = ["--color-danger", "--color-danger-bg", "--color-warning"] as const;

let litCellMemo: { hi: string; onHi: string } | null = null;

/**
 * The lit cell (Now, the row to award) and its words: Fairway's, searched once.
 *
 * The cell's EDGE against the card is what the eye must find in sunlight: the spec's lightness (step
 * 700 on the light ramp, `#9ee198`: 1.52:1 on white, where 800 was 1.23) when it clears
 * CARD_EDGE_RATIO, else the same hue a point of lightness away at a time. The words (light step 100,
 * or the light ground's text) must clear 7 on it. Ground-independent: the cell does not invert.
 */
function litCell(): { hi: string; onHi: string } {
  if (litCellMemo) return litCellMemo;
  const fairwayLight = themeScale(FAIRWAY, LIGHT_GROUND);
  const candidates = [fairwayLight[700]];
  for (let d = 0; d <= 44; d += 1) {
    for (const l of d === 0 ? [74] : [74 - d, 74 + d]) {
      if (l >= 30 && l <= 98) candidates.push(hslToHex(FAIRWAY.hue, FAIRWAY.saturation, l / 100));
    }
  }
  const lit = candidates.map((hex) => {
    const words = contrastRatio(fairwayLight[100], hex) >= 7 ? fairwayLight[100] : LIGHT_GROUND.text;
    const ok = contrastRatio(hex, LIGHT_GROUND.surface) >= CARD_EDGE_RATIO && contrastRatio(words, hex) >= 7;
    return { hex, words, ok };
  });
  const found = lit.find((c) => c.ok) ?? lit[0];
  litCellMemo = { hi: found.hex, onHi: found.words };
  return litCellMemo;
}

/** The muted words on the band: 85% of the band's words over the band. */
const BAND_MUTED_PERCENT = 85;

/**
 * The weaker of the words' and the muted words' contrast on a band. The muted mix is rounded to
 * whole channels as the browser paints it, so a band solved to the edge is not 6.99 on screen.
 */
function bandWordsRatio(words: string, band: string): number {
  return Math.min(contrastRatio(words, band), contrastRatio(mixHex(words, BAND_MUTED_PERCENT, band), band));
}

/** The words a band takes: white where white and its muted form clear 7, else the light ground's ink. */
function bandWords(band: string): { words: string; ratio: number } | null {
  for (const words of [LIGHT_GROUND.onAccent, LIGHT_GROUND.text]) {
    const ratio = bandWordsRatio(words, band);
    if (ratio >= SUNLIGHT_RATIO) return { words, ratio };
  }
  return null;
}

/**
 * The band. On the stored bar, and on the sunlight bar with no typed colour, it is the main colour's
 * light step 200 with white words (#1492's design). With a typed colour (`exact`, sunlight bar) it is
 * THAT colour when white or near-black words clear 7 on it; otherwise its lightness moves the shorter
 * way, in steps of half a point, until one does. The hue never moves. Returned with its adjustment.
 */
function bandFor(main: ClubColour, bar: ContrastBar): { band: string; onBand: string; moved: { from: string; before: number; after: number } | null } {
  if (bar !== "sunlight" || !main.exact) {
    return { band: themeScale(main, LIGHT_GROUND, bar)[200], onBand: LIGHT_GROUND.onAccent, moved: null };
  }
  const exact = main.exact;
  const asIs = bandWords(exact);
  if (asIs) return { band: exact, onBand: asIs.words, moved: null };
  const hsl = hexToHsl(exact)!;
  const before = Math.max(bandWordsRatio(LIGHT_GROUND.onAccent, exact), bandWordsRatio(LIGHT_GROUND.text, exact));
  for (let d = 1; d <= 200; d += 1) {
    for (const l of [hsl.l - d * 0.005, hsl.l + d * 0.005]) {
      if (l < 0 || l > 1) continue;
      const hex = hslToHex(hsl.h, hsl.s, l);
      const w = bandWords(hex);
      if (w) return { band: hex, onBand: w.words, moved: { from: exact, before, after: w.ratio } };
    }
  }
  // Unreachable (black takes white words at 21:1); kept so the type is total.
  return { band: "#000000", onBand: LIGHT_GROUND.onAccent, moved: { from: exact, before, after: 21 } };
}

/** The weakest ratio a shade reaches against the surfaces its step is judged on, and which surface. */
function worstAgainst(hex: string, step: number, ground: Ground): { ratio: number; against: string } {
  const surfaces = contrastFloors(ground, "sunlight")[step]?.against ?? [ground.bg];
  let worst = { ratio: Infinity, against: ground.bg };
  for (const s of surfaces) {
    const r = contrastRatio(hex, s);
    if (r < worst.ratio) worst = { ratio: r, against: s };
  }
  return worst;
}

/** The palette's two colours; a club with no second one has TourneyHQ's. */
function coloursOf(palette: ClubPalette): { main: ClubColour; accent: ClubColour } {
  return { main: palette.main, accent: palette.accent ?? secondaryFor(DEFAULT_SECONDARY) };
}

/**
 * THE CLUB'S STYLESHEET TOKENS, and nothing else (`themeCss`, the picker's preview). Every page of the console, the player
 * app and the live board asks for these on every request, so the card's roles are NOT worked out here: #1556's first draft
 * built them too and threw them away, which doubled the cost. `theme-css-does-no-extra-work.test.ts` counts the work.
 *
 * On the "stored" bar these are the same statements in the same order as before S0c, byte for byte
 * (`stored-themes-are-byte-identical.test.ts`).
 */
function clubVars(palette: ClubPalette, ground: Ground): Record<string, string> {
  const colours = coloursOf(palette);
  const accent = themeScale(colours.main, ground, palette.bar);
  const secondary = themeScale(colours.accent, ground, palette.bar);
  const meaning = semanticVars(ground);
  const fixed: Record<string, string> = {};
  for (const k of SEMANTIC_TOKENS_IN_THEME_CSS) fixed[k] = meaning[k];

  const vars: Record<string, string> = {
    "--color-accent": accent[500],
    "--color-accent-2": secondary[500],
    "--color-bg": ground.bg,
    "--color-surface": ground.surface,
    "--color-text": ground.text,
    "--color-divider": `color-mix(in srgb, ${ground.text} 16%, transparent)`,
    // Danger, its tint and warning: meaning, from the ground alone, at their unchanged values.
    ...fixed,
    "--color-on-accent": ground.onAccent,
    /**
     * Muted label text, and the surface one step above the card.
     *
     * Both were being ASKED FOR long before they existed — eight components
     * each wrote `var(--color-text-muted)` and `var(--color-surface-2)`
     * against nothing. Derived from `--color-text` and `--color-surface` so
     * they follow the club's theme and reverse with the ground on their own,
     * which is the property the hard-coded fallbacks they carried did not
     * have.
     *
     * It began as the weight `.text-muted` already used, so the class and the
     * inline callers now name one value instead of two.
     */
    //
    // 68%, NOT the 62% it started at. 62% cleared the plain card and failed on
    // the app's own tinted surfaces: muted text sits on a 12% accent tint in a
    // selected option, and across every palette and tints up to 16% it read
    // 4.37:1 at worst on the dark ground and 4.07:1 on the light. 68% is the
    // first weight that clears both with margin — 4.92 and 4.83.
    "--color-text-muted": `color-mix(in srgb, ${ground.text} ${ground.mutedWeight}%, transparent)`,
    "--color-surface-2": `color-mix(in srgb, ${ground.text} 6%, ${ground.surface})`,
  };
  STEPS.forEach((step, i) => {
    vars[`--color-accent-${step}`] = accent[step];
    vars[`--color-accent-2-${step}`] = secondary[step];
    vars[`--color-neutral-${step}`] = ground.neutrals[i];
  });
  return vars;
}

/**
 * THE CARD'S ROLES, plus every meaning token (`cardCss`), drawn only under the card's scope.
 *
 * The band and its words are solved on the LIGHT ground's ramp whatever the page is: the band does not invert (UI/UX spec
 * 6 Dec, section 0.8).
 */
function cardRoles(palette: ClubPalette, ground: Ground): Record<string, string> {
  const { band, onBand } = bandFor(palette.main, palette.bar);
  // The band's ring: 18% of the band's words, raised in steps of 2 for a pale band until the ring
  // keeps CARD_EDGE_RATIO against the dark card (the UI/UX Lead accepted 1.64 for Tiranga's 18%).
  let bandLinePercent = 18;
  while (bandLinePercent < 60 && contrastRatio(mixHex(onBand, bandLinePercent, band), DARK_GROUND.surface) < CARD_EDGE_RATIO) {
    bandLinePercent += 2;
  }
  const link = themeScale(palette.main, ground, palette.bar)[200];
  return {
    "--color-band": band,
    "--color-on-band": onBand,
    "--color-on-band-muted": `color-mix(in srgb, ${onBand} ${BAND_MUTED_PERCENT}%, ${band})`,
    "--color-band-line": `color-mix(in srgb, ${onBand} ${bandLinePercent}%, transparent)`,
    // The flag rule across the top of the band: the same colour at the weight it has on a dark page. A line, never text.
    "--color-band-rule": themeScale(palette.main, DARK_GROUND, palette.bar)[500],
    "--color-link": link,
    // The open row's ground. Less of it on dark, so the link stays above 7:1 on it (RD-01).
    "--color-tint": `color-mix(in srgb, ${link} ${ground.key === "light" ? 7 : 4}%, ${ground.surface})`,
    // Ring, lit cell and every other meaning: the ground's, never the palette's.
    ...semanticVars(ground),
  };
}

/**
 * EVERY COLOUR TOKEN, FROM THE CLUB'S PALETTE, IN ONE PLACE (S0c).
 *
 *  - `vars`: the club's stylesheet tokens (`clubVars`).
 *  - `card`: the card's roles plus every meaning token (`cardRoles`).
 *  - `adjustments`: every shade the sunlight bar moved, with before and after. Empty on "stored".
 *
 * A screen that needs one of them asks for that one (`themeVarsFor`, `cardRolesFor` and their stylesheets); this is for the
 * palette screen, which shows all three. Meaning is not derived here: it is `semanticVars(ground)`, which no palette reaches.
 */
export function deriveTokens(
  palette: ClubPalette,
  ground: Ground,
): { vars: Record<string, string>; card: Record<string, string>; adjustments: ShadeAdjustment[] } {
  const card = cardRoles(palette, ground);
  const adjustments: ShadeAdjustment[] = [];
  if (palette.bar === "sunlight") {
    const colours = coloursOf(palette);
    const designed = (c: ClubColour) => themeScale(c, ground, "stored");
    for (const [role, colour, drawn] of [
      ["main", colours.main, themeScale(colours.main, ground, "sunlight")],
      ["accent", colours.accent, themeScale(colours.accent, ground, "sunlight")],
    ] as const) {
      const before = designed(colour);
      for (const step of STEPS) {
        if (before[step] === drawn[step]) continue;
        const was = worstAgainst(before[step], step, ground);
        const now = worstAgainst(drawn[step], step, ground);
        adjustments.push({ role: `${role} ${step}`, ground: ground.key, from: before[step], to: drawn[step], ratioBefore: was.ratio, ratioAfter: now.ratio, against: now.against });
      }
    }
    const { band, onBand, moved } = bandFor(palette.main, "sunlight");
    if (moved) {
      adjustments.push({ role: "band", ground: ground.key, from: moved.from, to: band, ratioBefore: moved.before, ratioAfter: moved.after, against: onBand });
    }
  }
  return { vars: clubVars(palette, ground), card, adjustments };
}

/**
 * The palette a club approved on the palette screen: the band's drawn shade becomes the colour kept,
 * so a later render draws it as approved and moves it no further (derive is idempotent on it).
 */
export function withApprovedBand(palette: ClubPalette, ground: Ground): ClubPalette {
  if (!palette.main.exact) return palette;
  return { ...palette, main: { ...palette.main, exact: cardRoles(palette, ground)["--color-band"] } };
}

/**
 * Only values this module generated itself.
 *
 * The theme is rendered into a `<style>` element, and part of it comes from a
 * hex field a club typed. That field is validated on save, but a value that
 * reached a stylesheet without passing through the ramp would be a CSS
 * injection — and every value here *is* regenerated by `hslToHex` or picked
 * from a constant, so nothing club-typed survives to the output. This asserts
 * that rather than assuming it, because the assumption is one refactor away
 * from being wrong and the failure would be silent.
 */
/*
 * The second color-mix form — one generated hex mixed into ANOTHER generated
 * hex — was added for `--color-surface-2` on 2026-09-18. It was dropped here
 * silently from the day it was introduced (#464): only `, transparent` was
 * allowed, so every themed page fell back to the dark ground's static default
 * and painted a dark surface on the light ground. Both operands are still
 * hexes this module produced, so nothing a club typed can reach the output.
 */
const SAFE_CSS_VALUE =
  /^(#[0-9a-f]{6}|color-mix\(in srgb, #[0-9a-f]{6} \d{1,3}%, (transparent|#[0-9a-f]{6})\))$/i;

function declarations(vars: Record<string, string>): string {
  return Object.entries(vars)
    .filter(([, v]) => SAFE_CSS_VALUE.test(v))
    .map(([k, v]) => `${k}:${v}`)
    .join(";");
}

/**
 * The club's theme as a stylesheet, scoped to one selector.
 *
 * A stylesheet rather than an inline `style` attribute, because `auto` needs a
 * media query and an inline custom property would outrank it — a club that
 * chose "follow the device" would be stuck in whichever mode was rendered.
 * Server-rendered either way, so there's no frame of default orange before the
 * club's colours arrive.
 */
export function themeCss(theme: ClubTheme, selector = "[data-club-theme]"): string {
  // Left exactly as it was before S0c: production's sink, read by `audit-idor.test.ts`. `paletteCss`
  // is the same three branches through the same `declarations()` filter, for a palette.
  const dark = declarations(themeVarsFor(theme, DARK_GROUND));
  const light = declarations(themeVarsFor(theme, LIGHT_GROUND));

  if (theme.appearance === "light") return `${selector}{${light}}`;
  if (theme.appearance === "dark") return `${selector}{${dark}}`;
  return `${selector}{${dark}}@media(prefers-color-scheme:light){${selector}{${light}}}`;
}

/**
 * There is deliberately no separate player-facing variant of the above.
 *
 * There was one — `playerThemeCss` — which resolved `auto` light-first on the
 * argument that a dark screen in direct sun is the hardest thing to read on a
 * phone. That reasoning still holds, but it produced two products: the console
 * dark and the play shell light, from one club's single theme setting.
 *
 * One ground, chosen by the club, everywhere. `auto` means dark unless the
 * DEVICE asks for light — and a player whose phone follows daylight still gets
 * the light ground on the course, which is the case the sunlight argument was
 * really about. A club that wants light on both simply chooses light.
 *
 * If the two ever need to diverge again, they should diverge on something a
 * club can see and set, not on which function a screen happened to import.
 */

/**
 * What `color-scheme` a player-facing surface should declare, so native chrome
 * (scrollbars, form controls) matches the ground chosen above.
 */
export function playerColorScheme(theme: ClubTheme): string {
  if (theme.appearance === "light") return "light";
  if (theme.appearance === "dark") return "dark";
  return "light dark";
}

/* ── Readability on a phone, in the sun, on the 14th tee ─────────────────── */

/**
 * How something reads on a phone, outdoors, in one word.
 *
 * ONE VOCABULARY, because three places say it and they must not come to
 * disagree: the badge on a colour swatch, the badge on a ready-made scheme,
 * and the warning panel under the preview. Before this the panel was the only
 * one of the three that existed, and it sat BELOW the swatches — so an
 * organizer chose from twelve colours and six schemes with nothing marked, and
 * found out afterwards, if they scrolled.
 *
 * Two grades rather than three. A club is deciding whether their members can
 * read a score on the 14th on a bright day; "fair" is not an answer anyone can
 * act on, and the bar itself (SUNLIGHT_RATIO) is already the line.
 */
export type SunGrade = "good" | "dim";

export const SUN_GRADE_LABEL: Record<SunGrade, string> = {
  good: "Good in sun",
  dim: "Dim in sun",
};

/** The grade of one colour, on the ground it will actually be drawn on. */
export function sunGrade(check: SunlightCheck): SunGrade {
  return check.ok ? "good" : "dim";
}

/**
 * THE GROUND A THEME IS JUDGED ON — which is not the ground a preview PAINTS on.
 *
 * `light` is the only value that renders the light ground unconditionally.
 * Both `dark` and `auto` put a phone with no stated preference on the dark one,
 * so both are judged there.
 *
 * Exported because the picker needs the same answer and got a different one.
 * `ThemePicker` computes its swatch ground as "dark if dark, else light",
 * which is correct for PAINTING — a club choosing Light should see light
 * swatches — and wrong for GRADING, because it puts `auto` on the light
 * ground. Reusing it to grade produced two answers about one colour on one
 * screen (2026-09-21): with the seeded club on Follow-the-device, the Claret
 * swatch read "Good in sun" while the Championship scheme, which IS claret,
 * read "Dim in sun". And it was wrong in the generous direction — telling a
 * club their claret is fine outdoors when most of their members will see it
 * at 4.50:1.
 *
 * So the rule lives here and both callers take it. Two readers of one
 * question, and the one that varied was the one asking a different question.
 */
export function gradingGround(appearance: Appearance): Ground {
  return appearance === "light" ? LIGHT_GROUND : DARK_GROUND;
}

/**
 * THE ONE TO PICK IF YOU ARE NOT GOING TO THINK ABOUT IT.
 *
 * Ajay, 2026-09-21: "the preferred theme should be really good and tested for
 * both desktop and mobile", and then "I am okay if you recommend preferred
 * theme separately for desktop and mobile."
 *
 * Measured, the answer to the second is that THERE IS NO SPLIT WORTH MAKING —
 * the same scheme wins both surfaces, and the difference between them is not
 * which theme is best but how much the surface can AFFORD. A clubhouse screen
 * indoors is forgiving and every scheme in the list is fine on it; a phone at
 * arm's length in sun is not, and on the dark ground only six of the twelve
 * colours clear the bar at all. So a "best on desktop" that differed from
 * "best on mobile" would be recommending a worse phone theme for no gain.
 *
 * WHICH ONE, and the measurement that does NOT settle it on its own.
 *
 * The obvious rule is "the highest contrast", and it was tried first. Two
 * things came out of measuring it, both worth keeping:
 *
 *   - ON THE LIGHT GROUND EVERY SCHEME IS THE SAME, 4.50 to 4.53. Not a
 *     coincidence — construction: the ramp solves lightness to sit at the
 *     readable minimum, so light mode cannot discriminate between schemes, and
 *     a "worst across both grounds" score is the light number with noise on
 *     it. Ranking by it put nine schemes ahead of this one by 0.01.
 *   - ON THE DARK GROUND THE SPREAD IS REAL, 3.91 to 13.80, and the winner is
 *     NOT this scheme. Floodlit (Signal + Optic) scores 12.07 against
 *     Tournament's 10.09.
 *
 * Floodlit is not recommended anyway, and the reason is written at
 * DEFAULT_THEME above: `--color-accent-2` is the SEMANTIC colour — it rings a
 * birdie, marks the live dot, colours money owed to you — so a green brand
 * accent competes with the green that already means "good". Floodlit leads
 * with Signal, a bright green. Contrast is necessary and it is not sufficient,
 * and a recommendation driven by contrast alone would ship a theme whose
 * accent argues with its own meaning.
 *
 * So the rule is: clear the outdoor bar on dark with real headroom, pass on
 * light, keep the accent clear of the semantic green, and be what a club that
 * never opens this screen already has. `the-recommended-theme-is-earned`
 * asserts each of those rather than a ranking, and records the Floodlit
 * comparison so the next person does not re-derive it and "fix" the badge.
 */
export const RECOMMENDED_SCHEME = "tournament";

/**
 * A scheme's weakest contrast on the DARK ground.
 *
 * Dark only, and the note above is why: the light ground is flat by
 * construction, so including it measures nothing and hides the axis that does
 * vary. Higher is better. A raw ratio for comparing schemes against each
 * other, not a pass mark — the bars differ by ground (7:1 dark, 4.5:1 light).
 */
export function darkGroundMargin(accent: ThemePreset, secondary: ThemePreset): number {
  return Math.min(
    sunlightCheck(accent, DARK_GROUND).worstRatio,
    sunlightCheck(secondary, DARK_GROUND).worstRatio,
  );
}

/**
 * The grade of a whole scheme — both colours, on the ground its appearance
 * resolves to. `auto` is graded as dark, exactly as `sunlightVerdict` does,
 * because that is where a phone with no stated preference lands.
 */
export function themeSunGrade(theme: ClubTheme): SunGrade {
  return sunlightVerdict(theme).ok ? "good" : "dim";
}

export interface SunlightCheck {
  ok: boolean;
  /** The weakest of the shades players actually read. */
  worstRatio: number;
  /** Which shade was weakest, for a precise message. */
  worstStep: number;
  warning: string | null;
}

/**
 * Whether a colour will survive being looked at outdoors.
 *
 * Checks the shades a player sees rather than every step: 500 carries the
 * buttons they tap, 300 and 400 the text they read. The darker steps are
 * backgrounds and the lighter ones are already bright.
 */
/**
 * The bar a shade is held to outdoors, which is not the same on both grounds.
 *
 * On a dark ground the accent has room to be much brighter than the floor, so
 * 7:1 discriminates properly — measured across the presets it separates 4.5
 * from 14.75, and a club whose colour lands at the bottom really is harder to
 * read on the course.
 *
 * On a light ground it can't. Reaching 7:1 against near-white paper needs a
 * lightness under about 0.1, and pushing three foreground steps down there
 * would collapse them into one near-black and take the colour with them. So a
 * light theme's accent sits at the readable minimum by construction, and its
 * outdoor advantage comes from the bright page rather than from the accent —
 * which is what `sunlightVerdict` says instead of pretending the same number
 * means the same thing on both.
 */
function outdoorBar(ground: Ground): number {
  return ground.key === "light" ? 4.5 : SUNLIGHT_RATIO;
}

export function sunlightCheck(preset: ThemePreset, ground: Ground = DARK_GROUND): SunlightCheck {
  const scale = themeScale(preset, ground);
  let worstRatio = Infinity;
  let worstStep = 500;
  for (const step of [300, 400, 500]) {
    const ratio = contrastRatio(scale[step], ground.bg);
    if (ratio < worstRatio) {
      worstRatio = ratio;
      worstStep = step;
    }
  }
  const bar = outdoorBar(ground);
  const ok = worstRatio >= bar;
  // On a dark ground the fix is a brighter shade; on a light one it's a deeper
  // one. Advising "lighter" to a club already in light mode would make it worse.
  const remedy =
    ground.key === "light"
      ? "a deeper or more saturated shade reads better on the course"
      : "a lighter or more saturated shade reads better on the course";
  return {
    ok,
    worstRatio,
    worstStep,
    warning: ok
      ? null
      : `This colour is readable indoors but dim in sunlight (${worstRatio.toFixed(1)}:1, where ${bar}:1 holds up outdoors). Players entering scores on a bright day may struggle — ${remedy}.`,
  };
}

/**
 * How a whole theme behaves outdoors — the thing an organizer actually wants
 * to know before a tournament.
 *
 * Judged on the ground the phone will really be in, which means `auto` is
 * checked as DARK — that is what `themeCss` resolves it to unless the device
 * asks otherwise. It was checked as light while a separate player-facing
 * stylesheet resolved auto light-first; that stylesheet is gone, and grading
 * against a ground the app no longer renders would be reassuring and wrong in
 * exactly the way this function exists to prevent.
 *
 * The stricter bar comes with it: 7:1 on the dark ground against 4.5 on the
 * light one. So a club on `auto` is now told the truth about the harder case,
 * and the suggestion below — switch to light — remains the honest remedy.
 */
export function sunlightVerdict(theme: ClubTheme): {
  ok: boolean;
  accent: SunlightCheck;
  secondary: SunlightCheck;
  /** The single sentence worth showing, or null when it's fine. */
  warning: string | null;
  /** Set when switching appearance would fix it on its own. */
  suggestion: string | null;
} {
  const ground = gradingGround(theme.appearance);
  const accent = sunlightCheck(resolveTheme(theme.accentKey, theme.accentHex), ground);
  const secondary = sunlightCheck(resolveSecondary(theme.secondaryKey, theme.secondaryHex), ground);
  const worst = accent.worstRatio <= secondary.worstRatio ? accent : secondary;
  const which = worst === accent ? "main colour" : "second colour";

  // Worth raising light mode, but only for the reason that is actually true.
  // A light theme's accent is NOT a higher ratio than a dark one's — it sits
  // at the readable minimum by construction. What helps outdoors is the bright
  // page behind it, and saying that is honest where "these colours hold up in
  // light mode" would not be.
  // Fires for `auto` as well as `dark`, because both land on the dark ground
  // and both therefore have the same problem. And it no longer offers "Follow
  // the device" as the remedy: auto resolves dark unless the phone asks
  // otherwise, so recommending it would be recommending the thing that failed.
  const suggestion =
    !worst.ok && theme.appearance !== "light"
      ? "A light screen is easier to read at arm's length in direct sun, whatever the accent colour. Switching appearance to Light helps more here than changing your colours would."
      : null;

  return {
    ok: accent.ok && secondary.ok,
    accent,
    secondary,
    warning: worst.ok ? null : `Your ${which}: ${worst.warning}`,
    suggestion,
  };
}

/* ── Do the two colours read as two colours? ─────────────────────────────── */

/** Degrees between two hues, the short way round the wheel. */
export function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/** The hue a key/hex pair resolves to, or null when it can't be known. */
export function themeHue(key: string, hex: string): number | null {
  if (key === "custom") {
    const hsl = hexToHsl(hex);
    return hsl ? hsl.h : null;
  }
  const preset = SECONDARY_PRESETS.find((p) => p.key === key) ?? THEME_PRESETS.find((p) => p.key === key);
  return preset ? preset.hue : null;
}

export type PairVerdict =
  | { kind: "ok" }
  | { kind: "close"; distance: number; message: string }
  | { kind: "indistinct"; distance: number; message: string };

/**
 * Whether an accent and a second colour can do their jobs together.
 *
 * The second colour exists to mean something different from the first — it
 * marks advancing players, scores under par, matches won. Contrast against the
 * background is already guaranteed by the ramp, so the only way the pair can
 * fail is against *each other*:
 *
 *  - Under 24° apart the two are the same colour to most eyes, and the same
 *    colour to everyone on a phone in the sun. A leaderboard where "leading"
 *    and "advancing" are indistinguishable has lost the information the
 *    second colour was carrying — that pairing is refused.
 *  - 24–45° reads as adjacent; some clubs genuinely wear it, so it warns and
 *    lets them.
 *  - Wider is fine, whatever anyone's taste says: taste belongs to the club.
 */
export function pairVerdict(theme: ClubTheme): PairVerdict {
  const accent = themeHue(theme.accentKey, theme.accentHex);
  const secondary = themeHue(theme.secondaryKey, theme.secondaryHex);
  if (accent === null || secondary === null) return { kind: "ok" };
  const distance = hueDistance(accent, secondary);
  if (distance < 24) {
    return {
      kind: "indistinct",
      distance,
      message:
        "These two are close enough to read as one colour — the second colour marks advancing players and scores under par, and it would vanish into the first.",
    };
  }
  if (distance < 45) {
    return {
      kind: "close",
      distance,
      message:
        "These sit close on the colour wheel. They stay distinguishable, but only just — worth a look at the preview before saving.",
    };
  }
  return { kind: "ok" };
}

/**
 * The palette the share-link card is painted in.
 *
 * Literal values, and deliberately here rather than in the image component:
 * Satori has no stylesheet, so a share card cannot read a `--color-*` token
 * and something has to hold the hex. `brand-consistency` requires that
 * something to be the theme rather than a component, which is right — a
 * second set of brand colours living in a route file is exactly how the
 * product's look starts to drift.
 *
 * Dark always. The card renders inside somebody else's chat client, not in
 * the club's theme, and `auto` resolves dark in this product anyway.
 */
export const SHARE_CARD = {
  bg: DARK_GROUND.bg,
  surface: DARK_GROUND.surface,
  text: DARK_GROUND.text,
  muted: DARK_GROUND.neutrals[4],
  divider: "rgba(233,233,237,0.16)",
  /** The default accent, resolved on the dark ground. */
  accent: themeScale(THEME_PRESETS[0], DARK_GROUND)[500],
  /** Fairway green, lifted so the ball reads against the dark ground. */
  fairway: "#56c74c",
  /**
   * TourneyHQ's OWN orange — the flag, the HQ chip, and the wordmark's middle
   * stop. A rasterizer (Satori) cannot read custom properties, so the share
   * image needs the literal; share-card-brand.test.ts pins each of these to
   * its value in globals.css (thq-flag, thq-orange-light, thq-orange-deep,
   * thq-on-flag) so the card cannot drift from the lockup.
   */
  flag: "#f2862e",
  /** The wordmark gradient's light stop, dark ground. */
  flagLight: "#f6a566",
  /** The wordmark gradient's deep stop, dark ground. */
  flagDeep: "#d06f23",
  /** The ink on the orange HQ chip. */
  onFlag: "#16181a",
} as const;

/**
 * The palette every email is painted in (2026-10-03), for the same reason as
 * the share card above: an email client reads no stylesheet and no custom
 * property, so something has to hold the literal, and `brand-consistency`
 * says that something is the theme.
 *
 * LIGHT always — a dark message in a light inbox reads as a warning — and built
 * from the light ground, so a change to the app's grounds reaches the mail.
 * The one accent is TourneyHQ's own flag orange, used as a thin rule and never
 * as a text colour, so no line of mail depends on orange-on-white contrast.
 * The button is ink on paper reversed: the highest-contrast pair the ground has.
 */
export const EMAIL = {
  bg: LIGHT_GROUND.bg,
  surface: LIGHT_GROUND.surface,
  text: LIGHT_GROUND.text,
  /** The flag orange, as the rule under the logo. */
  flag: SHARE_CARD.flag,
  /** A hairline between the message and its sign-off. */
  divider: "rgba(26,28,30,0.12)",
  buttonBg: LIGHT_GROUND.text,
  buttonText: LIGHT_GROUND.surface,
} as const;

/* ── The card's roles (design C, The Scorecard) ─────────────────────────────
 *
 * Not folded into `varsForPresets`: a room wears the card by its own wrapper
 * (`RoomCard`, RD-03), beside rooms in the older look, so these are emitted by
 * `cardCss` ONLY, under a selector that carries `[data-look="card"]`, and
 * `themeCss` stays byte-identical. When the last old screen is deleted (RD-36)
 * they can fold into `varsForPresets`; test (b) in
 * `the-card-look-is-scoped.test.ts` is inverted then.
 *
 * Each role is a literal hex (or the one `color-mix` form `declarations()` lets
 * through) generated by `themeScale`, so nothing club-typed reaches the sheet.
 *
 *   --color-band          the deep colour across the top of a card
 *   --color-on-band       the words on it
 *   --color-on-band-muted the small caps kicker on it
 *   --color-band-line     a 1px ring, so a navy band does not vanish into a dark card
 *   --color-band-rule     the flag rule along the band's top edge (a line, not text)
 *   --color-link          the job label, "go", a ledger status: ink, not decoration
 *   --color-tint          the open row: the link's colour at 7% of the card on light, 4% on dark
 *   --color-ring          the birdie ring and the net winner's ring (a mark, not text)
 *   --color-hi            the lit cell: Now, the row to award
 *   --color-on-hi         every word and mark inside it
 *
 * THE BAND AND THE LIT CELL DO NOT INVERT. The UI/UX spec (6 Dec, section 0.8)
 * draws C as the same card on both grounds: the band stays deep, with a ring on
 * dark, because the plan's first draft (accent-200 on dark) made a pale slab
 * that glared; the Now cell is one pale green with near-black words on both.
 * Both are solved on the LIGHT ground's ramp, whatever the page is. Where the
 * plan and the spec disagree on a component's look, the spec wins.
 *
 * THE LINK IS ACCENT-200 ON BOTH GROUNDS, not the mock's 300: accent-300 falls
 * to 6.87:1 on a dark Violet card and 6.47 on a blue, under the 7 this app asks
 * of dark. 200 holds at least 9.92 for every palette on both grounds.
 *
 * INSIDE THE LIT CELL everything is `--color-on-hi` and marks are drawn in
 * `currentColor`: `--color-text` on it measured 1.04:1 on dark, and the ring and
 * the lit cell can be one colour on a dark ground (#8dde85 for Fairway).
 */

/** The card's roles, and every meaning token, for a club's stored theme on one ground. */
export function cardRolesFor(theme: ClubTheme, ground: Ground): Record<string, string> {
  return cardRoles(paletteOf(theme, "stored"), ground);
}

/** One stylesheet, scoped to one selector, in the same three appearance branches everywhere. */
function sheetFor(appearance: Appearance, selector: string, tokens: (g: Ground) => Record<string, string>): string {
  const dark = declarations(tokens(DARK_GROUND));
  const light = declarations(tokens(LIGHT_GROUND));
  if (appearance === "light") return `${selector}{${light}}`;
  if (appearance === "dark") return `${selector}{${dark}}`;
  return `${selector}{${dark}}@media(prefers-color-scheme:light){${selector}{${light}}}`;
}

/** A palette's stylesheet (the tokens `themeCss` writes), through the same safety filter. */
export function paletteCss(palette: ClubPalette, selector: string): string {
  return sheetFor(palette.ground, selector, (g) => clubVars(palette, g));
}

/** A palette's card roles and meaning tokens, through the same safety filter. */
export function paletteCardCss(palette: ClubPalette, selector: string): string {
  return sheetFor(palette.ground, selector, (g) => cardRoles(palette, g));
}

/**
 * The card's roles and every meaning token as a stylesheet, scoped to one selector (the console layout passes
 * `#club-theme [data-look="card"]`: any room in the card's look, under the club's theme). The scope is
 * `data-look="card"`, not `data-card`: the print kit already sets `data-card` on every printed card
 * (`PrintPages.tsx`), under the same layout (QA F-1492-3, renamed in S0c).
 */
export function cardCss(theme: ClubTheme, selector: string): string {
  return paletteCardCss(paletteOf(theme, "stored"), selector);
}

/**
 * THE PAIRS THE SUNLIGHT BAR GUARANTEES, by token name (S0c). `"outdoor"` is `outdoorBar(ground)`
 * (7 dark, 4.5 light); `"sunlight"` is `SUNLIGHT_RATIO` on both grounds; a number is that ratio.
 * The property test in
 * `themes.test.ts` measures every pair over random palettes from the emitted stylesheet, and a text
 * role in card.css whose token is missing here fails, so a role added later cannot skip it.
 *
 * Named exclusion (UI/UX Lead, 8 Dec): danger and warning text are not set on `--color-surface-2`
 * or on a good tint (5.63 to 7.49 on dark); they sit on the card or their own tint.
 */
export interface EnforcedPair {
  fg: string;
  on: string;
  /** "outdoor" = `outdoorBar(ground)`; "sunlight" = `SUNLIGHT_RATIO` on both grounds; a number = that ratio. */
  floor: "outdoor" | "sunlight" | number;
}

const RAISED_AND_FLAT = ["--color-bg", "--color-surface", "--color-surface-2"];

export const ENFORCED_PAIRS: readonly EnforcedPair[] = [
  ...["--color-accent-300", "--color-accent-400", "--color-accent-500", "--color-accent-2-300", "--color-accent-2-400", "--color-accent-2-500"].flatMap(
    (fg) => RAISED_AND_FLAT.map((on) => ({ fg, on, floor: "outdoor" as const })),
  ),
  { fg: "--color-on-accent", on: "--color-accent-300", floor: "outdoor" },
  { fg: "--color-on-accent", on: "--color-accent-500", floor: "outdoor" },
  { fg: "--color-on-band", on: "--color-band", floor: "sunlight" },
  { fg: "--color-on-band-muted", on: "--color-band", floor: "sunlight" },
  { fg: "--color-on-hi", on: "--color-hi", floor: "sunlight" },
  ...["--color-bg", "--color-surface", "--color-tint"].flatMap((on) => [
    { fg: "--color-link", on, floor: "outdoor" as const },
    { fg: "--color-text", on, floor: "outdoor" as const },
    { fg: "--color-text-muted", on, floor: "outdoor" as const },
  ]),
  ...["--color-good", "--color-saved", "--color-money-in", "--color-live", "--color-final", "--color-score-over"].flatMap((fg) =>
    [...RAISED_AND_FLAT, "--color-good-bg"].map((on) => ({ fg, on, floor: "outdoor" as const })),
  ),
  ...["--color-danger", "--color-warning"].flatMap((fg) => ["--color-bg", "--color-surface"].map((on) => ({ fg, on, floor: "outdoor" as const }))),
  { fg: "--color-danger", on: "--color-danger-bg", floor: "outdoor" },
  // Marks, not text: 3.
  { fg: "--color-ring", on: "--color-surface", floor: 3 },
  { fg: "--color-score-under", on: "--color-surface", floor: 3 },
  { fg: "--color-good-mark", on: "--color-surface", floor: 3 },
];
