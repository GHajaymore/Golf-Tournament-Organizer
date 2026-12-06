"use client";
import { useState, useTransition } from "react";
import { saveOrganizationTheme } from "@/app/actions/organization";
import {
  ACCENT_PRESETS,
  SECONDARY_PRESETS,
  THEME_PAIRS,
  hslToHex,
  APPEARANCES,
  themeScale,
  themeVarsFor,
  groundFor,
  resolveTheme,
  resolveSecondary,
  customPreset,
  sunlightVerdict,
  sunlightCheck,
  sunGrade,
  themeSunGrade,
  gradingGround,
  SUN_GRADE_LABEL,
  RECOMMENDED_SCHEME,
  pairVerdict,
  hueDistance,
  themeHue,
  DEFAULT_CLUB_THEME,
  NEW_CLUB_APPEARANCE,
  pairFor,
  type ThemePreset,
  type Appearance,
  type ClubTheme,
  type Ground,
  type SunGrade,
} from "@/lib/themes";
import Link from "next/link";
import { CLUB_BRANDING_LOCKED, CLUB_COLOURS_HELD } from "@/lib/plans";
import { Icon } from "./Icon";
import { MoreInfo } from "./MoreInfo";
import { useOrgProfile } from "@/components/OrgProfileProvider";

/**
 * How a colour or a scheme reads outdoors, said ON the thing being chosen.
 *
 * The whole point is that it is visible BEFORE the click. The warning panel
 * further down this file has always been honest and has always been in the
 * wrong place — below the swatches, so an organizer picked from twelve colours
 * and six schemes with nothing marked and found out afterwards, if they
 * scrolled. Measured 2026-09-21: on the dark ground only 30 of 144
 * combinations clear the bar, and every one of the six ready-made schemes
 * failed it.
 *
 * Not colour alone, and not an icon alone — the words are there too. This is
 * the one screen in the app whose entire subject is colour, so a badge that
 * needed colour vision to read would be a poor joke.
 */
function SunBadge({
  grade,
  ground,
  style,
}: {
  grade: SunGrade;
  /**
   * The ground this badge is DRAWN ON, when that is not the page's own.
   *
   * A colour swatch is deliberately painted on the ground the club is
   * CHOOSING, so an organizer on a dark console picking Light sees the colours
   * as they will actually appear. The badge sits inside that swatch and so has
   * to be coloured the same way — and it was not: it used `--color-accent-2`
   * and `--color-warning`, which resolve against whatever the PAGE is on.
   * Picking Light from a dark console therefore put a bright optic-yellow
   * "Good in sun" on a cream card, which is close to unreadable. Reported by
   * Ajay, 2026-09-21, and the joke of it is that this is the badge whose entire
   * subject is legibility.
   *
   * `ground.text` and `ground.warning` are the right values because both are
   * measured against their own ground — the warning amber is 7:1 or better on
   * both (themes.test) — so neither can be illegible whichever one is passed.
   *
   * Omitted for the ready-made scheme cards, which are ordinary page cards on
   * the page's surface and correctly take the page's tokens.
   */
  ground?: Ground;
  style?: React.CSSProperties;
}) {
  const good = grade === "good";
  // Attention goes to DIM, which is the actionable state; "good" is a quiet
  // confirmation and does not need a colour of its own to shout with.
  const fg = ground ? (good ? ground.text : ground.warning) : good ? "var(--color-accent-2-200)" : "var(--color-warning)";
  // Works for both a literal hex and a `var(--…)`, so one expression covers
  // the swatch case and the page case.
  const tint = (pct: number) => `color-mix(in srgb, ${fg} ${pct}%, transparent)`;
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        fontSize: 13,
        lineHeight: 1.2,
        padding: "2px 6px",
        borderRadius: 999,
        whiteSpace: "nowrap",
        color: fg,
        background: tint(good ? 10 : 16),
        border: `1px solid ${tint(good ? 34 : 50)}`,
        ...style,
      }}
    >
      <Icon name={good ? "ph ph-sun" : "ph ph-cloud-sun"} style={{ fontSize: 13 }} aria-hidden />
      {SUN_GRADE_LABEL[grade]}
    </span>
  );
}

