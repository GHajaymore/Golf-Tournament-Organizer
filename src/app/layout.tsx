import type { Metadata, Viewport } from "next";
import { GeistMono, displayFontVars, bodyFontVars } from "./fonts";
/**
 * THE ICON FONT IS GONE.
 *
 * Its history is the argument for what replaced it. It began as two `<link>`
 * tags to unpkg.com — render-blocking stylesheets on a third-party origin,
 * ahead of a 147 KB font, so a CDN outage took every icon in the product with
 * it. Self-hosting fixed the origin and left the weight: 272.6 KB of woff2
 * across two weights, for about 120 glyphs out of roughly 1,500, and
 * `font-display: block`, which means every icon was INVISIBLE until it landed.
 *
 * `IconSprite` carries the 125 icons this app actually uses, at 54.9 KB raw
 * and 13.2 KB brotli, in the document. There is no request, so there is
 * nothing to block on and nothing to fail.
 */
import { IconSprite } from "@/components/IconSprite";
import "./globals.css";
import { ServiceWorkerRegister } from "@/components/ServiceWorkerRegister";
import { TypedBeforeLoad } from "@/components/TypedBeforeLoad";
import { FigureWhyCloser } from "@/components/FigureWhyCloser";
import { SecondTapGuard } from "@/components/SecondTapGuard";
import { SiteAnalytics } from "@/components/SiteAnalytics";
import { analyticsEnabled } from "@/lib/domain/analytics-event";
import { siteOrigin } from "@/lib/site";

/**
 * Geist, self-hosted.
 *
 * The previous `"Inter", -apple-system, …` stack never actually rendered Inter
 * — every visitor was seeing whichever system face came next in the list,
 * which is why the type looked different on every machine.
 *
 * THE REASON GIVEN HERE USED TO BE WRONG, and it is worth correcting rather
 * than deleting, because it is the kind of premise somebody acts on. It said a
 * font "cannot" be loaded from a CDN because the app's CSP blocks external
 * font hosts. THERE IS NO CSP — that policy does not exist in this app (checked
 * against `next.config.mjs`, which sets Referrer-Policy, nosniff, X-Frame and
 * Permissions-Policy, and no Content-Security-Policy) — and both
 * counter-examples were live until recently: the Phosphor icon font came from
 * unpkg.com on every page, and `globals.css` pulled Fraunces from
 * fonts.gstatic.com. Both are self-hosted now — by choice, not because anything
 * stopped them. Inter was never blocked either: its `@import` sits inside
 * `design-system.css`, which `globals.css` imports, and Next's CSS chunker
 * drops a nested `@import url()` (the same reordering the `:root:root` note in
 * globals.css exists for). The request was simply never made.
 *
 * That distinction matters even more once you know there is no CSP: believing
 * a CSP is the backstop is how an external font gets added again on the
 * assumption something downstream will catch it. Nothing will —
 * `src/lib/__tests__/font-hosts.test.ts` is the actual backstop.
 *
 * next/font emits the files from node_modules at build time and serves them
 * same-origin, so there is no CDN in the critical path and no flash of
 * fallback text. Geist is a variable grotesque with true tabular figures,
 * which is what a page built around a leaderboard needs — columns of numbers
 * have to lock.
 *
 * RESOLVED: Geist used to be downloaded on every page and rendered on almost
 * none of it — `--font-body` resolved to `"Inter", system-ui, sans-serif`, so
 * body text fell through to the system face while ~141KB of Geist sat fetched
 * and unused. `design-system.css` now points `--font-body` and `--font-mono`
 * at it, which costs no additional bytes and is what the tabular figures were
 * chosen for in the first place.
 *
 * Fraunces joins it for DISPLAY TEXT ONLY — the marketing page's headlines and
 * nothing else. Golf's own typography is engraved and printed: honours boards,
 * card stock, the club's crest. A page selling that in the same grotesque as
 * every other SaaS product reads as software about golf rather than something
 * belonging to the game. It is confined to headings on purpose: a serif in a
 * score column, on a phone in sun, would be a worse leaderboard.
 *
 * Fraunces and the scoreboard's Oswald (design D, chosen 2026-09-19: a
 * condensed sans that reads like the painted tiles beside an 18th green) are
 * read from disk too, since 2026-10-08 — see `./fonts.ts`. They used to come
 * through `next/font/google`, which served them same-origin but FETCHED them
 * from Google on every build, and a failed fetch failed the build.
 *
 * Both now carry their whole weight axis. Headings are set at 500 (the
 * `--font-heading-weight` and a long tail of `fontWeight: 500`), 600 and 700;
 * the Google call named exactly those three, and a variable face covers them
 * with the same file.
 *
 * WHAT THIS LAYOUT PRELOADS IS WHAT EVERY SCREEN DRAWS, and nothing more
 * (2026-10-13): Geist Sans for the body and Fraunces upright for the heading.
 * A face called from here with its preload on is fetched by every screen in
 * the app, so Geist Mono comes from `./fonts` with it off rather than from
 * `geist/font/mono`, and the scoreboard's Oswald is hinted by the one screen
 * that hangs a scoreboard. See "WHAT IS PRELOADED" in `./fonts.ts`.
 *
 * Since 2026-12-11 Geist Sans is the same: `./fonts` calls it in its ranges and
 * only the Latin file (29.4 KB, not the whole typeface's 69.7 KB) is hinted.
 * `geist/font/sans` is no longer imported anywhere.
 */

