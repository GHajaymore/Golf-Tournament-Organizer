import { createRequire } from "node:module";
import { withBotId } from "botid/next/config";

import { readSwitch, leaderboardRule } from "./scripts/leaderboard-rewrite.mjs";

const require = createRequire(import.meta.url);
const replayBackport = require("./scripts/react-hydration-replay-backport.cjs");

// The Content-Security-Policy's enforced part — see the note above `headers()`.
const ENFORCED_CSP = "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'";

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // `next lint` reads only its default folders (app, pages, components, lib, src) unless told, so
  // e2e/ was never linted and an unused import sat in a spec unseen (B131). One definition: CI,
  // the local gate and `next build` all lint these, scripts/ included (B131b).
  eslint: { dirs: ["src", "e2e", "scripts"] },
  // The server does not say what it is built with. Next adds `X-Powered-By: Next.js` to every
  // answer unless told not to — a small thing, and the first line of anybody's notes on what to
  // try against a site. Found by `e2e/security.spec.ts` the first time anything asked (2026-10-13).
  poweredByHeader: false,
  /**
   * Self-contained server bundle (server.js + a trimmed node_modules) — this is
   * what the Electron desktop shell runs, so it doesn't need the whole project
   * checked out to serve the app. `electron/prepare-standalone.js` is its only
   * consumer, and Vercel uses its own build output rather than this.
   *
   * Off for the end-to-end build, and only for that. `next start` prints
   * "does not work with output: standalone" and then mostly works — but on
   * 2026-09-03 a CI run served `/organization` as "Application error: a
   * server-side exception has occurred", with the server logging
   * `Could not find the module HandicapSetup.tsx#HandicapSetup in the React
   * Client Manifest`. Every viewport failed; the same commit passed on another
   * run. A gate should not be built on a combination the framework says is
   * unsupported, whether or not that is what produced this one.
   *
   * Left ON everywhere else deliberately, so the ordinary build still proves
   * the Electron output compiles. Inverted rather than opt-in for the same
   * reason: the default stays exactly what it is today, and only the test
   * server opts out.
   */
  output: process.env.NEXT_NO_STANDALONE ? undefined : "standalone",
  // A second build directory, so a production build can run beside a live
  // dev server. They share .next otherwise, and building corrupts it — the
  // reason the production build went unverified locally for so long.
  distDir: process.env.NEXT_DIST_DIR || ".next",

  /**
   * EVERY user agent gets its metadata in `<head>`, not streamed into `<body>`.
   *
   * Next 15 streams metadata by default: the shell flushes first and the
   * `<title>`, `<meta>` and `<link>` tags arrive at the END of the body, on the
   * assumption that anything running JavaScript will cope. It is only turned
   * off for the user agents matching `htmlLimitedBots`, whose default list is
   * the unfurlers that cannot run JavaScript — Twitterbot, Slackbot, WhatsApp,
   * facebookexternalhit. Googlebot is deliberately NOT on that list, because it
   * renders.
   *
   * Measured on production rather than reasoned about, and the assumption does
   * not hold. `</head>` closed at character 1,303 and the description, the
   * canonical, `og:image` and the title were all at character ~70,000. They are
   * not hoisted afterwards either — in the live post-hydration DOM
   * `document.head` held 5 meta tags and `document.body` held 22, with the
   * canonical's `parentElement` reading BODY.
   *
   * A canonical in the body is not a canonical. Google's documentation is
   * explicit that the tag is honoured only in the head, so every
   * `alternates.canonical` on this site was inert for the one crawler it was
   * written for — while working perfectly for the four unfurlers that were
   * already being served blocking metadata and never needed it. That is the
   * shape this codebase keeps finding: one rule, two readers, and the reader
   * that matters is the one getting it wrong.
   *
   * Setting this REPLACES the default list rather than extending it, so a
   * match-everything regex means "treat every agent as one that needs its
   * metadata up front". See `shouldServeStreamingMetadata` in next/dist.
   *
   * What it costs is the reason streaming exists: metadata now resolves before
   * the first byte. Two pages in this app export `generateMetadata` — `/live`
   * and `/register`, both token-gated and neither indexable — and every page a
   * crawler can reach exports a static `metadata` object, so there is no query
   * to wait on and the block is a formality.
   *
   * One case this canNOT fix: a request with NO user-agent header still gets
   * streamed metadata, because Next tests `userAgent &&` before the regex.
   * Nothing in config reaches that branch.
   */
  htmlLimitedBots: /.*/,

  /**
   * ONE REACT FIX, PUT INTO THE REACT THAT NEXT 15.5 CARRIES, as the bundle is
   * built. On a slow connection about one page load in seven had its server
   * HTML thrown away and drawn again in the browser (React #418), because
   * React lost its place when it came back to an element whose data had not
   * arrived yet. Fixed upstream in React 19.3.0 and not in the copy bundled
   * here. The loader says the whole of it, stops the build if that copy ever
   * changes shape, and is to be DELETED with this rule when Next is moved to a
   * version whose React has the fix: scripts/react-hydration-replay-backport.cjs.
   */
  webpack(config) {
    config.module.rules.push({
      test: replayBackport.TEST,
      enforce: "pre",
      use: [{ loader: require.resolve("./scripts/react-hydration-replay-backport.cjs") }],
    });
    return config;
  },

  /**
   * Two of this app's credentials live in URLs — the leaderboard share token
   * at /live/<token>, and the password-reset token in ?token= — on pages that
   * still make cross-origin requests (an OpenGraph image, a linked logo). Modern
   * browsers default to strict-origin-when-cross-origin and send only the
   * origin, but that is a default, not a guarantee: older engines and embedded
   * webviews send the full URL, which would hand a live reset token to another
   * origin's access log. Stating the policy makes it this app's decision rather
   * than the browser's. (Fonts and icons are self-hosted now — there is no
   * unpkg.com or fonts.gstatic.com in the critical path; see `layout.tsx`.)
   *
   * nosniff and the frame rule are the cheap companions: the public
   * leaderboard is the one page an attacker can frame for clickjacking, and it
   * is served to people who never signed in to anything.
   *
   * Permissions-Policy names the two powerful features this app actually uses
   * — the camera for a card photo and the microphone for voice score entry
   * (`dictation.ts`) — and grants each of them to this origin only, while
   * switching OFF the high-risk ones nothing here touches. Geolocation is OFF
   * since 8 Dec 2026: the course form's "use my location" was its one user and
   * was dropped (Golf Product Lead), so no page can ask. `browsing-topics=()`
   * opts the site out of the Topics API, which is a privacy choice as much as a
   * security one.
   *
   * THE CONTENT-SECURITY-POLICY (2026-11-13) IS ITS ENFORCED PART ONLY, and
   * `csp.test.ts` holds it:
   *  - ENFORCED, because it needs no nonce and nothing in the app does what it
   *    forbids: `frame-ancestors 'none'` (no page is framed, by anybody),
   *    `object-src 'none'`, `base-uri 'self'` (an injected `<base>` cannot
   *    re-point every relative link) and `form-action 'self'` (an injected form
   *    cannot post to another origin).
   *  - NOT YET: the origin lists (`script-src`, `style-src`, `img-src` ...). They would
   *    have to say `'unsafe-inline'`, because Next writes inline hydration scripts,
   *    the theme `<style>` blocks and two before-load scripts, which a nonce set
   *    per request in middleware would cover. A Report-Only header with no
   *    `report-to` only fills the console crawl, so there is none: the full CSP
   *    with nonces is the follow-up. `font-hosts.test.ts` keeps an external font
   *    host out meanwhile.
   */
  /**
   * THE ADDRESSES PEOPLE TYPE TO SIGN IN. Sign-in lives on the front page
   * (`#signin`, `#signup` — see `LandingAuth`), so /login answered 404: nothing
   * in the app links there, but it is the first thing a returning secretary
   * types (walked 2026-09-28). Temporary rather than permanent, so the day a
   * dedicated sign-in page exists nothing is cached against it.
   *
   * `/register` is NO LONGER redirected (J39 PR 3B): it is the box a poster's code is typed into. `/register/<token>` is a tournament's
   * public entry form and must never be caught by this.
   */
  async redirects() {
    return [
      { source: "/login", destination: "/#signin", permanent: false },
      { source: "/signin", destination: "/#signin", permanent: false },
      { source: "/sign-in", destination: "/#signin", permanent: false },
      { source: "/signup", destination: "/#signup", permanent: false },
      { source: "/sign-up", destination: "/#signup", permanent: false },
    ];
  },

  /**
   * THE REDESIGNED LEADERBOARD IS ITS OWN ROUTE (R11), answered at the same address ONLY for a request the ONE switch
   * (`CONSOLE_SCREENS.leaderboard`) could show it to: both preview parameters while "building", the stepper's while "preview", any
   * while "on" (`scripts/leaderboard-rewrite.mjs` reads the switch; the route's own `mergesShown` still decides who is shown it). A page's client chunks are those of everything it
   * imports, dynamic imports included, so folding the bracket, the week and the cup's report into `/leaderboard` made the plain board
   * 11% heavier for a player on one bar of signal (`weight.spec.ts`: 344 KB to 381 KB). Everybody else gets `leaderboard/page.tsx`,
   * which imports none of it. `leaderboard/views/page.tsx` asks `mergesShown` itself, so production (where `build=1` shows nothing)
   * still draws the plain board there.
   */
  async rewrites() {
    return {
      // Derived from CONSOLE_SCREENS.leaderboard (`scripts/leaderboard-rewrite.mjs`), so the one switch moves it: building asks for
      // both parameters, preview for the stepper's, on for none.
      beforeFiles: [leaderboardRule(readSwitch())],
    };
  },

  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy", value: ENFORCED_CSP },
          {
            key: "Permissions-Policy",
            value: "camera=(self), microphone=(self), geolocation=(), payment=(), usb=(), browsing-topics=()",
          },
        ],
      },
    ];
  },
};

// BotID's proxy rewrites, for the sign-up bot check (lib/services/bot-check.ts).
export default withBotId(nextConfig);