/**
 * The appearance icons, as a literal map rather than a composed name.
 *
 * This was `` `ph ph-${a.key === "light" ? "sun" : …}` `` — the ONLY icon name
 * in the app that was built rather than written, and the one thing standing
 * between the sprite generator and a complete scan of the source. A name that
 * is composed cannot be found by grep, so these three would have shipped as
 * blank squares while every literal icon rendered perfectly.
 *
 * Written out, so the generator finds them the same way it finds every other
 * icon. Keep icon names literal for that reason and no other.
 */
const APPEARANCE_ICON: Record<string, string> = {
  light: "ph ph-sun",
  dark: "ph ph-moon",
  auto: "ph ph-circle-half",
};

/**
 * A hex box with its preview and its "Use this colour".
 *
 * DECLARED HERE, NOT INSIDE `ThemePicker` (the text-box crawl, 2026-10-21).
 * Inside, it was a new component on every render of the picker, so React threw
 * the box away and drew a fresh one at every keystroke: one character went in,
 * the focus went with the old box, and nothing more could be typed. Neither hex
 * box on Club settings could be filled in by a person at a keyboard.
 */
function HexField({
  label,
  value,
  onChange,
  onUse,
  active,
  ground,
  readOnly,
  pending,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  onUse: () => void;
  active: boolean;
  /** The ground the preview is painted on — the one the club is choosing. */
  ground: Ground;
  readOnly: boolean;
  pending: boolean;
}) {
  const preview = customPreset(value);
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <input
        className="input"
        style={{ width: 130, fontFamily: "var(--font-mono, monospace)" }}
        value={value}
        disabled={readOnly}
        onChange={(e) => onChange(e.target.value)}
        placeholder="#138808"
        aria-label={label}
      />
      {preview && (
        <div style={{ display: "flex", gap: 4 }}>
          {[300, 400, 500, 600, 700].map((step) => (
            <span
              key={step}
              style={{ width: 20, height: 20, borderRadius: 4, background: themeScale(preview, ground)[step] }}
            />
          ))}
        </div>
      )}
      <button
        type="button"
        className="btn btn-secondary"
        disabled={pending || readOnly || !preview}
        onClick={onUse}
      >
        {active ? "Update" : "Use this colour"}
      </button>
    </div>
  );
}

/**
 * The club's whole look: light or dark, and both accent colours.
 *
 * Presets first because most clubs want a colour that looks right rather than
 * one matching a hex from a brand guide, and a custom field for the ones that
 * do. Both are safe by construction — the ramp is rebuilt from hue and
 * saturation with lightness solved per hue against the chosen ground, so a
 * club cannot pick something the app can't render legibly.
 *
 * What it *can* pick is something that reads poorly outdoors, which no
 * contrast standard covers. That's what the sunlight note is for, and it's why
 * appearance sits at the top: switching to light does more for readability on
 * the 14th tee than any colour choice below it.
 *
 * Changes are staged and saved together rather than applied per click. With
 * five fields, saving each one separately would walk the club through
 * combinations it never asked for — and the preview only means something when
 * it shows the whole thing at once.
 */