export const metadata: Metadata = {
  /**
   * "Console" described the organizer's half and nothing else — and by the
   * time the player app had a card, a board, the weekly sign-up and the
   * settle-up, that was half the product missing from its own title. It is
   * also a word nobody searches: people look for golf tournament software and
   * golf league apps, and a title that answers neither is invisible to both.
   *
   * "League" earns its place separately from "tournament": a weekly league is
   * a different search, and a large part of this app — availability, the week
   * view, the season skins table — exists for it.
   *
   * "Management" rather than "software" costs nothing and buys the modern
   * reading: "golf tournament management" is itself a high-intent search, so
   * this is not a trade of findability against how it sounds. The two words
   * that actually carry the search — "golf tournament" — are untouched.
   *
   * What the title then STOPPED describing was the product. "Tournament &
   * league management" is what this was before skins settled to the penny,
   * before expenses and prize splits, before season standings and a handicap
   * policy — a club secretary reading it would not guess that the app also
   * does the money. The exact high-intent phrase is kept whole and the clause
   * after it carries the scope, so this widens what the title claims without
   * spending any of what it ranks for.
   */
  /**
   * A TEMPLATE, because a child title used to replace this one outright.
   *
   * `/play` set `title: "Enter your score"` and that is exactly what the tab,
   * the bookmark and the shared link said — three words with no product, no
   * club and no context. Every page that names itself needs the suffix, and
   * the one page that should carry the full sentence is the landing page, so
   * that is `default`.
   */
  title: {
    default: "TourneyHQ — Golf tournament management, from the draw to the payout",
    template: "%s · TourneyHQ",
  },
  /**
   * Kept under about 155 characters, which is where Google truncates on
   * desktop. The previous one ran to 192 and lost its last clause — "and
   * settle-up on their own phone" — to an ellipsis in the result, so the half
   * that distinguishes this from a scoring app was the half nobody saw.
   *
   * The clauses are ordered by what a club searches for, not by what the
   * product does first.
   */
  description:
    "Run a club's whole competition: flights, handicaps, brackets, live standings and season tables — with every player's card and settle-up on their phone.",
  /**
   * The origin every relative URL below is resolved against.
   *
   * Without it Next emits Open Graph and canonical URLs as paths, which no
   * share card and no crawler can follow — so the whole block underneath was
   * inert whether or not it existed. See `src/lib/site.ts` for why this is
   * resolved rather than written down here.
   */
  metadataBase: new URL(siteOrigin()),
  /**
   * NO `alternates.canonical` here, deliberately.
   *
   * Next inherits it, so a canonical set on the root layout is claimed by every
   * page that does not override it — and a canonical is a statement that THIS
   * url is the real one for this content. Setting "/" here told a crawler that
   * `/privacy` is a duplicate of the landing page, which is both false and
   * exactly the kind of instruction search engines act on.
   *
   * Caught by building and reading the emitted HTML rather than by reasoning
   * about it: the tag renders identically on every page and looks right on the
   * only page it IS right for. Each indexable page declares its own below.
   */
  openGraph: {
    type: "website",
    siteName: "TourneyHQ",
    url: "/",
    title: "TourneyHQ — Golf tournament management, from the draw to the payout",
    description:
      "Flights, handicaps, brackets and live standings for a club's whole competition — with every player's card, board, skins and settle-up on their own phone.",
  },
  twitter: {
    card: "summary_large_image",
    title: "TourneyHQ — Golf tournament management",
    description:
      "Flights, handicaps, brackets and live standings — with every player's card, board and settle-up on their own phone.",
  },
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "TourneyHQ",
    statusBarStyle: "black-translucent",
  },
  icons: {
    apple: "/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  /**
   * The status bar and, on Android, the task-switcher chrome.
   *
   * Two entries rather than one: a single dark value painted a dark bar above
   * a light-mode app, which is the tell that a web view has been wrapped
   * rather than built. These match --color-bg on each ground.
   */
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f2ee" },
    { media: "(prefers-color-scheme: dark)", color: "#16181a" },
  ],
  width: "device-width",
  initialScale: 1,
  // Draw into the notch and the home-indicator area. This is opt-in, and the
  // price of opting in is that every fixed or sticky edge has to pay the inset
  // back by hand — see the safe-area block in globals.css.
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={GeistMono.variable} style={{ ...displayFontVars, ...bodyFontVars }}>
      <body>
        {/* First in the body, so every <use href="#i-…"> below it resolves
            against symbols that are already in the document. */}
        <IconSprite />
        {/* Before the page's own content, so it is listening before anybody
            can type: see TypedBeforeLoad. */}
        <TypedBeforeLoad />
        {children}
        <ServiceWorkerRegister />
        {/* A figure's "why" closes on a tap outside it or Escape (FigureWhy). */}
        <FigureWhyCloser />
        {/* A repeat tap never lands on what has just moved under the finger. */}
        <SecondTapGuard />
        {/* Cookie-free page counts, off unless switched on (SiteAnalytics.tsx). */}
        {analyticsEnabled(process.env.NEXT_PUBLIC_ANALYTICS) && <SiteAnalytics />}
      </body>
    </html>
  );
}
