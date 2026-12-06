import { LOGO_SIZE, markSizeFor } from "./Logo";
import { Lockup } from "./Lockup";
import { TourneyHQCodeButton } from "./TourneyHQCodeButton";

export interface Brand {
  name: string;
  /** Quieter second line — the full club name under its short one. */
  secondary?: string;
  /** Initials for the no-logo mark; two letters where the name allows. */
  monogram?: string;
  logoUrl: string;
  /**
   * False on a WHITE-LABEL plan, true on every other. Kept under its old name
   * because it is set in one place (`organization.ts`, from
   * `features.whiteLabel`) and read here; what it now decides is whose mark
   * leads — see `clubLeads` below.
   */
  showAttribution?: boolean;
}

/** TourneyHQ's tagline, shown under the lockup wherever there is room. */
export const TAGLINE = "From Registration to Recognition.";

/**
 * Whether the CLUB's mark replaces TourneyHQ's.
 *
 * Decided 2026-09-18, in two steps. TourneyHQ first on every screen, in its
 * own colours — and then, minutes later: "tourney HQ logo and tagline should
 * be replaced by club logo if they submit it [and] it is paid tier". So both,
 * and only both: a plan with white-label AND a logo actually uploaded. A paid
 * club that has not uploaded one still shows TourneyHQ — a header with no mark
 * at all is worse than either.
 */
export function clubLeads(brand?: Brand | null): boolean {
  return Boolean(brand?.name && brand.logoUrl && brand.showAttribution === false);
}

/**
 * Whether TourneyHQ's code stands beside TourneyHQ's name (2026-12-06): wherever TourneyHQ's name does. That is the
 * whole of "never on Albatross with a logo": `clubLeads` is true exactly when a white-label club has put its own
 * logo in TourneyHQ's place, which is when no "Powered by" exists. It lives here, beside `clubLeads`, because the
 * button it gates is drawn here and the print kit and the share cards ask the same question of the same brand.
 */
export function codeShows(brand?: Brand | null): boolean {
  return !clubLeads(brand);
}

/**
 * The mark at the top of every screen.
 *
 * TOURNEYHQ FIRST: the mark and the wordmark, in TourneyHQ's own colours
 * (`--thq-*`, which no club setting reaches), with the tagline where the
 * caller has room for it and the club's name — and its logo, small — on the
 * line beneath. A white-label club with its own logo gets that instead.
 */
export function OrgBrand({
  brand,
  size = LOGO_SIZE.md,
  tagline = false,
  code = true,
}: {
  brand?: Brand | null;
  /**
   * The button after TourneyHQ's name that opens TourneyHQ's code (default on). Never drawn where the club's own
   * mark leads (`codeShows`), and left off where nobody taps: the clubhouse TV.
   */
  code?: boolean;
  size?: number;
  /**
   * Show "From Registration to Recognition." under the wordmark. Off by
   * default: on a phone header it costs a line of the round, so it is asked
   * for where there is room — the desktop sidebar, the sign-up page, the
   * public board.
   */
  tagline?: boolean;
}) {
  if (brand && clubLeads(brand)) {
    return (
      <>
        {/* Plain <img>: the URL points at an arbitrary external host, which
            next/image would need configured domains for. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={brand.logoUrl}
          alt=""
          style={{ height: size + 6, width: "auto", maxWidth: 130, objectFit: "contain", flex: "none" }}
        />
        <span style={{ minWidth: 0, display: "flex", flexDirection: "column", lineHeight: 1.15 }}>
          <span
            style={{
              fontFamily: "var(--font-heading)",
              fontWeight: 600,
              letterSpacing: "-0.01em",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {brand.name}
          </span>
          {brand.secondary && (
            <span
              style={{
                fontSize: 13,
                fontWeight: 500,
                color: "var(--color-text-muted)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
              title={brand.secondary}
            >
              {brand.secondary}
            </span>
          )}
        </span>
      </>
    );
  }

  /**
   * THE LOCKUP STANDS ON ITS OWN ROW, and the rest sits beneath it.
   *
   * The mark used to be centred against a three-line stack — wordmark,
   * tagline, club name — so it floated small beside text of nearly equal
   * weight and nothing read as the brand. Now the mark and wordmark share one
   * row (`<Lockup>`), and the tagline and club name hang beneath, indented to
   * start under the wordmark, smaller and muted.
   */
  const indent = markSizeFor(size) + Math.round(size * 0.35);
  return (
    <span style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 4, lineHeight: 1.15 }}>
      <span style={{ display: "flex", alignItems: "center", gap: 4, minWidth: 0 }}>
        <Lockup size={size} />
        {code && codeShows(brand) && <TourneyHQCodeButton />}
      </span>
      <span style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 2, paddingLeft: indent }}>
        {/* Wraps, in even lines, where the header is narrow. It was `nowrap`
            at 10.5px; #801 raised it to the 13px floor and it then ran 35px
            past the sidebar, which cut it to "…to Recognitic" on every
            organizer screen. One line wherever there is room for one. */}
        {tagline && (
          <span style={{ fontSize: 13, fontWeight: 500, color: "var(--color-text-muted)", textWrap: "balance" }}>
            {TAGLINE}
          </span>
        )}
        {/* The club, under TourneyHQ — its name, and its logo small when it
            has one. Truncated rather than wrapped: the sidebar is a fixed
            width and a name that reflows pushes the whole nav down. */}
        {brand?.name && (
          <span
            style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0 }}
            title={brand.secondary || brand.name}
          >
            {brand.logoUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={brand.logoUrl}
                alt=""
                style={{ height: 14, width: "auto", maxWidth: 40, objectFit: "contain", flex: "none" }}
              />
            )}
            <span
              style={
                tagline
                  ? {
                      // Where there is room (the placements that ask for the
                      // tagline), a real club's name gets two lines rather than
                      // "Braid Hollow Men's & L…" — measured in the 2026-09-27
                      // logo audit. The phone header keeps one: a second line
                      // there is a line of the round.
                      fontSize: 13,
                      fontWeight: 600,
                      color: "var(--color-text-muted)",
                      overflow: "hidden",
                      display: "-webkit-box",
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: "vertical",
                    }
                  : {
                      fontSize: 13,
                      fontWeight: 600,
                      color: "var(--color-text-muted)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }
              }
            >
              {brand.name}
            </span>
          </span>
        )}
      </span>
    </span>
  );
}