export function ThemePicker({
  theme,
  readOnly,
  colourLocked = false,
  coloursHeld = false,
}: {
  theme: ClubTheme;
  readOnly: boolean;
  /** The club's plan does not show its own colours (Par): the swatches and hex boxes are drawn off. Light or dark stays live. */
  colourLocked?: boolean;
  /** A colour is stored but not shown on this plan. */
  coloursHeld?: boolean;
}) {
  // The colour controls only; appearance and the reset to TourneyHQ's colours stay live on every plan.
  const coloursOff = readOnly || colourLocked;
  const noun = useOrgProfile().noun;
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<ClubTheme>(theme);
  // Held separately from the draft so typing a half-finished hex doesn't blank
  // the preview on every keystroke.
  const [accentHexDraft, setAccentHexDraft] = useState(theme.accentHex || "#138808");
  const [secondaryHexDraft, setSecondaryHexDraft] = useState(theme.secondaryHex || "#138808");

  const set = (patch: Partial<ClubTheme>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setSaved(false);
    setError("");
  };

  const save = () => {
    setError("");
    startTransition(async () => {
      const res = await saveOrganizationTheme(
        draft.accentKey,
        draft.accentHex,
        draft.secondaryKey,
        draft.secondaryHex,
        draft.appearance,
      );
      if (!res.ok) setError(res.error ?? "Couldn't save that.");
      else setSaved(true);
    });
  };

  const dirty =
    draft.accentKey !== theme.accentKey ||
    draft.accentHex !== theme.accentHex ||
    draft.secondaryKey !== theme.secondaryKey ||
    draft.secondaryHex !== theme.secondaryHex ||
    draft.appearance !== theme.appearance;

  // Swatches and preview are drawn on the ground the club is choosing, not the
  // one they're currently looking at — otherwise picking "light" would show
  // every colour as it appears in dark mode.
  const ground = groundFor(draft.appearance === "dark" ? "dark" : "light");
  /**
   * AND THE GROUND THEY ARE JUDGED ON, WHICH IS A DIFFERENT QUESTION.
   *
   * `ground` above resolves `auto` to LIGHT, which is right for painting a
   * preview and wrong for grading: `auto` renders DARK on any device that has
   * not asked otherwise, so that is where sunlight has to be judged. Grading
   * off `ground` had the Claret swatch reading "Good in sun" while the
   * Championship scheme — which is claret — read "Dim in sun", on one screen,
   * with the club on Follow-the-device.
   */
  const gradeGround = gradingGround(draft.appearance);
  const sun = sunlightVerdict(draft);
  const pair = pairVerdict(draft);
  const accentHue = themeHue(draft.accentKey, draft.accentHex);

  const Swatch = ({
    preset,
    selected,
    onPick,
    disabledReason,
    recommended,
  }: {
    preset: ThemePreset;
    selected: boolean;
    onPick: () => void;
    /** Set when this swatch can't do its job against the current accent. */
    disabledReason?: string;
    /**
     * The half of the recommended scheme this list is choosing.
     *
     * Ajay, 2026-09-21: "how about recommendations in main colors?" The badge
     * was only on the ready-made schemes, so an organizer who scrolled past
     * them to pick a colour by hand — which is most of the point of these two
     * lists — lost the recommendation entirely. It is the same scheme either
     * way: the accent list marks its accent and the second list marks its
     * secondary, so picking both marked swatches lands exactly on the
     * recommended pair.
     */
    recommended?: boolean;
  }) => {
    const s = themeScale(preset, ground);
    return (
      <button
        type="button"
        disabled={pending || coloursOff || !!disabledReason}
        onClick={onPick}
        style={{
          textAlign: "left",
          padding: "10px 12px",
          borderRadius: 10,
          cursor: coloursOff || disabledReason ? "default" : "pointer",
          // Was 0.4, which put the reason below it at about the contrast of a
          // watermark. Dimmed enough to read as unavailable, not so far that
          // the sentence explaining why cannot be read.
          opacity: disabledReason ? 0.62 : 1,
          color: ground.text,
          background: selected ? s[900] : ground.bg,
          border: `1px solid ${selected ? s[500] : `color-mix(in srgb, ${ground.text} 16%, transparent)`}`,
        }}
      >
        <div style={{ display: "flex", gap: 4, marginBottom: 6 }}>
          {[300, 400, 500, 600, 700].map((step) => (
            <span key={step} style={{ width: 18, height: 18, borderRadius: 4, background: s[step] }} />
          ))}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>{preset.name}</span>
          {/* Graded on the ground the club is CHOOSING, not the one they are
              looking at — the same rule `ground` above follows. Switching
              appearance to Light re-grades every swatch on the screen, which
              is the most useful thing this badge does. */}
          {/* GRADED on `gradeGround`, PAINTED on `ground`. They differ for
              `auto`, and conflating them is what made this swatch disagree
              with the scheme card above it about the same colour. */}
          <SunBadge grade={sunGrade(sunlightCheck(preset, gradeGround))} ground={ground} />
          {recommended && (
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 3,
                fontSize: 13,
                lineHeight: 1.2,
                padding: "2px 6px",
                borderRadius: 999,
                whiteSpace: "nowrap",
                // This swatch is painted on the CHOSEN ground, so the badge
                // takes its colours from there too — see SunBadge's note.
                color: ground.bg,
                background: ground.text,
              }}
            >
              <Icon name="ph-bold ph-star" style={{ fontSize: 13 }} aria-hidden />
              Recommended
            </span>
          )}
        </div>
        {/* The comment at the call site said this swatch "says why instead of
            just dimming" — and it did not: the reason went into a `title`,
            which never appears on a touch device and is not announced. On the
            swatch now, in place of the blurb, because a swatch that cannot be
            picked has no use for a description of what picking it would do. */}
        <div style={{ fontSize: 13, marginTop: 1, opacity: 0.66 }}>
          {disabledReason ?? preset.blurb}
        </div>
      </button>
    );
  };

  return (
    <div className="card elev-sm" style={{ gap: 16 }}>
      <div>
        <span className="card-title" style={{ fontSize: 15 }}>Colour &amp; appearance</span>
        <p className="text-muted" style={{ fontSize: 13, margin: "4px 0 0" }}>
          {/* The outfit's own word. `useOrgProfile` rather than a new prop,
              which is how `OrganizationAccess` already does it — the kind
              alone cannot know what an outfit calls itself, so a US league
              would otherwise read "society" here. */}
          Applies to every tournament this {noun} runs, on every device anyone opens it on.
        </p>
      </div>

      {/* WHAT THE CLUB HAS, IN ONE LINE, with the picker behind "Change
          colours" (Ajay, 2026-10-06). Eleven schemes and two swatch grids
          were most of the height of Club settings — and a club picks its look
          once. Read off what is SAVED, not the draft: this line answers "what
          do my members see". */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>
          {theme.accentKey === "custom" || theme.secondaryKey === "custom"
            ? "Your own colours"
            : (pairFor(theme.accentKey, theme.secondaryKey)?.name ?? "Your own colours")}
        </span>
        <span className="text-muted" style={{ fontSize: 13 }}>
          · {APPEARANCES.find((a) => a.key === theme.appearance)?.name ?? "Follow the device"}
        </span>
        <SunBadge grade={themeSunGrade(theme)} />
      </div>

      {/* The sun warning stays OUT of the fold: a club whose look fails the
          bar outdoors is told so, and told the remedy, every time it opens
          this screen — not only if it thinks to look. */}
      {sun.warning && (
        <div
          style={{
            display: "flex",
            gap: 8,
            alignItems: "flex-start",
            padding: "10px 12px",
            borderRadius: 8,
            background: "color-mix(in srgb, var(--color-accent) 10%, transparent)",
            border: "1px solid color-mix(in srgb, var(--color-accent) 35%, transparent)",
          }}
        >
          <Icon name="sun" style={{ fontSize: 15, marginTop: 1 }} />
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <p style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>{sun.warning}</p>
            {sun.suggestion && (
              <p style={{ fontSize: 13, margin: 0, lineHeight: 1.5, fontWeight: 500 }}>{sun.suggestion}</p>
            )}
          </div>
        </div>
      )}

      {/* Held open while there are unsaved changes, so a draft cannot be
          folded away out of sight; Save or Discard first. */}
      <details open={open || dirty} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary
          className="touch-target"
          style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", fontSize: 14, fontWeight: 600, color: "var(--color-accent-200)" }}
        >
          {readOnly ? "See the colours" : "Change colours"}
        </summary>
      <div style={{ display: "flex", flexDirection: "column", gap: 16, marginTop: 12 }}>

      {colourLocked && (
        <p className="text-muted" data-testid="club-colours-locked" style={{ fontSize: 13, margin: 0 }}>
          {CLUB_BRANDING_LOCKED}
          {coloursHeld && ` ${CLUB_COLOURS_HELD}`}{" "}
          <Link href="/organization#plan">See plans</Link>
        </p>
      )}

      {/* Appearance first: it changes the ground every colour below is judged
          against, and it matters more outdoors than any colour does. */}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <span className="card-kicker">Appearance</span>
        <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))" }}>
          {APPEARANCES.map((a) => (
            <button
              key={a.key}
              type="button"
              disabled={pending || readOnly}
              onClick={() => set({ appearance: a.key as Appearance })}
              style={{
                textAlign: "left",
                padding: "10px 12px",
                borderRadius: 10,
                cursor: readOnly ? "default" : "pointer",
                color: "var(--color-text)",
                background: draft.appearance === a.key ? "color-mix(in srgb, var(--color-accent) 12%, transparent)" : "var(--color-bg)",
                border: `1px solid ${draft.appearance === a.key ? "var(--color-accent)" : "var(--color-divider)"}`,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600 }}>
                <Icon name={APPEARANCE_ICON[a.key]} />
                {a.name}
              </div>
              <div className="text-muted" style={{ fontSize: 13, marginTop: 2 }}>{a.blurb}</div>
            </button>
          ))}
        </div>
      </div>

      {/* Ready-made pairs first. Choosing two colours that work together is a
          design job, and a club secretary opening this on a Tuesday evening
          didn't sign up for one — one click here sets both, and every pair is
          checked to hold apart. The individual pickers stay below for a club
          with its own crest colours. */}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <span className="card-kicker">Colour scheme</span>
        {/**
         * SPLIT BY WHAT SURVIVES OUTDOORS, and only where that is a real
         * distinction.
         *
         * On the LIGHT ground every scheme clears the bar (144 of 144,
         * measured), so splitting there would invent two groups with nothing
         * between them and put a heading over the empty one. On dark it is 30
         * of 144, and the six traditional schemes are all in the other 114 —
         * so the split is the whole point, and the group that works leads.
         *
         * Nothing is hidden or refused. A club that wants Claret can have
         * Claret; it is told what that costs on the 14th tee, and told the
         * remedy is Light rather than a different colour.
         */}
        {(() => {
          const graded = THEME_PAIRS.map((pair) => ({
            pair,
            grade: themeSunGrade({
              ...draft,
              accentKey: pair.accentKey,
              accentHex: "",
              secondaryKey: pair.secondaryKey,
              secondaryHex: "",
            }),
          }));
          const good = graded.filter((g) => g.grade === "good");
          const dim = graded.filter((g) => g.grade === "dim");
          const split = good.length > 0 && dim.length > 0;

          const Card = ({ pair, grade }: { pair: (typeof graded)[number]["pair"]; grade: SunGrade }) => {
            const accent = ACCENT_PRESETS.find((p) => p.key === pair.accentKey)!;
            const secondary = SECONDARY_PRESETS.find((p) => p.key === pair.secondaryKey)!;
            const on = draft.accentKey === pair.accentKey && draft.secondaryKey === pair.secondaryKey;
            return (
              <button
                key={pair.key}
                type="button"
                className="card"
                disabled={pending || coloursOff}
                onClick={() =>
                  set({
                    accentKey: pair.accentKey,
                    accentHex: "",
                    secondaryKey: pair.secondaryKey,
                    secondaryHex: "",
                  })
                }
                style={{
                  cursor: coloursOff ? "default" : "pointer",
                  textAlign: "left",
                  gap: 6,
                  padding: "10px 12px",
                  border: on
                    ? "1px solid var(--color-accent)"
                    : "1px solid var(--color-divider)",
                }}
                aria-pressed={on}
              >
                <span style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                  <span
                    aria-hidden="true"
                    style={{
                      width: 22, height: 22, borderRadius: 999,
                      background: hslToHex(accent.hue, accent.saturation, 0.5),
                    }}
                  />
                  <span
                    aria-hidden="true"
                    style={{
                      width: 22, height: 22, borderRadius: 999, marginLeft: -8,
                      background: hslToHex(secondary.hue, secondary.saturation, 0.5),
                    }}
                  />
                  <span style={{ fontSize: 13, fontWeight: 500, marginLeft: 4 }}>{pair.name}</span>
                  <SunBadge grade={grade} />
                  {/* The joint best across BOTH grounds, which is the number
                      that matters while `auto` exists — the same club theme
                      renders dark on one member's phone and light on
                      another's. Derived, not asserted: a test pins that this
                      key really is the best and names the winner if it stops
                      being. */}
                  {pair.key === RECOMMENDED_SCHEME && (
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        fontSize: 13,
                        lineHeight: 1.2,
                        padding: "2px 6px",
                        borderRadius: 999,
                        whiteSpace: "nowrap",
                        color: "var(--color-on-accent)",
                        background: "var(--color-accent-300)",
                      }}
                    >
                      <Icon name="ph-bold ph-star" style={{ fontSize: 13 }} aria-hidden />
                      Recommended
                    </span>
                  )}
                </span>
                <span className="text-muted" style={{ fontSize: 13 }}>{pair.blurb}</span>
                {/* One line, not a disclosure: this sits inside the scheme's
                    button, and a <details> inside a <button> is not allowed. */}
                {pair.key === RECOMMENDED_SCHEME && (
                  <span className="text-muted" style={{ fontSize: 13 }}>
                    Readable in sun and indoors, dark or light.
                  </span>
                )}
              </button>
            );
          };

          const grid = (items: typeof graded) => (
            <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
              {items.map((g) => (
                <Card key={g.pair.key} pair={g.pair} grade={g.grade} />
              ))}
            </div>
          );

          if (!split) return grid(graded);

          return (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
                  Easiest to read in direct sun.
                </p>
                {grid(good)}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <MoreInfo short="Best indoors — hard to read in sun.">
                  These look their best indoors. On a bright day your members may struggle to read a
                  score — switching Appearance to Light fixes every one of them.
                </MoreInfo>
                {grid(dim)}
              </div>
            </div>
          );
        })()}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <span className="card-kicker">Main colour</span>
        <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
          {ACCENT_PRESETS.map((p) => (
            <Swatch
              key={p.key}
              preset={p}
              selected={draft.accentKey === p.key}
              onPick={() => set({ accentKey: p.key, accentHex: "" })}
              recommended={p.key === DEFAULT_CLUB_THEME.accentKey}
            />
          ))}
        </div>
        {/* Only hue and saturation are used — the lightness is rebuilt, which is
            what stops a pale crest colour producing text nobody can read. */}
        <HexField
          label="Main colour hex"
          ground={ground}
          readOnly={coloursOff}
          pending={pending}
          value={accentHexDraft}
          onChange={setAccentHexDraft}
          onUse={() => set({ accentKey: "custom", accentHex: accentHexDraft })}
          active={draft.accentKey === "custom"}
        />
        <MoreInfo short="The swatches show exactly what you'll get.">
          We keep your colour&apos;s hue and adjust its brightness so text stays readable on every
          screen.
        </MoreInfo>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <span className="card-kicker">Second colour</span>
        <MoreInfo short="Marks players advancing, under par and matches won.">
          Most should leave this on Fairway — it reads as the colour of the game rather than of any
          one outfit.
        </MoreInfo>
        <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
          {SECONDARY_PRESETS.map((p) => {
            // A second colour under 24° from the accent is the accent, as far
            // as a leaderboard in daylight is concerned — so it can't be
            // picked, and the swatch says why instead of just dimming.
            const clash =
              accentHue !== null && hueDistance(accentHue, p.hue) < 24 && draft.secondaryKey !== p.key
                ? `Too close to ${draft.accentKey === "custom" ? "your accent colour" : "the accent"} to read as a second colour.`
                : undefined;
            return (
              <Swatch
                key={p.key}
                preset={p}
                selected={draft.secondaryKey === p.key}
                onPick={() => set({ secondaryKey: p.key, secondaryHex: "" })}
                disabledReason={clash}
                recommended={p.key === DEFAULT_CLUB_THEME.secondaryKey}
              />
            );
          })}
        </div>
        <HexField
          label="Second colour hex"
          ground={ground}
          readOnly={coloursOff}
          pending={pending}
          value={secondaryHexDraft}
          onChange={setSecondaryHexDraft}
          onUse={() => set({ secondaryKey: "custom", secondaryHex: secondaryHexDraft })}
          active={draft.secondaryKey === "custom"}
        />
      </div>

      <ThemePreview theme={draft} ground={ground} />

      {pair.kind !== "ok" && (
        <div
          style={{
            display: "flex",
            gap: 8,
            alignItems: "flex-start",
            padding: "10px 12px",
            borderRadius: 8,
            background: pair.kind === "indistinct"
              ? "color-mix(in srgb, var(--color-danger) 10%, transparent)"
              : "color-mix(in srgb, var(--color-accent) 10%, transparent)",
            border: pair.kind === "indistinct"
              ? "1px solid color-mix(in srgb, var(--color-danger) 35%, transparent)"
              : "1px solid color-mix(in srgb, var(--color-accent) 35%, transparent)",
          }}
        >
          <Icon name="palette" style={{ fontSize: 15, marginTop: 1 }} />
          <p style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
            {pair.message}
            {pair.kind === "indistinct" && " Pick a second colour further from the accent to save."}
          </p>
        </div>
      )}

      {error && <p className="form-error">{error}</p>}

      {/* The button row wraps, because it holds up to three buttons and one of
          them says "Back to default (Tournament)" — a long label that will not
          break. On a phone the row pushed the page 4px wide, which the fixed
          tab bar then stretched to match. */}
      {!readOnly && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending || !dirty || pair.kind === "indistinct"}
            onClick={save}
          >
            {pending ? "Saving…" : saved && !dirty ? "Saved" : "Save theme"}
          </button>
          {/* The way back to the stock look. Restores every field at once —
              including a stored custom hex, which switching presets alone
              leaves behind to resurrect on the next "custom" click. */}
          <button
            type="button"
            className="btn btn-secondary"
            disabled={
              pending ||
              (draft.accentKey === DEFAULT_CLUB_THEME.accentKey &&
                draft.accentHex === DEFAULT_CLUB_THEME.accentHex &&
                draft.secondaryKey === DEFAULT_CLUB_THEME.secondaryKey &&
                draft.secondaryHex === DEFAULT_CLUB_THEME.secondaryHex &&
                (colourLocked || draft.appearance === NEW_CLUB_APPEARANCE))
            }
            onClick={() => {
              // Where a NEW club starts — colours and appearance both. The
              // fallback theme's appearance is Dark, which no new club is on.
              if (colourLocked) setDraft({ ...DEFAULT_CLUB_THEME, appearance: draft.appearance });
              else setDraft({ ...DEFAULT_CLUB_THEME, appearance: NEW_CLUB_APPEARANCE });
              setAccentHexDraft("#138808");
              setSecondaryHexDraft("#138808");
              setSaved(false);
              setError("");
            }}
          >
            {/* Named from the defaults it restores. It said "Sunset + Fairway"
                for a week after the default became Tournament (Verdigris +
                Optic), so the button promised one look and applied another. */}
            Back to default ({pairFor(DEFAULT_CLUB_THEME.accentKey, DEFAULT_CLUB_THEME.secondaryKey)?.name ?? "the app’s colours"})
          </button>
          {dirty && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={pending}
              onClick={() => { setDraft(theme); setError(""); }}
            >
              Discard
            </button>
          )}
        </div>
      )}
      </div>
      </details>
    </div>
  );
}

/**
 * The theme drawn on itself.
 *
 * Real interface pieces — a leaderboard row, a primary button, a muted label —
 * rather than a strip of swatches, because the question a club is actually
 * asking is "can I read a score in this", and a swatch can't answer it. The
 * whole panel is given the theme's own variables, so what's shown is produced
 * by exactly the tokens the app will render with.
 */
function ThemePreview({ theme, ground }: { theme: ClubTheme; ground: Ground }) {
  const vars = themeVarsFor(theme, ground) as React.CSSProperties;
  const accent = resolveTheme(theme.accentKey, theme.accentHex);
  const secondary = resolveSecondary(theme.secondaryKey, theme.secondaryHex);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <span className="card-kicker">Preview</span>
      <div
        style={{
          ...vars,
          background: "var(--color-bg)",
          color: "var(--color-text)",
          border: "1px solid var(--color-divider)",
          borderRadius: 10,
          padding: 14,
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
          <span style={{ fontFamily: "var(--font-heading)", fontWeight: 600, fontSize: 15 }}>
            Leaderboard
          </span>
          <span style={{ fontSize: 13, color: "var(--color-text-muted)" }}>
            after Round 2
          </span>
        </div>

        <div style={{ background: "var(--color-surface)", borderRadius: 8, overflow: "hidden" }}>
          {[
            { pos: 1, name: "Ann Doyle", score: "−4", advancing: true },
            { pos: 2, name: "Bob Ellery", score: "−1", advancing: true },
            { pos: 3, name: "Cara Fenn", score: "+3", advancing: false },
          ].map((r) => (
            <div
              key={r.pos}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "8px 12px",
                fontSize: 13,
                borderTop: r.pos === 1 ? "none" : "1px solid var(--color-divider)",
                background: r.advancing ? "color-mix(in srgb, var(--color-accent-2) 12%, transparent)" : "transparent",
              }}
            >
              <span style={{ color: "var(--color-accent-200)", fontWeight: 600, width: 16 }}>{r.pos}</span>
              <span style={{ flex: 1 }}>{r.name}</span>
              <span
                style={{
                  fontVariantNumeric: "tabular-nums",
                  fontWeight: 600,
                  color: r.advancing ? "var(--color-accent-2-200)" : "var(--color-text)",
                }}
              >
                {r.score}
              </span>
            </div>
          ))}
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          {/* Outlined, matching .btn-primary — accent as label text on the page
              itself. A filled swatch would flatter a colour the app never
              renders that way. */}
          <span
            style={{
              border: "1px solid var(--color-accent)",
              color: "var(--color-accent-200)",
              borderRadius: 8,
              padding: "6px 12px",
              fontSize: 13,
              fontWeight: 600,
            }}
          >
            Enter scores
          </span>
          <span
            style={{
              border: "1px solid var(--color-divider)",
              color: "var(--color-text)",
              borderRadius: 8,
              padding: "6px 12px",
              fontSize: 13,
            }}
          >
            Publish
          </span>
          <span style={{ fontSize: 13, color: "var(--color-text-muted)" }}>
            {accent.name}
            {secondary.key === "fairway" ? "" : ` + ${secondary.name}`}
          </span>
        </div>
      </div>
    </div>
  );
}
